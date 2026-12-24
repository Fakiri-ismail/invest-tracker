import { neon } from '@neondatabase/serverless';
import { toRelationalRecords, validatePortfolio } from './portfolio.js';

let tableReady;

function schemaQueries(sql) {
  return [
    sql`
      CREATE TABLE IF NOT EXISTS asset_types (
        id text PRIMARY KEY CHECK (length(trim(id)) > 0)
      )
    `,
    sql`
      CREATE TABLE IF NOT EXISTS assets (
        id text PRIMARY KEY CHECK (length(trim(id)) > 0),
        asset_type_id text NOT NULL REFERENCES asset_types(id) ON DELETE RESTRICT,
        name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
        is_active boolean NOT NULL DEFAULT true
      )
    `,
    sql`ALTER TABLE assets ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true`,
    sql`
      CREATE TABLE IF NOT EXISTS transactions (
        id text PRIMARY KEY CHECK (length(trim(id)) > 0),
        asset_id text NOT NULL REFERENCES assets(id) ON DELETE RESTRICT,
        transaction_type text NOT NULL CHECK (transaction_type IN ('buy', 'sell')),
        amount numeric NOT NULL CHECK (amount >= 0),
        fees numeric NOT NULL DEFAULT 0 CHECK (fees >= 0),
        transaction_date date NOT NULL
      )
    `,
    sql`
      CREATE TABLE IF NOT EXISTS cash_operations (
        id text PRIMARY KEY CHECK (length(trim(id)) > 0),
        operation_type text NOT NULL CHECK (operation_type IN ('deposit', 'withdraw')),
        amount numeric NOT NULL CHECK (amount > 0),
        operation_date date NOT NULL
      )
    `,
    sql`
      CREATE TABLE IF NOT EXISTS wallet_valuations (
        id text PRIMARY KEY CHECK (length(trim(id)) > 0),
        valuation_date date NOT NULL,
        sort_order integer NOT NULL CHECK (sort_order >= 0)
      )
    `,
    sql`
      CREATE TABLE IF NOT EXISTS wallet_valuation_values (
        valuation_id text NOT NULL REFERENCES wallet_valuations(id) ON DELETE CASCADE,
        asset_type_id text NOT NULL REFERENCES asset_types(id) ON DELETE RESTRICT,
        value_eur numeric NOT NULL CHECK (value_eur >= 0),
        PRIMARY KEY (valuation_id, asset_type_id)
      )
    `,
    sql`
      CREATE TABLE IF NOT EXISTS portfolio_state (
        id smallint PRIMARY KEY CHECK (id = 1),
        revision bigint NOT NULL CHECK (revision >= 0),
        updated_at timestamptz NOT NULL DEFAULT now(),
        write_token text NOT NULL DEFAULT '',
        legacy_migrated boolean NOT NULL DEFAULT false
      )
    `,
    sql`CREATE INDEX IF NOT EXISTS transactions_date_idx ON transactions (transaction_date)`,
    sql`CREATE INDEX IF NOT EXISTS transactions_asset_idx ON transactions (asset_id)`,
    sql`CREATE INDEX IF NOT EXISTS cash_operations_date_idx ON cash_operations (operation_date)`,
    sql`CREATE INDEX IF NOT EXISTS wallet_valuations_date_idx ON wallet_valuations (valuation_date)`,
    sql`
      INSERT INTO portfolio_state (id, revision, legacy_migrated)
      VALUES (1, 0, false)
      ON CONFLICT (id) DO NOTHING
    `,
  ];
}

function migrationQueries(sql, records, revision, updatedAt) {
  return [
    sql`SELECT id FROM portfolio_state WHERE id = 1 FOR UPDATE`,
    sql`
      UPDATE portfolio_state
      SET revision = ${revision}, updated_at = ${updatedAt}
      WHERE id = 1 AND legacy_migrated = false
    `,
    sql`
      INSERT INTO asset_types (id)
      SELECT record.id
      FROM jsonb_to_recordset(${JSON.stringify(records.assetTypes)}::jsonb) AS record(id text)
      WHERE EXISTS (
        SELECT 1 FROM portfolio_state
        WHERE id = 1 AND legacy_migrated = false
      )
    `,
    sql`
      INSERT INTO assets (id, asset_type_id, name)
      SELECT record.id, record.asset_type_id, record.name
      FROM jsonb_to_recordset(${JSON.stringify(records.assets)}::jsonb) AS record(
        id text, asset_type_id text, name text
      )
      WHERE EXISTS (
        SELECT 1 FROM portfolio_state
        WHERE id = 1 AND legacy_migrated = false
      )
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
      WHERE EXISTS (
        SELECT 1 FROM portfolio_state
        WHERE id = 1 AND legacy_migrated = false
      )
    `,
    sql`
      INSERT INTO cash_operations (
        id, operation_type, amount, operation_date
      )
      SELECT record.id, record.operation_type, record.amount, record.operation_date
      FROM jsonb_to_recordset(${JSON.stringify(records.cashOperations)}::jsonb) AS record(
        id text, operation_type text, amount numeric, operation_date date
      )
      WHERE EXISTS (
        SELECT 1 FROM portfolio_state
        WHERE id = 1 AND legacy_migrated = false
      )
    `,
    sql`
      INSERT INTO wallet_valuations (id, valuation_date, sort_order)
      SELECT record.id, record.valuation_date, record.sort_order
      FROM jsonb_to_recordset(${JSON.stringify(records.valuations)}::jsonb) AS record(
        id text, valuation_date date, sort_order integer
      )
      WHERE EXISTS (
        SELECT 1 FROM portfolio_state
        WHERE id = 1 AND legacy_migrated = false
      )
    `,
    sql`
      INSERT INTO wallet_valuation_values (valuation_id, asset_type_id, value_eur)
      SELECT record.valuation_id, record.asset_type_id, record.value_eur
      FROM jsonb_to_recordset(${JSON.stringify(records.valuationValues)}::jsonb) AS record(
        valuation_id text, asset_type_id text, value_eur numeric
      )
      WHERE EXISTS (
        SELECT 1 FROM portfolio_state
        WHERE id = 1 AND legacy_migrated = false
      )
    `,
    sql`
      UPDATE portfolio_state SET legacy_migrated = true
      WHERE id = 1 AND legacy_migrated = false
    `,
  ];
}

async function migrateLegacyPortfolio(sql) {
  await sql`
    INSERT INTO portfolio_state (id, revision, legacy_migrated)
    VALUES (1, 0, false)
    ON CONFLICT (id) DO NOTHING
  `;
  const stateRows = await sql`
    SELECT legacy_migrated FROM portfolio_state WHERE id = 1
  `;
  if (!stateRows.length) throw new Error('InvestTrack database state is missing.');
  if (stateRows[0].legacy_migrated) return;

  const tableRows = await sql`
    SELECT to_regclass('public.my_portfolio') AS legacy_table
  `;
  if (!tableRows[0].legacy_table) {
    await sql`
      UPDATE portfolio_state SET legacy_migrated = true
      WHERE id = 1 AND legacy_migrated = false
    `;
    return;
  }

  const legacyRows = await sql`
    SELECT payload, revision, updated_at
    FROM public.my_portfolio
    WHERE id = 1
  `;
  if (!legacyRows.length) {
    await sql`
      UPDATE portfolio_state SET legacy_migrated = true
      WHERE id = 1 AND legacy_migrated = false
    `;
    return;
  }

  const legacy = legacyRows[0];
  const revision = Number(legacy.revision);
  if (!Number.isSafeInteger(revision) || revision < 0) {
    throw new Error('Legacy portfolio contains an invalid database revision.');
  }
  const records = toRelationalRecords(validatePortfolio(legacy.payload));
  await sql.transaction(migrationQueries(sql, records, revision, legacy.updated_at));
}

async function initializeDatabase(sql) {
  await sql.transaction(schemaQueries(sql));
  await migrateLegacyPortfolio(sql);
}

export async function database() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured.');
  const sql = neon(process.env.DATABASE_URL);
  tableReady ??= initializeDatabase(sql).catch((error) => {
    tableReady = null;
    throw error;
  });
  await tableReady;
  return sql;
}
