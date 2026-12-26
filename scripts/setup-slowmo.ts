/**
 * Pasang model gambar antara RIFE v4.6 (MIT) lewat rife-ncnn-vulkan (MIT) untuk gerak lambat yang lebih halus. Pilihan: tanpa ini aplikasi memakai FFmpeg.
 * Paket resminya 430 MB karena memuat belasan model; hanya empat file yang dibutuhkan yang diambil (12 MB), masing-masing diperiksa checksum-nya.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { main, requireDisk, step, TOOLS } from './setup-lib.ts';

const TAG = '20221029', NAME = `rife-ncnn-vulkan-${TAG}-windows`, URL = `https://github.com/nihui/rife-ncnn-vulkan/releases/download/${TAG}/${NAME}.zip`, HOME = join(TOOLS, 'assets', 'models', 'rife');
/** [nama di dalam paket, letak kepala file di dalam zip, ukuran termampat, ukuran asli, sha256 isi asli] */
const FILES: [string, number, number, number, string][] = [
  ['LICENSE', 64, 641, 1093, 'de18cbedb0c3b0d1eeb9ccac3988cdf69c21fa89039cd97dd8846cb68f661f81'],
  ['rife-ncnn-vulkan.exe', 131127431, 2201831, 6974464, '4b970319db2814c82b15fceed8193151560a676a9eb63f20d4877be77b98f44f'],
  ['vcomp140.dll', 431439064, 91040, 181680, '54fe6b087528b33c2969143d811eb62f1bd49071d37de9db0745fc079764d698'],
  ['rife-v4.6/flownet.bin', 421544823, 9891608, 10614320, 'f334ed2260149ce0188a6dcf049844e8b0cdd912e01cbcfb63553157d2508958'],
  ['rife-v4.6/flownet.param', 431436516, 2461, 16749, '28df14d57a225725ee5386f52eba422488450d37c9f40800ed4f62e8ba846692'],
];
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

await main(async () => {
  if (process.platform !== 'win32') throw new Error('Pemasangan otomatis ini untuk Windows. Di sistem lain, gerak lambat halus memakai FFmpeg.');
  step('Model gambar antara untuk gerak lambat (12 MB)');
  await requireDisk(100e6);
  for (const [name, at, packed, size, hash] of FILES) {
    const file = join(HOME, name), kept = existsSync(file) ? readFileSync(file) : null;
    if (kept && sha(kept) === hash) { console.log(`  ok   ${name} sudah ada dan utuh`); continue; }
    const inner = `${NAME}/${name}`, res = await fetch(URL, { headers: { range: `bytes=${at}-${at + 30 + inner.length + 200 + packed}` } });
    if (res.status !== 206) throw new Error(`Gagal mengunduh ${name}: HTTP ${res.status}. Periksa koneksi internet, lalu jalankan lagi.`);
    const b = Buffer.from(await res.arrayBuffer());
    if (b.readUInt32LE(0) !== 0x04034b50 || b.subarray(30, 30 + b.readUInt16LE(26)).toString() !== inner) throw new Error(`Isi paket ${name} tidak sesuai. Coba jalankan lagi.`);
    const from = 30 + b.readUInt16LE(26) + b.readUInt16LE(28), out = inflateRawSync(b.subarray(from, from + packed)), got = sha(out);
    if (out.length !== size || got !== hash) throw new Error(`Unduhan ${name} tidak utuh (checksum ${got}). Coba jalankan lagi.`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.part`, out);
    renameSync(`${file}.part`, file);
    console.log(`  ok   ${name} terunduh, checksum cocok`);
  }
  console.log('\nSelesai. Tombol "Haluskan gerak lambat" sekarang memakai model ini.');
});
