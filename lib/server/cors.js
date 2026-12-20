const METHODS = 'GET, POST, PUT, OPTIONS';

export function setCorsHeaders(req, res) {
  const origin = req.headers.origin;
  let requestOrigin = origin;
  if (!requestOrigin && req.headers.referer && req.headers.host) {
    try {
      const referer = new URL(req.headers.referer);
      if (referer.host === req.headers.host) requestOrigin = referer.origin;
    } catch {
      requestOrigin = '';
    }
  }
  const allowedOrigins = (process.env.APP_ORIGIN || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  let allowed = !!requestOrigin && allowedOrigins.includes(requestOrigin);

  if (!allowed && process.env.NODE_ENV === 'development' && requestOrigin && req.headers.host) {
    try {
      allowed = new URL(requestOrigin).host === req.headers.host;
    } catch {
      allowed = false;
    }
  }

  if (allowed && origin) {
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
