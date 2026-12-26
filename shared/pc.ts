/** Pemeriksaan komputer: dari angka teknis menjadi kalimat yang bisa ditindaklanjuti. Dipakai halaman “Komputer & fitur”. */
export interface Card { name: string; driver: string; /** YYYY-MM-DD */ date: string }
export interface PcInfo {
  version: string; packaged: boolean;
  windows: string; cpu: string; threads: number; ramBytes: number; cards: Card[];
  disk: { path: string; freeBytes: number };
  ffmpeg: { state: 'ok' | 'partial' | 'broken' | 'missing'; version: string; source: 'app' | 'pc' | 'env'; parts: string[]; lacks: string[] };
  gpu: { opencl: boolean; onCpu: boolean; deviceName: string; encoder: 'nvenc' | 'amf' | 'qsv' | 'cpu'; name: string };
}
/** Diisi oleh halaman, karena server tidak tahu dibuka dengan apa. */
/** Angka depan versi FFmpeg yang diuji penuh (npm test dan ekspor). Yang lebih lama ditolak, yang lebih baru boleh dengan catatan. */
export const FFMPEG_TESTED = [8, 9];
/** Build harian tidak bernomor dianggap lebih baru. */
export const ffmpegAge = (version: string): 'old' | 'tested' | 'new' => { const n = Number(/^n?(\d+)\./.exec(version)?.[1] ?? Infinity); return n < FFMPEG_TESTED[0]! ? 'old' : n > FFMPEG_TESTED.at(-1)! ? 'new' : 'tested'; };
export interface BrowserInfo { name: string; version: number; webgl2: boolean; /** nama kartu grafis menurut browser */ renderer: string }
/** Fitur pilihan; daftarnya di server/lib/extras.ts. */
export interface ExtraInfo {
  id: string; name: string; text: string; /** peringatan yang perlu dibaca sebelum memasang */ note?: string; required?: true;
  license: string; licenseUrl?: string; source: string; bytes: number; disk: number; ready: boolean; offered: boolean;
}

export interface Finding {
  id: 'ffmpeg' | 'graphics' | 'encoder' | 'ram' | 'disk' | 'browser';
  /** ok = aman, warn = jalan tetapi ada akibatnya, bad = ada yang tidak bisa dipakai, wait = belum bisa diperiksa */
  tone: 'ok' | 'warn' | 'bad' | 'wait';
  title: string; text: string;
  /** langkah yang bisa dilakukan sendiri */
  todo?: string; link?: { label: string; url: string };
  /** id fitur pilihan yang menyelesaikannya */
  extra?: string;
}

const gb = (n: number) => `${Math.round(n / 1e9)} GB`;
/** Memori dijual dalam kelipatan 1024; tanpa ini PC 16 GB tertulis 17 GB. */
const ram = (n: number) => `Memori ${Math.round(n / 2 ** 30)} GB`;
type Vendor = 'nvidia' | 'amd' | 'intel' | null;
export const vendorOf = (name: string): Vendor => (/nvidia|geforce|quadro|\brtx\b|\bgtx\b/i.test(name) ? 'nvidia' : /\bamd\b|radeon/i.test(name) ? 'amd' : /intel/i.test(name) ? 'intel' : null);
const DRIVER: Record<'nvidia' | 'amd' | 'intel', { label: string; url: string }> = {
  nvidia: { label: 'Unduh driver NVIDIA', url: 'https://www.nvidia.com/Download/index.aspx' },
  amd: { label: 'Unduh driver AMD', url: 'https://www.amd.com/en/support/download/drivers.html' },
  intel: { label: 'Unduh driver Intel', url: 'https://www.intel.com/content/www/us/en/support/detect.html' },
};
/** Windows memakai driver darurat ini bila driver aslinya belum terpasang. */
const BASIC = /basic (display|render)|standard vga/i;

export function checkPc(pc: PcInfo, browser?: BrowserInfo): Finding[] {
  const out: Finding[] = [], f = pc.ffmpeg, g = pc.gpu, noFfmpeg = f.state === 'missing' || (f.state === 'broken' && !f.version);
  // ---------- FFmpeg ----------
  if (noFfmpeg) out.push({ id: 'ffmpeg', tone: 'bad', title: 'FFmpeg belum ada', text: 'FFmpeg adalah program gratis yang membaca rekaman dan membuat video. Tanpa itu, media tidak bisa dimasukkan dan video tidak bisa diekspor.', extra: 'ffmpeg' });
  else if (f.state === 'broken' && ffmpegAge(f.version) === 'old') out.push({ id: 'ffmpeg', tone: 'bad', title: 'FFmpeg di komputer ini terlalu lama', text: `Yang terpasang versi ${f.version.split('-')[0]}, sedangkan aplikasi ini butuh versi ${FFMPEG_TESTED.join(' atau ')}. Pasang FFmpeg dari sini; yang lama tidak diubah.`, extra: 'ffmpeg' });
  else if (f.state === 'broken') out.push({ id: 'ffmpeg', tone: 'bad', title: 'FFmpeg di komputer ini tidak cocok', text: `Versi ${f.version} yang terpasang tidak punya semua bagian yang dibutuhkan, jadi ekspor bisa gagal. Pasang FFmpeg dari sini; yang lama tidak diubah.`, extra: 'ffmpeg' });
  else if (f.state === 'partial') out.push({ id: 'ffmpeg', tone: 'warn', title: 'FFmpeg kurang lengkap', text: `Bisa dipakai mengedit, kecuali: ${f.parts.join(', ')}. Pasang FFmpeg dari sini supaya semuanya jalan; yang lama tidak diubah.`, extra: 'ffmpeg' });
  else if (ffmpegAge(f.version) === 'new' && f.source !== 'app') out.push({ id: 'ffmpeg', tone: 'ok', title: `FFmpeg ${f.version.split('-')[0]} siap`, text: `Versi ini lebih baru dari yang sudah diuji (${FFMPEG_TESTED.join(' dan ')}). Bila ekspor gagal, kabari lewat “Laporkan masalah”.` });
  else out.push({ id: 'ffmpeg', tone: 'ok', title: `FFmpeg ${f.version.split('-')[0]} siap`, text: 'Rekaman bisa dibaca dan video bisa diekspor.' });

  // ---------- kartu grafis ----------
  const cards = pc.cards.filter((c) => !BASIC.test(c.name)), vendor = cards.map((c) => vendorOf(c.name)).find((v) => v) ?? null, driver = vendor ? DRIVER[vendor] : undefined;
  if (noFfmpeg) out.push({ id: 'graphics', tone: 'wait', title: 'Kartu grafis belum diperiksa', text: `${cards.length ? `Terlihat ${cards.map((c) => c.name).join(' dan ')}. ` : ''}Kemampuannya diperiksa otomatis setelah FFmpeg terpasang.` });
  else {
    if (g.opencl && !g.onCpu) out.push({ id: 'graphics', tone: 'ok', title: 'Kartu grafis siap', text: `Gambar diolah ${g.deviceName || 'kartu grafismu'}.` });
    else if (g.opencl) out.push({ id: 'graphics', tone: 'warn', title: 'Gambar diolah prosesor', text: 'Semua fitur jalan dan hasilnya sama, tetapi ekspor lama: video Full HD 1 menit butuh sekitar 5 menit atau lebih. Preview tidak terpengaruh.', ...(driver ? { todo: 'Driver kartu grafis terbaru mungkin membuatnya bisa dipakai.', link: driver } : {}) });
    else if (!cards.length && pc.cards.length) out.push({ id: 'graphics', tone: 'bad', title: 'Driver kartu grafis belum terpasang', text: 'Windows memakai driver darurat, jadi video belum bisa diekspor dan preview tersendat.', todo: 'Buka Pengaturan > Windows Update > Opsi lanjutan > Pembaruan opsional, pasang driver tampilannya, lalu nyalakan ulang komputer. Atau pasang pengolah gambar tanpa kartu grafis di bawah.', extra: 'opencl-cpu' });
    else out.push({ id: 'graphics', tone: 'bad', title: 'Kartu grafis belum bisa dipakai', text: `Kamu bisa mengedit dan melihat preview, tetapi belum bisa mengekspor: ${cards.length ? cards.map((c) => c.name).join(' dan ') : 'kartu grafismu'} tidak menyediakan OpenCL, bagian driver yang mengolah gambar.`, todo: `Pasang driver terbaru, nyalakan ulang komputer, lalu periksa lagi. Kalau tetap tidak bisa, pasang pengolah gambar tanpa kartu grafis di bawah.`, link: driver, extra: 'opencl-cpu' });

    // ---------- pembuat video ----------
    if (g.encoder !== 'cpu') out.push({ id: 'encoder', tone: 'ok', title: 'Ekspor dibantu kartu grafis', text: `Video dibuat dengan ${g.name}, jadi ekspor cepat.` });
    else out.push({ id: 'encoder', tone: 'warn', title: 'Video dibuat prosesor', text: 'Hasilnya sama bagus, hanya ekspornya lebih lama.', ...(vendor === 'nvidia' ? { todo: 'Kartu NVIDIA biasanya bisa membantu. Coba pasang driver terbaru.', link: DRIVER.nvidia } : {}) });
  }

  // ---------- memori, disk ----------
  if (pc.ramBytes < 7e9) out.push({ id: 'ram', tone: 'warn', title: `${ram(pc.ramBytes)}, pas-pasan`, text: 'Cukup untuk video Full HD biasa. Video 4K dan 360 bisa tersendat atau gagal.', todo: 'Tutup aplikasi lain, terutama browser dengan banyak tab, sebelum mengekspor.' });
  else out.push({ id: 'ram', tone: 'ok', title: ram(pc.ramBytes), text: pc.ramBytes < 14e9 ? 'Cukup. Untuk video 360, tutup aplikasi lain saat mengekspor.' : 'Cukup untuk video 4K dan 360.' });
  const free = pc.disk.freeBytes, space = { todo: 'Kosongkan ruang, atau pindahkan tempat penyimpanan ke drive lain lewat tombol Penyimpanan di halaman depan.' };
  if (free < 8e9) out.push({ id: 'disk', tone: 'bad', title: `Sisa ruang tinggal ${gb(free)}`, text: 'Tidak cukup untuk memasukkan media dan mengekspor. Aplikasi selalu menyisakan 5 GB supaya Windows tetap lancar.', ...space });
  else if (free < 30e9) out.push({ id: 'disk', tone: 'warn', title: `Sisa ruang ${gb(free)}`, text: 'Cukup untuk video pendek. Rekaman 360 dan video panjang butuh puluhan GB.', ...space });
  else out.push({ id: 'disk', tone: 'ok', title: `Sisa ruang ${gb(free)}`, text: 'Cukup untuk mengedit.' });

  // ---------- browser ----------
  if (browser) {
    const name = `${browser.name}${browser.version ? ` ${browser.version}` : ''}`, chromium = /edge|chrome/i.test(browser.name);
    if (!browser.webgl2) out.push({ id: 'browser', tone: 'bad', title: 'Preview tidak bisa tampil di browser ini', text: `${name} tidak bisa menggambar dengan kartu grafis.`, todo: 'Buka alamat yang sama di Microsoft Edge atau Google Chrome versi terbaru, dan pastikan “Akselerasi grafis” menyala di pengaturannya.' });
    else if (/swiftshader|basic render|llvmpipe|software/i.test(browser.renderer)) out.push({ id: 'browser', tone: 'warn', title: 'Preview akan tersendat', text: `${name} menggambar tanpa bantuan kartu grafis. Hasil ekspor tidak terpengaruh.`, todo: 'Nyalakan “Akselerasi grafis” di pengaturan browser, atau perbarui driver kartu grafis.' });
    else if (!chromium || (browser.version > 0 && browser.version < 120)) out.push({ id: 'browser', tone: 'warn', title: `${name} belum diuji`, text: 'Mungkin jalan, tetapi aplikasi ini dibuat dan diuji untuk Microsoft Edge dan Google Chrome versi baru.', todo: 'Kalau ada yang aneh, buka alamat yang sama di Edge atau Chrome.' });
    else out.push({ id: 'browser', tone: 'ok', title: `${name} cocok`, text: 'Preview digambar dengan bantuan kartu grafis.' });
  }
  return out;
}
/** Kesimpulan satu kalimat. */
export function summary(list: readonly Finding[]): { tone: 'ok' | 'warn' | 'bad'; text: string } {
  const bad = list.filter((f) => f.tone === 'bad'), warn = list.filter((f) => f.tone === 'warn');
  if (bad.length) return { tone: 'bad', text: bad.length === 1 && bad[0]!.id === 'ffmpeg' ? 'Tinggal satu langkah: pasang FFmpeg.' : 'Ada yang perlu dibereskan dulu supaya semua bisa dipakai.' };
  return warn.length ? { tone: 'warn', text: 'Siap dipakai, dengan catatan di bawah.' } : { tone: 'ok', text: 'Komputermu siap dipakai mengedit.' };
}
