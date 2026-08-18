// Full conversational booking flow via WhatsApp.
// Customer state stored per JID.

import crypto from 'crypto';
import { getAppointments, saveAppointments, getSettings } from '../utils/store.js';
import { generateSlots, isSlotAvailable } from '../booking/slots.js';
import { sendMessage } from './whatsapp.js';

// In-memory conversation state (per WA JID)
const sessions = new Map();
const SESSION_TTL_MS = 15 * 60 * 1000; // 15 min

function getSession(jid) {
  const s = sessions.get(jid);
  if (!s || Date.now() - s.updatedAt > SESSION_TTL_MS) {
    const fresh = { step: 'idle', data: {}, updatedAt: Date.now() };
    sessions.set(jid, fresh);
    return fresh;
  }
  return s;
}
function updateSession(jid, patch) {
  const s = getSession(jid);
  Object.assign(s, patch, { updatedAt: Date.now() });
  sessions.set(jid, s);
  return s;
}
function resetSession(jid) {
  sessions.delete(jid);
}

function phoneFromJid(jid) {
  const num = jid.split('@')[0];
  if (num.startsWith('972')) return '0' + num.slice(3);
  return num;
}

const DAY_NAMES = ['ראשון','שני','שלישי','רביעי','חמישי','שישי','שבת'];
const MONTH_SHORT = ['ינו','פבר','מרץ','אפר','מאי','יוני','יולי','אוג','ספט','אוק','נוב','דצמ'];

function formatDate(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  return `${DAY_NAMES[d.getDay()]} ${d.getDate()} ${MONTH_SHORT[d.getMonth()]}`;
}

// Return next N working days as { dateStr, label }
async function nextWorkingDays(n = 7) {
  const s = await getSettings();
  const list = [];
  const today = new Date();
  today.setHours(0,0,0,0);
  for (let i = 0; i < 14 && list.length < n; i++) {
    const d = new Date(today.getTime() + i * 24 * 60 * 60 * 1000);
    if (!s.workDays.includes(d.getDay())) continue;
    const dateStr = d.toISOString().slice(0, 10);
    if ((s.closedDates || []).includes(dateStr)) continue;
    list.push({ dateStr, label: i === 0 ? 'היום' : i === 1 ? 'מחר' : formatDate(dateStr) });
  }
  return list;
}

async function menuText() {
  const s = await getSettings();
  return (
    `שלום 👋 ברוכ/ה הבא/ה ל${s.shopName || 'מספרה שלנו'}\n\n` +
    `בחר/י אפשרות (השב/י במספר):\n` +
    `1️⃣ קביעת תור\n` +
    `2️⃣ התורים שלי\n` +
    `3️⃣ ביטול תור\n` +
    `4️⃣ שעות פתיחה`
  );
}

async function sendDateOptions(from) {
  const days = await nextWorkingDays(7);
  if (!days.length) {
    await sendMessage(from, 'לא נמצאו ימי עבודה בשבועיים הקרובים 😕');
    return null;
  }
  const lines = days.map((d, i) => `${i + 1}. ${d.label}`).join('\n');
  await sendMessage(from,
    `📅 מתי נוח לך?\n\n${lines}\n\n(השב/י במספר, או "חזרה" לתפריט)`);
  updateSession(from, { step: 'awaiting_date', data: { days } });
  return days;
}

async function sendSlotOptions(from, dateStr) {
  const result = await generateSlots(dateStr);
  if (result.closed) {
    await sendMessage(from, `${result.reason} 😔\nשלח/י "1" לבחירת תאריך אחר.`);
    return null;
  }
  const available = result.slots.filter(s => s.available);
  if (!available.length) {
    await sendMessage(from, `אין תורים פנויים ב-${formatDate(dateStr)} 😔\nשלח/י "1" לבחירת תאריך אחר.`);
    return null;
  }
  // Group by hour for readability
  const lines = available.map((s, i) => `${i + 1}. ${s.time}`).join('\n');
  await sendMessage(from,
    `🕐 שעות פנויות ב-${formatDate(dateStr)}:\n\n${lines}\n\n(השב/י במספר, או "חזרה")`);
  updateSession(from, { step: 'awaiting_slot', data: { ...getSession(from).data, dateStr, available } });
  return available;
}

export async function handleIncoming(from, text, sock) {
  const s = await getSettings();
  const t = text.trim();
  const tLower = t.toLowerCase();
  const myPhone = phoneFromJid(from);
  const session = getSession(from);

  // Global "back to menu" commands
  if (/^(תפריט|menu|start|התחל|היי|הי|שלום|hi|hello|\?)$/i.test(t)) {
    resetSession(from);
    await sendMessage(from, await menuText());
    return;
  }

  if (/^(חזרה|back|ביטול פעולה)$/i.test(t)) {
    resetSession(from);
    await sendMessage(from, await menuText());
    return;
  }

  // Menu numeric shortcuts (only when idle)
  if (session.step === 'idle') {
    if (t === '1' || /^קביעת? תור$/i.test(t) || /^תור/i.test(t)) {
      await sendDateOptions(from);
      return;
    }
    if (t === '2' || /^(התורים שלי|תור שלי|מה יש לי)/i.test(t)) {
      await showMyAppointments(from, myPhone);
      return;
    }
    if (t === '3' || /^(בטל|ביטול|cancel)/i.test(t)) {
      await startCancelFlow(from, myPhone);
      return;
    }
    if (t === '4' || /^(שעות|פתיחה|hours)/i.test(t)) {
      await sendMessage(from,
        `🕘 שעות פתיחה:\n${s.openHour}:00 - ${s.closeHour}:00\n` +
        `ימים: ${s.workDays.map(d => DAY_NAMES[d]).join(', ')}\n\n` +
        `כתוב/י "1" לקביעת תור`);
      return;
    }
    // Unknown input while idle
    await sendMessage(from, await menuText());
    return;
  }

  // Awaiting date selection
  if (session.step === 'awaiting_date') {
    const num = parseInt(t);
    const days = session.data.days || [];
    if (!num || num < 1 || num > days.length) {
      await sendMessage(from, `אנא בחר/י מספר בין 1 ל-${days.length}, או "חזרה"`);
      return;
    }
    const chosen = days[num - 1];
    await sendSlotOptions(from, chosen.dateStr);
    return;
  }

  // Awaiting slot selection
  if (session.step === 'awaiting_slot') {
    const num = parseInt(t);
    const available = session.data.available || [];
    if (!num || num < 1 || num > available.length) {
      await sendMessage(from, `אנא בחר/י מספר בין 1 ל-${available.length}, או "חזרה"`);
      return;
    }
    const chosenTime = available[num - 1].time;
    const dateStr = session.data.dateStr;
    // Double-check availability (race condition safe)
    if (!(await isSlotAvailable(dateStr, chosenTime))) {
      await sendMessage(from, `אופס, השעה ${chosenTime} כרגע נתפסה. בוא/י ננסה שוב:`);
      await sendSlotOptions(from, dateStr);
      return;
    }
    updateSession(from, { step: 'awaiting_name', data: { ...session.data, chosenTime } });
    await sendMessage(from, `כמעט סיימנו! 🙌\nמה השם המלא שלך?`);
    return;
  }

  // Awaiting name
  if (session.step === 'awaiting_name') {
    const name = t.slice(0, 60);
    if (name.length < 2) {
      await sendMessage(from, `אנא כתוב/י שם מלא (לפחות 2 תווים)`);
      return;
    }
    const { dateStr, chosenTime } = session.data;
    // Book it
    const appt = {
      id: crypto.randomBytes(6).toString('hex'),
      name,
      phone: myPhone,
      date: dateStr,
      time: chosenTime,
      service: 'תספורת',
      status: 'confirmed',
      createdAt: new Date().toISOString(),
      source: 'whatsapp-bot',
    };
    if (!(await isSlotAvailable(dateStr, chosenTime))) {
      await sendMessage(from, `אופס, השעה נתפסה בזמן שכתבת. בוא/י ננסה שוב:`);
      await sendSlotOptions(from, dateStr);
      return;
    }
    const all = await getAppointments();
    all.push(appt);
    await saveAppointments(all);
    resetSession(from);
    await sendMessage(from,
      `✅ התור נקבע!\n\n` +
      `👤 ${name}\n` +
      `📅 ${formatDate(dateStr)}\n` +
      `🕐 ${chosenTime}\n\n` +
      `נשלח לך תזכורת שעה לפני התור 🔔\n` +
      `לביטול: שלח/י "בטל"`);
    // Notify barber
    if (s.barberPhone) {
      try { await sendMessage(s.barberPhone,
        `🆕 תור חדש (דרך הבוט)\n👤 ${name}\n📱 ${myPhone}\n📅 ${dateStr} ${chosenTime}`); } catch {}
    }
    return;
  }

  // Awaiting cancel selection
  if (session.step === 'awaiting_cancel') {
    const num = parseInt(t);
    const mine = session.data.mine || [];
    if (!num || num < 1 || num > mine.length) {
      await sendMessage(from, `אנא בחר/י מספר בין 1 ל-${mine.length}, או "חזרה"`);
      return;
    }
    const target = mine[num - 1];
    const all = await getAppointments();
    const idx = all.findIndex(a => a.id === target.id);
    if (idx >= 0) {
      all[idx].status = 'canceled';
      all[idx].canceledAt = new Date().toISOString();
      await saveAppointments(all);
    }
    resetSession(from);
    await sendMessage(from,
      `❌ בוטל\nהתור ל-${formatDate(target.date)} בשעה ${target.time} בוטל.\n\n` +
      `כתוב/י "1" לקביעת תור חדש`);
    if (s.barberPhone) {
      try { await sendMessage(s.barberPhone,
        `❌ ביטול תור\n${target.name} (${target.phone})\n${target.date} ${target.time}`); } catch {}
    }
    return;
  }

  // Fallback
  await sendMessage(from, `לא הבנתי. שלח/י "תפריט" להתחלה.`);
}

async function showMyAppointments(from, myPhone) {
  const all = await getAppointments();
  const today = new Date().toISOString().slice(0, 10);
  const mine = all
    .filter(a => a.phone === myPhone && a.status !== 'canceled' && a.date >= today)
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  if (!mine.length) {
    await sendMessage(from, `אין לך תורים פעילים 📭\nכתוב/י "1" לקביעת תור`);
    return;
  }
  const list = mine.map(a => `📅 ${formatDate(a.date)} בשעה ${a.time}`).join('\n');
  await sendMessage(from, `התורים שלך:\n${list}\n\nלביטול: שלח/י "3"`);
}

async function startCancelFlow(from, myPhone) {
  const all = await getAppointments();
  const today = new Date().toISOString().slice(0, 10);
  const mine = all
    .filter(a => a.phone === myPhone && a.status !== 'canceled' && a.date >= today)
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  if (!mine.length) {
    await sendMessage(from, `אין לך תור פעיל לביטול 📭`);
    return;
  }
  if (mine.length === 1) {
    const t = mine[0];
    const all2 = await getAppointments();
    const idx = all2.findIndex(a => a.id === t.id);
    if (idx >= 0) {
      all2[idx].status = 'canceled';
      all2[idx].canceledAt = new Date().toISOString();
      await saveAppointments(all2);
    }
    await sendMessage(from,
      `❌ בוטל\nהתור ל-${formatDate(t.date)} בשעה ${t.time} בוטל.\n\n` +
      `כתוב/י "1" לקביעת תור חדש`);
    const s = await getSettings();
    if (s.barberPhone) {
      try { await sendMessage(s.barberPhone,
        `❌ ביטול תור\n${t.name} (${t.phone})\n${t.date} ${t.time}`); } catch {}
    }
    return;
  }
  // Multiple - ask which
  const lines = mine.map((a, i) => `${i + 1}. ${formatDate(a.date)} ${a.time}`).join('\n');
  updateSession(from, { step: 'awaiting_cancel', data: { mine } });
  await sendMessage(from, `איזה תור לבטל?\n\n${lines}\n\n(השב/י במספר, או "חזרה")`);
}
