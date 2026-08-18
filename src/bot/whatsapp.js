import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  Browsers,
  isJidBroadcast,
  makeCacheableSignalKeyStore,
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import pino from 'pino';
import QRCode from 'qrcode';
import path from 'path';
import { rm, readFile, writeFile } from 'fs/promises';

const AUTH_DIR  = path.join(process.cwd(), 'data', 'auth_info');
const VER_CACHE = path.join(process.cwd(), 'data', '.wa_version.json');
const FALLBACK_VERSION = [2, 3000, 1023247819];

let waSocket = null;
let io_ref = null;
let isConnected = false;
let reconnectAttempts = 0;
let cachedVersion = null;
let lastQR = null;
let lastStatus = null;
let messageHandler = null;

function emitStatus(status) {
  lastStatus = status;
  io_ref?.emit('whatsapp_status', status);
}
function emitQR(qr) {
  lastQR = qr;
  io_ref?.emit('whatsapp_qr', qr);
}
export const getLastQR = () => lastQR;
export const getLastStatus = () => lastStatus;
export const getConnectionStatus = () => ({ isConnected });
export const setMessageHandler = (fn) => { messageHandler = fn; };

async function getVersion() {
  if (cachedVersion) return cachedVersion;
  try {
    const { version, ts } = JSON.parse(await readFile(VER_CACHE, 'utf8'));
    if ((Date.now() - ts) / 3_600_000 < 24) {
      cachedVersion = version;
      refreshBg();
      return cachedVersion;
    }
  } catch {}
  refreshBg();
  cachedVersion = FALLBACK_VERSION;
  return cachedVersion;
}
function refreshBg() {
  fetchLatestBaileysVersion()
    .then(({ version }) => {
      cachedVersion = version;
      writeFile(VER_CACHE, JSON.stringify({ version, ts: Date.now() })).catch(() => {});
    }).catch(() => {});
}

export async function initWhatsApp(io) {
  io_ref = io;
  await connect();
}

async function connect() {
  try {
    const [{ state, saveCreds }, version] = await Promise.all([
      useMultiFileAuthState(AUTH_DIR),
      getVersion(),
    ]);
    const logger = pino({ level: 'silent' });

    const sock = makeWASocket({
      version,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, logger),
      },
      browser: Browsers.ubuntu('Barber Bot'),
      logger,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
      markOnlineOnConnect: true,
      connectTimeoutMs: 20_000,
      keepAliveIntervalMs: 25_000,
    });
    waSocket = sock;

    sock.ev.on('connection.update', async update => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        reconnectAttempts = 0;
        const dataURL = await QRCode.toDataURL(qr, {
          width: 280, margin: 1, errorCorrectionLevel: 'L',
          color: { dark: '#000', light: '#fff' },
        });
        emitQR(dataURL);
        emitStatus({ status: 'qr', message: 'סרוק את קוד ה-QR מהוואטסאפ שלך' });
      }
      if (connection === 'connecting') emitStatus({ status: 'connecting', message: 'מתחבר...' });
      if (connection === 'open') {
        isConnected = true;
        reconnectAttempts = 0;
        const phone = sock.user?.id?.split(':')[0] || '';
        emitStatus({ status: 'connected', message: `מחובר - ${phone}`, phone });
        emitQR(null);
        console.log(`✅ WhatsApp connected: +${phone}`);
      }
      if (connection === 'close') {
        isConnected = false;
        waSocket = null;
        const code = new Boom(lastDisconnect?.error)?.output?.statusCode;
        if (code === DisconnectReason.loggedOut) {
          emitStatus({ status: 'disconnected', message: 'התנתק - יש לסרוק QR מחדש' });
          try { await rm(AUTH_DIR, { recursive: true, force: true }); } catch {}
          setTimeout(connect, 2000);
        } else if (code === DisconnectReason.restartRequired) {
          emitStatus({ status: 'reconnecting', message: 'מתחבר מחדש...' });
          setTimeout(connect, 1000);
        } else {
          reconnectAttempts++;
          const delay = Math.min(3000 * reconnectAttempts, 20000);
          emitStatus({ status: 'reconnecting', message: `ניסיון בעוד ${delay/1000}ש...` });
          setTimeout(connect, delay);
        }
      }
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify' || !messageHandler) return;
      for (const msg of messages) {
        try {
          if (msg.key.fromMe) continue;
          const from = msg.key.remoteJid;
          if (!from || from.endsWith('@g.us') || isJidBroadcast(from)) continue;
          const text = msg.message?.conversation
            || msg.message?.extendedTextMessage?.text
            || '';
          if (!text.trim()) continue;
          await messageHandler(from, text.trim(), sock);
        } catch (err) {
          console.error('WA message error:', err.message);
        }
      }
    });

  } catch (err) {
    console.error('WA init error:', err.message);
    reconnectAttempts++;
    const delay = Math.min(5000 * reconnectAttempts, 30000);
    emitStatus({ status: 'error', message: `שגיאת חיבור - ניסיון בעוד ${delay/1000}ש` });
    setTimeout(connect, delay);
  }
}

export async function disconnectAndReset() {
  try { waSocket?.end(); } catch {}
  waSocket = null;
  isConnected = false;
  reconnectAttempts = 0;
  try { await rm(AUTH_DIR, { recursive: true, force: true }); } catch {}
  emitStatus({ status: 'qr', message: 'מתחבר מחדש...' });
  setTimeout(connect, 1000);
}

// Normalize IL phone -> WhatsApp JID: 0525551234 -> 972525551234@s.whatsapp.net
export function phoneToJid(phone) {
  let clean = String(phone).replace(/[^0-9]/g, '');
  if (clean.startsWith('0')) clean = '972' + clean.slice(1);
  if (!clean.startsWith('972') && clean.length === 9) clean = '972' + clean;
  return `${clean}@s.whatsapp.net`;
}

export async function sendMessage(jidOrPhone, text) {
  if (!waSocket || !isConnected) throw new Error('WhatsApp not connected');
  const jid = jidOrPhone.includes('@') ? jidOrPhone : phoneToJid(jidOrPhone);
  return await waSocket.sendMessage(jid, { text });
}
