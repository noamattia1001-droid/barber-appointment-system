// Simple WhatsApp incoming handler — customer can ask "מה התורים שלי", "בטל תור"
import { getAppointments, saveAppointments, getSettings } from '../utils/store.js';
import { sendMessage } from './whatsapp.js';

function phoneFromJid(jid) {
  const num = jid.split('@')[0];
  // Convert 972525551234 -> 0525551234
  if (num.startsWith('972')) return '0' + num.slice(3);
  return num;
}

export async function handleIncoming(from, text, sock) {
  const s = await getSettings();
  const bookingUrl = process.env.PUBLIC_URL || '';
  const myPhone = phoneFromJid(from);
  const t = text.trim();

  // Menu
  if (/^(היי|הי|שלום|hi|hello|תפריט|menu|\?)/i.test(t)) {
    await sendMessage(from,
      `שלום 👋 ברוכ/ה הבא/ה ל${s.shopName || 'מספרה'}\n\n` +
      `📅 לקבוע תור: ${bookingUrl || 'הכנס לאתר שלנו'}\n` +
      `📋 לראות את התורים שלך שלח: "התורים שלי"\n` +
      `❌ לבטל תור שלח: "בטל תור"`);
    return;
  }

  if (/(התורים שלי|תור שלי|מה יש לי)/i.test(t)) {
    const all = await getAppointments();
    const mine = all.filter(a => a.phone === myPhone && a.status !== 'canceled');
    if (!mine.length) {
      await sendMessage(from, 'אין לך תורים פעילים 📭');
      return;
    }
    const list = mine.map(a => `📅 ${a.date} בשעה ${a.time}`).join('\n');
    await sendMessage(from, `התורים שלך:\n${list}`);
    return;
  }

  if (/(בטל|ביטול|cancel)/i.test(t)) {
    const all = await getAppointments();
    const mine = all.filter(a => a.phone === myPhone && a.status !== 'canceled');
    if (!mine.length) {
      await sendMessage(from, 'אין לך תור לבטל 📭');
      return;
    }
    // Cancel next upcoming
    const next = mine.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0];
    next.status = 'canceled';
    next.canceledAt = new Date().toISOString();
    await saveAppointments(all);
    await sendMessage(from, `בוטל ✅\nהתור ל-${next.date} בשעה ${next.time} בוטל.`);
    // Notify barber
    if (s.barberPhone) {
      try { await sendMessage(s.barberPhone, `❌ ביטול תור\n${next.name} (${next.phone})\n${next.date} ${next.time}`); } catch {}
    }
    return;
  }

  // Default
  await sendMessage(from,
    `שלום! 👋\nלקביעת תור: ${bookingUrl || 'ראה באתר'}\n` +
    `כתוב "תפריט" לרשימת פקודות.`);
}
