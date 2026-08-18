import { getSettings, saveSettings } from '../lib/store.js';
import { requireAuth } from '../lib/auth.js';

export default async function handler(req, res) {
  if (req.method === 'GET') {
    const s = await getSettings();
    // Public GET: only expose safe fields
    if (req.query.public === '1') {
      return res.json({
        shopName: s.shopName,
        barberName: s.barberName,
        openHour: s.openHour,
        closeHour: s.closeHour,
        slotMinutes: s.slotMinutes,
        workDays: s.workDays,
      });
    }
    if (!(await requireAuth(req, res))) return;
    return res.json(s);
  }

  if (req.method === 'PUT') {
    if (!(await requireAuth(req, res))) return;
    const current = await getSettings();
    const merged = { ...current, ...req.body };
    await saveSettings(merged);
    return res.json({ success: true, settings: merged });
  }

  res.status(405).json({ error: 'Method not allowed' });
}
