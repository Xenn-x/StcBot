import { promises as fs } from 'node:fs';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import config from './config.js';
import { handleMessage, loadPlugins, markSent } from './handler.js';
import {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeWASocket,
  useMultiFileAuthState
} from './lib/baileys.js';
import { checkFfmpeg, cleanTemp } from './lib/converter.js';
import { ensureDirs, log, resolvePath } from './lib/utils.js';

const logger = pino({ level: process.env.LOG_LEVEL ?? 'silent' });
const pairingNumber = process.env.PAIRING_NUMBER?.replace(/\D/g, '') || null;

let retries = 0;

async function connect() {
  const { state, saveCreds } = await useMultiFileAuthState(resolvePath(config.sessionDir));
  const { version } = await fetchLatestBaileysVersion().catch(() => ({}));

  const sock = makeWASocket({
    ...(version ? { version } : {}),
    logger,
    auth: state,
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
    getMessage: async () => undefined
  });

  // Catat id pesan keluaran bot supaya tidak diproses ulang sebagai pesan masuk.
  const originalSend = sock.sendMessage.bind(sock);
  sock.sendMessage = async (...args) => {
    const result = await originalSend(...args);
    if (result?.key?.id) markSent(result.key.id);
    return result;
  };

  sock.ev.on('creds.update', saveCreds);

  let pairingRequested = false;
  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr && !pairingNumber) {
      log.info('Scan QR berikut lewat WhatsApp > Perangkat tertaut > Tautkan perangkat:');
      qrcode.generate(qr, { small: true });
    }

    if (qr && pairingNumber && !pairingRequested && !state.creds.registered) {
      pairingRequested = true;
      try {
        const code = await sock.requestPairingCode(pairingNumber);
        log.info(`Kode pairing: ${code?.match(/.{1,4}/g)?.join('-') ?? code}`);
        log.info('Buka WhatsApp > Perangkat tertaut > Tautkan dengan nomor telepon, lalu masukkan kode.');
      } catch (err) {
        log.error('Gagal meminta kode pairing:', err);
      }
    }

    if (connection === 'open') {
      retries = 0;
      log.info(`Terhubung sebagai ${sock.user?.id}`);
    }

    if (connection === 'close') {
      const status = lastDisconnect?.error?.output?.statusCode;

      if (status === DisconnectReason.loggedOut) {
        log.warn('Sesi logout. Menghapus kredensial, silakan login ulang...');
        await fs.rm(resolvePath(config.sessionDir), { recursive: true, force: true });
        await ensureDirs();
        retries = 0;
        return setTimeout(connect, 1000);
      }

      const wait = status === DisconnectReason.restartRequired ? 500 : Math.min(30_000, 2000 * 2 ** retries++);
      log.warn(`Koneksi terputus (kode ${status ?? '?'}). Menyambung ulang dalam ${wait} ms...`);
      setTimeout(connect, wait);
    }
  });

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const m of messages) {
      handleMessage(sock, m).catch((err) => log.error('Handler error:', err));
    }
  });
}

async function main() {
  await ensureDirs();

  const ff = await checkFfmpeg();
  if (!ff.ok) {
    log.error('FFmpeg tidak ditemukan. Install dulu (mis. `sudo apt install ffmpeg`) atau set FFMPEG_PATH.');
    process.exit(1);
  }
  if (ff.missing.length) {
    log.warn(`FFmpeg Anda belum memiliki encoder: ${ff.missing.join(', ')}. Sebagian fitur mungkin gagal.`);
  }

  await loadPlugins();

  await cleanTemp(0);
  setInterval(() => cleanTemp().catch(() => {}), 30 * 60 * 1000).unref();

  await connect();
}

process.on('unhandledRejection', (reason) => log.error('unhandledRejection:', reason));
process.on('uncaughtException', (err) => log.error('uncaughtException:', err));
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));

main().catch((err) => {
  log.error('Gagal memulai bot:', err);
  process.exit(1);
});
