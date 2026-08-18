import { getAppointments, saveAppointments } from '../../lib/store.js';
import { requireAuth } from '../../lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'DELETE') return res.status(405).json({ error: 'Method not allowed' });
  if (!(await requireAuth(req, res))) return;
  const { id } = req.query;
  const all = await getAppointments();
  const idx = all.findIndex(a => a.id === id);
  if (idx < 0) return res.status(404).json({ error: 'לא נמצא' });
  all[idx].status = 'canceled';
  all[idx].canceledAt = new Date().toISOString();
  await saveAppointments(all);
  res.json({ success: true });
}
