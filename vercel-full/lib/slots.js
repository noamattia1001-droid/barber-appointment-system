import { getSettings, getAppointments } from './store.js';

export async function generateSlots(dateStr) {
  const s = await getSettings();
  const date = new Date(dateStr + 'T00:00:00');
  const dow = date.getDay();
  if (!s.workDays.includes(dow)) return { slots: [], closed: true, reason: 'סגור ביום זה' };
  if ((s.closedDates || []).includes(dateStr)) return { slots: [], closed: true, reason: 'סגור' };

  const slots = [];
  const start = s.openHour * 60;
  const end = s.closeHour * 60;
  for (let m = start; m < end; m += s.slotMinutes) {
    const hh = String(Math.floor(m / 60)).padStart(2, '0');
    const mm = String(m % 60).padStart(2, '0');
    slots.push(`${hh}:${mm}`);
  }

  const appts = await getAppointments();
  const taken = new Set(appts.filter(a => a.date === dateStr && a.status !== 'canceled').map(a => a.time));

  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const nowMin = now.getHours() * 60 + now.getMinutes();

  return {
    closed: false,
    slots: slots.map(t => {
      const [h, mn] = t.split(':').map(Number);
      const isPast = dateStr === todayStr && (h * 60 + mn) <= nowMin;
      return { time: t, available: !taken.has(t) && !isPast };
    }),
  };
}

export async function isSlotAvailable(dateStr, time) {
  const r = await generateSlots(dateStr);
  if (r.closed) return false;
  return !!r.slots.find(s => s.time === time)?.available;
}
