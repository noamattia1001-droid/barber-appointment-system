import crypto from 'crypto';
import { getSettings } from './store.js';

const SECRET = process.env.AUTH_SECRET || 'barber-secret-change-me-9dK7pQ2fXw';

export function makeToken(payload) {
  const data = Buffer.from(JSON.stringify({ ...payload, ts: Date.now() })).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const [data, sig] = token.split('.');
  if (!data || !sig) return null;
  const expected = crypto.createHmac('sha256', SECRET).update(data).digest('base64url');
  if (sig !== expected) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    if (Date.now() - payload.ts > 7 * 24 * 60 * 60 * 1000) return null;
    return payload;
  } catch { return null; }
}

export function readCookie(req, name) {
  const c = req.headers.cookie || '';
  const m = c.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : null;
}

export async function requireAuth(req, res) {
  const token = readCookie(req, 'admin_auth');
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Unauthorized' });
    return false;
  }
  return true;
}

export async function checkPassword(pw) {
  const s = await getSettings();
  return String(pw) === String(s.adminPassword || '1001');
}
