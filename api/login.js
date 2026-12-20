import { createSessionToken, passwordMatches } from '../lib/server/session.js';
import { handlePreflight, setCorsHeaders } from '../lib/server/cors.js';

export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const allowed = setCorsHeaders(req, res);
  if (handlePreflight(req, res, allowed)) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed.' });
  if (!allowed) return res.status(403).json({ error: 'Request origin is not allowed.' });
  try {
    if (!passwordMatches(req.body?.password)) {
      return res.status(401).json({ error: 'Incorrect password.' });
    }
    return res.status(200).json({ authenticated: true, token: createSessionToken() });
  } catch (error) {
    console.error('InvestTrack login configuration error:', error);
    return res.status(503).json({ error: 'Authentication is not configured on the server.' });
  }
}
