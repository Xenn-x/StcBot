import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../config.js';
import { downloadContentFromMessage, getContentType } from './baileys.js';

/* ------------------------------ Path & logger ----------------------------- */

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const resolvePath = (p) => path.resolve(ROOT, p);

const stamp = () => new Date().toLocaleTimeString('id-ID', { hour12: false });
export const log = {
  info: (...a) => console.log(`[${stamp()}] INFO `, ...a),
  warn: (...a) => console.warn(`[${stamp()}] WARN `, ...a),
  error: (...a) => console.error(`[${stamp()}] ERROR`, ...a)
};

/** Error yang pesannya aman ditampilkan langsung ke pengguna. */
export class UserError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UserError';
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

export async function ensureDirs() {
  for (const dir of [config.tempDir, config.sessionDir, config.dbDir, config.audioDir]) {
    await fs.mkdir(resolvePath(dir), { recursive: true });
  }
}

/* ------------------------------ Pesan WhatsApp ---------------------------- */

const WRAPPERS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage'
];

/** Membuka pembungkus pesan (ephemeral, view-once, dll) sampai isi aslinya. */
export function unwrapMessage(message) {
  let current = message;
  while (current) {
    const wrapper = WRAPPERS.find((k) => current[k]?.message);
    if (!wrapper) break;
    current = current[wrapper].message;
  }
  return current ?? null;
}

export function getBody(content) {
  if (!content) return '';
  return (
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    content.documentMessage?.caption ||
    ''
  );
}

export function getContextInfo(content) {
  if (!content) return null;
  const type = getContentType(content);
  return content[type]?.contextInfo ?? null;
}

const MEDIA_NODES = {
  imageMessage: 'image',
  videoMessage: 'video',
  audioMessage: 'audio',
  stickerMessage: 'sticker',
  documentMessage: 'document'
};

/**
 * Mengenali media di dalam pesan.
 * @returns {{kind:'image'|'video'|'audio'|'sticker', node:object, downloadType:string,
 *            mimetype:string, isGif:boolean, seconds:number}|null}
 */
export function describeMedia(content) {
  if (!content) return null;
  for (const [key, type] of Object.entries(MEDIA_NODES)) {
    const node = content[key];
    if (!node) continue;

    if (type === 'document') {
      const mime = node.mimetype ?? '';
      const kind = ['image', 'video', 'audio'].find((k) => mime.startsWith(`${k}/`));
      if (!kind) return null;
      return { kind, node, downloadType: 'document', mimetype: mime, isGif: false, seconds: 0 };
    }

    return {
      kind: type,
      node,
      downloadType: type,
      mimetype: node.mimetype ?? '',
      isGif: Boolean(node.gifPlayback),
      seconds: Number(node.seconds ?? 0)
    };
  }
  return null;
}

/** Mengunduh & mendekripsi media menjadi Buffer (dengan batas ukuran). */
export async function downloadMedia(media) {
  const declared = Number(String(media.node.fileLength ?? 0));
  if (declared > config.maxInputSize) {
    throw new UserError(`File terlalu besar (maks ${formatBytes(config.maxInputSize)}).`);
  }

  const stream = await downloadContentFromMessage(media.node, media.downloadType);
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > config.maxInputSize) {
      throw new UserError(`File terlalu besar (maks ${formatBytes(config.maxInputSize)}).`);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/* -------------------------------- Konkurensi ------------------------------ */

export class Semaphore {
  constructor(max) {
    this.max = max;
    this.active = 0;
    this.queue = [];
  }

  async run(fn) {
    await this.#acquire();
    try {
      return await fn();
    } finally {
      this.#release();
    }
  }

  #acquire() {
    if (this.active < this.max) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.queue.push(resolve));
  }

  #release() {
    const next = this.queue.shift();
    if (next) next(); // slot langsung dioper ke antrian berikutnya
    else this.active--;
  }
}
