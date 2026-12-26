/** Sampul (thumbnail) dan paket unggah YouTube. Tidak ada yang diunggah: berkasnya disimpan di folder hasil. */
import { closeSync, existsSync, openSync, readSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createCanvas, loadImage, type SKRSContext2D } from '@napi-rs/canvas';
import '../lib/raster.ts'; // mendaftarkan font
import { body, on, oneOf } from '../http.ts';
import { captionText, guessLanguage, toSrt, type Lang } from '../lib/captions.ts';
import { UserError } from '../lib/errors.ts';
import { ffmpeg } from '../lib/ffmpeg.ts';
import { Graph } from '../lib/graph.ts';
import { listJobs } from '../lib/jobs.ts';
import { DIR, ROOT } from '../lib/paths.ts';
import { findMedia, getMedia, getProject } from '../lib/store.ts';
import { spokenInfo, voiceInfo } from '../lib/tts.ts';
import { exportInfo } from '../render.ts';
import { cameraAt } from '../../shared/camera.ts';
import { mediaOf, type Clip, type Media, type Project } from '../../shared/project.ts';
import { isEmptySlot, withoutEmpty } from '../../shared/slot.ts';
import { clipsAt, layoutClips, projectDuration, toSourceTime } from '../../shared/timeline.ts';

/** Nama berkas tetap per proyek, supaya mencoba berkali-kali tidak menumpuk berkas. */
const fileBase = (p: Project) => `${p.name.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'video'}_${p.id.slice(-4)}`;
const number = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : undefined);

// ---------- sampul ----------
const W = 1280, H = 720, MARGIN = 60, MAX_BYTES = 2_000_000;
export const THUMB_STYLES = ['tebal', 'bersih', 'kotak', 'tanpa'] as const;
type ThumbStyle = (typeof THUMB_STYLES)[number];

/** Gambar klip pada waktu t tanpa teks dan lapisan lain, dirender dua kali lebih besar supaya tajam. */
async function cleanFrame(p: Project, t: number, view: Partial<Record<'yaw' | 'pitch' | 'fov' | 'lens', number>>): Promise<Buffer> {
  const at = clipsAt(layoutClips(p.clips), t), on = at.mix < 0.5 && at.from ? at.from : at.to;
  if (!on) throw new UserError('Timeline masih kosong. Tambahkan klip dulu sebelum membuat sampul.');
  if (isEmptySlot(on.clip)) throw new UserError(`Bagian “${on.clip.name}” masih kosong. Isi dulu, atau pilih gambar dari bagian lain.`);
  const m = getMedia(on.clip.mediaId);
  if (m.status !== 'ready' || !existsSync(m.path)) throw new UserError(`Media "${m.name}" belum siap atau filenya tidak ada. Periksa panel Media.`, 409);
  const src = Math.max(on.clip.in, Math.min(toSourceTime(on, t), Math.max(0, (m.kind === 'image' ? Infinity : m.duration) - 1.5 / (m.fps || 30))));
  const clip: Clip = { ...on.clip, in: src, out: src + 1, speed: 1, speedCurve: [], motionBlur: 0, camera: [{ ...cameraAt(on.clip.camera, src), ...view, t: 0, ease: 'smooth' }] };
  const g = await Graph.create(W * 2, H * 2, 30, 1), out = await g.clip({ canvas: { ...p.canvas, width: W * 2, height: H * 2 } }, clip, m, 0, { mode: 'flat' }), chunks: Buffer[] = [];
  const { args, input } = g.jpeg(out, 2, true);
  await ffmpeg({ args, input, cwd: ROOT, onStdout: (c) => chunks.push(c) });
  if (!chunks.length) throw new UserError('Gambar pada waktu itu tidak bisa dirender. Coba geser sedikit waktunya.');
  return Buffer.concat(chunks);
}

/** Pecah judul menjadi paling banyak `rows` baris dengan lebar seimbang, sebesar mungkin. */
function fitTitle(ctx: SKRSContext2D, text: string, face: string, o: { rows: number; width: number; max: number; min: number }): { lines: string[]; size: number } {
  const words = text.split(/\s+/), measure = (s: string) => ctx.measureText(s).width;
  ctx.font = `100px "${face}", "Segoe UI Emoji"`;
  let best = { lines: [text], size: 0 };
  for (let rows = 1; rows <= Math.min(o.rows, words.length); rows++) {
    // Cari pembagian dengan baris terlebar yang paling sempit.
    const memo = new Map<string, { width: number; lines: string[] }>();
    const split = (from: number, left: number): { width: number; lines: string[] } => {
      if (left === 1) { const s = words.slice(from).join(' '); return { width: measure(s), lines: [s] }; }
      const key = `${from}|${left}`, have = memo.get(key);
      if (have) return have;
      let pick = { width: Infinity, lines: [] as string[] };
      for (let i = from + 1; i <= words.length - left + 1; i++) {
        const head = words.slice(from, i).join(' '), tail = split(i, left - 1), width = Math.max(measure(head), tail.width);
        if (width < pick.width) pick = { width, lines: [head, ...tail.lines] };
      }
      memo.set(key, pick);
      return pick;
    };
    const s = split(0, rows), size = Math.min(o.max / rows ** 0.35, (100 * o.width) / s.width);
    if (size > best.size * 1.08) best = { lines: s.lines, size };
  }
  return { lines: best.lines, size: Math.max(o.min, Math.round(best.size)) };
}

function drawTitle(ctx: SKRSContext2D, title: string, style: Exclude<ThumbStyle, 'tanpa'>): void {
  const face = style === 'tebal' ? 'BebasNeue-400' : 'Poppins-700', text = style === 'tebal' ? title.toLocaleUpperCase('id') : title;
  const { lines, size } = fitTitle(ctx, text, face, { rows: 3, width: W - MARGIN * 2 - (style === 'kotak' ? 70 : 40), max: style === 'tebal' ? 250 : 150, min: 40 });
  const step = size * (style === 'tebal' ? 0.98 : style === 'kotak' ? 1.32 : 1.14), top = H - MARGIN - lines.length * step;
  ctx.font = `${size}px "${face}", "Segoe UI Emoji"`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  if (style !== 'kotak') {
    // Bayangan lembut dari bawah supaya tulisan terbaca di atas gambar apa pun.
    const g = ctx.createLinearGradient(0, Math.max(0, top - 160), 0, H);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${style === 'bersih' ? 0.78 : 0.6})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  lines.forEach((line, i) => {
    const y = top + (i + 0.5) * step, last = i === lines.length - 1;
    if (style === 'kotak') {
      const w = ctx.measureText(line).width, pad = size * 0.28;
      ctx.fillStyle = last ? '#ffd60a' : '#ffffff';
      ctx.beginPath();
      ctx.roundRect(MARGIN, y - step * 0.47, w + pad * 2, step * 0.94, size * 0.14);
      ctx.fill();
      ctx.fillStyle = '#101010';
      ctx.fillText(line, MARGIN + pad, y + size * 0.05);
      return;
    }
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.65)';
    ctx.shadowBlur = size * 0.16;
    ctx.shadowOffsetY = size * 0.04;
    if (style === 'tebal') { ctx.strokeStyle = '#000000'; ctx.lineWidth = size * 0.13; ctx.strokeText(line, MARGIN, y); ctx.shadowColor = 'transparent'; }
    ctx.fillStyle = style === 'tebal' && last && lines.length > 1 ? '#ffd60a' : '#ffffff';
    ctx.fillText(line, MARGIN, y);
    ctx.restore();
  });
}

on('POST', '/api/projects/:id/thumbnail', async ({ req, p }) => {
  const b = await body(req), { project } = getProject(p[0]!), style = oneOf(b.style, THUMB_STYLES, 'style', 'tebal'), title = String(b.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const view = Object.fromEntries(Object.entries({ yaw: number(b.yaw, -3600, 3600), pitch: number(b.pitch, -90, 90), fov: number(b.fov, 10, 340), lens: number(b.lens, 0, 1) }).filter(([, v]) => v !== undefined));
  const image = await loadImage(await cleanFrame(project, Math.max(0, Math.min(Number(b.t) || 0, projectDuration(project) - 0.05)), view));
  const canvas = createCanvas(W, H), ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, W, H);
  if (title && style !== 'tanpa') drawTitle(ctx, title, style);
  let quality = 93, jpg = await canvas.encode('jpeg', quality);
  while (jpg.length > MAX_BYTES && quality > 40) jpg = await canvas.encode('jpeg', (quality -= 8));
  const name = `${fileBase(project)}_sampul.jpg`;
  writeFileSync(join(DIR.exports, name), jpg);
  return exportInfo(name);
});

// ---------- paket unggah ----------
const T = {
  id: {
    open: 'Pembuka', about: (t: string) => `${t}.`, music: 'Musik', voice: 'Suara narasi', ai: 'dibuat dengan AI (Supertonic 3)', chapters: 'Bab',
    look: 'Video ini 360 derajat. Di HP, gerakkan HP atau geser layar untuk melihat sekeliling. Di komputer, seret gambar dengan mouse. Pilih kualitas 4K atau lebih supaya tajam.',
    tags360: ['video 360', '360 derajat', 'video vr', 'virtual reality', '360 video'], tags: ['vlog', 'indonesia'], hash360: ['#Video360', '#VR'], suffix: ' | Video 360',
  },
  en: {
    open: 'Intro', about: (t: string) => `${t}.`, music: 'Music', voice: 'Narration voice', ai: 'AI-generated (Supertonic 3)', chapters: 'Chapters',
    look: 'This is a 360 degree video. On a phone, move the phone or swipe to look around. On a computer, drag the picture with your mouse. Pick 4K or higher for a sharp picture.',
    tags360: ['360 video', 'vr video', 'virtual reality', '360 degree', 'immersive'], tags: ['vlog'], hash360: ['#360Video', '#VR'], suffix: ' | 360 Video',
  },
};
const STOP = new Set('yang dan di ke dari untuk dengan ini itu ada adalah atau juga saya aku kami kita kamu mereka pada dalam akan sudah bisa saat jadi lagi buat sama bareng para the and for with this that from are was our your their into about video proyek uji tanpa judul seru banget sekali tiket ribu juta harga hari sini sana lalu kemudian lewat sampai jalan'.split(' '));
const clean = (s: unknown, max: number) => String(s ?? '').replace(/<\/?[a-z][^>]*>|[<>]/gi, '').replace(/[ \t]+/g, ' ').trim().slice(0, max).trim();
export const chapterTime = (t: number) => { const s = Math.floor(t), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };

export interface Chapter { t: number; name: string }
/** Aturan YouTube: bab pertama di 0:00, minimal tiga bab, tiap bab minimal 10 detik. */
export function youtubeChapters(marks: readonly Chapter[], duration: number, opening: string): { chapters: Chapter[]; problem: string | null } {
  const list = marks.filter((m) => m.name.trim() && m.t < duration).map((m) => ({ t: Math.floor(m.t), name: clean(m.name, 100) })).sort((a, b) => a.t - b.t);
  if (!list.length) return { chapters: [], problem: null };
  if (list[0]!.t < 10) list[0]!.t = 0; else list.unshift({ t: 0, name: opening });
  const keep: Chapter[] = [], short: string[] = [];
  for (const c of list) { if (keep.length && c.t - keep.at(-1)!.t < 10) short.push(c.name); else keep.push(c); }
  if (keep.length > 1 && duration - keep.at(-1)!.t < 10) short.push(keep.pop()!.name);
  if (keep.length < 3) return { chapters: [], problem: `Bab belum bisa dipakai: YouTube butuh minimal 3 bab, masing-masing minimal 10 detik (sekarang ${keep.length} yang memenuhi).` };
  return { chapters: keep, problem: short.length ? `Bab terlalu pendek dan dilewati (minimal 10 detik): ${short.join(', ')}.` : null };
}

function makeTitle(p: Project, title: string, about: string, is360: boolean, lang: Lang): string {
  const t = T[lang];
  if (title) return title;
  const first = about.split(/[.!?\n]/)[0]!.trim(), named = /^(proyek tanpa judul|untitled)/i.test(p.name) ? '' : p.name.trim();
  let base = first || named || (is360 ? (lang === 'id' ? 'Melihat sekeliling' : 'Look around') : lang === 'id' ? 'Video baru' : 'New video');
  const room = is360 ? 100 - t.suffix.length : 100;
  if (base.length > Math.min(70, room)) { const cut = base.slice(0, Math.min(70, room)); base = cut.slice(0, Math.max(30, cut.search(/[,;:(][^,;:(]*$/) > 30 ? cut.search(/[,;:(][^,;:(]*$/) : cut.lastIndexOf(' '))).replace(/[\s,;:(-]+$/, ''); }
  base = base.charAt(0).toLocaleUpperCase('id') + base.slice(1);
  return /360/.test(base) || !is360 ? base : base + t.suffix;
}
/** Tag dari judul dan keterangan; total maksimal 500 huruf termasuk pemisah. */
function makeTags(title: string, about: string, p: Project, is360: boolean, lang: Lang): string[] {
  const t = T[lang], source = `${title.replace(t.suffix, '')}. ${about}`, seen = new Set<string>(), out: string[] = [];
  let used = 0;
  const add = (s: string) => {
    const tag = s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim(), cost = tag.length + (tag.includes(' ') ? 2 : 0) + 1;
    if (tag.length < 2 || tag.length > 60 || seen.has(tag) || used + cost > 480 || out.length >= 25) return;
    seen.add(tag); out.push(tag); used += cost;
  };
  // Nama tempat dan orang biasanya ditulis berhuruf besar: gabungkan yang berurutan.
  for (const m of source.matchAll(/(?<![.!?]\s|^)\b\p{Lu}[\p{L}\p{N}]+(?:\s+\p{Lu}[\p{L}\p{N}]+)*/gu)) add(m[0]);
  if (is360) t.tags360.forEach(add);
  if (is360 && p.clips.some((c) => /insta360/i.test(findMedia(c.mediaId)?.camera ?? ''))) add('insta360');
  // Frasa = kata bermakna yang berurutan, mis. "air terjun jasan"; lalu kata panjang satu per satu.
  const phrases = source.toLowerCase().split(/[^\p{L}\p{N}\s]+/u).flatMap((part) => part.split(/\s+/).reduce<string[][]>((all, w) => { if (!w || STOP.has(w) || /^\d+$/.test(w)) all.push([]); else all.at(-1)!.push(w); return all; }, [[]]));
  for (const f of phrases) if (f.length > 1 && f.length <= 4) add(f.join(' '));
  phrases.flat().filter((w) => w.length >= 5).forEach(add);
  t.tags.forEach(add);
  return out;
}

/** Suara buatan aplikasi yang dipakai proyek ini, untuk kredit dan peringatan lisensi. */
function voicesUsed(p: Project) {
  const ids = new Set<string>();
  for (const a of p.audio) {
    const m = findMedia(a.mediaId);
    if (!m || a.volume <= 0) continue;
    const id = spokenInfo(m.path)?.voice ?? (/^vo-\d+\.wav$/.test(basename(m.path)) ? (guessLanguage(m.transcript ?? '') === 'id' ? 'id_ID-news_tts-medium' : 'en_US-kristin-medium') : null);
    if (id) ids.add(id);
  }
  return [...ids].map(voiceInfo);
}
/** Apakah berkas hasil ekspor membawa tanda video 360 (kotak uuid Spherical Video). */
function hasSphericalTag(file: string): boolean {
  const { size } = statSync(file), n = Math.min(size, 16e6), b = Buffer.alloc(n), fd = openSync(file, 'r');
  try { readSync(fd, b, 0, n, size - n); } finally { closeSync(fd); }
  return b.includes(Buffer.from('ffcc8263f8554a938814587a02521fdd', 'hex'));
}
const isSupertonic = (v: { id: string }) => v.id.startsWith('supertonic-');
const comma = (v: number) => v.toFixed(1).replace('.', ',');

export interface Check { ok: boolean; text: string }
function makeChecks(p: Project, is360: boolean, duration: number, chapterProblem: string | null, chapters: Chapter[]): Check[] {
  const checks: Check[] = [], add = (ok: boolean, text: string) => checks.push({ ok, text });
  const used = [...new Set([...p.clips.map((c) => c.mediaId), ...p.overlays.flatMap((o) => mediaOf(o) ?? []), ...p.audio.map((a) => a.mediaId)])], media = used.map((id) => findMedia(id)).filter((m): m is Media => !!m);
  const lost = media.filter((m) => m.status !== 'ready' || !existsSync(m.path));
  if (lost.length || media.length < used.length) add(false, `File ini belum siap atau tidak ditemukan: ${lost.map((m) => m.name).join(', ') || 'media yang sudah dihapus'}. Ekspor akan gagal sampai filenya dikembalikan.`);
  const { width, height, fps } = p.canvas, short = Math.min(width, height);
  if (is360) {
    const flat = p.clips.filter((c) => !findMedia(c.mediaId)?.is360).length;
    if (flat === p.clips.length) add(false, 'Tidak ada klip 360 di proyek ini, jadi tidak bisa diunggah sebagai video 360. Pilih jenis video biasa.');
    else add(!flat, flat ? `${flat} klip bukan rekaman 360. Klip itu akan tampil sebagai layar datar di dalam video 360.` : `Semua klip berupa rekaman 360, ${fps} fps. Pilih 5.7K atau 8K supaya tetap tajam saat ditonton.`);
  } else if (height > width && duration <= 180) add(true, `Video tegak ${width}×${height}, ${fps} fps. YouTube menampilkannya sebagai Shorts.`);
  else add(short >= 1080, short >= 1080 ? `Ukuran ${width}×${height}, ${fps} fps, cocok untuk YouTube.` : `Ukuran ${width}×${height} terlalu kecil. Pakai minimal 1920×1080 supaya tidak buram.`);
  const sound = p.clips.some((c) => c.volume > 0 && findMedia(c.mediaId)?.hasAudio) || p.audio.some((a) => a.volume > 0);
  // Hasil ekspor terakhir selama aplikasi menyala, bila ada, diperiksa langsung.
  const last = listJobs().find((j) => j.type === 'export' && j.status === 'done' && j.projectId === p.id && !!j.output && existsSync(j.output.path) && /_360_\d/.test(j.output.file) === is360);
  const loud = (last?.result as { loudness?: { lufs: number; peak: number } } | undefined)?.loudness;
  if (!sound) add(false, 'Video ini belum ada suaranya. Tambahkan musik atau voice over.');
  else if (p.loudness === 'off') add(false, 'Penyama kenyaringan sedang mati. Nyalakan supaya suara tidak terlalu pelan atau terlalu keras di YouTube.');
  else if (loud && Math.abs(loud.lufs + 14) > 1.5) add(false, `Suara ekspor terakhir ${comma(loud.lufs)} LUFS, lebih pelan dari standar YouTube (-14). Naikkan volume klip atau voice over.`);
  else add(true, loud ? `Kenyaringan ekspor terakhir ${comma(loud.lufs)} LUFS, sesuai standar YouTube (-14).` : 'Kenyaringan suara disamakan otomatis ke standar YouTube (-14 LUFS).');
  if (is360) { const tagged = last && hasSphericalTag(last.output!.path); add(tagged !== false, tagged === false ? 'File ekspor terakhir tidak punya tanda 360. Ekspor ulang dari sini.' : tagged ? 'Tanda video 360 sudah ada di file ekspor terakhir.' : 'Tanda video 360 dipasang otomatis saat ekspor, jadi YouTube langsung mengenalinya.'); }
  if (chapterProblem) add(false, chapterProblem);
  else if (chapters.length) add(true, `${chapters.length} bab sudah sesuai aturan YouTube.`);
  if (p.captions.items.length) add(true, `${p.captions.items.length} teks siap diunggah sebagai file subtitle (SRT)${p.captions.items.some((c) => c.translation) ? ', dalam dua bahasa' : ''}.`);
  const voices = voicesUsed(p);
  for (const v of voices) if (v.paid === false) add(false, `Suara otomatis "${v.label}" hanya boleh untuk video yang tidak menghasilkan uang (${v.license.split(',')[0]}). Jangan aktifkan monetisasi, ganti dengan suara lain, atau rekam suaramu sendiri.`);
  for (const v of voices) if (v.paid === null) add(false, `Lisensi suara "${v.label}" tidak diketahui. Pastikan boleh dipakai sebelum mengunggah.`);
  if (voices.some(isSupertonic)) add(true, 'Suara AI di video ini boleh dipakai di video berbayar. Biarkan keterangan suara AI tetap ada di deskripsi; itu syarat lisensinya.');
  const music = [...new Set(p.audio.filter((a) => a.kind === 'music' && a.volume > 0 && !basename(findMedia(a.mediaId)?.path ?? '').startsWith('musik-bawaan-')).map((a) => findMedia(a.mediaId)?.name ?? a.name))];
  if (music.length) add(false, `Pastikan kamu punya izin memakai musik ini: ${music.join(', ')}. Musik berhak cipta bisa membuat video diblokir.`);
  if (duration > 900) add(false, 'Video lebih dari 15 menit. Akun YouTube harus diverifikasi dengan nomor HP dulu.');
  return checks;
}

on('POST', '/api/projects/:id/youtube', async ({ req, p }) => {
  const b = await body(req), { project, skipped } = withoutEmpty(getProject(p[0]!).project, findMedia), lang = oneOf(b.language, ['id', 'en'], 'language', 'id'), duration = projectDuration(project), t = T[lang];
  if (!project.clips.length) throw new UserError(skipped.length ? 'Semua bagian masih kosong. Isi minimal satu bagian dengan rekaman dulu.' : 'Timeline masih kosong. Tambahkan klip dulu.');
  const is360 = typeof b.is360 === 'boolean' ? b.is360 : project.output === '360', about = clean(b.about, 1500), title = makeTitle(project, clean(b.title, 100), about, is360, lang);
  // Tanpa penanda bab, nama scene dipakai bila memang sudah diberi nama.
  const marks = project.markers.filter((m) => m.kind === 'chapter'), scenes = layoutClips(project.clips).filter((c) => c.clip.name.trim() && !/\.(insv|mp4|mov|jpe?g|png)$/i.test(c.clip.name)).map((c) => ({ t: c.start, name: c.clip.name }));
  const { chapters, problem } = youtubeChapters(marks.length ? marks : scenes, duration, t.open), voices = voicesUsed(project);
  const music = [...new Set(project.audio.filter((a) => a.kind === 'music' && a.volume > 0).map((a) => (findMedia(a.mediaId)?.name ?? a.name).replace(/\.[a-z0-9]{2,4}$/i, '')).filter(Boolean))];
  const tags = makeTags(title, about, project, is360, lang);
  const hash = [...(is360 ? t.hash360 : []), ...tags.filter((x) => !x.includes(' ') && /^\p{L}+$/u.test(x) && !['vlog', 'insta360'].includes(x)).slice(0, 2).map((x) => `#${x}`)].slice(0, 4);
  const description = [
    about ? about.charAt(0).toLocaleUpperCase('id') + about.slice(1) + (/[.!?]$/.test(about) ? '' : '.') : t.about(title.replace(t.suffix, '')),
    is360 && t.look,
    chapters.length > 0 && `${t.chapters}\n${chapters.map((c) => `${chapterTime(c.t)} ${c.name}`).join('\n')}`,
    [...new Set(voices.map((v) => `${t.voice}: ${isSupertonic(v) ? t.ai : `Piper "${v.id}" (${v.license.split(',')[0]})`}`)), ...(music.length ? [`${t.music}: ${music.join(', ')}`] : [])].join('\n'),
    hash.join(' '),
  ].filter(Boolean).join('\n\n').slice(0, 5000);
  const said = project.captions.items, tr = project.captions.second && said.some((c) => c.translation) ? project.captions.second : null;
  const write = (file: string, which: 'main' | 'second', language: Lang) => { writeFileSync(join(DIR.exports, file), toSrt(captionText(said, which))); const x = exportInfo(file); return { file: x.file, url: x.url, language }; };
  const base = fileBase(project), own = guessLanguage(said.map((c) => c.text).join(' ')), srt = said.length ? write(`${base}${tr ? `.${own}` : ''}.srt`, 'main', own) : null, srt2 = tr ? write(`${base}.${tr}.srt`, 'second', tr) : null;
  return { title, description, tags, chapters, checks: [...(skipped.length ? [{ ok: false, text: `${skipped.length} bagian masih kosong dan tidak akan ada di videonya: ${skipped.map((c) => c.name).join(', ')}.` }] : []), ...makeChecks(project, is360, duration, marks.length ? problem : null, chapters)], srt, srt2 };
});
