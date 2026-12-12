import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpeg from 'fluent-ffmpeg';
import sharp from 'sharp';
import config from '../config.js';
import { UserError, formatBytes, log, resolvePath } from './utils.js';

const execFileAsync = promisify(execFile);
const STICKER_SIZE = 512;

if (process.env.FFMPEG_PATH) ffmpeg.setFfmpegPath(process.env.FFMPEG_PATH);
if (process.env.FFPROBE_PATH) ffmpeg.setFfprobePath(process.env.FFPROBE_PATH);

/* ------------------------------ Temp & FFmpeg ----------------------------- */

const tempDir = () => resolvePath(config.tempDir);

/** Menyediakan path file sementara & menghapusnya otomatis setelah selesai (Auto-Clean). */
async function withTemp(extensions, fn) {
  await fs.mkdir(tempDir(), { recursive: true });
  const id = randomUUID();
  const files = extensions.map((ext, i) => path.join(tempDir(), `${id}_${i}.${ext}`));
  try {
    return await fn(...files);
  } finally {
    await Promise.all(files.map((f) => fs.rm(f, { force: true })));
  }
}

async function withTempDir(fn) {
  await fs.mkdir(tempDir(), { recursive: true });
  const dir = await fs.mkdtemp(path.join(tempDir(), 'job-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** Menjalankan perintah fluent-ffmpeg dengan timeout. */
function run(command, output) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      command.kill('SIGKILL');
      reject(new UserError('Proses terlalu lama sehingga dibatalkan. Coba media yang lebih pendek.'));
    }, config.ffmpegTimeout);

    command
      .on('end', () => {
        clearTimeout(timer);
        resolve();
      })
      .on('error', (err, _stdout, stderr) => {
        clearTimeout(timer);
        const tail = String(stderr ?? '').trim().split('\n').slice(-4).join(' | ');
        reject(new Error(`FFmpeg gagal: ${err.message}${tail ? ` :: ${tail}` : ''}`));
      })
      .save(output);
  });
}

async function probeSafe(file) {
  try {
    const data = await new Promise((resolve, reject) =>
      ffmpeg.ffprobe(file, (err, d) => (err ? reject(err) : resolve(d)))
    );
    const streams = data.streams ?? [];
    return {
      duration: Number(data.format?.duration ?? 0) || 0,
      hasAudio: streams.some((s) => s.codec_type === 'audio'),
      hasVideo: streams.some((s) => s.codec_type === 'video')
    };
  } catch {
    return null;
  }
}

/** Cek FFmpeg & encoder yang dibutuhkan saat startup. */
export async function checkFfmpeg() {
  const bin = process.env.FFMPEG_PATH ?? 'ffmpeg';
  try {
    const { stdout } = await execFileAsync(bin, ['-hide_banner', '-encoders'], { maxBuffer: 10 * 1024 * 1024 });
    const missing = ['libwebp', 'libopus', 'libmp3lame', 'libx264'].filter((e) => !stdout.includes(e));
    return { ok: true, missing };
  } catch {
    return { ok: false, missing: [] };
  }
}

/** Menghapus file/folder sementara yang lebih tua dari maxAgeMs (0 = hapus semua). */
export async function cleanTemp(maxAgeMs = 60 * 60 * 1000) {
  const dir = tempDir();
  let names;
  try {
    names = await fs.readdir(dir);
  } catch {
    return;
  }
  const now = Date.now();
  await Promise.all(
    names
      .filter((n) => !n.startsWith('.'))
      .map(async (name) => {
        const p = path.join(dir, name);
        try {
          const st = await fs.stat(p);
          if (now - st.mtimeMs >= maxAgeMs) await fs.rm(p, { recursive: true, force: true });
        } catch {
          /* diabaikan */
        }
      })
  );
}

/* --------------------------------- Stiker --------------------------------- */

/** Gambar -> WebP statis 512x512 (rasio terjaga, latar transparan). */
export async function imageToStaticWebp(buffer) {
  try {
    let out;
    for (const quality of [85, 70, 55, 40]) {
      out = await sharp(buffer, { failOn: 'none' })
        .rotate()
        .resize(STICKER_SIZE, STICKER_SIZE, {
          fit: 'contain',
          background: { r: 0, g: 0, b: 0, alpha: 0 }
        })
        .webp({ quality, effort: 4 })
        .toBuffer();
      if (out.length <= 100 * 1024) break;
    }
    return out;
  } catch (err) {
    log.warn('Sharp gagal:', err.message);
    throw new UserError('Gambar tidak dapat diproses. Pastikan file adalah gambar yang valid.');
  }
}

/** Video/GIF -> WebP animasi (maks. durasi & ukuran sesuai config). */
export async function videoToAnimatedWebp(buffer, { duration = config.maxVideoDuration, fps = config.stickerFps } = {}) {
  return withTemp(['bin', 'webp'], async (input, output) => {
    await fs.writeFile(input, buffer);

    const info = await probeSafe(input);
    if (info && !info.hasVideo) throw new UserError('Media ini tidak memiliki trek video.');
    if (info && info.duration > config.maxInputVideoDuration) {
      throw new UserError(`Video terlalu panjang (maks ${config.maxInputVideoDuration} detik).`);
    }

    // Turunkan kualitas bertahap sampai ukuran < batas.
    const steps = [
      { q: 55, fps },
      { q: 40, fps },
      { q: 30, fps: Math.min(fps, 12) },
      { q: 20, fps: Math.min(fps, 10) },
      { q: 10, fps: 8 }
    ];

    for (const step of steps) {
      const filter =
        `fps=${step.fps},scale=${STICKER_SIZE}:${STICKER_SIZE}:force_original_aspect_ratio=decrease,` +
        `format=rgba,pad=${STICKER_SIZE}:${STICKER_SIZE}:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1`;

      const cmd = ffmpeg(input).outputOptions([
        '-vf', filter,
        '-t', String(duration),
        '-c:v', 'libwebp',
        '-lossless', '0',
        '-q:v', String(step.q),
        '-compression_level', '4',
        '-preset', 'default',
        '-loop', '0',
        '-an'
      ]);
      await run(cmd, output);

      const { size } = await fs.stat(output);
      if (size <= config.maxStickerBytes) return fs.readFile(output);
      log.info(`Stiker animasi ${formatBytes(size)} > batas, mengompres ulang...`);
    }
    throw new UserError('Hasil animasi masih terlalu besar. Coba video yang lebih pendek atau sederhana.');
  });
}

/** Rangkaian frame PNG -> WebP animasi (dipakai .bratvid). */
export async function framesToAnimatedWebp(frames, fps) {
  return withTempDir(async (dir) => {
    await Promise.all(
      frames.map((frame, i) => fs.writeFile(path.join(dir, `frame_${String(i + 1).padStart(4, '0')}.png`), frame))
    );
    const output = path.join(dir, 'out.webp');
    const cmd = ffmpeg()
      .input(path.join(dir, 'frame_%04d.png'))
      .inputOptions(['-framerate', String(fps)])
      .outputOptions([
        '-vf', `scale=${STICKER_SIZE}:${STICKER_SIZE}`,
        '-c:v', 'libwebp',
        '-lossless', '0',
        '-q:v', '75',
        '-loop', '0',
        '-an'
      ]);
    await run(cmd, output);
    return fs.readFile(output);
  });
}

/** Media apa pun (gambar / video / GIF / stiker) -> buffer WebP stiker. */
export async function mediaToSticker(media, buffer) {
  if (media.kind === 'sticker') return buffer;
  if (media.kind === 'video' || media.mimetype === 'image/gif') return videoToAnimatedWebp(buffer);
  if (media.kind === 'image') return imageToStaticWebp(buffer);
  throw new UserError('Jenis media tidak didukung untuk stiker.');
}

/** Stiker statis -> PNG. */
export async function webpToPng(buffer) {
  try {
    return await sharp(buffer, { failOn: 'none' }).png().toBuffer();
  } catch {
    throw new UserError('Stiker tidak dapat dikonversi ke gambar.');
  }
}

/* ---------------------------------- Audio --------------------------------- */

/**
 * Ekstrak/konversi audio.
 * @param {'mp3'|'opus'} format  mp3 = MP3 128k, opus = OGG/Opus untuk Voice Note
 */
export async function toAudio(buffer, format) {
  const ext = format === 'mp3' ? 'mp3' : 'ogg';
  const codecOptions =
    format === 'mp3'
      ? ['-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100']
      : ['-c:a', 'libopus', '-b:a', '48k', '-ar', '48000', '-ac', '1'];

  return withTemp(['bin', ext], async (input, output) => {
    await fs.writeFile(input, buffer);

    const info = await probeSafe(input);
    if (info && !info.hasAudio) throw new UserError('Media ini tidak memiliki trek audio.');
    if (info && info.duration > config.maxAudioDuration) {
      throw new UserError(`Audio terlalu panjang (maks ${config.maxAudioDuration} detik).`);
    }

    await run(ffmpeg(input).outputOptions(['-vn', ...codecOptions]), output);
    return fs.readFile(output);
  });
}

/** Menggabungkan video/GIF (di-loop) dengan audio -> MP4 bersuara. */
export async function mergeVideoAudio(videoBuffer, audioBuffer) {
  return withTemp(['bin', 'bin', 'mp4'], async (videoIn, audioIn, output) => {
    await Promise.all([fs.writeFile(videoIn, videoBuffer), fs.writeFile(audioIn, audioBuffer)]);

    const videoInfo = await probeSafe(videoIn);
    if (videoInfo && !videoInfo.hasVideo) throw new UserError('Media pertama harus berupa video/GIF.');
    if (videoInfo && videoInfo.duration > config.maxInputVideoDuration) {
      throw new UserError(`Video terlalu panjang (maks ${config.maxInputVideoDuration} detik).`);
    }

    const audioInfo = await probeSafe(audioIn);
    if (!audioInfo || !audioInfo.hasAudio || audioInfo.duration <= 0) {
      throw new UserError('Audio tidak valid atau durasinya tidak terbaca.');
    }
    if (audioInfo.duration > config.maxAudioDuration) {
      throw new UserError(`Audio terlalu panjang (maks ${config.maxAudioDuration} detik).`);
    }

    const cmd = ffmpeg()
      .input(videoIn)
      .inputOptions(['-stream_loop', '-1']) // video di-loop mengikuti durasi audio
      .input(audioIn)
      .outputOptions([
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-vf', "scale='min(720,iw)':-2",
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '26',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-b:a', '128k',
        '-t', audioInfo.duration.toFixed(2),
        '-movflags', '+faststart'
      ]);
    await run(cmd, output);
    return fs.readFile(output);
  });
}
