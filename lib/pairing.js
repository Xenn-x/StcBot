/**
 * Menyatukan "visual" (gambar/GIF/video/stiker) dengan audio untuk perintah
 * .saudio, .addsaudio dan .gifaudio.
 *
 * Alur yang didukung:
 *  1. Kirim visual dengan caption perintah sambil me-reply pesan audio/VN.
 *  2. Reply audio dengan perintah (audio disimpan 5 menit), lalu reply visual
 *     dengan perintah yang sama.
 */
const TTL_MS = 5 * 60 * 1000;
const pending = new Map();

const keyOf = (ctx) => `${ctx.jid}:${ctx.sender}`;

function savePending(ctx, buffer) {
  const now = Date.now();
  for (const [k, v] of pending) if (v.expires <= now) pending.delete(k);
  pending.set(keyOf(ctx), { buffer, expires: now + TTL_MS });
}

function takePending(ctx) {
  const key = keyOf(ctx);
  const entry = pending.get(key);
  pending.delete(key);
  return entry && entry.expires > Date.now() ? entry.buffer : null;
}

/**
 * @returns {Promise<{status:'ready', visual:object, audioBuffer:Buffer}
 *                  |{status:'saved'}|{status:'missing'}>}
 */
export async function resolvePair(ctx, visualKinds, { selfAudio = false } = {}) {
  const isVisual = (m) => m && visualKinds.includes(m.kind);
  const isAudio = (m) => m && m.kind === 'audio';
  const { media: direct, quotedMedia: quoted } = ctx;

  // 1) visual langsung + audio di-reply
  if (isVisual(direct) && isAudio(quoted)) {
    return { status: 'ready', visual: direct, audioBuffer: await ctx.download(quoted) };
  }

  // 2) visual (langsung / di-reply) + audio yang disimpan sebelumnya
  const visual = isVisual(direct) ? direct : isVisual(quoted) ? quoted : null;
  if (visual) {
    const audioBuffer = takePending(ctx);
    if (audioBuffer) return { status: 'ready', visual, audioBuffer };
    // Video bersuara (bukan GIF): pakai audio dari videonya sendiri.
    if (selfAudio && visual.kind === 'video' && !visual.isGif) {
      return { status: 'ready', visual, audioBuffer: null };
    }
    return { status: 'missing' };
  }

  // 3) hanya audio di-reply -> simpan dulu
  if (isAudio(quoted) || isAudio(direct)) {
    savePending(ctx, await ctx.download(isAudio(quoted) ? quoted : direct));
    return { status: 'saved' };
  }

  return { status: 'missing' };
}

export function pairingMessage(status, { prefix, command, visualHint, videoHint = false }) {
  const cmd = `*${prefix}${command}*`;
  if (status === 'saved') {
    return `🎵 Audio tersimpan selama 5 menit.\nSekarang reply ${visualHint} dengan ${cmd}.`;
  }
  return (
    `Cara pakai ${cmd}:\n` +
    `• Kirim ${visualHint} dengan caption ${cmd} sambil me-reply pesan audio/VN, atau\n` +
    `• Reply audio/VN dengan ${cmd}, lalu reply ${visualHint} dengan perintah yang sama.` +
    (videoHint ? `\n• Atau kirim/reply video bersuara dengan ${cmd} (audio diambil dari videonya sendiri).` : '')
  );
}
