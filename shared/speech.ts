/**
 * Edit lewat teks: kata yang diucapkan di klip-klip timeline, jeda, dan kata pengisi, lalu menjadikannya potongan.
 * Murni tanpa I/O; dipakai panel "Edit lewat teks" dan alat MCP cut_speech.
 */
import { cutOps, plainWord, type CutResult, type SourceCut } from './cut.ts';
import type { Clip, Project } from './project.ts';
import { hasSound } from './sound.ts';
import { layoutClips, toTimelineTime, type PlacedClip } from './timeline.ts';

/** Kata yang diucapkan dalam sebuah media, dengan waktu sumber (detik dalam medianya). */
export interface SpokenWord { text: string; start: number; end: number }
export interface MediaSpeech {
  words: SpokenWord[];
  /** Bunyi orang yang tidak ditulis sebagai kata, misalnya gumaman. */
  sounds: { start: number; end: number }[];
  /** false = waktunya hanya perkiraan karena alat penyelaras belum terpasang. */
  exact: boolean;
}

export type Filler = 'sure' | 'maybe';
export interface TimelineWord extends SpokenWord {
  /** tetap sama selama klipnya tidak berganti, jadi aman untuk pilihan di layar */
  id: string;
  clipId: string;
  /** waktu timeline */
  at: number; until: number;
  /** bunyi tanpa tulisan */
  sound: boolean;
  /** sure = hampir pasti kata pengisi, maybe = perlu didengar dulu */
  filler: Filler | null;
}
export interface Scene { clip: Clip; index: number; start: number; end: number; words: TimelineWord[] }

/** Udara (detik timeline) yang disisakan sesudah dan sebelum kata. */
export const AIR_AFTER = 0.2, AIR_BEFORE = 0.15;
/**
 * Jarak aman (detik sumber) dari kata yang dipertahankan bila tidak ada sunyi di antaranya. Dari 260 batas kata yang diukur,
 * sekitar 95% kata tetangganya utuh dengan jarak ini; tanpa jarak hanya sekitar 80%.
 */
const GUARD_AFTER = 0.05, GUARD_BEFORE = 0.08;
export const PAUSE = { min: 0.7, max: 10, lowest: 0.5 } as const;

const SURE = /^(e{2,}|e+h+m*|e+m+|h+m+|m{2,}|n+g+|anu|u+h+m*|u+m+|erm*|eum*)$/, MAYBE = /^(e|m|a{2,}|a+h+|o+h+)$/;
/** Kata pengisi. "sure" hanya bunyi yang tidak punya arti lain; selebihnya biar pengguna yang memutuskan. */
export function fillerOf(text: string): Filler | null {
  const w = plainWord(text);
  // "Hmm?" adalah jawaban, bukan pengisi.
  if (/\?/.test(text)) return SURE.test(w) ? 'maybe' : null;
  // Pengenal ucapan sering menulis "eee" dan "emm" sebagai satu huruf berkoma.
  return SURE.test(w) || /^[em][,….]+$/i.test(text) ? 'sure' : MAYBE.test(w) ? 'maybe' : null;
}

/** Kata yang terdengar di tiap klip. Klip tanpa suara atau yang belum didengarkan tidak ikut. */
export function wordsOnTimeline(p: Pick<Project, 'clips'> & Partial<Pick<Project, 'audio'>>, speech: (mediaId: string) => MediaSpeech | undefined): Scene[] {
  return layoutClips(p.clips).flatMap((x) => {
    const c = x.clip, s = hasSound(c, p.audio) ? speech(c.mediaId) : undefined;
    if (!s) return [];
    const make = (w: { start: number; end: number }, text: string, sound: boolean): TimelineWord[] => {
      const mid = (w.start + w.end) / 2;
      if (mid < c.in || mid >= c.out) return [];
      const start = Math.max(c.in, w.start), end = Math.min(c.out, w.end), long = end - start;
      return [{ id: `${c.id}@${w.start}`, clipId: c.id, text, start, end, at: toTimelineTime(x, start), until: toTimelineTime(x, end), sound, filler: sound ? (long >= 0.15 && long <= 1.6 ? 'maybe' : null) : fillerOf(text) }];
    };
    const words = [...s.words.flatMap((w) => make(w, w.text, false)), ...s.sounds.flatMap((w) => make(w, '…', true))].sort((a, b) => a.start - b.start);
    // Ucapan yang sangat cepat atau salah bahasa bisa menghasilkan dua kata dengan waktu mulai yang sama.
    const same = new Map<string, number>();
    for (const w of words) { const n = same.get(w.id) ?? 0; same.set(w.id, n + 1); if (n) w.id += `+${n}`; }
    return [{ clip: c, index: x.index, start: x.start, end: x.end, words }];
  });
}

export interface PlanOptions {
  /** id kata yang dibuang */
  remove?: ReadonlySet<string>;
  /** buang jeda yang lebih lama dari `min` detik; yang lebih lama dari `max` dianggap disengaja */
  pauses?: { min: number; max?: number } | null;
}
export interface Pause { clipId: string; at: number; seconds: number }
export interface Plan extends CutResult { pauses: Pause[]; words: TimelineWord[]; /** jeda panjang yang dibiarkan */ kept: number }

/** Rencana potongan. Belum mengubah apa pun: jalankan `ops`-nya sekaligus supaya menjadi satu langkah undo. */
export function planCuts(p: Project, scenes: readonly Scene[], o: PlanOptions): Plan {
  const layout = layoutClips(p.clips), cuts: SourceCut[] = [], pauses: Pause[] = [], gone: TimelineWord[] = [];
  let kept = 0;
  for (const s of scenes) {
    const place = layout.find((x) => x.clip.id === s.clip.id);
    if (!place) continue;
    const next = layout[place.index + 1], c = place.clip, end = place.end, src = (t: number) => sourceTime(place, t);
    // Bagian yang bertumpuk dengan klip tetangga selama transisi tidak ikut dipotong.
    const head = place.transition, tail = next?.transition ?? 0;
    const removed = s.words.filter((w) => o.remove?.has(w.id)), stay = s.words.filter((w) => !o.remove?.has(w.id));
    gone.push(...removed);

    for (let i = 0; i < s.words.length;) {
      if (!o.remove?.has(s.words[i]!.id)) { i++; continue; }
      let j = i;
      while (j + 1 < s.words.length && o.remove.has(s.words[j + 1]!.id)) j++;
      const first = s.words[i]!, last = s.words[j]!, before = s.words[i - 1], after = s.words[j + 1];
      // Sunyi di sekitar kata ikut dirapatkan, tetapi jeda panjang hanya berkurang sedikit.
      const left = Math.max(0, first.at - (before ? before.until : place.start)), right = Math.max(0, (after ? after.at : end) - last.until);
      let a = first.at - Math.min(0.3, Math.max(0, left - AIR_AFTER)), b = last.until + Math.min(0.3, Math.max(0, right - AIR_BEFORE));
      // Sisa sekejap di ujung klip hanya terlihat seperti kedipan.
      if (!before && a - place.start < Math.max(0.5, head)) a = place.start;
      if (!after && end - b < Math.max(0.5, tail)) b = end;
      let from = a <= place.start ? c.in : src(a), to = b >= end ? c.out : src(b);
      const near = Math.max(0, before ? before.end + GUARD_AFTER - from : 0), far = Math.max(0, after ? to - after.start + GUARD_BEFORE : 0), k = Math.min(1, (last.end - first.start) / 2 / Math.max(1e-6, near + far));
      from += near * k;
      to -= far * k;
      cuts.push({ clipId: c.id, from, to, words: s.words.slice(i, j + 1).filter((w) => !w.sound) });
      i = j + 1;
    }

    if (o.pauses && stay.some((w) => !w.sound)) {
      const min = Math.max(PAUSE.lowest, o.pauses.min), max = o.pauses.max ?? PAUSE.max;
      for (let i = 0; i <= stay.length; i++) {
        const before = stay[i - 1], after = stay[i], from = before ? before.until : place.start, to = after ? after.at : end, inside = removed.filter((w) => w.at >= from - 0.001 && w.until <= to + 0.001);
        // Lama jeda dihitung tanpa kata yang memang akan dibuang di dalamnya.
        const quiet = to - from - inside.reduce((t, w) => t + w.until - w.at, 0), a = before ? from + AIR_AFTER : from + (head ? head + 0.05 : 0), b = after ? to - AIR_BEFORE : to - (tail ? tail + 0.05 : 0);
        if (quiet < min || b - a < 0.08) continue;
        if (quiet > max || busy(p, a, b)) { kept++; continue; }
        cuts.push({ clipId: c.id, from: a <= place.start ? c.in : Math.max(src(a), before ? before.end + GUARD_AFTER : 0), to: b >= end ? c.out : Math.min(src(b), after ? after.start - GUARD_BEFORE : Infinity), words: [] });
        pauses.push({ clipId: c.id, at: a, seconds: b - a });
      }
    }
  }
  return { ...cutOps(p, cuts, fades(layout, scenes, o.remove, cuts)), pauses, words: gone, kept };
}

/** Jeda yang sengaja diisi: voice over sedang bicara, atau ada teks, gambar, atau efek suara yang muncul di situ. */
function busy(p: Project, a: number, b: number): boolean {
  return p.audio.some((x) => (x.kind === 'voice' && x.start < b && x.start + x.duration > a) || (x.kind === 'sfx' && x.start >= a && x.start < b))
    || p.overlays.some((x) => x.start >= a - 0.05 && x.start + x.duration <= b + 0.05);
}

/** Transisi yang tepinya terpotong dipendekkan bila menimpa kata yang tadinya tidak tertimpa. */
function fades(layout: readonly PlacedClip[], scenes: readonly Scene[], removed: ReadonlySet<string> | undefined, cuts: readonly SourceCut[]): Record<string, number> {
  const out: Record<string, number> = {}, of = (id: string) => scenes.find((s) => s.clip.id === id)?.words.filter((w) => !w.sound) ?? [];
  layout.forEach((x, i) => {
    const prev = layout[i - 1];
    if (!prev || !x.transition) return;
    const a = of(prev.clip.id), b = of(x.clip.id), keepA = a.filter((w) => !removed?.has(w.id)), keepB = b.filter((w) => !removed?.has(w.id));
    const tail = cuts.find((c) => c.clipId === prev.clip.id && c.to >= prev.clip.out - 1e-6), head = cuts.find((c) => c.clipId === x.clip.id && c.from <= x.clip.in + 1e-6);
    if (!tail && !head) return;
    const lastA = keepA.at(-1), firstB = keepB[0];
    const roomA = lastA ? (tail ? toTimelineTime(prev, tail.from) : prev.end) - lastA.until : Infinity, roomB = firstB ? firstB.at - (head ? toTimelineTime(x, head.to) : x.start) : Infinity;
    const oldA = a.length ? prev.end - a.at(-1)!.until : Infinity, oldB = b.length ? b[0]!.at - x.start : Infinity;
    const room = Math.max(Math.min(roomA, roomB), Math.min(oldA, oldB, 0));
    if (room < x.transition) out[x.clip.id] = Math.max(0.1, room);
  });
  return out;
}
function sourceTime(p: PlacedClip, t: number): number {
  // Balikan toTimelineTime; dicari dengan bagi dua supaya tepat pada kurva kecepatan apa pun.
  let lo = p.clip.in, hi = p.clip.out;
  for (let i = 0; i < 50 && hi - lo > 1e-6; i++) { const m = (lo + hi) / 2; if (toTimelineTime(p, m) < t) lo = m; else hi = m; }
  return Math.round(((lo + hi) / 2) * 10000) / 10000;
}
