import fs from 'node:fs';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import sharp from 'sharp';
import config from '../config.js';
import { framesToAnimatedWebp } from './converter.js';
import { UserError, resolvePath } from './utils.js';

const SIZE = 512;
const PADDING = 34;
const { brat } = config;

let family = brat.fontFamily;
let fontReady = false;

function ensureFont() {
  if (fontReady) return;
  fontReady = true;
  if (brat.fontFile) {
    const file = resolvePath(brat.fontFile);
    if (fs.existsSync(file)) {
      GlobalFonts.registerFromPath(file, 'BratFont');
      family = `BratFont, ${brat.fontFamily}`;
    }
  }
}

function normalize(text, { forVideo = false } = {}) {
  const clean = String(text ?? '').trim().toLowerCase();
  if (!clean) throw new UserError('Teks tidak boleh kosong.');
  if (clean.length > brat.maxChars) throw new UserError(`Teks terlalu panjang (maks ${brat.maxChars} karakter).`);
  if (forVideo && clean.split(/\s+/).length > brat.maxVideoWords) {
    throw new UserError(`Teks terlalu panjang untuk animasi (maks ${brat.maxVideoWords} kata).`);
  }
  return clean;
}

/**
 * Auto-fit: cari ukuran font terbesar yang muat, bungkus per kata,
 * lalu hitung posisi tiap kata (baris non-terakhir dirapatkan ke kiri-kanan ala Brat).
 */
function layoutText(text) {
  ensureFont();
  const ctx = createCanvas(SIZE, SIZE).getContext('2d');
  const maxWidth = SIZE - PADDING * 2;
  const maxHeight = SIZE - PADDING * 2;
  const paragraphs = text.split('\n').map((p) => p.split(/\s+/).filter(Boolean)).filter((p) => p.length);

  for (let fontSize = 200; fontSize >= 18; fontSize -= 2) {
    ctx.font = `${fontSize}px ${family}`;
    const spaceW = ctx.measureText(' ').width;
    const lineHeight = fontSize * 1.02;
    const lines = [];
    let fits = true;

    for (const words of paragraphs) {
      let current = [];
      let currentW = 0;
      for (const word of words) {
        const w = ctx.measureText(word).width;
        if (w > maxWidth) {
          fits = false;
          break;
        }
        const next = current.length ? currentW + spaceW + w : w;
        if (current.length && next > maxWidth) {
          lines.push({ words: current, last: false });
          current = [{ text: word, width: w }];
          currentW = w;
        } else {
          current.push({ text: word, width: w });
          currentW = next;
        }
      }
      if (!fits) break;
      if (current.length) lines.push({ words: current, last: true });
    }

    if (!fits || lines.length * lineHeight > maxHeight) continue;

    const placed = [];
    lines.forEach((line, row) => {
      const total = line.words.reduce((sum, w) => sum + w.width, 0);
      const justify = !line.last && line.words.length > 1;
      const gap = justify
        ? Math.min((maxWidth - total) / (line.words.length - 1), fontSize * 1.5)
        : spaceW;
      let x = PADDING;
      for (const w of line.words) {
        placed.push({ text: w.text, x, y: PADDING + row * lineHeight });
        x += w.width + gap;
      }
    });
    return { fontSize, placed };
  }
  throw new UserError('Teks terlalu panjang untuk dimuat di stiker.');
}

/** Render satu frame (menampilkan `count` kata pertama) lalu beri efek blur tipis. */
async function renderFrame(layout, count, { bg, color }) {
  const canvas = createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.fillStyle = color;
  ctx.textBaseline = 'top';
  ctx.font = `${layout.fontSize}px ${family}`;
  for (const word of layout.placed.slice(0, count)) ctx.fillText(word.text, word.x, word.y);

  return sharp(canvas.toBuffer('image/png')).blur(brat.blurRadius).png().toBuffer();
}

/** Stiker Brat statis (WebP 512x512). */
export async function generateBratSticker(text, { white = false } = {}) {
  const layout = layoutText(normalize(text));
  const png = await renderFrame(layout, layout.placed.length, {
    bg: white ? brat.altBg : brat.defaultBg,
    color: brat.textColor
  });
  return sharp(png).webp({ quality: 90 }).toBuffer();
}

/** Stiker Brat animasi: kata muncul satu per satu. */
export async function generateBratVideo(text, { white = false } = {}) {
  const layout = layoutText(normalize(text, { forVideo: true }));
  const style = { bg: white ? brat.altBg : brat.defaultBg, color: brat.textColor };

  const frames = [];
  for (let i = 1; i <= layout.placed.length; i++) frames.push(await renderFrame(layout, i, style));
  const last = frames[frames.length - 1];
  for (let i = 0; i < brat.holdFrames; i++) frames.push(last); // tahan frame terakhir

  return framesToAnimatedWebp(frames, brat.animFps);
}
