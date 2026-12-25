/**
 * Mengunduh font bawaan dari Google Fonts ke assets/fonts (hanya yang belum ada) beserta keterangan lisensinya.
 * Jalankan: npm run setup-fonts
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUILTIN_FONTS } from '../shared/fonts.ts';

const DIR = join(import.meta.dirname, '..', 'assets', 'fonts'), RAW = 'https://raw.githubusercontent.com/google/fonts/main';
const get = async (url: string) => { const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/4.0' } }); if (!r.ok) throw new Error(`${r.status} ${url}`); return r; };
mkdirSync(join(DIR, 'lisensi'), { recursive: true });
const notes: string[] = [], failed: string[] = [];

async function family(f: (typeof BUILTIN_FONTS)[number]): Promise<void> {
  const want = f.faces.map((x) => `${x.italic ? 1 : 0},${x.bold ? 700 : 400}`).sort().join(';');
  const missing = f.faces.filter((x) => !existsSync(join(DIR, `${x.face}.ttf`)));
  if (missing.length) {
    const css = await (await get(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(f.name)}:ital,wght@${want}`).catch(() => get(`https://fonts.googleapis.com/css2?family=${encodeURIComponent(f.name)}:wght@${f.faces.map((x) => (x.bold ? 700 : 400)).join(';')}`))).text();
    const files = [...css.matchAll(/font-style: (\w+);\s*font-weight: (\d+);[^}]*?src: url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.ttf)\)/g)];
    for (const x of missing) {
      const url = files.find((m) => (m[1] === 'italic') === x.italic && (m[2] === '700') === x.bold)?.[3];
      if (!url) throw new Error(`${x.face} tidak ada di Google Fonts`);
      writeFileSync(join(DIR, `${x.face}.ttf`), Buffer.from(await (await get(url)).arrayBuffer()));
    }
  }
  const id = f.name.toLowerCase().replace(/ /g, '');
  for (const [dir, file, name] of [['ofl', 'OFL.txt', 'SIL Open Font License 1.1'], ['apache', 'LICENSE.txt', 'Apache License 2.0']] as const) {
    const r = await fetch(`${RAW}/${dir}/${id}/${file}`);
    if (!r.ok) continue;
    const text = await r.text(), owner = dir === 'ofl' ? text.split('\n').find((l) => /copyright/i.test(l))?.trim() : '';
    writeFileSync(join(DIR, 'lisensi', `${id}.txt`), text);
    notes.push(`| ${f.name} | [${name}](lisensi/${id}.txt) | ${(owner || 'lihat teks lisensinya').replace(/\|/g, '/').replace(/,$/, '')} |`);
    return;
  }
  throw new Error(`lisensi ${f.name} tidak ditemukan`);
}
for (let i = 0; i < BUILTIN_FONTS.length; i += 6) await Promise.all(BUILTIN_FONTS.slice(i, i + 6).map((f) => family(f).catch((e: Error) => failed.push(`${f.name}: ${e.message}`))));
writeFileSync(join(DIR, 'LISENSI.md'), `# Lisensi font\n\nSemua font berasal dari Google Fonts dan boleh dipakai gratis di video, termasuk video komersial. Font tidak boleh dijual sebagai font tersendiri.\n\nTeks lisensi lengkap tiap font ada di folder [lisensi](lisensi). Kalau kamu membagikan font ini lagi, sertakan juga teks lisensinya.\n\n| Font | Lisensi | Pemilik |\n|---|---|---|\n${notes.sort().join('\n')}\n`);
console.log(`${BUILTIN_FONTS.length - failed.length} dari ${BUILTIN_FONTS.length} font siap.`);
if (failed.length) { console.error(failed.join('\n')); process.exit(1); }
