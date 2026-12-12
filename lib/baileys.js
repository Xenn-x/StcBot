// Normalisasi import Baileys agar aman untuk build ESM (6.7.2x+) maupun CommonJS (6.7.9 dst).
import * as ns from '@whiskeysockets/baileys';

const mod = typeof ns.useMultiFileAuthState === 'function' ? ns : (ns.default ?? ns);

export const makeWASocket =
  typeof ns.makeWASocket === 'function'
    ? ns.makeWASocket
    : typeof ns.default === 'function'
      ? ns.default
      : (mod.makeWASocket ?? mod.default);

export const {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  downloadContentFromMessage,
  getContentType,
  jidNormalizedUser,
  Browsers
} = mod;
