import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import config from './config.js';
import { jidNormalizedUser } from './lib/baileys.js';
import {
  ROOT,
  Semaphore,
  UserError,
  describeMedia,
  downloadMedia,
  getBody,
  getContextInfo,
  log,
  unwrapMessage
} from './lib/utils.js';

const plugins = [];
const commands = new Map(); // nama/alias -> { plugin, command }
const limiter = new Semaphore(config.maxConcurrent);

const sentIds = new Set(); // id pesan yang dikirim bot sendiri (cegah loop)
const seenIds = new Set(); // dedup pesan
const cooldowns = new Map();

function remember(set, id, max = 1000) {
  set.add(id);
  if (set.size > max) set.delete(set.values().next().value);
}
export const markSent = (id) => remember(sentIds, id);

/* ------------------------------ Muat plugin ------------------------------ */

export async function loadPlugins() {
  const dir = path.join(ROOT, 'plugins');
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.js')).sort();

  for (const file of files) {
    const { default: plugin } = await import(pathToFileURL(path.join(dir, file)).href);
    if (!plugin?.commands) {
      log.warn(`Plugin ${file} dilewati (format tidak valid).`);
      continue;
    }
    plugins.push(plugin);
    for (const command of plugin.commands) {
      for (const name of [command.name, ...(command.aliases ?? [])]) {
        if (commands.has(name)) log.warn(`Perintah "${name}" duplikat di ${file}.`);
        commands.set(name, { plugin, command });
      }
    }
  }
  log.info(`Plugin dimuat: ${plugins.length} (${commands.size} perintah & alias)`);
}

/* --------------------------------- Parsing -------------------------------- */

function parseCommand(body) {
  const prefix = config.prefix.find((p) => body.startsWith(p));
  if (!prefix) return null;
  const match = body.slice(prefix.length).match(/^(\S+)\s*([\s\S]*)$/);
  if (!match) return null;
  return { prefix, alias: match[1].toLowerCase(), text: match[2].trim() };
}

/* --------------------------------- Handler -------------------------------- */

export async function handleMessage(sock, m) {
  const jid = m.key?.remoteJid;
  if (!m.message || !jid || jid === 'status@broadcast' || jid.endsWith('@newsletter')) return;
  if (m.key.fromMe && sentIds.has(m.key.id)) return;
  if (seenIds.has(m.key.id)) return;
  remember(seenIds, m.key.id);

  const timestamp = Number(String(m.messageTimestamp ?? 0));
  if (timestamp && Date.now() / 1000 - timestamp > config.maxMessageAge) return;

  const content = unwrapMessage(m.message);
  if (!content) return;

  const body = getBody(content);
  const quotedContent = unwrapMessage(getContextInfo(content)?.quotedMessage);
  const media = describeMedia(content);
  const quotedMedia = describeMedia(quotedContent);

  const ctx = {
    sock,
    m,
    jid,
    isGroup: jid.endsWith('@g.us'),
    sender: jidNormalizedUser(m.key.participant ?? (m.key.fromMe ? sock.user?.id : jid) ?? jid),
    content,
    body,
    media,
    quotedMedia,
    quotedText: getBody(quotedContent),
    plugins,
    prefix: config.prefix[0],
    command: '',
    alias: '',
    text: '',
    args: [],

    /** Media bertipe tertentu: dari pesan langsung dulu, lalu dari pesan yang di-reply. */
    getMedia: (kinds) => [media, quotedMedia].find((x) => x && kinds.includes(x.kind)) ?? null,
    download: downloadMedia,
    send: (message, options = {}) => sock.sendMessage(jid, message, { quoted: m, ...options }),
    reply: (text) => sock.sendMessage(jid, { text }, { quoted: m }),
    react: async (text) => {
      try {
        await sock.sendMessage(jid, { react: { text, key: m.key } });
      } catch {
        /* reaksi hanyalah pemanis */
      }
    }
  };

  // Hook tanpa prefix (mis. auto-play Sticker Audio)
  for (const plugin of plugins) {
    if (!plugin.before) continue;
    try {
      if (await plugin.before(ctx)) return;
    } catch (err) {
      log.error(`Hook before gagal:`, err);
    }
  }

  // Router perintah
  const parsed = parseCommand(body);
  if (!parsed) return;
  const entry = commands.get(parsed.alias);
  if (!entry) return;

  const last = cooldowns.get(ctx.sender) ?? 0;
  if (Date.now() - last < config.cooldownMs) return;
  cooldowns.set(ctx.sender, Date.now());
  if (cooldowns.size > 5000) cooldowns.clear();

  Object.assign(ctx, {
    prefix: parsed.prefix,
    alias: parsed.alias,
    command: entry.command.name,
    text: parsed.text,
    args: parsed.text.split(/\s+/).filter(Boolean)
  });

  const quiet = Boolean(entry.command.silent);
  if (!quiet) await ctx.react('⏳');

  try {
    await limiter.run(() => entry.plugin.run(ctx));
    if (!quiet) await ctx.react('✅');
  } catch (err) {
    if (!quiet) await ctx.react('❌');
    if (err instanceof UserError) {
      await ctx.reply(`❌ ${err.message}`).catch(() => {});
    } else {
      log.error(`Perintah "${parsed.alias}" gagal:`, err);
      await ctx.reply('❌ Terjadi kesalahan saat memproses. Coba lagi beberapa saat lagi.').catch(() => {});
    }
  }
}
