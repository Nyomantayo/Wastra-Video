/** Isi papan klip: menyalin, menempel, dan menempel tampilan. Murni (tanpa browser) supaya bisa diuji. */
import { applyOps, newId, type OpInput } from '../../../shared/ops.ts';
import { mediaOf, type AudioItem, type CameraKeyframe, type CaptionItem, type Clip, type Marker, type Media, type Overlay, type Project } from '../../../shared/project.ts';
import { layoutClips } from '../../../shared/timeline.ts';
import type { Picked } from '../state/editor.ts';

type Lookup = (id: string) => Pick<Media, 'kind' | 'duration' | 'is360' | 'status' | 'name'> | undefined;
export interface Parcel {
  app: 'wastra-video'; v: 1;
  /** at..end = letaknya di timeline saat disalin */
  clips: { clip: Clip; at: number; end: number }[];
  overlays: Overlay[]; audio: AudioItem[]; captions: CaptionItem[]; markers: Marker[];
  start: number; end: number;
  /** nama media, untuk pesan bila medianya tidak ada di tempat tujuan */
  names: Record<string, string>;
}

export function pack(p: Project, picked: readonly Picked[], media: Lookup): Parcel | null {
  const ids = new Set(picked.filter((x) => x.kind !== 'transition').map((x) => x.id)), has = (x: { id: string }) => ids.has(x.id);
  const clips = layoutClips(p.clips).filter((c) => has(c.clip)).map((c) => ({ clip: c.clip, at: c.start, end: c.end }));
  // Klip yang suaranya sudah dipisah bisu sendiri, jadi suaranya selalu ikut disalin.
  const overlays = p.overlays.filter(has), audio = p.audio.filter((a) => has(a) || (a.clipId !== null && ids.has(a.clipId))), captions = p.captions.items.filter(has), markers = p.markers.filter(has);
  const spans = [...clips.map((c) => [c.at, c.end]), ...[...overlays, ...audio].map((x) => [x.start, x.start + x.duration]), ...captions.map((c) => [c.start, c.end]), ...markers.map((m) => [m.t, m.t])] as [number, number][];
  if (!spans.length) return null;
  const used = [...clips.map((c) => c.clip.mediaId), ...overlays.map(mediaOf), ...audio.map((a) => a.mediaId)].filter((x) => x !== null);
  return structuredClone({ app: 'wastra-video' as const, v: 1 as const, clips, overlays, audio, captions, markers, start: Math.min(...spans.map((s) => s[0])), end: Math.max(...spans.map((s) => s[1])), names: Object.fromEntries(used.map((id) => [id, media(id)?.name ?? id])) });
}
export function isParcel(v: unknown): v is Parcel {
  const x = v as Partial<Parcel> | null;
  return !!x && x.app === 'wastra-video' && x.v === 1 && [x.clips, x.overlays, x.audio, x.captions, x.markers].every(Array.isArray);
}

/** Sambungan klip terdekat dari waktu t, sebagai nomor urut penyisipan. */
export function nearestJoint(p: Project, t: number): number {
  const layout = layoutClips(p.clips);
  let best = 0, gap = Infinity;
  for (let i = 0; i <= layout.length; i++) {
    const at = i ? layout[i - 1]!.end : 0, d = Math.abs(at - t);
    if (d < gap - 1e-6) { gap = d; best = i; }
  }
  return best;
}

export interface Unpacked { ops: OpInput[]; picked: Picked[]; /** nama media yang tidak ada di sini */ missing: string[]; /** awal hasil tempelan */ at: number }
/**
 * Klip masuk ke sambungan `index` (bawaan: yang terdekat dari `time`), dan item yang disalin bersamanya tetap di atas klip yang sama.
 * Tanpa klip, item paling awal mulai tepat di `time`.
 */
export function unpack(p: Project, parcel: Parcel, to: { time: number; index?: number }, media: Lookup): Unpacked {
  const missing = new Set<string>(), have = (id: string | null) => { if (id === null || media(id)) return true; missing.add(parcel.names[id] ?? id); return false; };
  const r4 = (v: number) => Math.max(0, Math.round(v * 1e4) / 1e4), ids = new Map<string, string>(), ops: OpInput[] = [], picked: Picked[] = [];
  const clips = parcel.clips.filter((c) => have(c.clip.mediaId)), index = to.index ?? nearestJoint(p, to.time);
  clips.forEach((c, i) => {
    const id = newId('clip');
    ids.set(c.clip.id, id);
    // Transisi klip pertama milik sambungan lamanya, bukan sambungan barunya.
    ops.push({ op: 'clip.add', index: index + i, clip: { ...c.clip, id, ...(i ? {} : { transition: { ...c.clip.transition, type: 'none' } }) } });
    picked.push({ kind: 'clip', id });
  });
  const placed = new Map(clips.length ? layoutClips(applyOps(p, ops, media).clips).map((c) => [c.clip.id, c]) : []);
  const first = clips.length ? placed.get(ids.get(clips[0]!.clip.id)!)!.start : to.time, origin = clips.length ? clips[0]!.at : parcel.start;
  const by = (t: number) => { const host = clips.findLast((c) => t >= c.at - 0.02); return host ? placed.get(ids.get(host.clip.id)!)!.start - host.at : first - origin; };
  /** Salinan sebuah grup menjadi grup baru, supaya tidak ikut bergerak bersama aslinya. */
  const groups = new Map<string, string>(), groupOf = (g: string | null) => { if (!g) return null; if (!groups.has(g)) groups.set(g, newId('grp')); return groups.get(g)!; };
  for (const o of parcel.overlays) {
    if (!have(mediaOf(o))) continue;
    const id = newId('ovl'), clipId = o.anchor && (ids.get(o.anchor.clipId) ?? (p.clips.some((c) => c.id === o.anchor!.clipId) ? o.anchor.clipId : null));
    // Titik 360 tempatnya menempel tidak ada di sini: jadikan teks biasa di tengah layar.
    ops.push({ op: 'overlay.add', overlay: { ...o, id, group: groupOf(o.group), start: r4(o.start + (o.group ? by(Math.min(...parcel.overlays.filter((x) => x.group === o.group).map((x) => x.start))) : by(o.start))), ...(o.anchor ? (clipId ? { anchor: { ...o.anchor, clipId } } : { anchor: null, x: 0.5, y: 0.5 }) : {}) } });
    picked.push({ kind: 'overlay', id });
  }
  for (const a of parcel.audio) {
    if (!have(a.mediaId)) continue;
    const id = newId('aud');
    ops.push({ op: 'audio.add', item: { ...a, id, start: r4(a.start + by(a.start)), clipId: a.clipId && (ids.get(a.clipId) ?? null) } });
    picked.push({ kind: 'audio', id });
  }
  for (const c of parcel.captions) {
    const id = newId('cap'), d = by(c.start);
    ops.push({ op: 'caption.add', item: { ...c, id, start: r4(c.start + d), end: r4(c.end + d), ...(c.wordStarts ? { wordStarts: c.wordStarts.map((t) => r4(t + d)) } : {}) } });
    picked.push({ kind: 'caption', id });
  }
  for (const m of parcel.markers) {
    const id = newId('mrk');
    ops.push({ op: 'marker.add', marker: { ...m, id, t: r4(m.t + by(m.t)) } });
    picked.push({ kind: 'marker', id });
  }
  return { ops, picked, missing: [...missing], at: Math.max(0, first) };
}

// ---- tempel tampilan ----
export type LookPart = 'color' | 'fx' | 'camera' | 'steady' | 'frame' | 'speed' | 'sound' | 'transition' | 'text' | 'motion' | 'place';
export const LOOK_PARTS: { id: LookPart; label: string; hint: string }[] = [
  { id: 'color', label: 'Warna', hint: 'Filter, terang, LUT, kurva' },
  { id: 'fx', label: 'Efek', hint: 'Efek gambar, buram gerak, kurangi bintik' },
  { id: 'camera', label: 'Kamera dan zoom', hint: 'Arah kamera dan gerakannya, disesuaikan dengan panjang klip' },
  { id: 'steady', label: 'Kehalusan dan lensa', hint: 'Haluskan goyangan, luruskan lensa dan perspektif (video biasa)' },
  { id: 'frame', label: 'Bingkai', hint: 'Ukuran, letak, sudut membulat, garis tepi' },
  { id: 'speed', label: 'Kecepatan', hint: 'Kecepatan dan kurvanya' },
  { id: 'sound', label: 'Suara', hint: 'Volume, kejernihan, muncul dan hilang perlahan' },
  { id: 'transition', label: 'Transisi', hint: 'Transisi masuk ke klip' },
  { id: 'text', label: 'Gaya teks', hint: 'Huruf, ukuran, warna, kotak latar' },
  { id: 'motion', label: 'Animasi', hint: 'Cara muncul, hilang, dan bergerak' },
  { id: 'place', label: 'Letak di layar', hint: 'Posisi, putaran, ketembusan' },
];
const pickKeys = <T extends object>(x: T, keys: readonly string[]) => structuredClone(Object.fromEntries(Object.entries(x).filter(([k]) => keys.includes(k))));
const CLIP_LOOK: Partial<Record<LookPart, string[]>> = { color: ['grade', 'color'], fx: ['fx', 'motionBlur', 'denoise'], sound: ['volume', 'audioEnhance', 'audioFx'], frame: ['fit', 'scale', 'x', 'y', 'radius'] };
/** Selain isi, waktu, letak, dan gerakannya, semua yang dimiliki sebuah teks adalah gayanya. */
const NOT_STYLE = ['id', 'type', 'text', 'start', 'duration', 'lane', 'anchor', 'x', 'y', 'rotation', 'opacity', 'keys', 'animIn', 'animOut', 'animInTime', 'animOutTime', 'loop', 'loopTime', 'letters', 'count', 'group', 'groupName'];

type Source = { clip?: Clip; overlay?: Overlay; audio?: AudioItem };
export const lookSource = (parcel: Parcel): Source => ({ clip: parcel.clips[0]?.clip, overlay: parcel.overlays[0], audio: parcel.audio[0] });
/** Bagian tampilan yang masuk akal untuk pilihan sekarang. */
export function lookParts(p: Project, parcel: Parcel, picked: readonly Picked[]): LookPart[] {
  const s = lookSource(parcel), out = new Set<LookPart>();
  for (const x of picked) {
    if (x.kind === 'clip' && s.clip) for (const k of ['color', 'fx', 'camera', 'steady', 'frame', 'speed', 'sound', 'transition'] as const) out.add(k);
    const o = x.kind === 'overlay' && p.overlays.find((y) => y.id === x.id);
    if (o && s.overlay) {
      for (const k of ['motion', 'place'] as const) out.add(k);
      if (o.type === s.overlay.type) out.add(o.type === 'text' ? 'text' : 'frame');
      if (o.type === 'video' && s.overlay.type === 'video') for (const k of ['color', 'steady', 'sound'] as const) out.add(k);
    }
    if (x.kind === 'audio' && s.audio) out.add('sound');
  }
  return LOOK_PARTS.map((x) => x.id).filter((x) => out.has(x));
}
export function lookOps(p: Project, parcel: Parcel, picked: readonly Picked[], parts: ReadonlySet<LookPart>, media: Lookup): OpInput[] {
  const s = lookSource(parcel), ops: OpInput[] = [];
  for (const x of picked) {
    if (x.kind === 'clip' && s.clip) {
      const c = p.clips.find((y) => y.id === x.id), from = s.clip;
      if (!c) continue;
      // Waktu di dalam klip memakai detik rekaman; dipetakan supaya awal dan akhirnya jatuh di awal dan akhir klip tujuan.
      const map = (t: number) => Math.max(0, Math.round((c.in + ((t - from.in) / Math.max(1e-6, from.out - from.in)) * (c.out - c.in)) * 1000) / 1000);
      const keys = <T extends { t: number }>(list: readonly T[]): T[] => (list.length < 2 ? list.map((k) => ({ ...k, t: c.in })) : list.map((k) => ({ ...k, t: map(k.t) })));
      const patch: Record<string, unknown> = {};
      for (const part of parts) Object.assign(patch, pickKeys(from, CLIP_LOOK[part] ?? []));
      // Arah kamera 360 dan zoom video biasa memakai satuan yang berbeda, jadi tidak bisa saling ditempel.
      if (parts.has('camera') && !!media(c.mediaId)?.is360 === !!media(from.mediaId)?.is360) Object.assign(patch, { camera: keys<CameraKeyframe>(from.camera), stabilization: from.stabilization });
      const to = media(c.mediaId);
      if (parts.has('steady') && to && !to.is360) Object.assign(patch, { optics: { ...from.optics }, ...(to.kind === 'video' && { steady: { ...from.steady } }) });
      if (parts.has('speed') && media(c.mediaId)?.kind !== 'image') Object.assign(patch, { speed: from.speed, speedCurve: from.speedCurve.length > 1 ? keys(from.speedCurve) : [] });
      if (parts.has('transition') && c !== p.clips[0]) patch.transition = { ...from.transition };
      if (Object.keys(patch).length) ops.push({ op: 'clip.update', id: c.id, patch });
    }
    if (x.kind === 'overlay' && s.overlay) {
      const o = p.overlays.find((y) => y.id === x.id), from = s.overlay, patch: Record<string, unknown> = {};
      if (!o) continue;
      if (parts.has('text') && o.type === 'text' && from.type === 'text') Object.assign(patch, pickKeys(from, Object.keys(from).filter((k) => !NOT_STYLE.includes(k))));
      if (parts.has('frame') && o.type === from.type && o.type !== 'text') Object.assign(patch, pickKeys(from, from.type === 'shape' ? Object.keys(from).filter((k) => !NOT_STYLE.includes(k)) : ['width', 'radius', 'border', 'softness', 'aspect', 'mask', 'flipX', 'flipY', 'blend']));
      if (o.type === 'video' && from.type === 'video') Object.assign(patch, parts.has('color') ? pickKeys(from, ['grade', 'tone', 'chroma']) : {}, parts.has('sound') ? pickKeys(from, ['volume', 'audioEnhance', 'audioFx']) : {}, parts.has('steady') ? pickKeys(from, ['steady', 'optics']) : {});
      if (parts.has('place') && !o.anchor) Object.assign(patch, from.anchor ? pickKeys(from, ['rotation', 'opacity']) : pickKeys(from, ['x', 'y', 'rotation', 'opacity']));
      if (parts.has('motion')) Object.assign(patch, pickKeys(from, ['animIn', 'animOut', 'animInTime', 'animOutTime', 'loop', 'loopTime']), o.type === 'text' && from.type === 'text' ? { letters: from.letters } : {}, {
        // Gerakannya dipakai di tempat item itu sendiri, kecuali letaknya juga ditempel.
        keys: from.keys.map((k) => ({ ...k, t: Math.round(k.t * (o.duration / from.duration) * 1000) / 1000, ...(parts.has('place') ? {} : { x: k.x - from.x + o.x, y: k.y - from.y + o.y }) })),
      });
      if (Object.keys(patch).length) ops.push({ op: 'overlay.update', id: o.id, patch });
    }
    if (x.kind === 'audio' && s.audio && parts.has('sound')) ops.push({ op: 'audio.update', id: x.id, patch: pickKeys(s.audio, ['volume', 'fadeIn', 'fadeOut', 'enhance', 'audioFx']) });
  }
  return ops;
}
