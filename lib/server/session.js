import { createHmac, createHash, timingSafeEqual } from 'node:crypto';

const SESSION_DAYS = 30;

function config() {
  const { APP_PASSWORD, SESSION_SECRET, APP_ORIGIN } = process.env;
  if (!APP_PASSWORD || APP_PASSWORD.length < 24) {
    throw new Error('APP_PASSWORD must contain at least 24 characters.');
  }
  if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
    throw new Error('SESSION_SECRET must contain at least 32 characters.');
  }
  const allowedOrigins = (APP_ORIGIN || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  if (!allowedOrigins.length) throw new Error('APP_ORIGIN must be configured.');
  for (const value of allowedOrigins) {
    try {
      const origin = new URL(value);
      const secureOrigin = origin.protocol === 'https:' ||
        (process.env.NODE_ENV === 'development' && origin.protocol === 'http:');
      if (origin.origin !== value || !secureOrigin) throw new Error();
    } catch {
      throw new Error('APP_ORIGIN must contain secure origins without paths or trailing slashes.');
    }
  }
  return { APP_PASSWORD, SESSION_SECRET };
}

function safeEqual(left, right) {
  const a = createHash('sha256').update(String(left)).digest();
  const b = createHash('sha256').update(String(right)).digest();
  return timingSafeEqual(a, b) && String(left).length === String(right).length;
}

function sign(payload, secret) {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

export function passwordMatches(password) {
  const { APP_PASSWORD } = config();
  return typeof password === 'string' && safeEqual(password, APP_PASSWORD);
}

export function createSessionToken() {
  const { SESSION_SECRET } = config();
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const payload = Buffer.from(JSON.stringify({ sub: 'owner', exp: expiresAt })).toString('base64url');
  return `${payload}.${sign(payload, SESSION_SECRET)}`;
}

export function isAuthenticated(req) {
  const { SESSION_SECRET } = config();
  const authorization = req.headers.authorization || '';
  if (!authorization.startsWith('Bearer ')) return false;
  const token = authorization.slice(7);
  const separator = token.lastIndexOf('.');
  if (separator <= 0) return false;
  const payload = token.slice(0, separator);
  const supplied = Buffer.from(token.slice(separator + 1));
  const expected = Buffer.from(sign(payload, SESSION_SECRET));
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return false;
  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return session.sub === 'owner' && Number.isInteger(session.exp) && session.exp > Date.now() / 1000;
  } catch {
    return false;
  }
}

export function hasAuthConfig() {
  return !!process.env.APP_PASSWORD && !!process.env.SESSION_SECRET && !!process.env.APP_ORIGIN;
}
