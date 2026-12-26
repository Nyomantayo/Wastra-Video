/**
 * Pasang 10 suara AI (Supertonic 3) yang bisa bahasa Indonesia dan Inggris dan boleh dipakai di video berbayar. Pilihan; semuanya masuk ke folder aplikasi
 * dan diperiksa checksum-nya:
 *   .venv/                         Python + ONNX Runtime (sama dengan fitur AI lain)
 *   assets/voices/supertonic-3/    model (OpenRAIL-M)
 * Aman dijalankan berulang kali. Jalankan: npm run setup-voices
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { SUPERTONIC_DIR, SUPERTONIC_FILES, SUPERTONIC_PACKAGES, SUPERTONIC_URL, supertonicReady } from '../server/lib/supertonic.ts';
import { stopTts, synthesize } from '../server/lib/tts.ts';
import { ensurePackages, ensureVenv, fetchVerified, main, requireDisk, step, TOOLS } from './setup-lib.ts';

await main(async () => {
  console.log('Memasang suara AI untuk video berbayar (sekitar 430 MB). Semua disimpan di dalam folder aplikasi ini.');
  if (!supertonicReady()) await requireDisk(900e6);
  step('1/4 Menyiapkan Python khusus aplikasi (.venv)');
  await ensureVenv();
  step('2/4 Paket Python');
  await ensurePackages([...SUPERTONIC_PACKAGES], 'sekitar 30 MB');
  step('3/4 Model suara');
  for (const f of SUPERTONIC_FILES) await fetchVerified(SUPERTONIC_URL + f.name, path.join(SUPERTONIC_DIR, f.name), f.size, f.sha256);
  step('4/4 Uji suara');
  const dir = path.join(TOOLS, '.cache', 'tts'), outFile = path.join(dir, 'contoh-supertonic.wav'), t0 = performance.now();
  mkdirSync(dir, { recursive: true });
  const { duration } = await synthesize('Halo! Suara voice over sudah siap dipakai.', { voice: 'supertonic-f1', outFile });
  console.log(`  ok   ${duration.toFixed(1)} detik suara dibuat dalam ${((performance.now() - t0) / 1000).toFixed(1)} detik`);
  console.log('\nSelesai. Suaranya ada di menu Suara > Ketik naskah (tidak perlu internet lagi).');
  console.log('Lisensi: boleh untuk video yang menghasilkan uang. Syaratnya, penonton diberi tahu bahwa suaranya buatan AI, misalnya di deskripsi video.');
});
stopTts();
