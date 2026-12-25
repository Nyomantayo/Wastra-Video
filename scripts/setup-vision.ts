/**
 * Memasang fitur penglihatan (lacak objek, deteksi wajah & orang) HANYA di dalam folder project:
 *   .venv/           opencv-python-headless + onnxruntime + numpy (dipakai bersama fitur suara)
 *   assets/models/   model ONNX, checksum diperiksa
 * Aman dijalankan berulang kali. Jalankan: npm run setup-vision
 */
import path from 'node:path';
import { MODELS, MODELS_DIR, PACKAGES } from '../server/lib/vision/models.ts';
import { ensurePackages, ensureVenv, fetchVerified, requireDisk, step } from './setup-lib.ts';

try {
  console.log('Memasang fitur penglihatan. Semua disimpan di dalam folder project ini.');
  await requireDisk(500e6);
  step('1/3 Menyiapkan Python khusus project (.venv)');
  await ensureVenv();
  step('2/3 Memasang OpenCV dan onnxruntime ke .venv');
  await ensurePackages(PACKAGES, 'sekitar 48 MB');
  step('3/3 Mengunduh model (assets/models)');
  for (const m of MODELS) {
    console.log(`  ${m.label}  [lisensi: ${m.license}]`);
    await fetchVerified(m.url + m.name, path.join(MODELS_DIR, m.name), m.size, m.sha256);
  }
  console.log('\nSelesai. Lacak objek, deteksi, dan sensor otomatis siap dipakai (tidak perlu internet lagi).');
} catch (e) {
  console.error(`\nGAGAL: ${(e as Error).message}`);
  process.exitCode = 1;
}
