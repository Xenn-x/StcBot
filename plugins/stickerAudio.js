import { promises as fs } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import config from '../config.js';
import { addExif } from '../lib/exif.js';
import { mediaToSticker, toAudio } from '../lib/converter.js';
import { pairingMessage, resolvePair } from '../lib/pairing.js';
import { UserError, log, resolvePath } from '../lib/utils.js';

const VN = { mimetype: 'audio/ogg; codecs=opus', ptt: true };
const VISUAL_HINT = 'gambar/GIF/stiker';
const VISUAL_KINDS = ['image', 'video', 'sticker'];
const AUTO_COOLDOWN_MS = 3000;

/* ------------------------------ Database lokal ----------------------------- */
// { "<fileSha256 base64>": { file: "xxxx.ogg", addedBy, addedAt } }

const dbFile = () => resolvePath(config.stickerAudioDb);
const audioDir = () => resolvePath(config.audioDir);

let db = null;
let writeChain = Promise.resolve();

async function loadDb() {
  if (db) return db;
  try {
    db = JSON.parse(await fs.readFile(dbFile(), 'utf8'));
  } catch {
    db = {};
  }
  return db;
}

function persist() {
  writeChain = writeChain
    .then(async () => {
      await fs.mkdir(path.dirname(dbFile()), { recursive: true });
      const tmp = `${dbFile()}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(db, null, 2));
      await fs.rename(tmp, dbFile());
    })
    .catch((err) => log.error('Gagal menyimpan database sticker_audio:', err));
  return writeChain;
}

const hashOf = (node) => {
  const raw = node?.fileSha256;
  if (!raw) return null;
  return typeof raw === 'string' ? raw : Buffer.from(raw).toString('base64');
};

const audioFileFor = (hash) => `${crypto.createHash('sha1').update(hash).digest('hex').slice(0, 16)}.ogg`;

/* ---------------------------------- Helper -------------------------------- */

async function buildSticker(ctx, media, buffer) {
  const webp = await mediaToSticker(media, buffer ?? (await ctx.download(media)));
  return addExif(webp, { packname: config.packname, author: config.author });
}

async function getPair(ctx, command) {
  const pair = await resolvePair(ctx, VISUAL_KINDS, { selfAudio: true });
  if (pair.status !== 'ready') {
    await ctx.reply(
      pairingMessage(pair.status, { prefix: ctx.prefix, command, visualHint: VISUAL_HINT, videoHint: true })
    );
    return null;
  }
  return pair;
}

const autoCooldown = new Map();

/* ---------------------------------- Plugin -------------------------------- */

export default {
  category: 'Sticker Audio',
  commands: [
    {
      name: 'saudio',
      usage: 'saudio',
      desc: 'Pasangkan gambar/GIF/stiker dengan audio sekali pakai: bot kirim stiker lalu membalasnya dengan VN. Video bersuara cukup sendiri (audio diambil dari videonya).'
    },
    {
      name: 'addsaudio',
      usage: 'addsaudio',
      desc: 'Pasangkan stiker dengan audio dan simpan permanen (berdasarkan fileSha256). Video bersuara cukup sendiri.'
    },
    {
      name: 'delsaudio',
      usage: 'delsaudio',
      desc: 'Hapus trigger suara & file audio milik stiker yang di-reply.'
    }
  ],
  notes: ['Otomatis tanpa prefix: stiker yang sudah terdaftar akan dibalas Voice Note setiap kali dikirim.'],

  /** Hook yang dijalankan untuk setiap pesan masuk (auto-trigger tanpa prefix). */
  async before(ctx) {
    if (!config.autoStickerAudio) return false;
    const hash = hashOf(ctx.content?.stickerMessage);
    if (!hash) return false;

    const data = await loadDb();
    const entry = data[hash];
    if (!entry) return false;

    const cooldownKey = `${ctx.jid}:${hash}`;
    const last = autoCooldown.get(cooldownKey) ?? 0;
    if (Date.now() - last < AUTO_COOLDOWN_MS) return true;
    autoCooldown.set(cooldownKey, Date.now());
    if (autoCooldown.size > 2000) autoCooldown.clear();

    let audio;
    try {
      audio = await fs.readFile(path.join(audioDir(), entry.file));
    } catch {
      delete data[hash]; // file audio hilang -> bersihkan entri yatim
      persist();
      return false;
    }
    await ctx.send({ audio, ...VN });
    return true;
  },

  async run(ctx) {
    switch (ctx.command) {
      case 'saudio': {
        const pair = await getPair(ctx, 'saudio');
        if (!pair) return;

        const visualBuffer = await ctx.download(pair.visual);
        const sticker = await buildSticker(ctx, pair.visual, visualBuffer);
        const vn = await toAudio(pair.audioBuffer ?? visualBuffer, 'opus'); // null = audio dari video itu sendiri
        const sent = await ctx.send({ sticker });
        await ctx.send({ audio: vn, ...VN }, { quoted: sent });
        return;
      }

      case 'addsaudio': {
        const pair = await getPair(ctx, 'addsaudio');
        if (!pair) return;

        const visualBuffer = pair.visual.kind === 'sticker' ? null : await ctx.download(pair.visual);
        const vn = await toAudio(pair.audioBuffer ?? visualBuffer, 'opus'); // null = audio dari video itu sendiri
        let hash;
        if (pair.visual.kind === 'sticker') {
          hash = hashOf(pair.visual.node); // stiker sudah ada, cukup didaftarkan
        } else {
          const sticker = await buildSticker(ctx, pair.visual, visualBuffer);
          const sent = await ctx.send({ sticker });
          hash = hashOf(sent?.message?.stickerMessage) ?? crypto.createHash('sha256').update(sticker).digest('base64');
        }
        if (!hash) throw new UserError('Stiker ini tidak memiliki hash yang valid.');

        const data = await loadDb();
        const file = audioFileFor(hash);
        await fs.mkdir(audioDir(), { recursive: true });
        await fs.writeFile(path.join(audioDir(), file), vn);
        data[hash] = { file, addedBy: ctx.sender, addedAt: new Date().toISOString() };
        await persist();

        return ctx.reply(
          '✅ Stiker audio tersimpan.\nSetiap stiker ini dikirim di chat/grup, bot akan membalas dengan Voice Note.'
        );
      }

      case 'delsaudio': {
        const media = ctx.getMedia(['sticker']);
        if (!media) throw new UserError('Reply stiker yang ingin dihapus trigger suaranya.');

        const hash = hashOf(media.node);
        const data = await loadDb();
        const entry = hash && data[hash];
        if (!entry) throw new UserError('Stiker ini belum terdaftar sebagai stiker audio.');

        delete data[hash];
        await fs.rm(path.join(audioDir(), entry.file), { force: true });
        await persist();
        return ctx.reply('🗑️ Trigger suara dan file audio stiker ini sudah dihapus.');
      }
    }
  }
};
