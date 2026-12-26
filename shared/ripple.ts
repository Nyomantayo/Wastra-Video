/**
 * "Ikut bergeser": teks, suara, dan penanda memakai waktu timeline mutlak, jadi setelah klip dihapus, dipangkas, dipindah,
 * dipercepat, atau disisipkan, semuanya digeser supaya tetap berada di atas gambar yang sama. Dipakai applyOps() untuk opsi
 * `ripple`, sehingga hasilnya sama untuk UI dan AI agent.
 */
import { groupOf, groupSpan, retimeGroup } from './groups.ts';
import type { AudioItem, CaptionItem, Marker, Media, Overlay, Project } from './project.ts';
import { syncedPieces, syncedSpans } from './sync.ts';
import { layoutClips, toSourceTime, toTimelineTime, type PlacedClip } from './timeline.ts';
import { trackOf } from './tracks.ts';

export interface RippleOptions {
  /** id klip baru -> id klip asalnya, untuk potongan hasil belah */
  home: ReadonlyMap<string, string>;
  /** klip yang urutannya sengaja dipindah */
  moved: ReadonlySet<string>;
  /** klip dihapus yang isinya diminta tetap ada */
  keep: ReadonlySet<string>;
}
interface Span { start: number; duration: number }
const EPS = 1e-3, r4 = (v: number) => Math.max(0, Math.round(v * 1e4) / 1e4);
/** Nilai lama dipertahankan bila tidak benar-benar berubah, supaya pembulatan tidak menumpuk. */
const set = (old: number, v: number) => (Math.abs(v - old) > EPS ? r4(v) : old);
/** Yang mulai sedekat ini dari awal klip dianggap menempel pada awal klipnya (judul pembuka), bukan pada gambar tertentu. */
const LEAD = 1;

/** Klip tempat sebuah item menempel. Saat dua klip bertumpuk karena transisi, item yang selesai bersama klip lama tetap milik klip lama. */
export function clipUnder(layout: readonly PlacedClip[], it: Span): PlacedClip | null {
  let a: PlacedClip | null = null;
  for (const c of layout) {
    if (a && it.start < c.start - 0.02) break;
    if (!a || it.start >= a.end - 0.02 || it.start + it.duration > a.end + 0.1) a = c;
  }
  return a;
}

/** Menggeser isi `p` (hasil operasi, boleh diubah di tempat) menurut perubahan letak klip sejak `before`. Item yang waktunya sudah diubah sendiri oleh operasinya dibiarkan. */
export function ripple(before: Project, p: Project, media: (id: string) => Pick<Media, 'duration'> | undefined, o: RippleOptions): void {
  const from = layoutClips(before.clips), to = layoutClips(p.clips);
  // Tanpa klip tidak ada yang bisa ditempeli: timeline yang dikosongkan tidak ikut menghapus teks dan suaranya.
  if (!from.length || !to.length) return;
  const pieces = new Map<string, PlacedClip[]>(), oldEnd = from.at(-1)!.end, newEnd = to.at(-1)!.end;
  for (const c of to) { const id = o.home.get(c.clip.id) ?? c.clip.id; const list = pieces.get(id); if (list) list.push(c); else pieces.set(id, [c]); }
  // Klip yang hanya dibelah tetap memperlihatkan gambar yang sama di waktu yang sama: tidak ada yang perlu bergeser.
  let seen = 0;
  const same = (a: PlacedClip) => {
    const own = pieces.get(a.clip.id), last = own?.at(-1);
    if (!own || !last || Math.abs(a.start - own[0]!.start) > 1e-6 || Math.abs(a.end - last.end) > 1e-6 || a.clip.in !== own[0]!.clip.in || a.clip.out !== last.clip.out) return false;
    seen += own.length;
    return own.every((x, i) => !i || (x.clip.in === own[i - 1]!.clip.out && x.index === own[i - 1]!.index + 1));
  };
  if (from.every(same) && seen === to.length) return;
  const alive = (c: PlacedClip) => pieces.get(c.clip.id), still = (c: PlacedClip) => (o.moved.has(c.clip.id) ? undefined : alive(c));
  /** Semua klip lama diganti klip lain (skenario baru): tidak ada lagi tempat menempel, hanya yang sampai akhir video yang menyesuaikan. */
  const fresh = !from.some(alive);
  /** Klip berikutnya yang masih ada di urutannya; di situlah sambungannya setelah klip a dihapus. */
  const nextOf = (a: PlacedClip) => { for (let i = a.index + 1; i < from.length; i++) { const own = still(from[i]!); if (own) return own[0]!; } return null; };
  const hit = (own: readonly PlacedClip[], s: number) => own.find((x) => s >= x.clip.in - EPS && s < x.clip.out - EPS);

  /** Titik awal item di klip a yang masih ada. `length` dipakai supaya item di bagian yang terpangkas tetap berada di klipnya. */
  const shift = (t: number, a: PlacedClip, own: readonly PlacedClip[], length: number): number => {
    const first = own[0]!, off = t - a.start, s = toSourceTime(a, t), x = hit(own, s);
    if (off < LEAD && (x === first || !x)) return first.start + Math.min(off, Math.max(0, first.duration - 0.1));
    if (x) return Math.max(x.start, toTimelineTime(x, s));
    if (s < first.clip.in) return first.start;
    const last = own.at(-1)!;
    return s >= last.clip.out - EPS ? Math.max(first.start, last.end - length) : (own.find((y) => y.clip.in >= s) ?? last).start;
  };
  /** Bagian item yang berada di atas klip yang dihapus, 0..1. */
  const lost = (it: Span) => {
    let sum = 0, at = it.start;
    for (const c of from) {
      const a = Math.max(at, c.start), b = Math.min(it.start + it.duration, c.end);
      if (b <= a) continue;
      if (!alive(c) && !o.keep.has(c.clip.id)) sum += b - a;
      at = b;
    }
    return sum / it.duration;
  };

  /** Letak baru sebuah item, atau null bila ikut terhapus bersama klipnya. stretch = panjangnya boleh menyesuaikan. */
  const place = (it: Span, stretch: boolean, music: boolean): { start: number; end: number | null; /** detik yang terpotong di awal */ cut: number } | null => {
    const end = it.start + it.duration, tail = end >= oldEnd - 0.1;
    if (fresh) return { start: it.start, end: tail && newEnd - it.start > 0.1 && (music || (stretch && it.start <= 0.05)) ? newEnd : null, cut: 0 };
    if (it.start >= oldEnd - 0.02) return { start: newEnd + it.start - oldEnd, end: null, cut: 0 };
    const a = clipUnder(from, it)!, next = from[a.index + 1], own = alive(a), wide = !!next && end >= next.end - 0.05;
    // Membentang seluruh video (logo, musik latar): awalnya tetap di awal video.
    if (it.start <= 0.05 && (music || (wide && tail))) return { start: it.start, end: stretch && tail ? newEnd : null, cut: 0 };
    if (!music && lost(it) >= 0.9) return null;
    let start: number, cut = 0;
    const under = wide ? from.filter((c) => c.index >= a.index && c.start < end - 0.05) : [], lead = under.find(still);
    if (own && (!wide || !lead || lead === a)) start = shift(it.start, a, own, it.duration);
    else if (lead) { start = still(lead)![0]!.start; cut = own ? 0 : Math.max(0, lead.start - it.start); }
    else {
      const joint = nextOf(a), off = it.start - a.start;
      if (o.keep.has(a.clip.id) || music || !joint) start = (joint ? joint.start : newEnd) + off;
      else { start = joint.start; cut = Math.max(0, a.end - it.start); }
    }
    if (!stretch) return { start, end: null, cut };
    // Musik yang tadinya sampai akhir video tetap sampai akhir video.
    if (music && tail) return { start, end: newEnd, cut };
    if (wide) {
      const z = under.at(-1)!, zown = still(z);
      if (zown) return { start, end: Math.abs(end - z.end) < 0.05 ? zown.at(-1)!.end : Math.max(zown[0]!.start, shift(end, z, zown, 0)), cut };
      const prev = under.findLast(still);
      return { start, end: prev ? still(prev)!.at(-1)!.end : null, cut };
    }
    // Yang tadinya selesai tepat bersama klipnya tetap selesai bersamanya.
    if (own && Math.abs(end - a.end) <= 0.05) return { start, end: own.at(-1)!.end, cut };
    return { start, end: cut > 0 ? start + it.duration - cut : null, cut };
  };

  const oldOverlay = new Map(before.overlays.map((x) => [x.id, x])), oldAudio = new Map(before.audio.map((x) => [x.id, x]));
  /** Item yang memuat rekaman dan detik yang sama dengan klipnya (suara yang dipisah, sudut lain) dipangkas bersama klipnya. */
  const synced = (it: Span & { mediaId: string; in: number }, speed: number): { start: number; duration: number; in: number } | 'gone' | null => {
    const a = clipUnder(from, it), own = a && alive(a);
    if (!own || own.length !== 1 || a.clip.mediaId !== it.mediaId || a.clip.speedCurve.length || Math.abs(a.clip.speed - speed) > 1e-4 || Math.abs(toSourceTime(a, it.start) - it.in) > 0.05) return null;
    const c = own[0]!, s0 = Math.max(it.in, c.clip.in), s1 = Math.min(it.in + it.duration * speed, c.clip.out);
    if (c.clip.speedCurve.length || Math.abs(c.clip.speed - speed) > 1e-4) return null;
    return (s1 - s0) / speed < 0.05 ? 'gone' : { start: toTimelineTime(c, s0), in: s0, duration: (s1 - s0) / speed };
  };

  // Rekaman yang dibuat bersamaan (webcam, suara komputer) mengikuti semua potongan klipnya, bukan hanya klip tempat ia mulai.
  const layout = to, held = from.some((c) => o.keep.has(c.clip.id) && !alive(c));
  /** Pengenal potongan diturunkan dari isinya, supaya UI dan server mendapat id yang sama dari operasi yang sama. */
  const piece = (id: string, i: number, at: number) => (i ? `${id.replace(/~.*$/, '').slice(0, 48)}~${Math.round(at * 1000).toString(36)}` : id);
  /** Bagian-bagian satu grup (mis. template judul) masuk bergiliran, jadi grupnya digeser sebagai satu kesatuan. null = ikut terhapus. */
  const groups = new Map<string, ReturnType<typeof retimeGroup> | null>();
  const placeGroup = (group: string) => {
    const list = groupOf(before.overlays, group), now = new Map(p.overlays.map((o) => [o.id, o]));
    if (list.length < 2 || list.some((o) => { const n = now.get(o.id); return n && (n.start !== o.start || n.duration !== o.duration); })) return undefined;
    const span = groupSpan(list), to = place(span, true, false);
    return to && retimeGroup(list, set(span.start, to.start), to.end === null ? span.duration : Math.max(1, set(span.duration, to.end - to.start)));
  };
  if (!trackOf(p, 'overlay').locked) p.overlays = p.overlays.flatMap((cur): Overlay[] => {
    const old = oldOverlay.get(cur.id);
    if (!old || old.start !== cur.start || old.duration !== cur.duration) return [cur];
    // Webcam yang direkam bersama klipnya lebih dulu dijaga serempak, juga bila ia anggota sebuah grup.
    const pieces = cur.type === 'video' && cur.sync && !held ? syncedPieces(cur, from, layout, o.home) : null;
    if (pieces) return pieces.map((x, i) => ({ ...x, id: piece(cur.id, i, x.in) }));
    if (cur.group && !groups.has(cur.group)) { const g = placeGroup(cur.group); if (g !== undefined) groups.set(cur.group, g); }
    const own = cur.group ? groups.get(cur.group) : undefined;
    if (own !== undefined) return own ? [{ ...cur, ...own.get(cur.id) }] : [];
    if (cur.type === 'video') {
      const s = synced(cur, cur.speed);
      if (s === 'gone') return [];
      if (s) return [{ ...cur, start: set(cur.start, s.start), duration: set(cur.duration, s.duration), in: set(cur.in, s.in) }];
    }
    const to = place(cur, true, false);
    if (!to) return [];
    const room = cur.type === 'video' ? ((media(cur.mediaId)?.duration || Infinity) - cur.in - to.cut * cur.speed) / cur.speed : Infinity;
    // Tulisan tetap sempat dibaca walaupun gambarnya memendek.
    const least = Math.min(cur.duration, cur.type === 'text' ? 1 : 0.1), duration = Math.max(0.05, to.end === null ? cur.duration : Math.min(room, Math.max(least, to.end - to.start)));
    return [{ ...cur, start: set(cur.start, to.start), duration: set(cur.duration, duration), ...(cur.type === 'video' && to.cut > 0 ? { in: r4(cur.in + to.cut * cur.speed) } : {}) }];
  });

  /** geseran tiap suara; null = ikut terhapus */
  const delta = new Map<string, number | null>();
  p.audio = p.audio.flatMap((cur): AudioItem[] => {
    const old = oldAudio.get(cur.id);
    if (!old) return [cur];
    delta.set(cur.id, cur.start - old.start);
    // Suara yang dipisahkan sudah digeser bersama klip asalnya oleh applyOps, dan ikut hilang bersamanya walaupun letaknya sudah digeser.
    if (old.clipId && !pieces.has(old.clipId) && !o.keep.has(old.clipId) && !trackOf(p, cur.kind).locked) { delta.set(cur.id, null); return []; }
    if (cur.clipId || old.start !== cur.start || old.duration !== cur.duration || trackOf(p, cur.kind).locked) return [cur];
    const linked = cur.sync && !cur.loop && !cur.speedCurve.length && !held ? syncedSpans(cur, cur.speed, cur.sync, from, layout, o.home) : null;
    if (linked) {
      delta.set(cur.id, linked.length ? linked[0]!.start - cur.start : null);
      return linked.map(({ skip: _, ...x }, i) => ({ ...cur, ...x, id: piece(cur.id, i, x.in), fadeIn: i ? 0 : cur.fadeIn, fadeOut: i < linked.length - 1 ? 0 : cur.fadeOut }));
    }
    const music = cur.kind === 'music', s = music || cur.loop || cur.speedCurve.length ? null : synced(cur, cur.speed);
    if (s === 'gone') { delta.set(cur.id, null); return []; }
    if (s) { delta.set(cur.id, s.start - cur.start); return [{ ...cur, start: set(cur.start, s.start), duration: set(cur.duration, s.duration), in: set(cur.in, s.in) }]; }
    const to = place(cur, music, music);
    if (!to) { delta.set(cur.id, null); return []; }
    const room = cur.loop ? Infinity : ((media(cur.mediaId)?.duration || Infinity) - cur.in) / cur.speed, start = set(cur.start, to.start);
    const duration = to.end === null || to.end - start < 0.1 ? cur.duration : Math.max(0.05, Math.min(room, to.end - start));
    delta.set(cur.id, start - cur.start);
    return [{ ...cur, start, duration: set(cur.duration, duration) }];
  });
  const soundAt = (kind: AudioItem['kind'], t: number) => before.audio.find((v) => v.kind === kind && t > v.start && t < v.start + v.duration);

  if (!trackOf(p, 'caption').locked) {
    const oldCaption = new Map(before.captions.items.map((x) => [x.id, x]));
    p.captions.items = p.captions.items.flatMap((cur): CaptionItem[] => {
      const old = oldCaption.get(cur.id);
      if (fresh || !old || old.start !== cur.start || old.end !== cur.end) return [cur];
      const by = (d: number): CaptionItem[] => (Math.abs(d) < EPS ? [cur] : [{ ...cur, start: r4(cur.start + d), end: r4(cur.end + d), ...(cur.wordStarts ? { wordStarts: cur.wordStarts.map((t) => r4(t + d)) } : {}) }]);
      const voice = soundAt('voice', (cur.start + cur.end) / 2), d = voice && delta.get(voice.id);
      if (d !== undefined) return d === null ? [] : by(d);
      const it = { start: cur.start, duration: cur.end - cur.start }, a = cur.start >= oldEnd - 0.02 ? null : clipUnder(from, it), own = a && alive(a);
      if (!a) return by(newEnd - oldEnd);
      if (!own) { const joint = nextOf(a); return o.keep.has(a.clip.id) ? by((joint ? joint.start : newEnd) - a.start) : []; }
      // Teks ucapan menempel pada gambar dan suara klipnya: bagian yang terpangkas ikut hilang.
      const s0 = toSourceTime(a, cur.start), s1 = toSourceTime(a, Math.min(cur.end, a.end)), first = hit(own, s0) ?? own.find((x) => x.clip.in > s0 && x.clip.in < s1), over = Math.max(0, cur.end - a.end);
      if (!first) return [];
      const last = hit(own, s1 - EPS * 2) ?? first, at = (x: PlacedClip, s: number) => toTimelineTime(x, Math.max(x.clip.in, Math.min(x.clip.out, s))), start = at(first, s0), end = at(last, s1) + over;
      if (end - start < 0.1) return [];
      if (Math.abs(start - cur.start) < EPS && Math.abs(end - cur.end) < EPS) return [cur];
      const words = cur.wordStarts?.map((t) => r4(Math.min(end, at(hit(own, toSourceTime(a, t)) ?? first, toSourceTime(a, t)))));
      return [{ ...cur, start: r4(start), end: r4(end), ...(words ? { wordStarts: words } : {}) }];
    }).sort((x, y) => x.start - y.start);
  }

  /** Penanda di klip yang dihapus jatuh ke sambungannya. */
  const point = (t: number): { t: number; gone: boolean } => {
    if (fresh) return { t, gone: false };
    if (t >= oldEnd - EPS) return { t: newEnd + t - oldEnd, gone: false };
    const a = clipUnder(from, { start: t, duration: 0 })!, own = alive(a);
    if (own) return { t: shift(t, a, own, 0), gone: false };
    const joint = nextOf(a);
    return { t: o.keep.has(a.clip.id) && joint ? joint.start + t - a.start : joint ? joint.start : newEnd, gone: !o.keep.has(a.clip.id) };
  };
  const oldMarker = new Map(before.markers.map((x) => [x.id, x])), fallen: Marker[] = [];
  const markers = p.markers.flatMap((cur): Marker[] => {
    const old = oldMarker.get(cur.id);
    if (!old || old.t !== cur.t) return [cur];
    // Tanda ketukan milik lagunya, bukan gambarnya.
    if (cur.kind === 'beat') { const song = soundAt('music', cur.t), d = song && delta.get(song.id); return [d ? { ...cur, t: r4(cur.t + d) } : cur]; }
    const to = point(cur.t), next = Math.abs(to.t - cur.t) > EPS ? { ...cur, t: r4(to.t) } : cur;
    if (!to.gone) return [next];
    fallen.push(next);
    return [];
  });
  // Bab yang klip pertamanya dihapus pindah ke klip berikutnya, kecuali di sana sudah ada bab lain. Catatan ikut terhapus.
  for (const m of fallen) if (m.kind === 'chapter' && m.t < newEnd - 0.05 && !markers.some((x) => x.kind === 'chapter' && Math.abs(x.t - m.t) < 0.05)) markers.push(m);
  p.markers = markers.sort((x, y) => x.t - y.t);

  if (p.range && before.range && p.range.from === before.range.from && p.range.to === before.range.to) {
    const a = r4(point(p.range.from).t), b = r4(p.range.to >= oldEnd - 0.05 ? newEnd : point(p.range.to).t);
    p.range = b - a >= 0.1 ? { from: a, to: b } : null;
  }
}
