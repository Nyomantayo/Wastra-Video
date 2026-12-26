/**
 * Susunan suara sebuah proyek: apa yang berbunyi, kapan, sekeras apa, dan kapan mengecil karena ada yang berbicara.
 * Murni tanpa I/O. Preview (web/src/engine/sound.worker.ts), ekspor (server/lib/audio.ts), dan gambar gelombang di timeline
 * memakai daftar yang sama, jadi yang terdengar saat mengedit adalah yang keluar di file.
 */
import { AudioFx, type AudioItem, type Clip, type Project, type SpeedKey, type VolumeKey } from './project.ts';
import { layoutClips, projectDuration, sourceAt, toSourceTime, toTimelineTime, type PlacedClip } from './timeline.ts';

/** Silang halus di setiap potongan, supaya gelombang yang terputus tidak berbunyi "klik". */
export const JOIN = 0.016;
/** Tepi yang tidak bersambung dengan apa pun. */
const EDGE = 0.01, TIP = 0.006, SMALL = 0.05;

export interface Span { start: number; end: number }
export interface SoundMedia { duration: number; hasAudio: boolean }
export type SoundLookup = (mediaId: string) => SoundMedia | undefined;
/** Rentang ucapan dalam sebuah jalur rekaman (detik media); null = belum diketahui. */
export type SpeechLookup = (mediaId: string, track: number) => readonly Span[] | null | undefined;

/** Jalan sumber terhadap waktu timeline; sama dengan klip video. */
export interface Course { in: number; speed: number; speedCurve: SpeedKey[] }
/** power = lengkung daya tetap, untuk dua lagu yang berbeda; lurus = untuk sambungan dan muncul/hilang perlahan. */
export interface Fade { from: number; to: number; up: boolean; power?: boolean }
export type SoundGroup = 'clip' | 'pip' | 'music' | 'voice' | 'sfx';
export interface Sound {
  id: string;
  group: SoundGroup;
  mediaId: string;
  /** panjang rekaman, detik */
  length: number;
  /** volume tiap jalur di dalam rekaman */
  mix: number[];
  enhance: Clip['audioEnhance'];
  fx: AudioFx;
  course: Course;
  loop: boolean;
  /** waktu timeline saat course.in terdengar */
  start: number;
  /** bagian timeline yang berbunyi, termasuk sambungan ke tetangganya */
  from: number; to: number;
  volume: number;
  /** titik volume, waktu sumber, berurutan */
  keys: VolumeKey[];
  fades: Fade[];
}
export interface Duck { low: number; attack: number; release: number; /** mengecilkan semuanya kecuali voice over */ voice: Span[]; /** hanya mengecilkan musik dan efek suara */ clips: Span[] }
export interface SoundPlan { sounds: Sound[]; duration: number; duck: Duck | null }

/** Klip ini masih terdengar, langsung atau lewat suaranya yang dipisahkan. */
export const hasSound = (c: Pick<Clip, 'id' | 'volume'>, audio: readonly Pick<AudioItem, 'clipId' | 'volume'>[] = []) => c.volume > 0 || audio.some((a) => a.clipId === c.id && a.volume > 0);
export const exactRate = (fps: number) => (fps === 29.97 ? 30000 / 1001 : fps === 59.94 ? 60000 / 1001 : fps);
export const FIRST_TRACK = [1];
export const mixOf = (mix: readonly number[]) => (mix.length ? [...mix] : FIRST_TRACK);
const silent = (mix: readonly number[]) => mix.length > 0 && mix.every((v) => v <= 0);
const steady = (speed: number): Course => ({ in: 0, speed, speedCurve: [] });

/** Pengali dari titik-titik volume pada waktu sumber s. */
export function keyVolume(keys: readonly VolumeKey[], s: number): number {
  if (!keys.length) return 1;
  let lo = 0, hi = keys.length - 1;
  if (s <= keys[0]!.t) return keys[0]!.v;
  if (s >= keys[hi]!.t) return keys[hi]!.v;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (keys[m]!.t <= s) lo = m; else hi = m; }
  const a = keys[lo]!, b = keys[hi]!;
  return a.v + ((b.v - a.v) * (s - a.t)) / Math.max(1e-9, b.t - a.t);
}
/** Pasang nilai di waktu sumber t; titik yang sudah ada di dekatnya diganti. */
export function withKey(keys: readonly VolumeKey[], t: number, v: number): VolumeKey[] {
  const at = Math.max(0, Math.round(t * 1000) / 1000), to = Math.round(Math.min(4, Math.max(0, v)) * 1000) / 1000, near = keyNear(keys, at);
  return near ? keys.map((k) => (k === near ? { ...k, v: to } : k)) : [...keys, { t: at, v: to }].sort((a, b) => a.t - b.t);
}
export const keyNear = (keys: readonly VolumeKey[], t: number, reach = 0.05) => keys.find((k) => Math.abs(k.t - t) <= reach);
export function fadeAt(f: Fade, t: number): number {
  const u = f.to > f.from ? Math.min(1, Math.max(0, (t - f.from) / (f.to - f.from))) : t < f.from ? 0 : 1, v = f.up ? u : 1 - u;
  return f.power ? Math.sin((v * Math.PI) / 2) : v;
}
/** Volume sebuah bunyi pada waktu timeline t, tanpa pengecilan otomatis. */
export function levelAt(s: Pick<Sound, 'from' | 'to' | 'volume' | 'keys' | 'fades' | 'course' | 'start'>, t: number): number {
  if (t < s.from || t >= s.to) return 0;
  let g = s.volume;
  if (s.keys.length) g *= keyVolume(s.keys, sourceAt(s.course, t - s.start));
  for (const f of s.fades) g *= fadeAt(f, t);
  return g;
}

// ---------- ducking ----------
const dip = (list: readonly Span[], d: Duck, t: number): number => {
  let lo = 0, hi = list.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (list[m]!.start <= t) lo = m + 1; else hi = m; }
  const past = list[lo - 1], next = list[lo];
  const far = Math.min(past ? Math.max(0, t - past.end) / d.release : 1, next ? (next.start - t) / d.attack : 1, 1);
  return d.low + (1 - d.low) * far;
};
/** Pengecilan otomatis (0..1) untuk satu jenis bunyi. Turunnya selesai tepat saat ucapan mulai. */
export function duckAt(d: Duck | null, group: SoundGroup, t: number): number {
  if (!d || group === 'voice') return 1;
  const g = d.voice.length ? dip(d.voice, d, t) : 1;
  return d.clips.length && (group === 'music' || group === 'sfx') ? Math.min(g, dip(d.clips, d, t)) : g;
}
/** Gabungkan rentang yang berdekatan supaya musik tidak naik turun di antara dua kata. */
function joinSpans(list: Span[], gap: number): Span[] {
  const out: Span[] = [];
  for (const s of list.filter((x) => x.end > x.start).sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && s.start - last.end <= gap) last.end = Math.max(last.end, s.end); else out.push({ ...s });
  }
  return out;
}
const placed = (c: Course, start: number) => ({ clip: { ...c, out: Infinity }, start }) as unknown as PlacedClip;
/** Waktu sumber -> timeline untuk sebuah bunyi. */
export const heardAt = (s: Pick<Sound, 'course' | 'start'>, src: number) => toTimelineTime(placed(s.course, s.start), src);

function duckOf(p: Project, sounds: readonly Sound[], speech: SpeechLookup): Duck | null {
  const d = p.ducking;
  if (!d.enabled) return null;
  const base = { low: 1 - 0.9 * d.amount, attack: d.attack, release: d.release }, block = (a: AudioItem): Span => ({ start: a.start, end: a.start + a.duration });
  const voices = p.audio.filter((a) => a.kind === 'voice');
  if (d.mode === 'block') return { ...base, voice: joinSpans(voices.map(block), 0), clips: [] };
  const said = (s: Sound, list: readonly Span[]) => list.map((x) => ({ start: Math.max(s.from, heardAt(s, x.start)), end: Math.min(s.to, heardAt(s, x.end)) }));
  // Voice over yang belum didengarkan, atau yang ucapannya tidak dikenali, dianggap berbicara terus; klip dianggap diam.
  const voice = sounds.filter((s) => s.group === 'voice').flatMap((s) => { const list = said(s, speech(s.mediaId, heardTrack(s)) ?? []).filter((x) => x.end > x.start); return list.length ? list : [{ start: s.from, end: s.to }]; });
  const clips = d.clips ? sounds.filter((s) => s.group === 'clip').flatMap((s) => said(s, speech(s.mediaId, heardTrack(s)) ?? [])) : [], gap = d.attack + d.release + 0.4;
  return { ...base, voice: joinSpans(voice, gap), clips: joinSpans(clips, gap) };
}
/** Jalur yang ucapannya diikuti: yang paling keras di campurannya. */
export const heardTrack = (s: Pick<Sound, 'mix'>) => s.mix.indexOf(Math.max(...s.mix));
export interface SpeechNeed extends Span { mediaId: string; track: number }
/** Rekaman yang perlu dicari ucapannya untuk ducking proyek ini, beserta bagian yang terpakai (detik media). */
export function speechNeeds(p: Project, media: SoundLookup): SpeechNeed[] {
  const out: SpeechNeed[] = [], d = p.ducking;
  if (!d.enabled || d.mode !== 'speech') return out;
  for (const s of soundsOf(p, media).sounds) if (s.group === 'voice' || (d.clips && s.group === 'clip')) {
    const from = Math.max(0, sourceAt(s.course, s.from - s.start)), to = Math.min(s.length, sourceAt(s.course, s.to - s.start));
    if (to > from) out.push({ mediaId: s.mediaId, track: heardTrack(s), start: from, end: to });
  }
  return out;
}

// ---------- susunan ----------
const near = (a: number, b: number, e = 0.002) => Math.abs(a - b) < e;
const samePace = (a: Pick<Clip, 'speed' | 'speedCurve'>, b: Pick<Clip, 'speed' | 'speedCurve'>) => a.speedCurve.length || b.speedCurve.length ? JSON.stringify(a.speedCurve) === JSON.stringify(b.speedCurve) : near(a.speed, b.speed, 1e-6);
/** b melanjutkan a tanpa ada yang hilang: hasil belah yang tidak digeser. */
const continues = (a: PlacedClip, b: PlacedClip) => b.transition === 0 && a.clip.mediaId === b.clip.mediaId && near(a.clip.out, b.clip.in) && samePace(a.clip, b.clip);

/**
 * Waktu mulai suara tiap klip. Gambar dipotong per frame bulat dan suara ikut titik yang sama,
 * kecuali pada potongan yang bersambung: di sana suara diteruskan tanpa lompatan.
 */
export function clipStarts(layout: readonly PlacedClip[], fps: number): number[] {
  const rate = exactRate(fps), out: number[] = [];
  layout.forEach((p, i) => { const prev = layout[i - 1]; out.push(prev && continues(prev, p) ? p.start + out[i - 1]! - prev.start : Math.round(p.start * rate) / rate); });
  return out;
}

export interface FramedClip extends PlacedClip {
  origin: number;
  /** frame hasil pertama dan sesudah terakhir */
  first: number;
  last: number;
}
/**
 * Susunan klip seperti yang dirender ekspor: tiap klip mulai dan berakhir di frame bulat, dan isinya dihitung dari titik yang sama
 * dengan suaranya. Pratinjau memakai susunan ini juga, jadi pada waktu yang sama keduanya memperlihatkan frame sumber yang sama.
 * `start` tidak pernah dimundurkan: klip yang dipilih langsung terlihat walau mulainya di antara dua frame.
 */
export function onFrames(layout: readonly PlacedClip[], fps: number): FramedClip[] {
  const rate = exactRate(fps), starts = clipStarts(layout, fps), edge = (t: number) => Math.round(t * rate);
  return layout.map((p, i) => {
    const first = edge(p.start), last = edge(p.end), prev = layout[i - 1], lap = prev && p.transition > 0 ? Math.max(0, edge(prev.end) - first) : 0;
    return { ...p, start: Math.min(p.start, first / rate), end: Math.max(p.end, last / rate), transition: lap / rate, origin: starts[i]!, first, last };
  });
}

export interface Joint { /** saat suara lama mulai hilang dan suara baru mulai muncul */ from: number; to: number; /** sejauh mana titik ini masih bisa digeser */ min: number; max: number }
/** Titik ganti suara di tiap sambungan klip; [i] = dari klip i-1 ke klip i. */
export function jointsOf(layout: readonly PlacedClip[], starts: readonly number[], media: SoundLookup): (Joint | null)[] {
  const out: (Joint | null)[] = [];
  const audible = (p: PlacedClip) => p.clip.volume > 0 && !silent(p.clip.audioMix) && !!media(p.clip.audioFrom?.mediaId ?? p.clip.mediaId)?.hasAudio;
  layout.forEach((b, i) => {
    const a = layout[i - 1];
    if (!a) { out.push(null); return; }
    const at = starts[i]!, end = starts[i - 1]! + a.duration, room = media(a.clip.mediaId)?.duration ?? 0;
    // Suara bisa diteruskan selama rekamannya masih ada di luar bagian yang tampil.
    const lead = audible(b) ? Math.max(0, b.start - toTimelineTime(b, 0)) : Infinity, tail = audible(a) ? (room > a.clip.out ? toTimelineTime(a, room) - a.end : 0) : Infinity;
    const min = Math.max(at - lead, (out[i - 1]?.to ?? starts[i - 1]!) + SMALL), max = Math.min(end + tail, at + b.duration - SMALL), len = Math.min(b.transition || JOIN, max - min);
    if (len < JOIN / 4) { out.push({ from: at, to: at, min: at, max: at }); return; }
    const from = Math.min(max - len, Math.max(min, at + b.clip.audioCut - (b.transition ? 0 : JOIN / 2)));
    out.push({ from, to: from + len, min, max });
  });
  return out;
}

/** Bagian rekaman yang terlihat ATAU terdengar: suara yang mendahului gambarnya atau diteruskan ke klip berikutnya ikut dihitung. */
export function heardRange(clips: readonly Clip[], id: string, media: SoundLookup): { start: number; end: number } {
  const layout = layoutClips(clips), i = layout.findIndex((x) => x.clip.id === id), p = layout[i]!, joints = jointsOf(layout, layout.map((x) => x.start), media), from = joints[i]?.from ?? p.start, to = joints[i + 1]?.to ?? p.end;
  return { start: Math.max(0, Math.min(p.clip.in, toSourceTime(p, from))), end: Math.max(p.clip.out, toSourceTime(p, to)) };
}

/** Jalan dan titik volume rekaman pengganti yang jamnya berbeda dari rekaman gambar. */
export const swapped = (c: Course, keys: readonly VolumeKey[], f: NonNullable<Clip['audioFrom']>) => {
  const to = (t: number) => f.offset + t * f.rate;
  return { course: { in: to(c.in), speed: c.speed * f.rate, speedCurve: c.speedCurve.map((k) => ({ t: to(k.t), speed: k.speed * f.rate })) }, keys: keys.map((k) => ({ ...k, t: to(k.t) })) };
};

function clipSounds(p: Project, media: SoundLookup, layout: readonly PlacedClip[], starts: readonly number[]): Sound[] {
  const joints = jointsOf(layout, starts, media), out: Sound[] = [];
  layout.forEach(({ clip: c, duration }, i) => {
    if (c.volume <= 0) return;
    const start = starts[i]!, end = start + duration, before = joints[i], after = joints[i + 1], tight = (j: Joint) => j.to <= j.from;
    const from = before ? before.from : start, to = after ? after.to : end;
    const fades: Fade[] = [
      before && !tight(before) ? { from: before.from, to: before.to, up: true } : { from, to: from + EDGE, up: true },
      after && !tight(after) ? { from: after.from, to: after.to, up: false } : { from: to - EDGE, to, up: false },
    ];
    const course: Course = { in: c.in, speed: c.speed, speedCurve: c.speedCurve }, base = { id: c.id, group: 'clip' as const, enhance: c.audioEnhance, fx: c.audioFx, loop: false, start, from, to, fades };
    const own = media(c.mediaId), f = c.audioFrom, other = f ? media(f.mediaId) : undefined;
    if (f && other?.hasAudio) out.push({ ...base, mediaId: f.mediaId, length: other.duration, mix: FIRST_TRACK, volume: c.volume, ...swapped(course, c.volumeKeys, f) });
    const volume = f && other ? c.volume * f.keep : c.volume;
    if (own?.hasAudio && volume > 0 && !silent(c.audioMix)) out.push({ ...base, ...(f && other ? { id: `${c.id}~kamera` } : {}), mediaId: c.mediaId, length: own.duration, mix: mixOf(c.audioMix), volume, course, keys: c.volumeKeys });
  });
  return out;
}

function itemSounds(p: Project, media: SoundLookup, layout: readonly PlacedClip[], starts: readonly number[]): Sound[] {
  const usable = p.audio.filter((a) => a.volume > 0 && !silent(a.audioMix) && media(a.mediaId)?.hasAudio);
  const shift = new Map(layout.map((x, i) => [x.clip.id, starts[i]! - x.start]));
  const course = (a: AudioItem): Course => ({ in: a.in, speed: a.speed, speedCurve: a.speedCurve }), end = (a: AudioItem) => a.start + a.duration;
  // Musik berulang yang dibelah setelah putaran pertama mulai lagi dari sisa putarannya.
  const follows = (a: AudioItem, b: AudioItem) => { const at = sourceAt(course(a), a.duration), length = media(a.mediaId)!.duration; return near(a.loop && length > 0 ? at % length : at, b.in, 0.003); };
  const joined = (a: AudioItem, b: AudioItem) => a !== b && a.kind === b.kind && a.mediaId === b.mediaId && a.clipId === b.clipId && a.loop === b.loop && near(end(a), b.start) && follows(a, b) && samePace(a, b);
  const music = usable.filter((a) => a.kind === 'music').sort((a, b) => a.start - b.start), overlap = new Map<string, { in?: Span; out?: Span }>();
  music.forEach((b, i) => {
    const a = music[i - 1];
    if (!a || !b.crossfade || end(a) - b.start < SMALL || end(a) > end(b) || a.start >= b.start) return;
    const span = { start: b.start, end: end(a) };
    overlap.set(a.id, { ...overlap.get(a.id), out: span });
    overlap.set(b.id, { ...overlap.get(b.id), in: span });
  });
  return usable.map((a): Sound => {
    // Suara yang dipisahkan tetap memakai pembulatan frame klip asalnya, jadi memisahkan tidak menggesernya.
    const by = (a.kind === 'clip' && a.clipId && shift.get(a.clipId)) || 0, m = media(a.mediaId)!, start = a.start + by, cross = overlap.get(a.id), fades: Fade[] = [];
    const prev = !a.fadeIn && usable.find((x) => !x.fadeOut && joined(x, a)), next = !a.fadeOut && usable.find((x) => !x.fadeIn && joined(a, x));
    let from = start, to = start + a.duration;
    if (cross?.in) fades.push({ from: cross.in.start, to: cross.in.end, up: true, power: true });
    else if (prev) { from -= JOIN / 2; fades.push({ from, to: from + JOIN, up: true }); }
    else if (a.fadeIn > 0) fades.push({ from, to: from + a.fadeIn, up: true });
    else if (a.in > 0.001) fades.push({ from, to: from + TIP, up: true });
    if (cross?.out) fades.push({ from: cross.out.start, to: cross.out.end, up: false, power: true });
    else if (next) { to += JOIN / 2; fades.push({ from: to - JOIN, to, up: false }); }
    else if (a.fadeOut > 0) fades.push({ from: to - a.fadeOut, to, up: false });
    else if (a.loop || sourceAt(course(a), a.duration) < m.duration - 0.01) fades.push({ from: to - TIP, to, up: false });
    return { id: a.id, group: a.kind, mediaId: a.mediaId, length: m.duration, mix: mixOf(a.audioMix), enhance: a.enhance, fx: a.audioFx, course: course(a), loop: a.loop, start, from, to, volume: a.volume, keys: a.volumeKeys, fades };
  });
}

/** Semua bunyi di proyek ini. `speech` hanya dipakai bila ducking mengikuti ucapan. */
export function soundsOf(p: Project, media: SoundLookup, speech: SpeechLookup = () => null): SoundPlan {
  const layout = layoutClips(p.clips), starts = clipStarts(layout, p.canvas.fps), rate = exactRate(p.canvas.fps), duration = projectDuration(p), sounds = clipSounds(p, media, layout, starts);
  for (const o of p.overlays) {
    if (o.type !== 'video' || o.volume <= 0 || silent(o.audioMix)) continue;
    const m = media(o.mediaId), start = Math.round(o.start * rate) / rate, to = start + o.duration;
    if (!m?.hasAudio || o.in >= m.duration) continue;
    sounds.push({ id: o.id, group: 'pip', mediaId: o.mediaId, length: m.duration, mix: mixOf(o.audioMix), enhance: o.audioEnhance, fx: o.audioFx, course: { ...steady(o.speed), in: o.in }, loop: false, start, from: start, to, volume: o.volume, keys: o.volumeKeys, fades: [{ from: start, to: start + 0.05, up: true }, { from: to - 0.05, to, up: false }] });
  }
  sounds.push(...itemSounds(p, media, layout, starts));
  return { sounds: sounds.filter((s) => s.from < duration && s.to > s.from), duration, duck: duckOf(p, sounds, speech) };
}

const NEUTRAL = JSON.stringify(AudioFx.parse({}));
export const plainFx = (fx: AudioFx) => JSON.stringify({ ...fx, roomSize: 0.5 }) === NEUTRAL;

/** Susunan yang diputar r kali lebih cepat (tombol L di preview). Titik volume memakai waktu sumber, jadi tidak ikut berubah. */
export function hurried(plan: SoundPlan, r: number): SoundPlan {
  if (r === 1) return plan;
  const span = (x: Span) => ({ start: x.start / r, end: x.end / r }), d = plan.duck;
  return {
    duration: plan.duration / r, duck: d && { ...d, attack: d.attack / r, release: d.release / r, voice: d.voice.map(span), clips: d.clips.map(span) },
    sounds: plan.sounds.map((s) => ({ ...s, start: s.start / r, from: s.from / r, to: s.to / r, fades: s.fades.map((f) => ({ ...f, from: f.from / r, to: f.to / r })), course: { in: s.course.in, speed: s.course.speed * r, speedCurve: s.course.speedCurve.map((k) => ({ ...k, speed: k.speed * r })) } })),
  };
}
