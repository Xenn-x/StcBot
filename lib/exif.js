import crypto from 'node:crypto';
import webpmux from 'node-webpmux';

const { Image } = webpmux.default ?? webpmux;

/** Membuat blok EXIF WhatsApp (pack name & publisher). */
function buildExif({ packname, author, emojis = [] }) {
  const json = {
    'sticker-pack-id': crypto.randomBytes(16).toString('hex'),
    'sticker-pack-name': packname,
    'sticker-pack-publisher': author,
    emojis
  };
  const header = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x16, 0x00, 0x00, 0x00
  ]);
  const body = Buffer.from(JSON.stringify(json), 'utf8');
  const exif = Buffer.concat([header, body]);
  exif.writeUIntLE(body.length, 14, 4);
  return exif;
}

/** Menyuntikkan metadata Packname & Author ke WebP (statis maupun animasi). */
export async function addExif(webpBuffer, { packname = '', author = '', emojis = [] } = {}) {
  const img = new Image();
  await img.load(webpBuffer);
  img.exif = buildExif({ packname, author, emojis });
  return img.save(null);
}

/** Apakah WebP ini animasi? */
export async function isAnimatedWebp(webpBuffer) {
  const img = new Image();
  await img.load(webpBuffer);
  return Boolean(img.hasAnim);
}
