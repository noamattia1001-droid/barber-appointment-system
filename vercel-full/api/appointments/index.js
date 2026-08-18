import { getAppointments } from '../../lib/store.js';
import { requireAuth } from '../../lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!(await requireAuth(req, res))) return;
  const all = await getAppointments();
  res.json(all.sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)));
}
