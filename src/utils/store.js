import { readFile, writeFile, mkdir } from 'fs/promises';
import path from 'path';

const DATA_DIR = path.join(process.cwd(), 'data');
const APPTS = path.join(DATA_DIR, 'appointments.json');
const SETTINGS = path.join(DATA_DIR, 'settings.json');

await mkdir(DATA_DIR, { recursive: true });

async function readJSON(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch { return fallback; }
}
async function writeJSON(file, data) {
  await writeFile(file, JSON.stringify(data, null, 2), 'utf8');
}

export const getAppointments = () => readJSON(APPTS, []);
export const saveAppointments = (list) => writeJSON(APPTS, list);
export const getSettings = () => readJSON(SETTINGS, {});
export const saveSettings = (s) => writeJSON(SETTINGS, s);
