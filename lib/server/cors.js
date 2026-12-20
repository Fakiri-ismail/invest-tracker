const METHODS = 'GET, POST, PUT, OPTIONS';

export function setCorsHeaders(req, res) {
  const origin = req.headers.origin;
  const allowedOrigins = (process.env.APP_ORIGIN || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  let allowed = !!origin && allowedOrigins.includes(origin);

  if (!allowed && process.env.NODE_ENV === 'development' && origin && req.headers.host) {
    try {
      allowed = new URL(origin).host === req.headers.host;
    } catch {
      allowed = false;
    }
  }

  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', METHODS);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Max-Age', '86400');
    res.setHeader('Vary', 'Origin');
  }

  return allowed;
}

export function handlePreflight(req, res, allowed) {
  if (req.method !== 'OPTIONS') return false;
  res.setHeader('Allow', METHODS);
  res.status(allowed ? 204 : 403).end();
  return true;
}
