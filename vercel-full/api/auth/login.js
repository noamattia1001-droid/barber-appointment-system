import { checkPassword, makeToken } from '../../lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { password } = req.body || {};
  if (!(await checkPassword(password))) {
    return res.status(401).json({ error: 'סיסמה שגויה ❌' });
  }
  const token = makeToken({ role: 'admin' });
  const maxAge = 7 * 24 * 60 * 60;
  res.setHeader('Set-Cookie',
    `admin_auth=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax; Secure`);
  res.json({ success: true });
}
