/** Teks otomatis, SRT, ketukan musik, dan efek suara. */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { body, on, oneOf, sendFile } from '../http.ts';
import { BEAT_RATE, findBeats, type Beats } from '../lib/beats.ts';
import { alignScript, alignWords, buildCaptions, captionLimit, guessLanguage, parseSrt, toSrt, voicedRuns, type Lang, type Word } from '../lib/captions.ts';
import { UserError } from '../lib/errors.ts';
import { enqueue, type JobContext } from '../lib/jobs.ts';
import { mediaDir, mediaFile } from '../lib/mediadata.ts';
import { ROOT } from '../lib/paths.ts';
import { trackFile } from '../lib/pcm.ts';
import { editProject, findMedia, getMedia, getProject } from '../lib/store.ts';
import { spokenInfo } from '../lib/tts.ts';
import { monoPcm, type Language } from '../lib/whisper.ts';
import { listen } from '../lib/words.ts';
import { importFile } from '../media.ts';
import type { AudioItem, Project } from '../../shared/project.ts';
import { heardAt, heardTrack, soundsOf } from '../../shared/sound.ts';
import { projectDuration, sourceAt } from '../../shared/timeline.ts';

const RATE = 16000;
type Source = 'all' | 'voice' | 'clips';

const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean);

/** Waktu tiap kata voice over yang naskahnya sudah diketahui, dalam detik media. */
async function scriptWords(a: AudioItem, text: string, signal: AbortSignal): Promise<Word[]> {
  const m = getMedia(a.mediaId), spoken = spokenInfo(m.path), lang: Lang = spoken?.lang === 'en' ? 'en' : spoken ? 'id' : guessLanguage(text);
  const exact = spoken && alignScript(text, spoken.segments, lang);
  if (exact) return exact;
  const pcm = await monoPcm(mediaFile(m.id, 'audio.m4a'), 0, m.duration, signal), runs = voicedRuns(pcm, RATE, 0, pcm.length / RATE);
  return alignWords(wordsOf(text), runs[0]?.start ?? 0, runs.at(-1)?.end ?? m.duration, lang, runs);
}

async function autoCaptions(p: Project, language: Language, source: Source, { signal, progress }: JobContext): Promise<{ words: Word[]; language: Lang }> {
  const end = projectDuration(p), voices = p.audio.filter((a) => a.kind === 'voice' && a.volume > 0 && a.start < end && findMedia(a.mediaId)?.hasAudio);
  const words: Word[] = [], pcms: Float32Array[] = [], place: ((said: Word[]) => Word[])[] = [], known: string[] = [];
  const load = async (mediaId: string, from: number, len: number, track = 0) => { pcms.push(await monoPcm(mediaFile(mediaId, trackFile(track)), from, len, signal)); };

  progress(0.02, 'Menyiapkan suara');
  if (source !== 'clips') for (const a of voices) {
    // Hanya bagian yang dipakai di timeline yang diberi teks.
    const shift = (w: Word): Word[] => { const s = Math.max(a.in, w.start), e = Math.min(a.in + a.duration, w.end); return e - s > 0.03 && (s + e) / 2 <= a.in + a.duration ? [{ text: w.text, start: a.start + s - a.in, end: a.start + e - a.in, by: a.id }] : []; };
    const script = findMedia(a.mediaId)?.transcript?.trim();
    if (script) { known.push(script); words.push(...(await scriptWords(a, script, signal)).flatMap(shift)); continue; }
    await load(a.mediaId, a.in, a.duration);
    place.push((said) => said.flatMap((w) => shift({ ...w, start: w.start + a.in, end: w.end + a.in })));
  }
  // Didengarkan yang benar-benar terdengar: termasuk suara yang dipisahkan, mikrofon pengganti, dan jalur suara pilihan pemakai.
  if (source !== 'voice') for (const c of soundsOf(p, findMedia).sounds) {
    if (c.group !== 'clip' || c.id.endsWith('~kamera')) continue;
    const from = Math.max(0, sourceAt(c.course, c.from - c.start)), to = Math.min(c.length, sourceAt(c.course, c.to - c.start));
    if (to - from < 0.1) continue;
    await load(c.mediaId, from, to - from, heardTrack(c));
    place.push((said) => said
      .map((w) => ({ text: w.text, start: heardAt(c, w.start + from), end: heardAt(c, w.end + from), by: 'clip' }))
      // Saat voice over berbunyi, suara klip dikecilkan; cukup voice over yang diberi teks.
      .filter((w) => source === 'clips' || !voices.some((v) => (w.start + w.end) / 2 > v.start && (w.start + w.end) / 2 < v.start + v.duration)));
  }
  let lang: Lang = language === 'auto' ? guessLanguage(known.join(' ')) : language;
  if (pcms.length) {
    progress(0.08, 'Mendengarkan ucapan');
    const heard = (await listen(pcms, language, { signal, onProgress: (v) => progress(0.08 + 0.9 * v) })).map((s) => s.words);
    if (language === 'auto') lang = guessLanguage([...known, ...heard.flatMap((s) => s.map((w) => w.text))].join(' '));
    heard.forEach((s, i) => words.push(...place[i]!(s)));
  }
  // Potongan yang bertumpuk karena transisi: kata yang mulai lebih dulu didahulukan.
  words.sort((a, b) => a.start - b.start);
  const clean: Word[] = [];
  for (const w of words) { const last = clean.at(-1); if (w.start >= end) break; if (last && w.start < last.end) last.end = Math.max(last.start, w.start); clean.push({ ...w, end: Math.min(end, w.end) }); }
  return { words: clean, language: lang };
}

on('POST', '/api/projects/:id/captions/auto', async ({ req, p }) => {
  const b = await body(req), id = p[0]!, { project } = getProject(id);
  const language = oneOf(b.language, ['id', 'en', 'auto'], 'language', 'id'), source = oneOf(b.source, ['all', 'voice', 'clips'], 'source', 'all');
  if (!project.clips.length && !project.audio.some((a) => a.kind === 'voice')) throw new UserError('Belum ada suara di timeline. Tambahkan klip atau voice over dulu.');
  return enqueue('analyze', `Teks otomatis: ${project.name}`, { projectId: id }, async (ctx) => {
    // Dibaca lagi saat giliran tiba, karena proyek bisa berubah selama mengantre.
    const now = structuredClone(getProject(id).project), { words, language: lang } = await autoCaptions(now, language, source, ctx);
    const items = buildCaptions(words, captionLimit(now.canvas, now.captions), projectDuration(now));
    // Tidak ada ucapan: teks yang sudah ada dibiarkan.
    if (items.length) editProject(id, [{ op: 'captions.set', items }, { op: 'captions.update', patch: { visible: true } }], b.origin);
    return { result: { count: items.length, language: lang } };
  });
});
on('POST', '/api/projects/:id/captions/import', async ({ req, p }) => {
  const b = await body(req);
  if (typeof b.srt !== 'string' || !b.srt.trim()) throw new UserError('Isi file SRT kosong');
  return editProject(p[0]!, [{ op: 'captions.set', items: parseSrt(b.srt) }, { op: 'captions.update', patch: { visible: true } }], b.origin);
});
on('GET', '/api/projects/:id/captions.srt', ({ res, p }) => {
  const { project } = getProject(p[0]!);
  if (!project.captions.items.length) throw new UserError('Proyek ini belum punya teks. Buat dulu lewat Teks otomatis.', 409);
  const data = Buffer.from(toSrt(project.captions.items), 'utf8'), name = `${project.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')}.srt`;
  res.writeHead(200, { 'content-type': 'application/x-subrip; charset=utf-8', 'content-length': data.length, 'cache-control': 'no-store', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` });
  res.end(data);
});

// ---------- ketukan ----------
const listening = new Map<string, Promise<Beats>>();
/** Ketukan sebuah lagu, dihitung sekali lalu disimpan di folder medianya. */
export async function beatsOf(id: string): Promise<Beats> {
  const m = getMedia(id), file = mediaFile(id, 'beats.json');
  if (!m.hasAudio) throw new UserError(`"${m.name}" tidak punya suara`);
  if (m.status !== 'ready') throw new UserError('Media ini masih diproses, tunggu sebentar', 409);
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as Beats;
  // Dua permintaan bersamaan cukup dihitung sekali.
  const run = listening.get(id) ?? (async () => {
    const b = await findBeats(await monoPcm(mediaFile(id, 'audio.m4a'), 0, Math.min(m.duration, 1200), undefined, BEAT_RATE));
    if (existsSync(mediaDir(id))) { writeFileSync(`${file}.tmp`, JSON.stringify(b)); renameSync(`${file}.tmp`, file); }
    return b;
  })().finally(() => listening.delete(id));
  listening.set(id, run);
  return run;
}
on('POST', '/api/media/:id/beats', ({ p }) => beatsOf(p[0]!));

// ---------- efek suara ----------
const SFX_DIR = join(ROOT, 'assets', 'sfx');
interface SfxInfo { id: string; name: string; category: string; duration: number }
const sfxList = (): SfxInfo[] => (existsSync(join(SFX_DIR, 'daftar.json')) ? JSON.parse(readFileSync(join(SFX_DIR, 'daftar.json'), 'utf8')) : []);
const sfxOf = (id: string) => { const s = sfxList().find((x) => x.id === id); if (!s) throw new UserError(`Efek suara "${id}" tidak ada. Lihat daftarnya di GET /api/sfx.`, 404); return s; };
on('GET', '/api/sfx', () => sfxList().map((s) => ({ ...s, url: `/api/sfx/${s.id}/file` })));
on('GET', '/api/sfx/:id/file', ({ req, res, p }) => sendFile(req, res, join(SFX_DIR, `${sfxOf(p[0]!).id}.wav`), { cache: 'private, max-age=3600' }));
/** Dipakai langsung dari folder aplikasi; memakai efek yang sama dua kali tidak membuat salinan. */
on('POST', '/api/sfx/:id/use', ({ p }) => { const s = sfxOf(p[0]!); return importFile(join(SFX_DIR, `${s.id}.wav`), { name: s.name, wait: true }); });
