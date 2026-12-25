/**
 * Membuang bagian-bagian dari klip di trek utama lalu merapatkan sisanya. Dipakai UI dan MCP.
 * Bagian yang dibuang ditulis dalam waktu SUMBER, jadi tetap benar untuk klip berkecepatan tidak tetap.
 * Teks, bab, efek suara, dan voice over ikut gambar tempatnya berada; musik terus berjalan.
 */
import { captionWords, wordTimes } from './layers.ts';
import { newId, type OpInput } from './ops.ts';
import type { AudioItem, CameraKeyframe, CaptionItem, Clip, Overlay, Project } from './project.ts';
import { clipDuration, layoutClips, overlayPose, projectDuration, sourceAt, toSourceTime, toTimelineTime, turns, type PlacedClip } from './timeline.ts';

/** `words` = kata yang ikut terbuang (waktu sumber), supaya teks otomatis kehilangan kata yang sama persis. */
export interface SourceCut { clipId: string; from: number; to: number; words?: readonly { text: string; start: number; end: number }[] }
export interface CutResult {
  ops: OpInput[];
  /** detik timeline yang hilang */
  saved: number;
  /** banyaknya bagian yang dibuang setelah digabung */
  cuts: number;
  clips: number;
  /** teks/gambar, efek suara, atau musik yang seluruhnya berada di bagian yang dibuang */
  removed: number;
  /** voice over yang sekarang bertumpuk dengan voice over lain */
  overlaps: string[];
}

const MIN_PIECE = 0.06, EPS = 1e-4;
const ms = (n: number) => Math.max(0, Math.round(n * 1000) / 1000);
export const plainWord = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Titik kamera yang perlu dibawa supaya jalurnya di [from, to] sama persis (spline memakai dua titik tetangga). */
function cameraFor(keys: readonly CameraKeyframe[], from: number, to: number): CameraKeyframe[] {
  if (keys.length < 2) return [...keys];
  const first = keys.findLastIndex((k) => k.t <= from), last = keys.findIndex((k) => k.t >= to);
  return keys.slice(Math.max(0, first - 1), last < 0 ? keys.length : last + 2);
}

/** Bagian yang tersisa dari sebuah klip, berurutan, dalam waktu sumber. */
export function piecesOf(clip: Clip, cuts: readonly SourceCut[]): [number, number][] {
  const out: [number, number][] = [];
  let at = clip.in;
  for (const c of cuts.filter((x) => x.clipId === clip.id && x.to > x.from).sort((a, b) => a.from - b.from)) {
    if (Math.min(c.from, clip.out) - at >= MIN_PIECE) out.push([at, Math.min(c.from, clip.out)]);
    at = Math.max(at, Math.min(clip.out, c.to));
  }
  if (clip.out - at >= MIN_PIECE || (at === clip.in && clip.out > at)) out.push([at, clip.out]);
  return out;
}

export interface Moved { t: number; /** waktu itu berada di bagian yang dibuang */ gone: boolean }
/** Waktu timeline lama -> baru. Yang berada di bagian yang dibuang jatuh ke titik sambungannya. */
export function timeMap(before: readonly PlacedClip[], after: readonly PlacedClip[], home: ReadonlyMap<string, string>): (t: number) => Moved {
  const pieces = new Map<string, PlacedClip[]>();
  for (const p of after) { const id = home.get(p.clip.id) ?? p.clip.id; pieces.set(id, [...(pieces.get(id) ?? []), p]); }
  const oldEnd = before.at(-1)?.end ?? 0, newEnd = after.at(-1)?.end ?? 0;
  return (t) => {
    if (!before.length || t >= oldEnd - EPS) return { t: newEnd + (t - oldEnd), gone: false };
    const p = before.findLast((x) => t >= x.start - EPS) ?? before[0]!, own = pieces.get(p.clip.id) ?? [], s = toSourceTime(p, t);
    const hit = own.find((x) => s >= x.clip.in - EPS && s < x.clip.out - EPS);
    if (hit) return { t: Math.max(hit.start, toTimelineTime(hit, s)), gone: false };
    const next = own.find((x) => x.clip.in >= s) ?? after.find((x) => before.findIndex((b) => b.clip.id === (home.get(x.clip.id) ?? x.clip.id)) > p.index), prev = own.findLast((x) => x.clip.out <= s + EPS);
    return { t: next ? next.start : prev ? prev.end : newEnd, gone: true };
  };
}

/**
 * Operasi untuk membuang `cuts`. `transitions` = lama baru transisi masuk klip tertentu, supaya kata di tepi
 * potongan tidak ikut memudar.
 */
export function cutOps(p: Project, cuts: readonly SourceCut[], transitions: Readonly<Record<string, number>> = {}): CutResult {
  const ops: OpInput[] = [], before = layoutClips(p.clips), clips: Clip[] = [], home = new Map<string, string>(), late: OpInput[] = [];
  let count = 0, cutTail = false;
  for (const c of p.clips) {
    const pieces = piecesOf(c, cuts), whole = pieces.length === 1 && pieces[0]![0] === c.in && pieces[0]![1] === c.out, fade = transitions[c.id];
    // Suara yang mendahului atau melewati gambarnya tidak boleh memunculkan lagi bagian yang baru saja dibuang.
    const audioCut = (c.audioCut > 0 && cutTail) || (c.audioCut < 0 && pieces[0]?.[0] !== c.in) ? 0 : c.audioCut;
    if (pieces.length) cutTail = pieces.at(-1)![1] !== c.out;
    if (whole) {
      const same = fade === undefined || fade >= c.transition.duration;
      if (audioCut !== c.audioCut) ops.push({ op: 'clip.update', id: c.id, patch: { audioCut } });
      clips.push(same ? { ...c, audioCut } : { ...c, audioCut, transition: { ...c.transition, duration: fade } });
      if (!same) ops.push({ op: 'clip.update', id: c.id, patch: { transition: { duration: ms(fade) } } });
      continue;
    }
    count += Math.max(1, pieces.length - 1 + (pieces[0]?.[0] === c.in ? 0 : 1) + (pieces.at(-1)?.[1] === c.out ? 0 : 1));
    // Klip dihapus paling akhir supaya overlay yang menempel sudah punya potongan lain untuk ditempeli.
    if (!pieces.length) { late.push({ op: 'clip.remove', id: c.id }); continue; }
    const take = pieces.length > 1 && turns(c) ? c.take ?? newId('take') : c.take;
    pieces.forEach(([from, to], i) => {
      const camera = cameraFor(c.camera, from, to);
      if (!i) {
        const transition = fade === undefined ? c.transition : { ...c.transition, duration: Math.min(fade, c.transition.duration) };
        clips.push({ ...c, in: from, out: to, camera, transition, take, audioCut });
        ops.push({ op: 'clip.update', id: c.id, patch: { in: from, out: to, camera, ...(audioCut === c.audioCut ? {} : { audioCut }), ...(take === c.take ? {} : { take }), ...(fade === undefined ? {} : { transition: { duration: transition.duration } }) } });
        return;
      }
      const piece: Clip = { ...c, id: newId('clip'), in: from, out: to, camera, transition: { type: 'none', duration: 0.6 }, take, audioCut: 0 };
      home.set(piece.id, c.id);
      clips.push(piece);
      ops.push({ op: 'clip.add', clip: piece, index: -1 });
    });
  }
  // Nomor urut dihitung dengan klip yang belum dihapus masih di tempatnya.
  const order = [...clips.map((c) => c.id)];
  p.clips.forEach((c, i) => { if (!clips.some((x) => x.id === c.id)) { const next = p.clips.slice(i + 1).find((x) => clips.some((y) => y.id === x.id)); order.splice(next ? order.indexOf(next.id) : order.length, 0, c.id); } });
  for (const o of ops) if (o.op === 'clip.add') o.index = order.indexOf(o.clip.id!);
  ops.push(...late);

  const after = layoutClips(clips), at = timeMap(before, after, home), total = projectDuration(p), left = after.at(-1)?.end ?? 0;
  const result: CutResult = { ops, saved: total - left, cuts: count, clips: clips.length, removed: 0, overlaps: [] };
  if (!count) return { ...result, saved: 0 };
  const changed = (a: number, b: number) => Math.abs(a - b) > 0.0015;

  for (const o of p.overlays) {
    const synced = o.type === 'video' && syncedPieces(o, before, after, home);
    if (synced) {
      if (!synced.length) { ops.push({ op: 'overlay.remove', id: o.id }); result.removed++; }
      synced.forEach((x, i) => ops.push(i ? { op: 'overlay.add', overlay: { ...x, id: newId('ovl') } } : { op: 'overlay.update', id: o.id, patch: { start: x.start, duration: x.duration, in: x.in, animOut: x.animOut, keys: x.keys } }));
      continue;
    }
    const a = at(o.start), b = at(o.start + o.duration), span = b.t - a.t;
    if (span < 0.1 && (a.gone || b.gone)) { ops.push({ op: 'overlay.remove', id: o.id }); result.removed++; continue; }
    // Tulisan tetap sempat dibaca walaupun gambarnya memendek.
    const duration = ms(Math.min(o.duration, Math.max(span, o.type === 'text' ? 1 : 0.1))), start = ms(a.t);
    if (!changed(start, o.start) && !changed(duration, o.duration)) continue;
    const keys = o.keys.map((k) => ({ ...k, t: ms(Math.min(duration, at(o.start + k.t).t - start)) }));
    ops.push({ op: 'overlay.update', id: o.id, patch: { start, duration, ...(keys.some((k, i) => changed(k.t, o.keys[i]!.t)) ? { keys } : {}) } });
  }

  const shift = new Map<string, number>(), audio: AudioItem[] = [];
  for (const a of p.audio) {
    const own = linkedPieces(a, before, after, home);
    if (own) {
      if (!own.length) { ops.push({ op: 'audio.remove', id: a.id }); result.removed++; }
      own.forEach((x, i) => ops.push(i ? { op: 'audio.add', item: { ...x, id: newId('aud') } } : { op: 'audio.update', id: a.id, patch: { clipId: x.clipId, in: x.in, start: x.start, duration: x.duration, fadeIn: x.fadeIn, fadeOut: x.fadeOut } }));
      continue;
    }
    const s = at(a.start), e = at(a.start + a.duration), start = ms(s.t);
    let duration = a.duration;
    if (a.kind === 'music') duration = ms(Math.min(a.duration, e.t - s.t));
    if ((a.kind === 'sfx' && s.gone) || duration < 0.05) { ops.push({ op: 'audio.remove', id: a.id }); result.removed++; continue; }
    shift.set(a.id, start - a.start);
    audio.push({ ...a, start, duration });
    if (changed(start, a.start) || changed(duration, a.duration)) ops.push({ op: 'audio.update', id: a.id, patch: { ...(changed(start, a.start) ? { start } : {}), ...(changed(duration, a.duration) ? { duration } : {}) } });
  }
  const voices = audio.filter((a) => a.kind === 'voice').sort((a, b) => a.start - b.start), old = new Map(p.audio.map((a) => [a.id, a]));
  voices.forEach((v, i) => {
    const w = voices[i + 1], a = old.get(v.id)!, b = w && old.get(w.id)!;
    if (w && b && v.start + v.duration > w.start + 0.05 && !(a.start < b.start + b.duration && b.start < a.start + a.duration)) result.overlaps.push(w.name || w.id);
  });

  ops.push(...captionCuts(p, cuts, before, at, shift));

  const beats = p.markers.filter((m) => m.kind === 'beat');
  for (const m of p.markers) {
    if (m.kind === 'beat') continue;
    const t = ms(at(m.t).t);
    if (changed(t, m.t)) ops.push({ op: 'marker.update', id: m.id, patch: { t } });
  }
  // Tanda ketukan milik lagunya, bukan gambarnya.
  const moved = beats.flatMap((m) => {
    const song = p.audio.find((a) => a.kind === 'music' && m.t >= a.start - 0.02 && m.t <= a.start + a.duration + 0.02), now = song && audio.find((a) => a.id === song.id);
    const t = song ? m.t + (shift.get(song.id) ?? 0) : m.t;
    return (song && !now) || (now && t > now.start + now.duration + 0.02) || t > left ? [] : [{ t: ms(t), name: m.name }];
  });
  if (beats.length !== moved.length || beats.some((m, i) => changed(m.t, moved[i]!.t))) ops.push({ op: 'markers.set', kind: 'beat', items: moved });
  // Semua geserannya sudah dihitung di sini, jadi jangan digeser lagi oleh "ikut bergeser".
  result.ops = ops.map((o) => (o.op.startsWith('clip.') ? { ...o, ripple: false } as OpInput : o));
  return result;
}

/** Suara yang dipisahkan dari klip kehilangan bagian yang sama dengan klipnya, dan tiap potongannya menempel pada potongan klipnya. */
function linkedPieces(a: AudioItem, before: readonly PlacedClip[], after: readonly PlacedClip[], home: ReadonlyMap<string, string>): AudioItem[] | null {
  const host = a.clipId ? before.find((x) => x.clip.id === a.clipId) : undefined;
  if (!host || host.clip.mediaId !== a.mediaId) return null;
  const lag = a.start - toTimelineTime(host, a.in), last = sourceAt(a, a.duration), own = after.filter((x) => (home.get(x.clip.id) ?? x.clip.id) === host.clip.id);
  const list = own.flatMap((x): AudioItem[] => {
    const from = Math.max(a.in, x.clip.in === host.clip.in ? 0 : x.clip.in), to = Math.min(last, x.clip.out === host.clip.out ? Infinity : x.clip.out);
    if (to - from < 0.02) return [];
    const start = toTimelineTime(x, from) + lag, duration = clipDuration({ in: from, out: to, speed: a.speed, speedCurve: a.speedCurve });
    return [{ ...a, clipId: x.clip.id, in: from, start: Math.max(0, start), duration }];
  });
  return list.map((x, i) => ({ ...x, fadeIn: i ? 0 : a.fadeIn, fadeOut: i < list.length - 1 ? 0 : a.fadeOut }));
}

/** Video kecil yang memutar saat yang sama dari rekaman yang sama (sudut lain) harus ikut terpotong supaya tetap serempak. */
function syncedPieces(o: Extract<Overlay, { type: 'video' }>, before: readonly PlacedClip[], after: readonly PlacedClip[], home: ReadonlyMap<string, string>): Extract<Overlay, { type: 'video' }>[] | null {
  const host = before.findLast((p) => o.start >= p.start - EPS), end = o.start + o.duration;
  if (!host || host.clip.mediaId !== o.mediaId || host.clip.speedCurve.length || Math.abs(host.clip.speed - o.speed) > 1e-3 || Math.abs(toSourceTime(host, o.start) - o.in) > 0.5 || end > host.end + 0.05) return null;
  const lag = toSourceTime(host, o.start) - o.in, from = o.in + lag, to = from + o.duration * o.speed;
  const list = after.filter((p) => (home.get(p.clip.id) ?? p.clip.id) === host.clip.id).flatMap((p) => {
    const a = Math.max(from, p.clip.in), b = Math.min(to, p.clip.out), start = ms(toTimelineTime(p, a)), duration = ms((b - a) / o.speed);
    if (duration < 0.1) return [];
    const skip = (a - from) / o.speed, pose = (t: number) => ({ ...overlayPose(o, skip + t), t, ease: 'smooth' as const });
    return [{ ...o, start, duration, in: Math.max(0, a - lag), keys: o.keys.length ? [pose(0), ...o.keys.map((k) => ({ ...k, t: ms(k.t - skip) })).filter((k, i) => o.keys[i]!.t > skip + 0.02 && k.t < duration - 0.02), pose(duration)] : [] }];
  });
  return list.map((x, i) => ({ ...x, animIn: i ? 'none' : o.animIn, animOut: i < list.length - 1 ? 'none' : o.animOut }));
}

/** Teks otomatis: kata yang terbuang hilang dari teksnya, sisanya tetap muncul saat diucapkan. */
function captionCuts(p: Project, cuts: readonly SourceCut[], before: readonly PlacedClip[], at: (t: number) => Moved, shift: ReadonlyMap<string, number>): OpInput[] {
  const said = cuts.flatMap((c) => { const host = before.find((b) => b.clip.id === c.clipId); return host ? (c.words ?? []).map((w) => ({ text: plainWord(w.text), start: toTimelineTime(host, w.start), used: false })) : []; });
  const known = cuts.every((c) => c.words !== undefined), voices = p.audio.filter((a) => a.kind === 'voice');
  let touched = false;
  const items = p.captions.items.flatMap((c): CaptionItem[] => {
    const mid = (c.start + c.end) / 2, voice = voices.find((v) => mid > v.start && mid < v.start + v.duration);
    const exact = c.wordStarts?.length === captionWords(c.text).length;
    if (voice) {
      const by = shift.get(voice.id) ?? 0;
      if (Math.abs(by) < 0.0015) return [c];
      touched = true;
      return [{ ...c, start: ms(c.start + by), end: ms(c.end + by), ...(c.wordStarts ? { wordStarts: c.wordStarts.map((t) => ms(t + by)) } : {}) }];
    }
    const words = captionWords(c.text), times = wordTimes(c), gone = words.map(() => false), slack = exact ? 0.5 : 1.2;
    for (const s of said) {
      if (s.used || s.start < c.start - slack || s.start > c.end + slack) continue;
      let best = -1;
      words.forEach((w, i) => { if (!gone[i] && plainWord(w) === s.text && Math.abs(times[i]! - s.start) < slack && (best < 0 || Math.abs(times[i]! - s.start) < Math.abs(times[best]! - s.start))) best = i; });
      if (best >= 0) { gone[best] = true; s.used = true; }
    }
    // Pengenal ucapan bisa menulis kata yang sama dengan ejaan lain ("eee" / "eh"), jadi waktunya ikut dilihat.
    words.forEach((_, i) => {
      const middle = (times[i]! + (times[i + 1] ?? Math.max(times[i]!, Math.min(c.end, times[i]! + 0.6)))) / 2, near = said.find((s) => !s.used && Math.abs(s.start - times[i]!) < 0.35);
      if (gone[i] || !at(middle).gone || (known && !near)) return;
      gone[i] = true;
      if (near) near.used = true;
    });
    const keep = words.flatMap((w, i) => (gone[i] ? [] : [i]));
    if (!keep.length) { touched = true; return []; }
    const cut = keep.length < words.length, start = at(keep[0] === 0 ? c.start : times[keep[0]!]!).t, stop = at(keep.at(-1) === words.length - 1 ? c.end : times[keep.at(-1)! + 1]!).t;
    let text = c.text;
    if (cut) {
      const list = keep.map((i) => words[i]!), final = /[.?!…]+$/.exec(words.at(-1)!)?.[0];
      if (keep[0] !== 0 && /^\p{Lu}/u.test(words[0]!)) list[0] = list[0]!.replace(/\p{L}/u, (x) => x.toUpperCase());
      if (final && keep.at(-1) !== words.length - 1) list.push(list.pop()!.replace(/[,;:]*$/, final));
      text = list.join(' ');
    }
    const next: CaptionItem = { ...c, text, start: ms(start), end: ms(Math.max(stop, start + 0.3)) };
    if (exact) next.wordStarts = keep.map((i) => ms(Math.max(start, at(times[i]!).t)));
    else delete next.wordStarts;
    if (cut || Math.abs(next.start - c.start) > 0.0015 || Math.abs(next.end - c.end) > 0.0015) touched = true;
    return [next];
  });
  if (!touched) return [];
  items.sort((a, b) => a.start - b.start);
  items.forEach((c, i) => { const n = items[i + 1], was = p.captions.items; if (n && c.end > n.start && n.start - c.start >= 0.1 && !overlapped(was, c.id, n.id)) c.end = n.start; });
  return [{ op: 'captions.set', items: items.filter((c) => c.end - c.start >= 0.05) }];
}
const overlapped = (list: readonly CaptionItem[], a: string, b: string) => { const x = list.find((c) => c.id === a), y = list.find((c) => c.id === b); return !!x && !!y && x.start < y.end - 0.01 && y.start < x.end - 0.01; };
