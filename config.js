export default {
  // Daftar awalan perintah yang dikenali bot
  prefix: ['.', '!', '/'],

  // Watermark default metadata stiker
  packname: 'Sticker Maker Bot',
  author: 'Created by Bot',

  // Pengaturan media & stiker
  maxVideoDuration: 7,         // Maksimal durasi stiker gerak (detik) agar < 1MB
  stickerFps: 15,              // Frame rate stiker gerak
  maxStickerBytes: 1_000_000,  // Batas ukuran stiker animasi (< 1 MB)
  autoStickerAudio: true,      // Otomatis balas VN saat stiker terdaftar dikirim

  // Batas keamanan & performa
  maxInputSize: 25 * 1024 * 1024, // Ukuran media masuk maksimal (byte)
  maxInputVideoDuration: 60,      // Video sumber lebih panjang dari ini ditolak (detik)
  maxAudioDuration: 180,          // Audio/VN maksimal yang diproses (detik)
  cooldownMs: 2000,               // Jeda antar perintah per pengguna
  maxConcurrent: 3,               // Jumlah proses berat (FFmpeg/Sharp) bersamaan
  maxMessageAge: 60,              // Abaikan pesan lebih tua dari ini (detik)
  ffmpegTimeout: 120_000,         // Batas waktu satu proses FFmpeg (ms)

  // Pengaturan default Brat Generator
  brat: {
    defaultBg: '#8ACE00',      // Hijau khas Brat
    altBg: '#FFFFFF',          // Putih (.bratwhite)
    textColor: '#000000',
    blurRadius: 1.4,
    animFps: 2.5,              // Kecepatan muncul kata pada .bratvid
    holdFrames: 3,             // Berapa frame terakhir ditahan di .bratvid
    maxChars: 200,
    maxVideoWords: 30,
    // Font sempit khas Brat. Opsional: taruh file .ttf lalu isi fontFile,
    // mis. './assets/fonts/ArialNarrow.ttf'
    fontFamily: '"Arial Narrow", "Liberation Sans Narrow", "Nimbus Sans Narrow", Arial, "DejaVu Sans", sans-serif',
    fontFile: null
  },

  // Direktori penyimpanan
  tempDir: './temp',
  sessionDir: './session',
  dbDir: './database',
  audioDir: './database/audio_files',
  stickerAudioDb: './database/sticker_audio.json'
};
