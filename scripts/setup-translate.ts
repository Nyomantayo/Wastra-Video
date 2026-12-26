/**
 * Pasang penerjemah teks Indonesia <-> Inggris yang berjalan di komputer sendiri. Pilihan; semuanya masuk ke folder aplikasi dan diperiksa checksum-nya:
 *   assets/models/translate/llama/    llama.cpp versi Vulkan (MIT), untuk GPU merek apa pun atau prosesor
 *   assets/models/translate/*.gguf    Hy-MT3 1.8B (Apache-2.0)
 * Aman dijalankan berulang kali. Jalankan: npm run setup-translate
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { TRANSLATE_DIR, TRANSLATE_ENGINE, TRANSLATE_MODEL, TRANSLATE_PROGRAM } from '../server/lib/translate-models.ts';
import { fetchArchive, fetchVerified, main, replaceFolder, requireDisk, run, step } from './setup-lib.ts';

await main(async () => {
  if (process.platform !== 'win32') throw new Error('Pemasangan otomatis ini baru untuk Windows.');
  console.log('Memasang penerjemah teks (sekitar 1,4 GB). Semua disimpan di dalam folder aplikasi ini.');
  step('1/2 Mesin (llama.cpp)');
  const home = path.dirname(TRANSLATE_PROGRAM), mark = path.join(home, 'versi.txt');
  if (existsSync(TRANSLATE_PROGRAM) && existsSync(mark) && readFileSync(mark, 'utf8') === TRANSLATE_ENGINE.build) console.log('  ok   sudah terpasang');
  else {
    await requireDisk(300e6);
    // Hanya program yang dipakai; alat lain di dalam paket itu dilewati.
    await replaceFolder(home, async (tmp) => {
      await fetchArchive(TRANSLATE_ENGINE, tmp, (n) => (/^(llama-server\.exe|[^/]+\.dll|LICENSE[^/]*)$/.test(n) ? n : null));
      if ((await run(path.join(tmp, path.basename(TRANSLATE_PROGRAM)), ['--version'])).code !== 0) throw new Error('Mesin penerjemah tidak bisa dijalankan di komputer ini.');
      writeFileSync(path.join(tmp, 'versi.txt'), TRANSLATE_ENGINE.build);
    });
    console.log('  ok   terpasang');
  }
  step('2/2 Model');
  if (!existsSync(path.join(TRANSLATE_DIR, TRANSLATE_MODEL.name))) await requireDisk(2.5e9);
  await fetchVerified(TRANSLATE_MODEL.url, path.join(TRANSLATE_DIR, TRANSLATE_MODEL.name), TRANSLATE_MODEL.size, TRANSLATE_MODEL.sha256);
  console.log('\nSelesai. Tombol "Terjemahkan" di Teks otomatis sudah bisa dipakai (tidak perlu internet lagi).');
});
