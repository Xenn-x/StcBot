import config from '../config.js';

const CATEGORY_ORDER = ['Sticker & GIF', 'Brat Generator', 'Sticker Audio', 'GIF & Audio', 'Utilitas Sistem'];

export default {
  category: 'Utilitas Sistem',
  commands: [
    {
      name: 'menu',
      aliases: ['help'],
      usage: 'menu',
      desc: 'Menampilkan daftar perintah bot.',
      silent: true
    }
  ],
  notes: [
    `Multi-prefix: ${config.prefix.join('  ')} bisa dipakai bersamaan.`,
    'Perintah bisa lewat caption media langsung maupun dengan me-reply pesan media.'
  ],

  async run(ctx) {
    const p = ctx.prefix;
    const groups = new Map();
    for (const plugin of ctx.plugins) {
      if (!groups.has(plugin.category)) groups.set(plugin.category, { commands: [], notes: [] });
      const group = groups.get(plugin.category);
      group.commands.push(...plugin.commands);
      group.notes.push(...(plugin.notes ?? []));
    }

    const rank = (name) => (CATEGORY_ORDER.includes(name) ? CATEGORY_ORDER.indexOf(name) : CATEGORY_ORDER.length);
    const sections = [...groups.entries()]
      .sort(([a], [b]) => rank(a) - rank(b))
      .map(([name, { commands, notes }]) => {
        const lines = commands.map((c) => {
          const aliases = (c.aliases ?? []).map((a) => `${p}${a}`).join(' / ');
          return `• *${p}${c.usage}*${aliases ? ` / ${aliases}` : ''}\n  ${c.desc}`;
        });
        const noteLines = notes.map((n) => `  _${n}_`);
        return [`*${name}*`, ...lines, ...noteLines].join('\n');
      });

    await ctx.reply([`*🎨 ZyuSticker*`, ...sections].join('\n\n'));
  }
};
