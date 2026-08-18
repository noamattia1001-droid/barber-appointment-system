import { getSettings, getAppointments } from '../utils/store.js';

// Return array of "HH:MM" strings for a given date (YYYY-MM-DD)
export async function generateSlots(dateStr) {
  const s = await getSettings();
  const date = new Date(dateStr + 'T00:00:00');
  const dayOfWeek = date.getDay(); // 0=Sun ... 6=Sat

  if (!s.workDays.includes(dayOfWeek)) return { slots: [], closed: true, reason: 'סגור ביום זה' };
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
  const takenTimes = new Set(
    appts.filter(a => a.date === dateStr && a.status !== 'canceled').map(a => a.time)
  );

  // Filter out past slots if today
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const nowMin = now.getHours() * 60 + now.getMinutes();

  const availability = slots.map(t => {
    const [h, mn] = t.split(':').map(Number);
    const isPast = dateStr === todayStr && (h * 60 + mn) <= nowMin;
    return { time: t, available: !takenTimes.has(t) && !isPast };
  });

  return { slots: availability, closed: false };
}

export async function isSlotAvailable(dateStr, time) {
  const { slots, closed } = await generateSlots(dateStr);
  if (closed) return false;
  const slot = slots.find(s => s.time === time);
  return !!slot?.available;
}
