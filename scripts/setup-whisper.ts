/**
 * Memasang pengenal ucapan untuk teks otomatis dan "Edit lewat teks" HANYA di dalam folder project (assets/models/whisper, sekitar 635 MB).
 * Aman dijalankan berulang kali. Jalankan: npm run setup-whisper
 */
import path from 'node:path';
import { WHISPER_DIR, WHISPER_FILES } from '../server/lib/whisper.ts';
import { fetchVerified, requireDisk, step } from './setup-lib.ts';

try {
  console.log('Memasang pengenal ucapan (Whisper). Semua disimpan di dalam folder project ini.');
  await requireDisk(2e9);
  step('Mengunduh model');
  for (const f of WHISPER_FILES) {
    console.log(`  ${f.name}  [lisensi: ${f.license}]`);
    await fetchVerified(f.url, path.join(WHISPER_DIR, f.name), f.size, f.sha256);
  }
  console.log('\nSelesai. Teks otomatis dan "Edit lewat teks" siap dipakai (tidak perlu internet lagi).');
} catch (e) {
  console.error(`\nGAGAL: ${(e as Error).message}`);
  process.exitCode = 1;
}
