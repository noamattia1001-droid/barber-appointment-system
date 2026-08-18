// Storage layer: uses Vercel KV if configured, otherwise in-memory (demo).
// To enable persistent cloud storage:
//   Vercel Dashboard → project → Storage → Create KV → Connect. Redeploy.

let kv = null;
try {
  if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
    const mod = await import('@vercel/kv');
    kv = mod.kv;
  }
} catch { /* not available */ }

const memory = {
  appointments: [],
  settings: {
    shopName: 'המספרה שלי',
    barberName: 'הספר',
    barberPhone: '',
    openHour: 9,
    closeHour: 17,
    slotMinutes: 30,
    workDays: [0,1,2,3,4],
    closedDates: [],
    adminPassword: '1001',
  },
};

const K_APPTS = 'barber:appointments';
const K_SETT  = 'barber:settings';

export async function getAppointments() {
  if (kv) return (await kv.get(K_APPTS)) || [];
  return memory.appointments;
}
export async function saveAppointments(list) {
  if (kv) return kv.set(K_APPTS, list);
  memory.appointments = list;
}
export async function getSettings() {
  if (kv) {
    const s = await kv.get(K_SETT);
    return s || memory.settings;
  }
  return memory.settings;
}
export async function saveSettings(s) {
  if (kv) return kv.set(K_SETT, s);
  memory.settings = s;
}

export const isPersistent = () => !!kv;
