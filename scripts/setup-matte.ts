/**
 * Pasang penghapus latar tanpa layar hijau. Pilihan; semuanya masuk ke folder aplikasi dan diperiksa checksum-nya:
 *   .venv/                  Python + ONNX Runtime + OpenCV (sama dengan fitur penglihatan)
 *   .venv/ort-directml/     ONNX Runtime untuk GPU merek apa pun (khusus Windows)
 *   assets/models/matte/    Longpipe xl dan BiRefNet lite (keduanya MIT)
 * Aman dijalankan berulang kali. Jalankan: npm run setup-matte
 */
import path from 'node:path';
import { GPU_PACKAGE, GPU_RUNTIME, MATTE_DIR, MATTE_FILES, MATTE_PACKAGES, matteGpu } from '../server/lib/matte-models.ts';
import { ensurePackages, ensureVenv, fetchVerified, main, pip, requireDisk, step } from './setup-lib.ts';

await main(async () => {
  console.log('Memasang penghapus latar video (sekitar 210 MB). Semua disimpan di dalam folder aplikasi ini.');
  await requireDisk(900e6);
  step('1/4 Menyiapkan Python khusus aplikasi (.venv)');
  await ensureVenv();
  step('2/4 Paket Python');
  await ensurePackages([...MATTE_PACKAGES], 'sekitar 70 MB');
  step('3/4 Pemercepat GPU');
  if (process.platform !== 'win32') console.log('  -    dilewati: DirectML hanya ada di Windows. Di sistem lain prosesnya memakai prosesor.');
  else if (matteGpu()) console.log('  ok   sudah terpasang');
  // Tanpa ini fiturnya tetap jalan, hanya jauh lebih lambat; jadi pemasangan tidak digagalkan.
  else await pip([GPU_PACKAGE], 'sekitar 25 MB', ['--no-deps', '--target', GPU_RUNTIME]).catch((e: Error) => console.log(`  !    gagal, prosesnya nanti memakai prosesor saja: ${e.message.slice(-300)}`));
  step('4/4 Model');
  for (const f of MATTE_FILES) await fetchVerified(f.url, path.join(MATTE_DIR, f.name), f.size, f.sha256);
  console.log('\nSelesai. Tombol "Hapus latar" di pengaturan klip dan video kecil sudah bisa dipakai (tidak perlu internet lagi).');
});
