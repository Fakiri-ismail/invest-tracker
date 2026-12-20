import { database } from '../lib/server/database.js';
import { isAuthenticated } from '../lib/server/session.js';
import { validatePortfolio } from '../lib/server/portfolio.js';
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
      const rows = await sql`
        SELECT payload, revision, updated_at
        FROM investtrack_portfolio
        WHERE id = 1
      `;
      if (!rows.length) return reply(res, 200, { portfolio: null });
      return reply(res, 200, {
        portfolio: rows[0].payload,
        revision: Number(rows[0].revision),
        updatedAt: rows[0].updated_at,
      });
    }

    let portfolio;
    try {
      portfolio = validatePortfolio(req.body?.portfolio);
    } catch (error) {
      return reply(res, 400, { error: error.message });
    }
    const expectedRevision = req.body?.expectedRevision;
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
      return reply(res, 400, { error: 'Invalid database revision.' });
    }
    const rows = await sql`
      INSERT INTO investtrack_portfolio (id, payload, revision, updated_at)
      VALUES (1, ${JSON.stringify(portfolio)}::jsonb, 1, now())
      ON CONFLICT (id) DO UPDATE
      SET payload = EXCLUDED.payload,
          revision = investtrack_portfolio.revision + 1,
          updated_at = now()
      WHERE investtrack_portfolio.revision = ${expectedRevision}
      RETURNING revision, updated_at
    `;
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
