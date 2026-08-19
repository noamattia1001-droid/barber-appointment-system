import crypto from 'crypto';
import { addAppointment, getSettings } from '../lib/store.js';
import { isSlotAvailable } from '../lib/slots.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const { name, phone, date, time, service, source } = req.body || {};
    if (!name || !phone || !date || !time) {
      return res.status(400).json({ error: 'שם, טלפון, תאריך ושעה חובה' });
    }
    const cleanPhone = String(phone).replace(/[^0-9]/g, '');
    if (!/^0?5\d{8}$|^0[2-9]\d{7,8}$/.test(cleanPhone)) {
      return res.status(400).json({ error: 'מספר טלפון לא תקין' });
    }
    if (!(await isSlotAvailable(date, time))) {
      return res.status(409).json({ error: 'תור זה כבר תפוס — בחר שעה אחרת' });
    }

    const appt = {
      id: crypto.randomBytes(6).toString('hex'),
      name: String(name).trim().slice(0, 60),
      phone: cleanPhone,
      date, time,
      service: (service || 'תספורת').slice(0, 40),
      status: 'confirmed',
      createdAt: new Date().toISOString(),
      source: source || 'web',
    };
    await addAppointment(appt);

    res.json({ success: true, appointment: appt });
  } catch (err) {
    console.error('book error:', err.message);
    res.status(500).json({ error: err.message });
  }
}
