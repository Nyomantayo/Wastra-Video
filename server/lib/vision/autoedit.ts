/** Penyusun video otomatis: memilih momen, panjang potongan, dan arah kamera. Murni hitungan, tanpa membaca file. */
import type { CameraKeyframe, Clip, Media } from '../../../shared/project.ts';
import { clamp, wrapDeg } from '../../../shared/math.ts';

export type Style = 'santai' | 'energik' | 'sinematik';
export interface Subject { kind: string; yaw: number; pitch: number; size: number; /** tinggi kotak; satuannya sama dengan size */ tall: number; score: number; /** orang yang dibidik di wajahnya */ head?: boolean }
export interface Sample { t: number; sharp: number; light: number; move: number; shake: number; sectors: number[]; subjects: Subject[] }
export interface Footage { media: Pick<Media, 'id' | 'name' | 'kind' | 'is360' | 'duration'>; samples: Sample[]; /** keras suara 0..1 per sampel */ loud: number[] }
export interface Shot { media: Footage['media']; in: number; out: number; subject: (Subject & { t: number }) | null; look: number; reasons: string[]; transition: Clip['transition']; /** potongan sebelumnya menampilkan hal yang sama, jadi jarak kameranya dibedakan */ vary: boolean }

const RULE = {
  santai: { shot: 5.5, min: 2.5, move: 0.15, shake: 0.35, strong: true },
  energik: { shot: 2, min: 1, move: 0.6, shake: 0.1, strong: false },
  sinematik: { shot: 5, min: 2.5, move: -0.1, shake: 0.6, strong: true },
} as const;
const PHOTO = 4;
const WORTH: Record<string, number> = { face: 1, person: 0.75, animal: 0.8, car: 0.4, bike: 0.2, boat: 0.4 };
const LABEL: Record<string, string> = { face: 'wajah terlihat jelas', person: 'ada orang', animal: 'ada hewan', car: 'ada kendaraan', bike: 'ada sepeda motor', boat: 'ada perahu' };

/** Nilai satu objek: jelas, cukup besar, dan tidak tepat di bawah kamera. */
export function worth(s: Subject): number {
  const size = clamp(s.size / 22, 0.15, 1), low = s.pitch < -55 ? 0.45 : 1;
  return (WORTH[s.kind] ?? 0.2) * Math.min(1, s.score / 0.85) ** 3 * size * low;
}

/** Waktu potongan di timeline: [0, ..., total]. Dengan ketukan, tiap potongan jatuh tepat di ketukan. */
export function cutTimes(total: number, style: Style, beats: { beats: number[]; strong: number[] } | null, shot: number = RULE[style].shot): number[] {
  const { min, strong } = RULE[style], grid = beats ? (strong && beats.strong.length > 3 ? beats.strong : beats.beats).filter((t) => t > 0 && t < total) : [];
  const cuts = [0];
  // Panjang bergantian supaya tidak terasa seperti mesin.
  const sway = [1, 0.8, 1.2, 0.9, 1.1];
  while (total - cuts.at(-1)! > shot * 1.5) {
    const last = cuts.at(-1)!, want = last + shot * sway[(cuts.length - 1) % sway.length]!;
    const near = grid.filter((t) => t - last >= min && total - t >= min).sort((a, b) => Math.abs(a - want) - Math.abs(b - want))[0];
    const next = near !== undefined && Math.abs(near - want) < shot * 0.6 ? near : want;
    if (total - next < min) break;
    cuts.push(next);
  }
  return [...cuts, total];
}

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
/** Peringkat 0..1 di dalam rekaman yang sama, karena ketajaman antar rekaman tidak sebanding. */
const rank = (all: number[], v: number) => (all.length < 2 ? 0.5 : all.filter((x) => x < v).length / (all.length - 1));

function rate(f: Footage, from: number, to: number, style: Style, before: Shot['subject']): { score: number; subject: Shot['subject']; reasons: string[] } {
  const r = RULE[style], idx = f.samples.map((s, i) => (s.t >= from - 0.3 && s.t <= to + 0.3 ? i : -1)).filter((i) => i >= 0);
  const near = idx.length ? idx : [f.samples.reduce((b, s, i) => (Math.abs(s.t - (from + to) / 2) < Math.abs(f.samples[b]!.t - (from + to) / 2) ? i : b), 0)];
  const pick = near.map((i) => f.samples[i]!), sharpAll = f.samples.map((s) => s.sharp), moveAll = f.samples.map((s) => s.move);
  const sharp = mean(pick.map((s) => rank(sharpAll, s.sharp))), move = mean(pick.map((s) => rank(moveAll, s.move))), shake = clamp(mean(pick.map((s) => s.shake)) / 90, 0, 1);
  const loud = mean(near.map((i) => f.loud[i] ?? 0)), dark = clamp((0.2 - mean(pick.map((s) => s.light))) * 4, 0, 1);
  let subject: Shot['subject'] = null, best = 0.12;
  for (const s of pick) for (const x of s.subjects) {
    // Objek yang terlihat terus selama potongan lebih berharga daripada yang lewat sekejap.
    const stays = mean(pick.map((p) => (p.subjects.some((y) => y.kind === x.kind && Math.hypot(wrapDeg(y.yaw - x.yaw) * Math.cos((x.pitch * Math.PI) / 180), y.pitch - x.pitch) < 35) ? 1 : 0)));
    // Objek yang baru saja ditampilkan mengalah, supaya potongan berikutnya memperlihatkan hal lain.
    // Sekali terlihat dengan ragu biasanya salah kenal (helm di atas motor terbaca orang).
    if (x.score < 0.85 && pick.length > 1 && stays * pick.length < 1.5) continue;
    const v = worth(x) * (0.4 + 0.6 * stays) * (before?.kind === x.kind ? 0.55 : 1) * (style === 'sinematik' ? 0.7 : 1);
    if (v > best) { best = v; subject = { ...headOf(x, s), t: s.t }; }
  }
  const reasons = [subject && LABEL[subject.kind], move > 0.65 && 'banyak gerakan', loud > 0.6 && 'suaranya ramai', sharp > 0.6 && 'gambarnya tajam', shake < 0.15 && style !== 'energik' && 'kameranya tenang'].filter((x): x is string => !!x);
  return { score: (subject ? 1.2 * best + 0.2 : 0) + 0.5 * sharp + r.move * move - r.shake * shake + 0.25 * loud - 0.5 * dark - (idx.length ? 0 : 0.3), subject, reasons };
}

/** Orang yang wajahnya terlihat dibidik pada wajahnya, supaya kepalanya tidak terpotong tepi gambar. */
function headOf(x: Subject, s: Sample): Subject {
  if (x.kind !== 'person') return x;
  const f = s.subjects.find((y) => y.kind === 'face' && Math.abs(wrapDeg(y.yaw - x.yaw)) * Math.cos((y.pitch * Math.PI) / 180) < x.size * 0.6 && Math.abs(y.pitch - x.pitch) < x.tall * 0.7);
  return f ? { ...f, kind: 'person', head: true } : x;
}

/** Urutan cerita mengikuti waktu rekam pada nama file; tanpa itu, urutan yang dipilih pengguna. */
export function inOrder(list: Footage[]): Footage[] {
  const stamp = (n: string) => /(20\d{6})[_-]?(\d{6})/.exec(n)?.slice(1).join('') ?? '';
  return list.every((f) => stamp(f.media.name)) ? [...list].sort((a, b) => stamp(a.media.name).localeCompare(stamp(b.media.name))) : list;
}

/** Berapa potongan dari tiap rekaman: semua kebagian dulu, sisanya menurut panjang (akar, supaya rekaman panjang tidak mendominasi). */
export function share(count: number, weight: number[], room: number[]): number[] {
  const n = weight.map(() => 0);
  for (let k = 0; k < count; k++) {
    let best = -1;
    for (let i = 0; i < n.length; i++) if (n[i]! < room[i]! && (best < 0 || weight[i]! / (n[i]! + 1) - (n[i] ? 0 : -1e6) > weight[best]! / (n[best]! + 1) - (n[best] ? 0 : -1e6))) best = i;
    if (best < 0) break;
    n[best]!++;
  }
  return n;
}

const usable = (f: Footage) => (f.media.kind === 'image' ? PHOTO : f.media.duration);

export function plan(input: Footage[], duration: number, style: Style, beats: { beats: number[]; strong: number[] } | null): Shot[] {
  const list = inOrder(input), total = Math.min(duration, list.reduce((s, f) => s + usable(f), 0) * 0.96);
  let cuts = cutTimes(total, style, beats), per: number[] = [];
  // Bahan lebih sedikit dari jumlah potongan: panjangkan potongannya sampai cukup.
  for (let i = 0; i < 12; i++) {
    const longest = Math.max(...cuts.slice(1).map((c, k) => c - cuts[k]!)) + 0.6;
    const room = list.map((f) => (f.media.kind === 'image' ? 1 : Math.max(1, Math.floor(f.media.duration / longest))));
    per = share(cuts.length - 1, list.map((f) => Math.sqrt(usable(f))), room);
    const used = per.reduce((a, b) => a + b, 0);
    if (used >= cuts.length - 1) break;
    cuts = i < 11 ? cutTimes(total, style, beats, Math.max(total / used, RULE[style].shot) * (1 + i * 0.06)) : cuts.slice(0, used + 1);
  }
  const order = list.flatMap((f, i) => Array.from({ length: per[i]! }, (_, k) => ({ f, k, of: per[i]! })));
  const shots: Shot[] = [];
  for (const [n, { f, k, of }] of order.entries()) shots.push(take(f, k, of, n));
  return shots;

  function take(f: Footage, k: number, of: number, n: number): Shot {
    const prev = order[n - 1], next = order[n + 1], tIn = n ? transition(style, prev!.f !== f, n) : null, tOut = next ? transition(style, next.f !== f, n + 1) : null;
    // Potongan saling tumpang tindih selama transisi; titik tengah transisi jatuh tepat di waktu potong.
    let length = cuts[n + 1]! - cuts[n]! + (tIn ? tIn.duration / 2 : 0) + (tOut ? tOut.duration / 2 : 0);
    const base = { media: f.media, vary: false, transition: tIn ?? { type: 'none' as const, duration: 0.6 } };
    if (f.media.kind === 'image') return { ...base, in: 0, out: length, subject: null, look: 0, reasons: ['foto'] };
    const a = (f.media.duration * k) / of, b = (f.media.duration * (k + 1)) / of;
    length = Math.min(length, b - a);
    let best = { score: -Infinity, subject: null as Shot['subject'], reasons: [] as string[] }, at = a;
    for (let s = a; s <= b - length + 1e-6; s += 0.25) {
      const v = rate(f, s, s + length, style, shots.at(-1)?.subject ?? null);
      // Awal dan akhir rekaman biasanya hanya tangan yang menekan tombol.
      const edge = (s < 0.8 ? 0.25 : 0) + (f.media.duration - s - length < 0.8 ? 0.25 : 0);
      if (v.score - edge > best.score) { best = { ...v, score: v.score - edge }; at = s; }
    }
    const last = shots.at(-1), vary = !!last && !last.vary && last.media === f.media && last.subject?.kind === best.subject?.kind;
    return { ...base, vary, in: at, out: at + length, subject: best.subject, look: richest(f, at, at + length), reasons: best.reasons };
  }
}

function transition(style: Style, newPlace: boolean, n: number): Clip['transition'] | null {
  if (style === 'energik') return newPlace && n % 2 === 0 ? { type: 'zoomin', duration: 0.3 } : null;
  if (style === 'sinematik') return newPlace ? { type: 'fadeblack', duration: 1 } : { type: 'dissolve', duration: 0.8 };
  return newPlace ? { type: 'dissolve', duration: 0.6 } : null;
}

/** Arah mendatar yang paling banyak detail dan gerakannya. */
function richest(f: Footage, from: number, to: number): number {
  const all = f.samples.filter((x) => x.sectors.length), inside = all.filter((x) => x.t >= from - 0.5 && x.t <= to + 0.5), s = inside.length ? inside : all, n = 16;
  if (!s.length) return 0;
  const sum = Array.from({ length: n }, (_, k) => mean(s.map((x) => x.sectors[k]!)));
  const wide = sum.map((_, k) => sum[(k + n - 1) % n]! + 1.4 * sum[k]! + sum[(k + 1) % n]!);
  return wrapDeg(((wide.indexOf(Math.max(...wide)) + 0.5) / n) * 360 - 180);
}

/** Objek yang ternyata tidak bisa diikuti biasanya salah kenal; potongannya lalu memperlihatkan pemandangan. */
export function dropSubject(shot: Shot): void {
  shot.subject = null;
  shot.reasons = shot.reasons.filter((x) => !Object.values(LABEL).includes(x));
}

/** Keyframe kamera satu potongan. path = jalur objek (hasil pelacakan) bila ada. */
export function camera(shot: Shot, style: Style, n: number, path: { t: number; yaw: number; pitch: number }[] | null): CameraKeyframe[] {
  if (!shot.media.is360) return [];
  const key = (t: number, yaw: number, pitch: number, fov: number, lens = 0, ease: CameraKeyframe['ease'] = 'smooth'): CameraKeyframe => ({ t: Math.round(t * 1000) / 1000, yaw: Math.round(yaw * 10) / 10, pitch: Math.round(clamp(pitch, -88, 88) * 10) / 10, roll: 0, fov: Math.round(fov), lens, ease });
  const len = shot.out - shot.in, drift = style === 'sinematik' ? 9 : 6, side = n % 2 ? 1 : -1;
  let keys: CameraKeyframe[];
  if (shot.subject) {
    // Wajah diletakkan sedikit di atas tengah layar; tubuh utuh dibidik di dada, bukan di perut.
    const s = shot.subject, head = s.kind === 'face' || s.head, close = head ? (s.kind === 'face' ? 3 : 4.2) : 2.3;
    const pts = path && path.length > 1 ? calmPath(path, 0.9) : [{ t: shot.in, yaw: s.yaw, pitch: s.pitch }];
    const speed = Math.max(0, ...pts.slice(1).map((p, i) => Math.hypot((p.yaw - pts[i]!.yaw) * Math.cos((p.pitch * Math.PI) / 180), p.pitch - pts[i]!.pitch) / Math.max(0.1, p.t - pts[i]!.t)));
    // Objek yang bergerak cepat dilihat lebih lebar supaya tidak memusingkan.
    const usual = clamp(Math.max(s.size * close, head ? 0 : s.tall * 1.7), 62, 104), near = usual * 0.7;
    const fov = (shot.vary ? (near > s.tall * 2.4 && near > 48 ? near : usual * 1.22) : usual) + clamp(speed - 12, 0, 22), lift = head ? -0.06 * fov : s.kind === 'person' ? 0.22 * s.tall : 0.04 * fov;
    const zoom = (t: number) => fov * (1 + (0.04 - 0.08 * ((t - shot.in) / len)) * -side);
    keys = pts.map((p) => key(p.t, p.yaw, p.pitch + lift, zoom(p.t)));
    if (keys.length === 1) keys.push(key(shot.out, s.yaw, s.pitch + lift, zoom(shot.out)));
  } else {
    const wide = (style === 'sinematik' ? 95 : 105) * (shot.vary ? 0.8 : 1);
    keys = [key(shot.in, shot.look - drift * side, -4, wide), key(shot.out, shot.look + drift * side, -4, wide - 5)];
  }
  // Satu pembuka khas 360: dari planet kecil turun ke pandangan biasa.
  if (n === 0 && style !== 'sinematik' && len > 3) {
    const land = shot.in + Math.min(2.2, len * 0.45), after = keys.filter((k) => k.t > land + 0.3), at = after[0] ?? keys.at(-1)!;
    keys = [key(shot.in, at.yaw - 50, -88, 280, 1, 'ease'), { ...at, t: Math.round(land * 1000) / 1000 }, ...after.slice(after[0] ? 1 : 0)];
  }
  return keys;
}

/** Jalur objek -> beberapa titik berjarak `gap` detik; tiap titik rata-rata sekitarnya supaya gerakan kamera tenang. */
export function calmPath(path: { t: number; yaw: number; pitch: number }[], gap: number): { t: number; yaw: number; pitch: number }[] {
  const from = path[0]!.t, to = path.at(-1)!.t, n = Math.max(1, Math.round((to - from) / gap));
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = from + ((to - from) * i) / n, w = path.map((p) => Math.exp(-(((p.t - t) / (gap * 0.6)) ** 2) / 2)), sum = w.reduce((a, b) => a + b, 0) || 1;
    return { t, yaw: path.reduce((s, p, k) => s + p.yaw * w[k]!, 0) / sum, pitch: path.reduce((s, p, k) => s + p.pitch * w[k]!, 0) / sum };
  });
}
