import { mergeVideoAudio, toAudio } from '../lib/converter.js';
import { pairingMessage, resolvePair } from '../lib/pairing.js';
import { UserError } from '../lib/utils.js';

export default {
  category: 'GIF & Audio',
  commands: [
    {
      name: 'gifaudio',
      usage: 'gifaudio',
      desc: 'Gabungkan GIF/video dengan audio → MP4 bersuara (video di-loop mengikuti durasi audio).'
    },
    {
      name: 'tomp3',
      usage: 'tomp3',
      desc: 'Ekstrak audio dari video/GIF menjadi MP3.'
    },
    {
      name: 'tovn',
      usage: 'tovn',
      desc: 'Ubah audio dari video/GIF menjadi Voice Note (OGG/Opus).'
    }
  ],

  async run(ctx) {
    switch (ctx.command) {
      case 'gifaudio': {
        const pair = await resolvePair(ctx, ['video']);
        if (pair.status !== 'ready') {
          return ctx.reply(
            pairingMessage(pair.status, { prefix: ctx.prefix, command: 'gifaudio', visualHint: 'GIF/video' })
          );
        }
        const video = await ctx.download(pair.visual);
        const mp4 = await mergeVideoAudio(video, pair.audioBuffer);
        return ctx.send({ video: mp4, mimetype: 'video/mp4', caption: '✅ GIF + audio berhasil digabung.' });
      }

      case 'tomp3': {
        const media = ctx.getMedia(['video', 'audio']);
        if (!media) throw new UserError(`Kirim/reply video atau GIF dengan *${ctx.prefix}tomp3*.`);
        const mp3 = await toAudio(await ctx.download(media), 'mp3');
        return ctx.send({ audio: mp3, mimetype: 'audio/mpeg' });
      }

      case 'tovn': {
        const media = ctx.getMedia(['video', 'audio']);
        if (!media) throw new UserError(`Kirim/reply video atau GIF dengan *${ctx.prefix}tovn*.`);
        const vn = await toAudio(await ctx.download(media), 'opus');
        return ctx.send({ audio: vn, mimetype: 'audio/ogg; codecs=opus', ptt: true });
      }
    }
  }
};
