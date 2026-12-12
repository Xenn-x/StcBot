import config from '../config.js';
import { addExif, isAnimatedWebp } from '../lib/exif.js';
import { mediaToSticker, videoToAnimatedWebp, webpToPng } from '../lib/converter.js';
import { UserError } from '../lib/utils.js';

const withWatermark = (webp, packname = config.packname, author = config.author) =>
  addExif(webp, { packname, author });

export default {
  category: 'Sticker & GIF',
  commands: [
    {
      name: 's',
      aliases: ['sticker'],
      usage: 's',
      desc: 'Gambar → stiker statis 512x512 (rasio terjaga, latar transparan). Video/GIF otomatis jadi stiker gerak.'
    },
    {
      name: 'gif',
      usage: 'gif',
      desc: `Video/GIF → stiker animasi (maks. ${config.maxVideoDuration} detik, ${config.stickerFps} FPS, < 1 MB).`
    },
    {
      name: 'wm',
      aliases: ['take'],
      usage: 'wm Pack|Author',
      desc: 'Ubah metadata (nama pack & pembuat) stiker yang di-reply. .take tanpa teks memakai namamu sebagai author.'
    },
    {
      name: 'toimg',
      usage: 'toimg',
      desc: 'Stiker statis → gambar PNG.'
    }
  ],

  async run(ctx) {
    switch (ctx.command) {
      case 's': {
        const media = ctx.getMedia(['image', 'video', 'sticker']);
        if (!media) throw new UserError(`Kirim/reply gambar, video, atau stiker dengan *${ctx.prefix}s*.`);
        const webp = await mediaToSticker(media, await ctx.download(media));
        return ctx.send({ sticker: await withWatermark(webp) });
      }

      case 'gif': {
        const media = ctx.getMedia(['video', 'image']);
        if (!media) throw new UserError(`Kirim/reply video atau GIF dengan *${ctx.prefix}gif*.`);
        if (media.kind === 'image' && media.mimetype !== 'image/gif') {
          throw new UserError(`Itu gambar statis. Gunakan *${ctx.prefix}s* untuk membuat stiker biasa.`);
        }
        const webp = await videoToAnimatedWebp(await ctx.download(media));
        return ctx.send({ sticker: await withWatermark(webp) });
      }

      case 'wm': {
        const media = ctx.getMedia(['sticker']);
        if (!media) throw new UserError('Reply stiker yang ingin diubah metadatanya.');

        let packname;
        let author;
        if (ctx.text) {
          const [pack, ...rest] = ctx.text.split('|');
          packname = pack.trim();
          author = rest.join('|').trim() || config.author;
        } else if (ctx.alias === 'take') {
          packname = config.packname;
          author = ctx.m.pushName || config.author;
        } else {
          throw new UserError(`Format: *${ctx.prefix}wm Nama Pack|Nama Author* (reply stiker).`);
        }
        if (!packname) throw new UserError('Nama pack tidak boleh kosong.');

        const webp = await ctx.download(media);
        return ctx.send({ sticker: await withWatermark(webp, packname, author) });
      }

      case 'toimg': {
        const media = ctx.getMedia(['sticker']);
        if (!media) throw new UserError('Reply stiker statis yang ingin dijadikan gambar.');
        const webp = await ctx.download(media);
        if (await isAnimatedWebp(webp)) {
          throw new UserError('Stiker animasi belum didukung. Gunakan stiker statis.');
        }
        return ctx.send({ image: await webpToPng(webp), caption: '✅ Stiker dikonversi ke PNG.' });
      }
    }
  }
};
