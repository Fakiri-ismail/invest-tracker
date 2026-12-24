import { randomUUID } from 'node:crypto';
import { database } from '../lib/server/database.js';
import { isAuthenticated } from '../lib/server/session.js';
import { fromRelationalRows, toRelationalRecords } from '../lib/server/portfolio.js';
import { handlePreflight, setCorsHeaders } from '../lib/server/cors.js';

function reply(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(body);
}

export default async function handler(req, res) {
  const allowed = setCorsHeaders(req, res);
  if (handlePreflight(req, res, allowed)) return;
  if (!['GET', 'PUT'].includes(req.method)) {
    res.setHeader('Allow', 'GET, PUT');
    return reply(res, 405, { error: 'Method not allowed.' });
  }
  if (!allowed) return reply(res, 403, { error: 'Request origin is not allowed.' });
  try {
    if (!isAuthenticated(req)) return reply(res, 401, { error: 'Please sign in again.' });
  } catch (error) {
    console.error('InvestTrack session configuration error:', error);
    return reply(res, 503, { error: 'Authentication is not configured on the server.' });
  }
  try {
    const sql = await database();
    if (req.method === 'GET') {
      const [stateRows, assets, transactions, cashOperations, valuations, valuationValues] =
        await sql.transaction([
          sql`SELECT revision, updated_at FROM portfolio_state WHERE id = 1`,
          sql`
            SELECT id, asset_type_id, name, is_active
            FROM assets ORDER BY name, id
          `,
          sql`
            SELECT id, asset_id, transaction_type, amount, fees, transaction_date
            FROM transactions ORDER BY transaction_date, id
          `,
          sql`
            SELECT id, operation_type, amount, operation_date
            FROM cash_operations ORDER BY operation_date, id
          `,
          sql`
            SELECT id, valuation_date
            FROM wallet_valuations ORDER BY sort_order, id
          `,
          sql`
            SELECT valuation_id, asset_type_id, value_eur
            FROM wallet_valuation_values ORDER BY valuation_id, asset_type_id
          `,
        ], { isolationLevel: 'RepeatableRead', readOnly: true });
      if (!stateRows.length) throw new Error('InvestTrack database state is missing.');
      const revision = Number(stateRows[0].revision);
      if (revision === 0 && !assets.length && !transactions.length &&
        !cashOperations.length && !valuations.length) {
        return reply(res, 200, { portfolio: null, revision: 0 });
      }
      return reply(res, 200, {
        portfolio: fromRelationalRows({
          state: stateRows[0],
          assets,
          transactions,
          cashOperations,
          valuations,
          valuationValues,
        }),
        revision,
        updatedAt: stateRows[0].updated_at,
      });
    }

    let records;
    try {
      records = toRelationalRecords(req.body?.portfolio);
    } catch (error) {
      return reply(res, 400, { error: error.message });
    }
    const expectedRevision = req.body?.expectedRevision;
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
      expectedRevision >= Number.MAX_SAFE_INTEGER) {
      return reply(res, 400, { error: 'Invalid database revision.' });
    }
    const writeToken = randomUUID();
    const [rows] = await sql.transaction([
      sql`
        UPDATE portfolio_state
        SET revision = revision + 1, updated_at = now(), write_token = ${writeToken}
        WHERE id = 1 AND revision = ${expectedRevision}
        RETURNING revision, updated_at
      `,
      sql`
        DELETE FROM wallet_valuation_values
        WHERE EXISTS (SELECT 1 FROM portfolio_state WHERE id = 1 AND write_token = ${writeToken})
      `,
      sql`
        DELETE FROM wallet_valuations
        WHERE EXISTS (SELECT 1 FROM portfolio_state WHERE id = 1 AND write_token = ${writeToken})
      `,
      sql`
        DELETE FROM transactions
        WHERE EXISTS (SELECT 1 FROM portfolio_state WHERE id = 1 AND write_token = ${writeToken})
      `,
      sql`
        DELETE FROM cash_operations
        WHERE EXISTS (SELECT 1 FROM portfolio_state WHERE id = 1 AND write_token = ${writeToken})
      `,
      sql`
        DELETE FROM assets
        WHERE EXISTS (SELECT 1 FROM portfolio_state WHERE id = 1 AND write_token = ${writeToken})
      `,
      sql`
        DELETE FROM asset_types
        WHERE EXISTS (SELECT 1 FROM portfolio_state WHERE id = 1 AND write_token = ${writeToken})
      `,
      sql`
        INSERT INTO asset_types (id)
        SELECT record.id
        FROM jsonb_to_recordset(${JSON.stringify(records.assetTypes)}::jsonb) AS record(id text)
        WHERE EXISTS (SELECT 1 FROM portfolio_state WHERE id = 1 AND write_token = ${writeToken})
      `,
      sql`
        INSERT INTO assets (id, asset_type_id, name, is_active)
        SELECT record.id, record.asset_type_id, record.name, record.is_active
        FROM jsonb_to_recordset(${JSON.stringify(records.assets)}::jsonb) AS record(
          id text, asset_type_id text, name text, is_active boolean
        )
        WHERE EXISTS (SELECT 1 FROM portfolio_state WHERE id = 1 AND write_token = ${writeToken})
      `,
      sql`
        INSERT INTO transactions (
          id, asset_id, transaction_type, amount, fees, transaction_date
        )
        SELECT record.id, record.asset_id, record.transaction_type, record.amount, record.fees,
          record.transaction_date
        FROM jsonb_to_recordset(${JSON.stringify(records.transactions)}::jsonb) AS record(
          id text, asset_id text, transaction_type text, amount numeric, fees numeric,
          transaction_date date
        )
        WHERE EXISTS (SELECT 1 FROM portfolio_state WHERE id = 1 AND write_token = ${writeToken})
      `,
      sql`
        INSERT INTO cash_operations (
          id, operation_type, amount, operation_date
        )
        SELECT record.id, record.operation_type, record.amount, record.operation_date
        FROM jsonb_to_recordset(${JSON.stringify(records.cashOperations)}::jsonb) AS record(
          id text, operation_type text, amount numeric, operation_date date
        )
        WHERE EXISTS (SELECT 1 FROM portfolio_state WHERE id = 1 AND write_token = ${writeToken})
      `,
      sql`
        INSERT INTO wallet_valuations (id, valuation_date, sort_order)
        SELECT record.id, record.valuation_date, record.sort_order
        FROM jsonb_to_recordset(${JSON.stringify(records.valuations)}::jsonb) AS record(
          id text, valuation_date date, sort_order integer
        )
        WHERE EXISTS (SELECT 1 FROM portfolio_state WHERE id = 1 AND write_token = ${writeToken})
      `,
      sql`
        INSERT INTO wallet_valuation_values (valuation_id, asset_type_id, value_eur)
        SELECT record.valuation_id, record.asset_type_id, record.value_eur
        FROM jsonb_to_recordset(${JSON.stringify(records.valuationValues)}::jsonb) AS record(
          valuation_id text, asset_type_id text, value_eur numeric
        )
        WHERE EXISTS (SELECT 1 FROM portfolio_state WHERE id = 1 AND write_token = ${writeToken})
      `,
    ]);
    if (!rows.length) return reply(res, 409, { error: 'The database changed on another device.' });
    return reply(res, 200, {
      revision: Number(rows[0].revision),
      updatedAt: rows[0].updated_at,
    });
  } catch (error) {
    console.error('InvestTrack portfolio API error:', error);
    return reply(res, 500, { error: 'Could not access the Neon database. Check the Vercel function logs.' });
  }
}
