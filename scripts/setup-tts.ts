/**
 * Memasang suara voice over offline (Piper) HANYA di dalam folder aplikasi:
 *   .venv/           Python terpisah berisi piper-tts + onnxruntime
 *   assets/voices/   model suara, satu folder per suara
 *   .cache/pip/      cache unduhan pip
 * Aman dijalankan berulang kali: yang sudah benar dilewati, tidak ada file yang dihapus.
 *
 * Jalankan: npm run setup-tts
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { PACKAGES, stopTts, synthesize, VOICES, VOICES_DIR } from '../server/lib/tts.ts';
import { ensurePackages, ensureVenv, fetchVerified, main, requireDisk, step, TOOLS } from './setup-lib.ts';

await main(async () => {
  console.log('Memasang voice over offline (Piper). Semua disimpan di dalam folder aplikasi ini.');
  await requireDisk(600e6);
  step('1/4 Menyiapkan Python khusus aplikasi (.venv)');
  await ensureVenv();
  step('2/4 Memasang piper-tts dan onnxruntime ke .venv');
  await ensurePackages(PACKAGES, 'sekitar 70 MB');
  step('3/4 Mengunduh model suara (assets/voices)');
  for (const v of VOICES) {
    console.log(`  ${v.label}  [lisensi: ${v.license}]`);
    for (const f of v.files) await fetchVerified(v.baseUrl + f.name, path.join(VOICES_DIR, v.id, f.name), f.size, f.sha256);
  }
  step('4/4 Uji suara');
  const outDir = path.join(TOOLS, '.cache', 'tts');
  await mkdir(outDir, { recursive: true });
  for (const v of VOICES) {
    const outFile = path.join(outDir, `contoh-${v.id}.wav`), t0 = performance.now();
    const { duration } = await synthesize(v.lang.startsWith('id') ? 'Halo! Suara voice over sudah siap dipakai.' : 'Hello! The voice over is ready to use.', { voice: v.id, outFile });
    console.log(`  ok   ${v.label}: ${duration.toFixed(1)} detik suara dibuat dalam ${((performance.now() - t0) / 1000).toFixed(1)} detik`);
  }
  console.log('\nSelesai. Voice over siap dipakai di editor (tidak perlu internet lagi).');
  console.log('Perhatikan lisensi: suara Indonesia hanya untuk karya NON-KOMERSIAL (CC BY-NC-SA 4.0). Lihat docs/AI-AGENT.md.');
});
stopTts();
