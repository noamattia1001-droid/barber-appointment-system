// GitHub-backed storage. Uses the repo itself as a JSON database.
// Env vars required for persistence:
//   GITHUB_TOKEN  — PAT with `repo` scope
//   GITHUB_REPO   — owner/repo (default: noamattia1001-droid/barber-appointment-system)
//   GITHUB_BRANCH — default: main
// Without GITHUB_TOKEN, falls back to in-memory (ephemeral) so the UI still works.

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const REPO   = process.env.GITHUB_REPO   || 'noamattia1001-droid/barber-appointment-system';
const BRANCH = process.env.GITHUB_BRANCH || 'main';
const APPTS_PATH = 'data/cloud/appointments.json';
const SETT_PATH  = 'data/cloud/settings.json';

const DEFAULT_SETTINGS = {
  shopName: "Nadler's Studio",
  barberName: 'Nadler',
  barberPhone: '0547522947',
  openHour: 9,
  closeHour: 17,
  slotMinutes: 30,
  workDays: [0, 1, 2, 3, 4],
  closedDates: [],
  adminPassword: '1001',
};

// In-memory cache — reduces GitHub API calls within a single warm invocation.
// Also serves as fallback when GITHUB_TOKEN is not configured.
const cache = {
  appointments: { data: null, sha: null, fetchedAt: 0 },
  settings:     { data: null, sha: null, fetchedAt: 0 },
};
const CACHE_TTL_MS = 3000; // per-invocation micro-cache

async function ghGet(path, cacheKey) {
  const c = cache[cacheKey];
  if (c.data !== null && Date.now() - c.fetchedAt < CACHE_TTL_MS) {
    return { data: c.data, sha: c.sha };
  }
  const url = `https://api.github.com/repos/${REPO}/contents/${encodeURIComponent(path).replace(/%2F/g, '/')}?ref=${BRANCH}&t=${Date.now()}`;
  const r = await fetch(url, {
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'barber-appointment-system',
      'Cache-Control': 'no-cache',
    },
  });
  if (r.status === 404) return { data: null, sha: null };
  if (!r.ok) throw new Error(`GH GET ${path} failed: ${r.status}`);
  const j = await r.json();
  const content = Buffer.from(j.content, 'base64').toString('utf8');
  const data = JSON.parse(content);
  c.data = data; c.sha = j.sha; c.fetchedAt = Date.now();
  return { data, sha: j.sha };
}

async function ghPut(path, data, sha, message, cacheKey) {
  const body = {
    message: message || `update ${path}`,
    content: Buffer.from(JSON.stringify(data, null, 2), 'utf8').toString('base64'),
    branch: BRANCH,
  };
  if (sha) body.sha = sha;
  const r = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'barber-appointment-system',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    const err = await r.text();
    throw new Error(`GH PUT ${path} failed: ${r.status} — ${err.slice(0, 200)}`);
  }
  const j = await r.json();
  const c = cache[cacheKey];
  c.data = data; c.sha = j.content.sha; c.fetchedAt = Date.now();
}

// Optimistic-concurrency helper: reads, mutates, writes; retries on 409.
async function ghMutate(path, cacheKey, mutator, message, maxRetries = 3) {
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    // Bust cache on retry to force fresh SHA
    if (attempt > 0) cache[cacheKey].fetchedAt = 0;
    const { data, sha } = await ghGet(path, cacheKey);
    const updated = await mutator(data || (cacheKey === 'appointments' ? [] : DEFAULT_SETTINGS));
    try {
      await ghPut(path, updated, sha, message, cacheKey);
      return updated;
    } catch (err) {
      if (attempt < maxRetries - 1 && /409|422|sha/i.test(err.message)) {
        await new Promise(r => setTimeout(r, 300 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
}

// ─── Public API ──────────────────────────────────────────────────────────────
export async function getAppointments() {
  if (!GITHUB_TOKEN) return cache.appointments.data || [];
  try {
    const { data } = await ghGet(APPTS_PATH, 'appointments');
    return data || [];
  } catch (err) {
    console.error('getAppointments error:', err.message);
    return cache.appointments.data || [];
  }
}

export async function saveAppointments(list) {
  if (!GITHUB_TOKEN) { cache.appointments.data = list; return; }
  await ghMutate(APPTS_PATH, 'appointments', () => list, `update appointments (${list.length})`);
}

export async function addAppointment(appt) {
  if (!GITHUB_TOKEN) {
    cache.appointments.data = [...(cache.appointments.data || []), appt];
    return;
  }
  await ghMutate(APPTS_PATH, 'appointments',
    (list) => [...list, appt],
    `+ תור: ${appt.name} · ${appt.date} ${appt.time}`);
}

export async function updateAppointmentStatus(id, patch, commitMsg) {
  if (!GITHUB_TOKEN) {
    const list = cache.appointments.data || [];
    const idx = list.findIndex(a => a.id === id);
    if (idx >= 0) { list[idx] = { ...list[idx], ...patch }; cache.appointments.data = list; }
    return;
  }
  await ghMutate(APPTS_PATH, 'appointments', (list) => {
    const idx = list.findIndex(a => a.id === id);
    if (idx >= 0) list[idx] = { ...list[idx], ...patch };
    return list;
  }, commitMsg || `update appointment ${id}`);
}

export async function getSettings() {
  if (!GITHUB_TOKEN) return cache.settings.data || DEFAULT_SETTINGS;
  try {
    const { data } = await ghGet(SETT_PATH, 'settings');
    return data || DEFAULT_SETTINGS;
  } catch (err) {
    console.error('getSettings error:', err.message);
    return cache.settings.data || DEFAULT_SETTINGS;
  }
}

export async function saveSettings(s) {
  if (!GITHUB_TOKEN) { cache.settings.data = s; return; }
  await ghMutate(SETT_PATH, 'settings', () => s, 'update settings');
}

export const isPersistent = () => !!GITHUB_TOKEN;
