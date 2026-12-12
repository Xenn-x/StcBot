import config from '../config.js';
import { addExif } from '../lib/exif.js';
import { generateBratSticker, generateBratVideo } from '../lib/bratGenerator.js';
import { UserError } from '../lib/utils.js';

export default {
  category: 'Brat Generator',
  commands: [
    {
      name: 'brat',
      usage: 'brat <teks>',
      desc: 'Stiker teks gaya Brat, latar hijau (#8ACE00), font auto-fit + blur tipis.'
    },
    {
      name: 'bratwhite',
      usage: 'bratwhite <teks>',
      desc: 'Stiker teks Brat versi latar putih (#FFFFFF).'
    },
    {
      name: 'bratvid',
      usage: 'bratvid <teks>',
      desc: 'Stiker Brat animasi: teks muncul kata demi kata.'
    }
  ],

  async run(ctx) {
    const text = ctx.text || ctx.quotedText;
    if (!text) {
      throw new UserError(`Format: *${ctx.prefix}${ctx.command} <teks>* (atau reply sebuah teks).`);
    }

    let webp;
    if (ctx.command === 'bratvid') webp = await generateBratVideo(text);
    else webp = await generateBratSticker(text, { white: ctx.command === 'bratwhite' });

    const sticker = await addExif(webp, { packname: config.packname, author: config.author });
    return ctx.send({ sticker });
  }
};
