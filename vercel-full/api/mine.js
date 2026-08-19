// Customer self-service: get / cancel their own appointments by phone verification.
import { getAppointments, updateAppointmentStatus } from '../lib/store.js';

export default async function handler(req, res) {
  try {
    if (req.method === 'POST') {
      const { phone } = req.body || {};
      const cleanPhone = String(phone || '').replace(/[^0-9]/g, '');
      if (!cleanPhone) return res.status(400).json({ error: 'phone required' });
      const all = await getAppointments();
      const today = new Date().toISOString().slice(0, 10);
      const mine = all
        .filter(a => a.phone === cleanPhone && a.status !== 'canceled' && a.date >= today)
        .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
      return res.json({ appointments: mine });
    }
    if (req.method === 'DELETE') {
      const { id, phone } = req.body || {};
      const cleanPhone = String(phone || '').replace(/[^0-9]/g, '');
      if (!id || !cleanPhone) return res.status(400).json({ error: 'id and phone required' });
      const all = await getAppointments();
      const appt = all.find(a => a.id === id);
      if (!appt) return res.status(404).json({ error: 'not found' });
      if (appt.phone !== cleanPhone) return res.status(403).json({ error: 'phone does not match' });
      await updateAppointmentStatus(id, { status: 'canceled', canceledAt: new Date().toISOString() },
        `❌ ביטול: ${appt.name} · ${appt.date} ${appt.time}`);
      return res.json({ success: true });
    }
    res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error('mine error:', err.message);
    res.status(500).json({ error: err.message });
  }
}
