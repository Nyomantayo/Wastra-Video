/**
 * Memasang pengolah gambar OpenCL untuk prosesor (Intel CPU Runtime for OpenCL) di dalam folder aplikasi (tools/opencl-cpu), untuk
 * komputer yang kartu grafisnya tidak bisa dipakai. Juga berjalan di prosesor AMD. Tidak ada yang didaftarkan ke Windows.
 * Aman dijalankan berulang kali. Jalankan: npm run setup-opencl
 */
import { CPU_OPENCL_DIR, gpu } from '../server/lib/gpu.ts';
import { fetchArchive, main, replaceFolder, requireDisk, step } from './setup-lib.ts';

/** Dibagikan Intel sebagai paket PyPI (berkas ZIP biasa); TBB adalah pembagi kerja yang dibutuhkannya. */
const PARTS = [
  { url: 'https://files.pythonhosted.org/packages/76/3f/ebd013cf71936cacead99c5004684d85c9b3c85fdeaf65259754250caa4b/intel_opencl_rt-2026.3.0-py2.py3-none-win_amd64.whl', size: 119_445_699, sha256: '349f47d46219b7575753fdd11444220d25e7d33ab980756e772726c6a3320413' },
  { url: 'https://files.pythonhosted.org/packages/b1/0d/2f9f97ed42fc6960ca3a638dbbddccc32243565f955fb6436f60ac75854b/tbb-2023.3.0-py3-none-win_amd64.whl', size: 436_888, sha256: '5c17113101423a7ca6e6b5054ee45645f552c0c29d55c497d382dadf1bd8060c' },
];
await main(async () => {
  if (process.platform !== 'win32') throw new Error('Skrip ini khusus Windows.');
  console.log('Memasang Intel CPU Runtime for OpenCL (Intel End User License Agreement for Developer Tools).');
  await requireDisk(900e6);
  step('Mengunduh pengolah gambar untuk prosesor');
  await replaceFolder(CPU_OPENCL_DIR, async (tmp) => {
    for (const p of PARTS) await fetchArchive(p, tmp, (n) => /\/Library\/bin\/([^/]+)$/.exec(n)?.[1] ?? (/licens|eula/i.test(n) && /\.txt$/i.test(n) ? `lisensi/${n.split('/').at(-1)}` : null));
  });
  step('Mencobanya');
  process.env.WASTRA_OPENCL = 'cpu'; // kernel aplikasi yang sebenarnya, walau ada kartu grafis
  if (!(await gpu()).opencl) throw new Error('Terpasang, tetapi FFmpeg tidak bisa memakainya di komputer ini. Pastikan FFmpeg sudah dipasang dari aplikasi ini.');
  console.log('\nSelesai. Ekspor sekarang bisa memakai prosesor bila kartu grafis tidak mendukung.');
});
