import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import path from 'path';
import { fileURLToPath } from 'url';
import { randomBytes } from 'crypto';
import { networkInterfaces } from 'os';
import ExcelJS from 'exceljs';

import { getAppointments, saveAppointments, getSettings, saveSettings } from './utils/store.js';
import { generateSlots, isSlotAvailable } from './booking/slots.js';
import { initWhatsApp, getConnectionStatus, disconnectAndReset, getLastQR, getLastStatus, sendMessage, setMessageHandler } from './bot/whatsapp.js';
import { handleIncoming } from './bot/handler.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: '*' } });

const SESSION_TOKEN = randomBytes(32).toString('hex');
const PORT = process.env.PORT || 3100;

function getLocalIP() {
  const nets = networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return 'localhost';
}
const LOCAL_IP = getLocalIP();

app.use(cors());
app.use(express.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, '../public')));

// ─── Auth ────────────────────────────────────────────────────────────────────
async function requireAuth(req, res, next) {
  if (req.cookies?.admin_auth === SESSION_TOKEN) return next();
  res.redirect('/login.html');
}
function requireAuthAPI(req, res, next) {
  if (req.cookies?.admin_auth === SESSION_TOKEN) return next();
  res.status(401).json({ error: 'Unauthorized' });
}

app.post('/api/auth/login', async (req, res) => {
  const s = await getSettings();
  if (String(req.body.password) === String(s.adminPassword || '1001')) {
    res.cookie('admin_auth', SESSION_TOKEN, { httpOnly: true, maxAge: 7*24*60*60*1000, sameSite: 'lax' });
    res.json({ success: true });
  } else {
    res.status(401).json({ error: 'סיסמה שגויה ❌' });
  }
});
app.post('/api/auth/logout', (req, res) => {
  res.clearCookie('admin_auth');
  res.json({ success: true });
});

// ─── Pages ───────────────────────────────────────────────────────────────────
// Root redirects to admin (customer booking now happens via WhatsApp bot, not website)
app.get('/', (req, res) => res.redirect('/admin'));
app.get('/admin', requireAuth, (req, res) => res.sendFile(path.join(__dirname, '../public/admin.html')));

// ─── Public Booking APIs ─────────────────────────────────────────────────────
app.get('/api/settings/public', async (req, res) => {
  const s = await getSettings();
  res.json({
    shopName: s.shopName,
    barberName: s.barberName,
    openHour: s.openHour,
    closeHour: s.closeHour,
    slotMinutes: s.slotMinutes,
    workDays: s.workDays,
  });
});

app.get('/api/slots/:date', async (req, res) => {
  try {
    const result = await generateSlots(req.params.date);
    res.json(result);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/book', async (req, res) => {
  try {
    const { name, phone, date, time, service } = req.body;
    if (!name || !phone || !date || !time) {
      return res.status(400).json({ error: 'שם, טלפון, תאריך ושעה חובה' });
    }
    // Validate phone (IL)
    const cleanPhone = String(phone).replace(/[^0-9]/g, '');
    if (!/^0?5\d{8}$|^0[2-9]\d{7,8}$/.test(cleanPhone)) {
      return res.status(400).json({ error: 'מספר טלפון לא תקין' });
    }

    if (!(await isSlotAvailable(date, time))) {
      return res.status(409).json({ error: 'תור זה כבר תפוס — בחר שעה אחרת' });
    }

    const appt = {
      id: randomBytes(6).toString('hex'),
      name: String(name).trim().slice(0, 60),
      phone: cleanPhone,
      date, time,
      service: (service || 'תספורת').slice(0, 40),
      status: 'confirmed',
      createdAt: new Date().toISOString(),
    };
    const all = await getAppointments();
    all.push(appt);
    await saveAppointments(all);

    io.emit('appointment_new', appt);

    // Fire-and-forget WhatsApp confirmations
    (async () => {
      const s = await getSettings();
      const line1 = `✅ תור אושר!\n\n📅 ${appt.date}\n🕐 ${appt.time}\n💇 ${appt.service}\n\n${s.shopName}`;
      try { await sendMessage(cleanPhone, line1); }
      catch (e) { console.warn('confirm customer failed:', e.message); }
      if (s.barberPhone) {
        try { await sendMessage(s.barberPhone,
          `🆕 תור חדש\n👤 ${appt.name}\n📱 ${appt.phone}\n📅 ${appt.date} ${appt.time}\n💇 ${appt.service}`); }
        catch {}
      }
    })();

    res.json({ success: true, appointment: appt });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

// ─── Admin APIs ──────────────────────────────────────────────────────────────
app.get('/api/appointments', requireAuthAPI, async (req, res) => {
  const all = await getAppointments();
  res.json(all.sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)));
});

app.delete('/api/appointments/:id', requireAuthAPI, async (req, res) => {
  const all = await getAppointments();
  const idx = all.findIndex(a => a.id === req.params.id);
  if (idx < 0) return res.status(404).json({ error: 'לא נמצא' });
  all[idx].status = 'canceled';
  all[idx].canceledAt = new Date().toISOString();
  await saveAppointments(all);
  io.emit('appointment_update');
  // Try notifying customer
  (async () => {
    try { await sendMessage(all[idx].phone, `❌ בוטל\nהתור שלך ל-${all[idx].date} בשעה ${all[idx].time} בוטל על ידי המספרה.`); } catch {}
  })();
  res.json({ success: true });
});

app.get('/api/settings', requireAuthAPI, async (req, res) => res.json(await getSettings()));

app.put('/api/settings', requireAuthAPI, async (req, res) => {
  const current = await getSettings();
  const merged = { ...current, ...req.body };
  await saveSettings(merged);
  res.json({ success: true, settings: merged });
});

app.post('/api/whatsapp/reset', requireAuthAPI, async (req, res) => {
  await disconnectAndReset();
  res.json({ success: true });
});

app.get('/api/stats', requireAuthAPI, async (req, res) => {
  const all = await getAppointments();
  const active = all.filter(a => a.status !== 'canceled');
  const today = new Date().toISOString().slice(0, 10);
  res.json({
    total: active.length,
    today: active.filter(a => a.date === today).length,
    canceled: all.length - active.length,
    ...getConnectionStatus(),
  });
});

// ─── Excel Export ────────────────────────────────────────────────────────────
app.get('/api/export/excel', requireAuthAPI, async (req, res) => {
  const all = await getAppointments();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('תורים', { views: [{ rightToLeft: true }] });
  ws.columns = [
    { header: 'תאריך', key: 'date', width: 14 },
    { header: 'שעה', key: 'time', width: 10 },
    { header: 'שם', key: 'name', width: 22 },
    { header: 'טלפון', key: 'phone', width: 16 },
    { header: 'שירות', key: 'service', width: 18 },
    { header: 'סטטוס', key: 'status', width: 14 },
    { header: 'נוצר', key: 'createdAt', width: 22 },
  ];
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1a1a2e' } };
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  all.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  for (const a of all) {
    ws.addRow({
      date: a.date,
      time: a.time,
      name: a.name,
      phone: a.phone,
      service: a.service,
      status: a.status === 'canceled' ? 'בוטל' : 'מאושר',
      createdAt: new Date(a.createdAt).toLocaleString('he-IL'),
    });
  }
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="appointments_${Date.now()}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

// ─── Network info ────────────────────────────────────────────────────────────
app.get('/api/network', async (req, res) => {
  res.json({ localIP: LOCAL_IP, port: PORT, url: `http://${LOCAL_IP}:${PORT}` });
});

app.get('/api/health', (req, res) => res.json({ status: 'ok', ts: Date.now() }));

// ─── Reminders — check every 5 min for appointments in ~1hr window ──────────
async function checkReminders() {
  try {
    const all = await getAppointments();
    const now = new Date();
    for (const a of all) {
      if (a.status !== 'confirmed' || a.reminderSent) continue;
      const [h, m] = a.time.split(':').map(Number);
      const dt = new Date(a.date + `T${a.time}:00`);
      const diffMin = (dt - now) / 60000;
      if (diffMin > 55 && diffMin < 65) {
        try {
          await sendMessage(a.phone, `🔔 תזכורת\nהתור שלך היום בשעה ${a.time} 💇\n(לביטול: השב "בטל תור")`);
          a.reminderSent = true;
        } catch (e) { console.warn('reminder failed:', e.message); }
      }
    }
    await saveAppointments(all);
  } catch (err) { console.error('reminder loop error:', err.message); }
}
setInterval(checkReminders, 5 * 60 * 1000);

// ─── Socket.io ───────────────────────────────────────────────────────────────
io.on('connection', socket => {
  const status = getLastStatus();
  if (status) socket.emit('whatsapp_status', status);
  const qr = getLastQR();
  if (qr) socket.emit('whatsapp_qr', qr);
});

// ─── Bootstrap ───────────────────────────────────────────────────────────────
setMessageHandler(handleIncoming);

httpServer.listen(PORT, '0.0.0.0', async () => {
  console.log('\n╔══════════════════════════════════════════════╗');
  console.log('║      💇  BARBER APPOINTMENT SYSTEM  💇       ║');
  console.log('╠══════════════════════════════════════════════╣');
  console.log(`║  לקוחות: http://localhost:${PORT}              ║`);
  console.log(`║  טלפון:  http://${LOCAL_IP}:${PORT}     ║`);
  console.log(`║  Admin:  http://localhost:${PORT}/admin        ║`);
  console.log('╚══════════════════════════════════════════════╝\n');
  await initWhatsApp(io);
});
