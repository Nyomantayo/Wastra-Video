/**
 * Membuat paket siap pakai untuk Windows: dist/Wastra-Video-<versi>-windows-x64.zip. Pemakai cukup mengekstrak lalu klik dua kali
 * "Wastra Video.bat"; tidak perlu memasang Node.js, npm, atau apa pun. FFmpeg (GPL) dan model AI tidak ikut: diunduh dari aplikasi.
 *
 *   Wastra Video/
 *     Wastra Video.bat, Baca saya dulu.txt
 *     app/<versi>/    kode, tampilan jadi, node.exe, node_modules yang dibutuhkan saat berjalan. Diganti utuh saat memperbarui.
 *     tools/          dibuat aplikasi: FFmpeg dan fitur pilihan. Tidak pernah ditimpa.
 *
 * Jalankan setelah `npm run build`: npm run package
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { download, sha256, type Remote } from '../server/lib/download.ts';
import { unzip } from '../server/lib/zip.ts';

const ROOT = join(import.meta.dirname, '..'), NAME = 'Wastra Video';
/** Rilis LTS resmi. Sidik jarinya dari https://nodejs.org/dist/v24.24.0/SHASUMS256.txt; ganti versi dan sidik jari bersamaan. */
const NODE: Remote & { version: string } = { version: '24.24.0', url: 'https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip', size: 37_858_374, sha256: '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc' };
/** Lisensi yang boleh ikut dibagikan. Paket baru dengan lisensi lain menghentikan pembuatan, supaya diperiksa orang dulu. */
const ALLOWED = new Set(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'BlueOak-1.0.0']);
const PLATFORM = '@napi-rs/canvas-win32-x64-msvc';

const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string };
const out = join(ROOT, 'dist'), top = join(out, 'paket', NAME), app = join(top, 'app', version);
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true, recursive: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
const crlf = (s: string) => s.replace(/\r?\n/g, '\r\n');
const say = (s: string) => console.log(`> ${s}`);

// ---------- paket npm ----------
interface Locked { version: string; license?: string; os?: string[]; dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> }
const lock = (JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as { packages: Record<string, Locked> }).packages;
/** Paket yang diimpor langsung oleh kode di folder-folder ini. */
export function imported(dirs: readonly string[]): string[] {
  const names = new Set<string>();
  for (const f of dirs.flatMap((d) => files(join(ROOT, d))).filter((x) => /\.tsx?$/.test(x)))
    for (const m of readFileSync(f, 'utf8').matchAll(/(?:^\s*import\s+|^\s*(?:import|export)\b[^'"`;=]*\bfrom\s+|\bimport\()'((?:@[\w-]+\/)?\w[\w.-]*)(?:\/[^']*)?'/gm)) names.add(m[1]!);
  return [...names].sort();
}
/** Cara Node mencari paket: dari folder terdalam ke atas. */
function locate(from: string, name: string): string | null {
  for (let at = from; ;) {
    const key = `${at ? `${at}/` : ''}node_modules/${name}`;
    if (lock[key]) return key;
    if (!at) return null;
    at = at.slice(0, Math.max(0, at.lastIndexOf('node_modules/') - 1));
  }
}
/** Semua paket yang ikut terbawa oleh `names`, menurut package-lock.json. */
export function closure(names: readonly string[]): string[] {
  const seen = new Set<string>(), visit = (key: string | null, need: string) => {
    if (!key) throw new Error(`${need} tidak ada di package-lock.json`);
    const p = lock[key]!;
    if (seen.has(key) || (p.os && !key.endsWith(PLATFORM))) return;
    seen.add(key);
    for (const d of Object.keys(p.dependencies ?? {})) visit(locate(key, d), d);
    for (const d of Object.keys(p.optionalDependencies ?? {})) { const k = locate(key, d); if (k) visit(k, d); }
  };
  for (const n of names) visit(locate('', n), n);
  return [...seen].sort();
}
/** node_modules bisa berada di folder induk (worktree), jadi dicari dari paket yang pasti ada. */
const MODULES = join(dirname(createRequire(import.meta.url).resolve('@napi-rs/canvas/package.json')), '../../..');
const source = (key: string) => join(MODULES, ...key.split('/'));
const USELESS = /\.(d\.[cm]?ts|map|md|markdown|flow|tsbuildinfo)$/i, LICENSE = /^(licen[cs]e|copying|notice)/i;

// ---------- lisensi ----------
function notices(shipped: readonly string[], bundled: readonly string[], node: string): string {
  const line = '='.repeat(100), part = (title: string, text: string) => `${line}\n${title}\n${line}\n\n${text.replace(/\r/g, '').trim()}\n`, parts: string[] = [];
  for (const key of [...new Set([...shipped, ...bundled])].sort()) {
    const dir = source(key), p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string; version: string; license?: string; author?: string | { name?: string }; homepage?: string; repository?: string | { url?: string } };
    if (p.version !== lock[key]!.version) throw new Error(`${p.name} yang terpasang versi ${p.version}, seharusnya ${lock[key]!.version}. Jalankan npm ci.`);
    if (!ALLOWED.has(p.license ?? '')) throw new Error(`Lisensi ${p.name} (${p.license ?? 'tidak tertulis'}) belum diperiksa. Bila boleh dibagikan, tambahkan ke ALLOWED di scripts/make-package.ts.`);
    const texts = readdirSync(dir).filter((f) => LICENSE.test(f) && !/\.[cm]?[jt]s$/.test(f)).map((f) => readFileSync(join(dir, f), 'utf8'));
    const who = typeof p.author === 'string' ? p.author : p.author?.name, home = p.homepage ?? (typeof p.repository === 'string' ? p.repository : p.repository?.url) ?? `https://www.npmjs.com/package/${p.name}`;
    // Sebagian kecil paket hanya menulis nama lisensinya. Nama pembuat dan alamatnya dicantumkan sebagai gantinya.
    parts.push(part(`${p.name} ${p.version}  (${p.license})`, texts.length ? texts.join('\n\n') : `Released under the ${p.license} license by ${who ?? `the ${p.name} authors`}. Source: ${home}`));
  }
  const sbom = JSON.parse(readFileSync(join(source(`node_modules/${PLATFORM}`), 'sbom.cdx.json'), 'utf8')) as { components: { type: string; name: string; version?: string; licenses?: { expression?: string; license?: { id?: string } }[] }[] };
  const inside = sbom.components.filter((c) => c.type === 'library').map((c) => `${c.name} ${c.version ?? ''}  ${c.licenses?.[0]?.expression ?? c.licenses?.[0]?.license?.id ?? 'see its repository'}`), text = (f: string) => readFileSync(join(ROOT, 'scripts/licenses', f), 'utf8');
  return [
    `Third-party software in the ${NAME} ${version} package for Windows`, '',
    `${NAME} itself is released under the MIT License (see LICENSE). This file is generated by scripts/make-package.ts from the files that are really in the package.`,
    'Fonts: see assets/fonts/LISENSI.md. Sound effects: CC0 1.0. FFmpeg and the AI models are not in this package; they are downloaded from their makers when you ask for them.', '',
    part(`Node.js ${NODE.version}  (node.exe)`, node), ...parts,
    part('Libraries compiled into @napi-rs/canvas', `${inside.join('\n')}\n\nSource code of each Rust crate: https://crates.io/crates/<name>. MPL-2.0 crates are used unmodified.`),
    part('License texts for the libraries above', text('native.txt')), part('Apache License 2.0', text('Apache-2.0.txt')), part('Mozilla Public License 2.0', text('MPL-2.0.txt')),
  ].join('\n');
}

// ---------- isi paket ----------
/** Ikon Windows: beberapa ukuran PNG dalam satu berkas, supaya tajam di Desktop maupun di bilah tugas. */
export async function icon(png: string): Promise<Buffer> {
  const image = await loadImage(png), sizes = [16, 24, 32, 48, 64, 128, 256], head = Buffer.alloc(6 + 16 * sizes.length);
  const list = sizes.map((s) => { const c = createCanvas(s, s), x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(image, 0, 0, s, s); return c.toBuffer('image/png'); });
  head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let at = head.length;
  list.forEach((b, i) => { const p = 6 + 16 * i, s = sizes[i]! % 256; head[p] = s; head[p + 1] = s; head.writeUInt16LE(1, p + 4); head.writeUInt16LE(32, p + 6); head.writeUInt32LE(b.length, p + 8); head.writeUInt32LE(at, p + 12); at += b.length; });
  return Buffer.concat([head, ...list]);
}
const LAUNCHER = `@echo off
chcp 65001 >nul
title ${NAME}
cd /d "%~dp0"
if not exist "app\\${version}\\node.exe" (
  echo File aplikasinya tidak ditemukan.
  echo Kalau ini dibuka langsung dari dalam file ZIP: klik kanan file ZIP-nya, pilih "Ekstrak Semua",
  echo lalu klik dua kali "${NAME}" dari folder hasil ekstraknya.
  pause
  exit /b 1
)
"app\\${version}\\node.exe" "app\\${version}\\scripts\\start.ts" || pause
`;
const README = `${NAME.toUpperCase()} ${version}
Editor video biasa dan 360 derajat. Semua diproses di komputermu, tanpa akun dan tanpa unggah.


CARA MEMBUKA
1. Pastikan semua isi file ZIP sudah diekstrak ke satu folder (klik kanan file ZIP, pilih "Ekstrak Semua").
2. Klik dua kali "${NAME}" (di beberapa komputer tertulis "${NAME}.bat").
3. Kalau muncul "Windows melindungi PC Anda": klik "Info selengkapnya", lalu "Tetap jalankan".
   Peringatan itu muncul karena aplikasi gratis ini tidak memakai sertifikat berbayar.
4. Jendela hitam terbuka, lalu ${NAME} muncul. Biarkan jendela hitamnya terbuka selama mengedit (boleh dikecilkan).
   Menutup jendela hitam berarti mematikan ${NAME}.

Saat pertama kali dibuka, aplikasi memeriksa komputermu dan menawarkan mengunduh FFmpeg (sekitar 106 MB), program gratis
yang membaca dan membuat video. Butuh internet hanya untuk itu dan untuk fitur pilihan.


DI MANA PROYEKKU
Di folder Video > ${NAME}. Tempatnya bisa dipindah lewat tombol Penyimpanan di dalam aplikasi.
Proyek tidak disimpan di folder ini, jadi aman saat aplikasi diperbarui atau dihapus.


MEMPERBARUI
Tutup ${NAME}, lalu ekstrak ZIP versi baru ke tempat yang sama (pilih "Ganti file"), atau ke folder lain.
FFmpeg, fitur yang sudah diunduh, proyek, dan pengaturanmu tetap dipakai.


MENGHAPUS
Tutup ${NAME}, lalu hapus folder ini. Proyekmu di folder Video tidak ikut terhapus.


BANTUAN: https://github.com/Nyomantayo/Wastra-Video
Lisensi: MIT. Daftar perangkat lunak pihak ketiga ada di app\\${version}\\LISENSI-PIHAK-KETIGA.txt
`;

async function make(): Promise<void> {
  const t0 = Date.now(), dist = join(ROOT, 'web/dist');
  if (process.platform !== 'win32') throw new Error('Paket ini khusus Windows; buat di Windows.');
  if (!existsSync(join(dist, 'index.html'))) throw new Error('Tampilan belum dibuat. Jalankan dulu: npm run build');
  rmSync(join(out, 'paket'), { recursive: true, force: true });
  mkdirSync(app, { recursive: true });

  say('Menyalin kode');
  // Hanya file yang tercatat di git: catatan, cache, dan file pribadi di folder kerja tidak mungkin ikut.
  const tracked = execFileSync('git', ['ls-files', '-z', 'LICENSE', 'package.json', 'server', 'shared', 'scripts', 'assets', 'docs'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
  const skip = /^(assets\/brand\/|docs\/images\/|scripts\/(installer|licenses|make-|check-package|ci-reporter))/;
  for (const f of tracked) if (!skip.test(f)) cpSync(join(ROOT, f), join(app, f));
  cpSync(dist, join(app, 'web/dist'), { recursive: true });

  say('Menyalin paket npm yang dipakai saat berjalan');
  const shipped = closure(imported(['server', 'shared', 'scripts'])), bundled = closure(imported(['web/src', 'shared']));
  for (const key of shipped) {
    const from = source(key);
    cpSync(from, join(app, key), { recursive: true, filter: (f) => { const r = relative(from, f); return !r.split(sep).includes('node_modules') && (LICENSE.test(basename(f)) || !USELESS.test(f)); } });
  }
  // Zod juga membawa kode sumbernya; yang dijalankan hanya hasil jadinya.
  rmSync(join(app, 'node_modules/zod/src'), { recursive: true, force: true });

  say(`Mengambil Node.js ${NODE.version}`);
  const zip = join(ROOT, '.cache/paket', basename(NODE.url));
  await download(NODE, zip);
  let license = '';
  await unzip(zip, app, (n) => (n.endsWith('/node.exe') && n.split('/').length === 2 ? 'node.exe' : /^[^/]+\/LICENSE$/.test(n) ? 'LISENSI-NODE.txt' : null));
  license = readFileSync(join(app, 'LISENSI-NODE.txt'), 'utf8');
  rmSync(join(app, 'LISENSI-NODE.txt'));

  say('Menulis keterangan lisensi dan pembuka');
  writeFileSync(join(app, 'LISENSI-PIHAK-KETIGA.txt'), crlf(notices(shipped, bundled, license)));
  writeFileSync(join(app, 'paket.json'), JSON.stringify({ app: 'wastra-video', version, node: NODE.version }));
  writeFileSync(join(app, 'logo.ico'), await icon(join(ROOT, 'assets/brand/logo.png')));
  writeFileSync(join(top, `${NAME}.bat`), crlf(LAUNCHER));
  writeFileSync(join(top, 'Baca saya dulu.txt'), `\uFEFF${crlf(README)}`);

  const all = files(top), longest = all.map((f) => relative(join(out, 'paket'), f)).sort((a, b) => b.length - a.length)[0]!;
  // Penjelajah Windows menolak alamat di atas 260 huruf; sisakan tempat untuk C:\\Users\\<nama>\\Downloads\\<nama zip>.
  if (longest.length > 150) throw new Error(`Alamat terlalu panjang untuk diekstrak di Windows: ${longest}`);
  const forbidden = all.filter((f) => ['.onnx', '.bin', '.insv', '.mp4', '.mov', '.env'].includes(extname(f).toLowerCase()) || /ff(mpeg|probe)\.exe$/i.test(f));
  if (forbidden.length) throw new Error(`File ini tidak boleh ikut dibagikan: ${forbidden.join(', ')}`);

  say('Memampatkan');
  const file = join(out, `Wastra-Video-${version}-windows-x64.zip`);
  rmSync(file, { force: true });
  execFileSync(join(process.env.SystemRoot ?? 'C:/Windows', 'System32/tar.exe'), ['-a', '-cf', file, '-C', join(out, 'paket'), NAME]);
  const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
  console.log(`\n${file}\n  ${mb(statSync(file).size)}, setelah diekstrak ${mb(all.reduce((n, f) => n + statSync(f).size, 0))} dalam ${all.length} file\n  alamat terpanjang ${longest.length} huruf, ${shipped.length} paket npm\n  sha256 ${await sha256(file)}\n  selesai dalam ${((Date.now() - t0) / 1000).toFixed(0)} detik`);
}
if (import.meta.main) await make().catch((e: Error) => { console.error(`GAGAL: ${e.message}`); process.exitCode = 1; });
