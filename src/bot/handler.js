// Conversational booking bot — every message ≤ 10 words, chunked when longer.
import crypto from 'crypto';
import { getAppointments, saveAppointments, getSettings } from '../utils/store.js';
import { generateSlots, isSlotAvailable } from '../booking/slots.js';
import { sendMessage } from './whatsapp.js';

const MAX_WORDS = 10;
const CHUNK_DELAY_MS = 450;

const sessions = new Map();
const SESSION_TTL_MS = 15 * 60 * 1000;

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
function resetSession(jid) { sessions.delete(jid); }

function phoneFromJid(jid) {
  const num = jid.split('@')[0];
  return num.startsWith('972') ? '0' + num.slice(3) : num;
}

// ─── Word-count enforcement ──────────────────────────────────────────────────
function wordCount(text) {
  return String(text).trim().split(/\s+/).filter(Boolean).length;
}

// Split text into ≤MAX_WORDS chunks along natural line breaks.
function splitToChunks(text, maxWords = MAX_WORDS) {
  const chunks = [];
  const lines = String(text).split('\n');
  let buffer = '';
  const bufferWords = () => wordCount(buffer);

  for (const raw of lines) {
    const line = raw.trimEnd();
    const cand = buffer ? `${buffer}\n${line}` : line;
    if (wordCount(cand) <= maxWords) {
      buffer = cand;
    } else {
      if (buffer) { chunks.push(buffer); buffer = ''; }
      // If a single line is itself too long, hard-wrap on words.
      if (wordCount(line) > maxWords) {
        const words = line.split(/\s+/).filter(Boolean);
        let sub = [];
        for (const w of words) {
          if (sub.length + 1 > maxWords) { chunks.push(sub.join(' ')); sub = []; }
          sub.push(w);
        }
        if (sub.length) buffer = sub.join(' ');
      } else {
        buffer = line;
      }
    }
  }
  if (buffer) chunks.push(buffer);
  return chunks.filter(c => c && c.trim());
}

async function say(from, text) {
  const chunks = splitToChunks(text);
  for (let i = 0; i < chunks.length; i++) {
    try { await sendMessage(from, chunks[i]); }
    catch (err) { console.error('send fail:', err.message); return; }
    if (i < chunks.length - 1) {
      await new Promise(r => setTimeout(r, CHUNK_DELAY_MS));
    }
  }
}

// Convenience: send an array of pre-crafted short messages.
async function sayMany(from, messages) {
  for (let i = 0; i < messages.length; i++) {
    try { await sendMessage(from, messages[i]); }
    catch (err) { console.error('send fail:', err.message); return; }
    if (i < messages.length - 1) {
      await new Promise(r => setTimeout(r, CHUNK_DELAY_MS));
    }
  }
}

// ─── Date/time helpers ───────────────────────────────────────────────────────
const DAY_SHORT = ['א׳','ב׳','ג׳','ד׳','ה׳','ו׳','ש׳'];

function shortDate(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  return `${DAY_SHORT[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`;
}

async function nextWorkingDays(n = 7) {
  const s = await getSettings();
  const list = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let i = 0; i < 14 && list.length < n; i++) {
    const d = new Date(today.getTime() + i * 86400000);
    if (!s.workDays.includes(d.getDay())) continue;
    const dateStr = d.toISOString().slice(0, 10);
    if ((s.closedDates || []).includes(dateStr)) continue;
    let label;
    if (i === 0) label = 'היום';
    else if (i === 1) label = 'מחר';
    else label = shortDate(dateStr);
    list.push({ dateStr, label });
  }
  return list;
}

// ─── Flows ────────────────────────────────────────────────────────────────────
async function showMenu(from) {
  const s = await getSettings();
  await sayMany(from, [
    `היי! ${s.shopName || 'המספרה'} ✂️`,
    'מה תרצה?',
    '1 · קבע תור',
    '2 · התורים שלי',
    '3 · בטל תור',
  ]);
}

async function askDate(from) {
  const days = await nextWorkingDays(6);
  if (!days.length) {
    await say(from, 'אין ימי עבודה קרובים 😕');
    return;
  }
  const listLines = days.map((d, i) => `${i + 1} · ${d.label}`);
  // Send date list in chunks of ~4 lines to stay short
  await sayMany(from, [
    'בחר תאריך 📅',
    listLines.slice(0, 3).join('\n'),
    ...(listLines.length > 3 ? [listLines.slice(3).join('\n')] : []),
  ]);
  updateSession(from, { step: 'awaiting_date', data: { days } });
}

async function askSlot(from, dateStr) {
  const result = await generateSlots(dateStr);
  if (result.closed) {
    await sayMany(from, ['סגור ביום זה 😔', 'שלח "1" לתאריך אחר']);
    return;
  }
  const available = result.slots.filter(s => s.available);
  if (!available.length) {
    await sayMany(from, ['אין תורים פנויים 😔', 'שלח "1" לתאריך אחר']);
    return;
  }
  const label = shortDate(dateStr);
  await say(from, `שעות פנויות · ${label} 🕐`);
  // Send in chunks of 5 slots per message
  const chunkSize = 5;
  for (let i = 0; i < available.length; i += chunkSize) {
    const group = available.slice(i, i + chunkSize);
    const lines = group.map((s, idx) => `${i + idx + 1} · ${s.time}`);
    await say(from, lines.join('\n'));
  }
  await say(from, 'השב במספר');
  updateSession(from, { step: 'awaiting_slot', data: { ...getSession(from).data, dateStr, available } });
}

async function confirmBooking(from, dateStr, time, name) {
  const label = shortDate(dateStr);
  await sayMany(from, [
    '✅ נקבע!',
    `${name} · ${label} · ${time}`,
    'תזכורת שעה לפני 🔔',
  ]);
}

// ─── Main handler ────────────────────────────────────────────────────────────
export async function handleIncoming(from, text, sock) {
  const s = await getSettings();
  const t = text.trim();
  const myPhone = phoneFromJid(from);
  const session = getSession(from);

  // Global menu triggers
  if (/^(תפריט|menu|start|התחל|היי|הי|שלום|hi|hello|\?|תור)$/i.test(t)) {
    resetSession(from);
    if (/^תור$/i.test(t)) return askDate(from);
    return showMenu(from);
  }
  if (/^(חזרה|back)$/i.test(t)) {
    resetSession(from);
    return showMenu(from);
  }

  // Idle: menu numeric shortcuts
  if (session.step === 'idle') {
    if (t === '1') return askDate(from);
    if (t === '2') return showMyAppointments(from, myPhone);
    if (t === '3') return startCancel(from, myPhone);
    return showMenu(from);
  }

  // Awaiting date
  if (session.step === 'awaiting_date') {
    const num = parseInt(t);
    const days = session.data.days || [];
    if (!num || num < 1 || num > days.length) {
      await say(from, `בחר מספר 1-${days.length}`);
      return;
    }
    return askSlot(from, days[num - 1].dateStr);
  }

  // Awaiting slot
  if (session.step === 'awaiting_slot') {
    const num = parseInt(t);
    const available = session.data.available || [];
    if (!num || num < 1 || num > available.length) {
      await say(from, `בחר מספר 1-${available.length}`);
      return;
    }
    const chosenTime = available[num - 1].time;
    const dateStr = session.data.dateStr;
    if (!(await isSlotAvailable(dateStr, chosenTime))) {
      await say(from, 'השעה נתפסה 😕');
      return askSlot(from, dateStr);
    }
    updateSession(from, { step: 'awaiting_name', data: { ...session.data, chosenTime } });
    await say(from, 'מה השם שלך?');
    return;
  }

  // Awaiting name
  if (session.step === 'awaiting_name') {
    const name = t.slice(0, 60);
    if (name.length < 2) {
      await say(from, 'כתוב שם מלא בבקשה');
      return;
    }
    const { dateStr, chosenTime } = session.data;
    if (!(await isSlotAvailable(dateStr, chosenTime))) {
      await say(from, 'השעה נתפסה בזמן שכתבת 😕');
      return askSlot(from, dateStr);
    }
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
    const all = await getAppointments();
    all.push(appt);
    await saveAppointments(all);
    resetSession(from);
    await confirmBooking(from, dateStr, chosenTime, name);
    if (s.barberPhone) {
      try {
        await sayMany(s.barberPhone, [
          '🆕 תור חדש',
          `${name} · ${myPhone}`,
          `${shortDate(dateStr)} · ${chosenTime}`,
        ]);
      } catch {}
    }
    return;
  }

  // Awaiting cancel selection
  if (session.step === 'awaiting_cancel') {
    const num = parseInt(t);
    const mine = session.data.mine || [];
    if (!num || num < 1 || num > mine.length) {
      await say(from, `בחר מספר 1-${mine.length}`);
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
    await sayMany(from, [
      '❌ בוטל',
      `${shortDate(target.date)} · ${target.time}`,
      'שלח "1" לתור חדש',
    ]);
    if (s.barberPhone) {
      try {
        await sayMany(s.barberPhone, [
          '❌ ביטול',
          `${target.name} · ${target.phone}`,
          `${target.date} · ${target.time}`,
        ]);
      } catch {}
    }
    return;
  }

  await say(from, 'לא הבנתי. שלח "תפריט"');
}

async function showMyAppointments(from, myPhone) {
  const all = await getAppointments();
  const today = new Date().toISOString().slice(0, 10);
  const mine = all
    .filter(a => a.phone === myPhone && a.status !== 'canceled' && a.date >= today)
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  if (!mine.length) {
    await sayMany(from, ['אין לך תורים 📭', 'שלח "1" לקבוע']);
    return;
  }
  await say(from, 'התורים שלך 📋');
  for (const a of mine) {
    await say(from, `${shortDate(a.date)} · ${a.time}`);
  }
  await say(from, 'לביטול: שלח "3"');
}

async function startCancel(from, myPhone) {
  const all = await getAppointments();
  const today = new Date().toISOString().slice(0, 10);
  const mine = all
    .filter(a => a.phone === myPhone && a.status !== 'canceled' && a.date >= today)
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  if (!mine.length) {
    await say(from, 'אין לך תור לבטל 📭');
    return;
  }
  if (mine.length === 1) {
    const target = mine[0];
    const all2 = await getAppointments();
    const idx = all2.findIndex(a => a.id === target.id);
    if (idx >= 0) {
      all2[idx].status = 'canceled';
      all2[idx].canceledAt = new Date().toISOString();
      await saveAppointments(all2);
    }
    await sayMany(from, [
      '❌ בוטל',
      `${shortDate(target.date)} · ${target.time}`,
      'שלח "1" לתור חדש',
    ]);
    const s = await getSettings();
    if (s.barberPhone) {
      try {
        await sayMany(s.barberPhone, [
          '❌ ביטול',
          `${target.name} · ${target.phone}`,
          `${target.date} · ${target.time}`,
        ]);
      } catch {}
    }
    return;
  }
  await say(from, 'איזה לבטל?');
  for (let i = 0; i < mine.length; i++) {
    await say(from, `${i + 1} · ${shortDate(mine[i].date)} ${mine[i].time}`);
  }
  updateSession(from, { step: 'awaiting_cancel', data: { mine } });
}
