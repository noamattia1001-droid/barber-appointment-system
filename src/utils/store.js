import { readFile, writeFile, mkdir } from 'fs/promises';
import path from 'path';

const DATA_DIR = path.join(process.cwd(), 'data');
const APPTS = path.join(DATA_DIR, 'appointments.json');
const SETTINGS = path.join(DATA_DIR, 'settings.json');

// Cloud sync: when set, appointments + settings are read from / written to the
// Vercel deployment (which persists to GitHub). Local files become a fallback.
const CLOUD_API = process.env.CLOUD_API_URL || 'https://barber-cloud-five.vercel.app';
const CLOUD_ENABLED = !!CLOUD_API;

// Cache to avoid hitting cloud on every single call — refreshed every 5s.
const cache = { appts: null, settings: null, apptsAt: 0, settAt: 0 };
const CACHE_TTL = 5000;

await mkdir(DATA_DIR, { recursive: true });

async function readJSON(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch { return fallback; }
}
async function writeJSON(file, data) {
  await writeFile(file, JSON.stringify(data, null, 2), 'utf8');
}

// ─── Cloud helpers ───────────────────────────────────────────────────────────
async function cloudFetch(url, opts = {}) {
  const r = await fetch(CLOUD_API + url, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  if (!r.ok) throw new Error(`cloud ${url} → ${r.status}`);
  return r.json();
}

async function cloudGetAppointments() {
  // Use public /api/slots for reads about a date? No — we need the raw list.
  // Use the customer /api/mine? That needs a phone. We need admin auth.
  // Simplest: fetch raw file from GitHub directly.
  const url = `https://raw.githubusercontent.com/noamattia1001-droid/barber-appointment-system/main/data/cloud/appointments.json?t=${Date.now()}`;
  const r = await fetch(url, { headers: { 'Cache-Control': 'no-cache' } });
  if (!r.ok) throw new Error(`raw appts → ${r.status}`);
  return r.json();
}

async function cloudGetSettings() {
  const url = `https://raw.githubusercontent.com/noamattia1001-droid/barber-appointment-system/main/data/cloud/settings.json?t=${Date.now()}`;
  const r = await fetch(url, { headers: { 'Cache-Control': 'no-cache' } });
  if (!r.ok) throw new Error(`raw sett → ${r.status}`);
  return r.json();
}

// ─── Public API ──────────────────────────────────────────────────────────────
export async function getAppointments() {
  if (CLOUD_ENABLED && Date.now() - cache.apptsAt < CACHE_TTL && cache.appts) {
    return cache.appts;
  }
  if (CLOUD_ENABLED) {
    try {
      const data = await cloudGetAppointments();
      cache.appts = data;
      cache.apptsAt = Date.now();
      // Mirror to local file as backup
      writeJSON(APPTS, data).catch(() => {});
      return data;
    } catch (err) {
      console.warn('cloud fetch failed, falling back to local:', err.message);
    }
  }
  return readJSON(APPTS, []);
}

// For a booking created via the local bot, POST to cloud so it's committed to
// GitHub. Best-effort: if cloud fails, we still save locally.
export async function addAppointmentLocal(appt) {
  const all = await readJSON(APPTS, []);
  all.push(appt);
  await writeJSON(APPTS, all);
  cache.appts = null; // bust cache
  if (CLOUD_ENABLED) {
    try {
      await cloudFetch('/api/book', {
        method: 'POST',
        body: JSON.stringify({
          name: appt.name, phone: appt.phone,
          date: appt.date, time: appt.time,
          service: appt.service,
          source: appt.source || 'whatsapp-bot',
        }),
      });
    } catch (err) {
      console.warn('cloud book sync failed:', err.message);
    }
  }
}

// For updates (cancel), we use the /api/mine endpoint with the customer's phone
// so it doesn't need admin auth. Mirrors locally too.
export async function cancelAppointmentLocal(id, phone) {
  const all = await readJSON(APPTS, []);
  const idx = all.findIndex(a => a.id === id);
  if (idx >= 0) {
    all[idx].status = 'canceled';
    all[idx].canceledAt = new Date().toISOString();
    await writeJSON(APPTS, all);
    cache.appts = null;
  }
  if (CLOUD_ENABLED) {
    try {
      await cloudFetch('/api/mine', {
        method: 'DELETE',
        body: JSON.stringify({ id, phone }),
      });
    } catch (err) {
      console.warn('cloud cancel sync failed:', err.message);
    }
  }
}

// Legacy signature (used by non-bot code paths). Just writes local + busts cache.
export async function saveAppointments(list) {
  await writeJSON(APPTS, list);
  cache.appts = null;
}

export async function getSettings() {
  if (CLOUD_ENABLED && Date.now() - cache.settAt < CACHE_TTL && cache.settings) {
    return cache.settings;
  }
  if (CLOUD_ENABLED) {
    try {
      const data = await cloudGetSettings();
      cache.settings = data;
      cache.settAt = Date.now();
      writeJSON(SETTINGS, data).catch(() => {});
      return data;
    } catch (err) {
      console.warn('cloud settings fetch failed, falling back to local:', err.message);
    }
  }
  return readJSON(SETTINGS, {});
}

export async function saveSettings(s) {
  await writeJSON(SETTINGS, s);
  cache.settings = null;
  // (cloud settings edited via cloud dashboard directly)
}
