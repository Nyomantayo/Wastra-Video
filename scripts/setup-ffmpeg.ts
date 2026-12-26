/**
 * Memasang FFmpeg HANYA di dalam folder aplikasi (tools/ffmpeg), diunduh langsung dari pembuatnya. FFmpeg berlisensi GPL 3 dan tidak
 * disertakan di paket Wastra Video. Aman dijalankan berulang kali. Jalankan: npm run setup-ffmpeg
 */
import { FFMPEG_BUILD, checkFfmpeg, forgetFfmpeg } from '../server/lib/ffmpeg-check.ts';
import { FFMPEG_DIR, relocateFfmpeg } from '../server/lib/ffmpeg.ts';
import { fetchArchive, main, replaceFolder, requireDisk, step } from './setup-lib.ts';

await main(async () => {
  if (process.platform !== 'win32') throw new Error('Skrip ini khusus Windows. Pasang FFmpeg 8 dari pengelola paket sistemmu.');
  console.log(`Memasang FFmpeg ${FFMPEG_BUILD.version} (lisensi GPL 3) dari ${FFMPEG_BUILD.page}`);
  await requireDisk(700e6);
  step('Mengunduh FFmpeg');
  await replaceFolder(FFMPEG_DIR, async (tmp) => {
    const list = await fetchArchive(FFMPEG_BUILD, tmp, (n) => {
      const name = n.slice(n.indexOf('/') + 1);
      return name === 'LICENSE' || name === 'README.txt' ? name : /^bin\/(?!ffplay)[^/]+$/.test(name) ? name.slice(4) : null;
    });
    if (!list.includes('ffmpeg.exe') || !list.includes('ffprobe.exe')) throw new Error('Isi arsip FFmpeg tidak seperti yang diharapkan.');
  });
  step('Memeriksa kelengkapannya');
  delete process.env.FFMPEG_PATH; delete process.env.FFPROBE_PATH; // yang diperiksa yang baru dipasang
  relocateFfmpeg(); forgetFfmpeg();
  const s = await checkFfmpeg();
  if (s.state !== 'ok') throw new Error(`FFmpeg terpasang tetapi tidak berjalan semestinya (${s.lacks.join(', ') || s.state}). Mungkin diblokir antivirus.`);
  console.log(`\nSelesai. FFmpeg ${s.version} siap dipakai.`);
});
