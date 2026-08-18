import { getAppointments } from '../lib/store.js';
import { requireAuth } from '../lib/auth.js';
import { isPersistent } from '../lib/store.js';

export default async function handler(req, res) {
  if (!(await requireAuth(req, res))) return;
  const all = await getAppointments();
  const active = all.filter(a => a.status !== 'canceled');
  const today = new Date().toISOString().slice(0, 10);
  res.json({
    total: active.length,
    today: active.filter(a => a.date === today).length,
    canceled: all.length - active.length,
    persistent: isPersistent(),
  });
}
