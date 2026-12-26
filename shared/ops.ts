/**
 * Operasi edit. Semua perubahan proyek, baik dari UI maupun AI agent, lewat applyOps() supaya
 * undo/redo, validasi, dan sinkronisasi langsung bekerja sama untuk keduanya.
 */
import { z } from 'zod';
import { cameraAt } from './camera.ts';
import { AudioItem, CameraKeyframe, Canvas, ClipGroup, ColorPlus, CaptionItem, Captions, Clip, Grade, ImageOverlay, Marker, Master, Overlay, Project, Range, Route, ShapeOverlay, TextOverlay, Track, TRACKS, VideoOverlay, AudioFx, type Media, type TrackId, type VolumeKey } from './project.ts';
import { jointsOf } from './sound.ts';
import { remap, remapClip, remapKeys, remapSound, volumes } from './derive.ts';
import { groupOf, recolor, retimeGroup, scaleOverlay, shiftOverlay } from './groups.ts';
import { wrapDeg } from './math.ts';
import { cantReplace, replaceClip, replaceMedia } from './replace.ts';
import { ripple } from './ripple.ts';
import { isEmptySlot } from './slot.ts';
import { clipDuration, layoutClips, sourceAt, toSourceTime, toTimelineTime, turns, type PlacedClip } from './timeline.ts';
import { reorderOverlays, TRACK_LABEL } from './tracks.ts';

const Id = z.string().min(1);
/** Field dengan default tidak boleh terisi otomatis saat patch, jadi default dilepas. */
function patchOf<T extends z.ZodObject>(schema: T) {
  const shape: Record<string, z.ZodType> = {};
  for (const [k, v] of Object.entries(schema.shape)) {
    if (k === 'id') continue;
    let s = v as z.ZodType;
    while (s instanceof z.ZodDefault || s instanceof z.ZodPrefault) s = s.unwrap() as z.ZodType;
    shape[k] = s.optional();
  }
  return z.strictObject(shape);
}
const ColorPatch = z.strictObject({
  white: ColorPlus.shape.white.unwrap().optional(),
  lut: ColorPlus.shape.lut.unwrap().optional(),
  curves: patchOf(ColorPlus.shape.curves.unwrap()).optional(),
  wheels: patchOf(ColorPlus.shape.wheels.unwrap()).optional(),
  hues: ColorPlus.shape.hues.unwrap().optional(),
});
const FxPatch = patchOf(AudioFx).optional().describe('hanya bagian yang disebut yang berubah');
const LookPatch = { grade: patchOf(Grade).optional(), color: ColorPatch.optional() };
const mergeColor = (now: ColorPlus, p?: Partial<ColorPlus>) => ({ ...now, ...p, curves: { ...now.curves, ...p?.curves }, wheels: { ...now.wheels, ...p?.wheels } });
/** Menggabungkan patch ke warna seluruh video atau grup. */
const mergeLook = <T extends { grade: Grade; color: ColorPlus }>(now: T, p: { grade?: object; color?: object }) => ({ ...now, ...p, grade: { ...now.grade, ...p.grade }, color: mergeColor(now.color, p.color) });
const ClipPatch = patchOf(Clip.omit({ mediaId: true, camera: true, grade: true, transition: true, color: true, fx: true, audioFx: true, steady: true, optics: true })).extend({
  audioFx: FxPatch,
  grade: patchOf(Clip.shape.grade.unwrap()).optional(),
  color: ColorPatch.optional().describe('hanya bagian yang disebut yang berubah; hues diganti seluruhnya'),
  fx: patchOf(Clip.shape.fx.unwrap()).optional(),
  transition: patchOf(Clip.shape.transition.unwrap()).optional(),
  steady: patchOf(Clip.shape.steady.unwrap()).optional(),
  optics: patchOf(Clip.shape.optics.unwrap()).optional(),
  camera: z.array(CameraKeyframe).optional(),
});

/**
 * Bila satu saja operasi klip memakai ripple: true, setelah SEMUA operasi dalam panggilan itu selesai, teks, suara, dan penanda
 * digeser menurut perubahan letak klip-klipnya (lihat shared/ripple.ts). Tanpa itu waktunya dibiarkan.
 */
const Ripple = z.boolean().optional().describe('teks, suara, dan penanda ikut bergeser bersama klipnya');

export const Op = z.discriminatedUnion('op', [
  z.object({ op: z.literal('project.update'), name: z.string().min(1).max(200).optional(), canvas: patchOf(Canvas).optional(), ducking: patchOf(Project.shape.ducking).optional(), loudness: z.enum(['youtube', 'off']).optional(), output: z.enum(['flat', '360']).optional(), range: Range.nullable().optional().describe('titik masuk dan keluar; null = hapus'), master: patchOf(Master.omit({ grade: true, color: true })).extend(LookPatch).optional().describe('warna seluruh video, sesudah warna tiap klip') }),
  z.object({ op: z.literal('clip.add'), clip: Clip.partial({ id: true }), index: z.number().int().min(0).optional(), ripple: Ripple }),
  z.object({ op: z.literal('clip.update'), id: Id, patch: ClipPatch, ripple: Ripple }),
  z.object({ op: z.literal('clip.remove'), id: Id, ripple: Ripple, keepAttached: z.boolean().optional().describe('dengan ripple: teks dan suara di atas klip ini tetap ada') }),
  z.object({ op: z.literal('clip.move'), id: Id, index: z.number().int().min(0), also: z.array(Id).max(5000).optional().describe('klip lain yang ikut pindah sebagai satu rombongan, urutannya tetap; index dihitung di antara klip yang tidak ikut pindah'), ripple: Ripple }),
  z.object({ op: z.literal('clip.split'), id: Id, at: z.number().describe('waktu timeline'), newId: Id.optional(), ripple: Ripple }),
  z.object({ op: z.literal('clip.duplicate'), id: Id, newId: Id.optional(), ripple: Ripple }),
  z.object({ op: z.literal('group.add'), group: ClipGroup.partial({ id: true }), clipIds: z.array(Id).optional().describe('klip yang langsung dimasukkan') }).describe('grup warna: beberapa klip diwarnai bersama'),
  z.object({ op: z.literal('group.update'), id: Id, patch: patchOf(ClipGroup.omit({ grade: true, color: true })).extend(LookPatch) }),
  z.object({ op: z.literal('group.remove'), id: Id }),
  z.object({ op: z.literal('route.add'), route: Route.partial({ id: true }) }).describe('jejak perjalanan; biasanya dibuat server dari GPX lewat POST /api/projects/:id/route'),
  z.object({ op: z.literal('route.update'), id: Id, patch: patchOf(Route.omit({ points: true, start: true })) }),
  z.object({ op: z.literal('route.remove'), id: Id }).describe('peta dan angka yang memakainya ikut dihapus'),
  z.object({ op: z.literal('clip.detachAudio'), id: Id, newId: Id.optional() }).describe('suara klip menjadi item audio sendiri (kind clip) yang bisa digeser dan dipotong; klipnya jadi bisu'),
  z.object({ op: z.literal('clip.attachAudio'), id: Id }).describe('kebalikan clip.detachAudio'),
  z.object({ op: z.literal('clip.source'), id: Id, mediaId: Id }).describe('pindahkan klip ke media turunannya (gerak lambat halus, putar mundur) atau kembali ke asalnya; potongan, kamera, dan sensornya ikut dipetakan'),
  z.object({ op: z.literal('clip.replace'), id: Id, mediaId: Id, in: z.number().min(0).optional().describe('mulai dari detik ke berapa di rekaman baru; bawaan: detik yang sama dengan sebelumnya (bagian kosong: melewati detik pertama yang biasanya masih goyang)'), seconds: z.number().min(0.1).max(36000).optional().describe('panjang baru di timeline; bawaan: panjang klip sekarang'), ripple: Ripple }).describe('ganti rekaman satu klip, atau isi bagian kosong dari template. Urutan, panjang, transisi, warna, dan teksnya tetap; bila rekamannya lebih pendek, klipnya ikut memendek'),
  z.object({ op: z.literal('media.replace'), from: Id, to: Id, ripple: Ripple }).describe('ganti satu media dengan media lain di semua tempat pemakaiannya'),
  z.object({ op: z.literal('camera.set'), id: Id, key: CameraKeyframe }).describe('tambah/timpa satu keyframe (dianggap sama bila selisih < 0,04 dtk)'),
  z.object({ op: z.literal('camera.remove'), id: Id, t: z.number() }),
  z.object({ op: z.literal('overlay.add'), overlay: z.discriminatedUnion('type', [TextOverlay.partial({ id: true }), ImageOverlay.partial({ id: true }), VideoOverlay.partial({ id: true }), ShapeOverlay.partial({ id: true })]) }),
  z.object({ op: z.literal('overlay.update'), id: Id, patch: z.record(z.string(), z.unknown()) }),
  z.object({ op: z.literal('overlay.remove'), id: Id }),
  z.object({ op: z.literal('overlays.group'), ids: z.array(Id).min(1).max(200), group: Id.nullable(), name: z.string().max(80).default('') }).describe('satukan overlay menjadi grup, atau lepaskan (group null)'),
  z.object({ op: z.literal('overlays.move'), group: Id, dx: z.number().min(-5).max(5).default(0), dy: z.number().min(-5).max(5).default(0), scale: z.number().min(0.05).max(20).default(1), x: z.number().optional(), y: z.number().optional() }).describe('geser (pecahan layar) lalu perbesar seluruh grup terhadap titik x,y; bawaan: titik tengah grup'),
  z.object({ op: z.literal('overlays.time'), group: Id, start: z.number().min(0), duration: z.number().min(0.3) }).describe('waktu tampil seluruh grup; urutan masuk tiap bagiannya tetap'),
  z.object({ op: z.literal('overlays.color'), group: Id, from: z.string(), to: z.string().regex(/^#[0-9a-fA-F]{6}$/) }).describe('ganti satu warna di semua bagian grup'),
  z.object({ op: z.literal('overlays.remove'), group: Id }),
  z.object({ op: z.literal('overlay.order'), id: Id, to: z.enum(['front', 'back', 'up', 'down']).optional(), lane: z.number().int().min(-1).max(200).optional().describe('lajur tujuan, 0 = paling bawah, -1 = lajur baru di bawah semuanya') }).describe('urutan tumpukan teks, gambar, dan video kecil: yang lebih atas menutupi yang di bawahnya'),
  z.object({ op: z.literal('audio.add'), item: AudioItem.partial({ id: true }) }),
  z.object({ op: z.literal('audio.update'), id: Id, patch: patchOf(AudioItem.omit({ mediaId: true, audioFx: true })).extend({ audioFx: FxPatch }) }),
  z.object({ op: z.literal('audio.remove'), id: Id }),
  z.object({ op: z.literal('captions.update'), patch: patchOf(Captions.omit({ items: true })) }).describe('gaya teks otomatis untuk seluruh proyek'),
  z.object({ op: z.literal('captions.set'), items: z.array(CaptionItem.partial({ id: true })).max(5000) }).describe('ganti seluruh teks otomatis'),
  z.object({ op: z.literal('caption.add'), item: CaptionItem.partial({ id: true }) }),
  z.object({ op: z.literal('caption.update'), id: Id, patch: patchOf(CaptionItem) }),
  z.object({ op: z.literal('caption.remove'), id: Id }),
  z.object({ op: z.literal('items.move'), ids: z.array(Id).min(1).max(20000), by: z.number().describe('detik, negatif = lebih awal') }).describe('geser beberapa teks, gambar, video kecil, suara, teks otomatis, atau penanda sekaligus'),
  z.object({ op: z.literal('track.update'), track: z.enum(TRACKS), patch: patchOf(Track) }).describe('bisukan, solo, sembunyikan, atau kunci satu trek'),
  z.object({ op: z.literal('marker.add'), marker: Marker.partial({ id: true }) }),
  z.object({ op: z.literal('marker.update'), id: Id, patch: patchOf(Marker) }),
  z.object({ op: z.literal('marker.remove'), id: Id }),
  z.object({ op: z.literal('markers.set'), kind: Marker.shape.kind.unwrap(), items: z.array(z.object({ t: z.number().min(0), name: z.string().max(200).default('') })).max(5000) }).describe('ganti semua penanda jenis ini, mis. hasil deteksi ketukan'),
]);
export type Op = z.infer<typeof Op>;
export type OpInput = z.input<typeof Op>;

export class OpError extends Error {}
export const newId = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
export const KEY_EPS = 0.04;

const find = <T extends { id: string }>(list: T[], id: string, what: string): T => {
  const x = list.find((i) => i.id === id);
  if (!x) throw new OpError(`${what} dengan id "${id}" tidak ditemukan`);
  return x;
};
const cleanKeys = (keys: CameraKeyframe[]) => [...keys].sort((a, b) => a.t - b.t).filter((k, i, all) => i === all.length - 1 || all[i + 1]!.t - k.t >= KEY_EPS / 2);

/** Dua titik volume di tempat yang sama akan membuat garisnya melompat. */
const cleanVolume = (keys: readonly VolumeKey[]) => [...keys].sort((a, b) => a.t - b.t).filter((k, i, all) => i === all.length - 1 || all[i + 1]!.t - k.t >= 0.001);

type MediaLookup = (id: string) => (Pick<Media, 'kind' | 'duration' | 'is360' | 'status'> & Partial<Pick<Media, 'hasAudio' | 'derived' | 'audioTracks'>>) | undefined;

/** Suara yang dipisahkan ikut bergeser, melambat, dan terbelah bersama klip asalnya; jaraknya terhadap gambar tetap. */
function followClips(p: Project, before: readonly PlacedClip[]): void {
  const linked = p.audio.filter((a) => a.clipId);
  if (!linked.length) return;
  const after = layoutClips(p.clips);
  for (const a of linked) {
    const old = before.find((x) => x.clip.id === a.clipId), now = after.find((x) => x.clip.id === a.clipId);
    if (!now) { a.clipId = null; continue; }
    if (!old) continue;
    // Klipnya sudah memakai media turunan (mis. diputar mundur): waktunya tidak sepadan lagi, jadi cukup ikut bergeser.
    if (a.mediaId !== now.clip.mediaId) { a.start = Math.max(0, a.start + now.start - old.start); continue; }
    const lag = a.start - toTimelineTime(old, a.in), last = sourceAt(a, a.duration), start = toTimelineTime(now, a.in) + lag;
    const same = a.speed === old.clip.speed && JSON.stringify(a.speedCurve) === JSON.stringify(old.clip.speedCurve);
    if (same && (now.clip.speed !== a.speed || JSON.stringify(now.clip.speedCurve) !== JSON.stringify(a.speedCurve))) {
      a.speed = now.clip.speed; a.speedCurve = structuredClone(now.clip.speedCurve);
      a.duration = Math.max(0.05, clipDuration({ in: a.in, out: last, speed: a.speed, speedCurve: a.speedCurve }));
    }
    a.start = Math.max(0, start);
    // Bagian yang jatuh sebelum awal video dipotong, bukan digeser, supaya tetap cocok dengan gambarnya.
    if (start < 0 && a.duration + start > 0.05) { a.in = Math.max(0, sourceAt(a, -start)); a.duration += start; }
  }
}
/** Awal bagian yang dipakai dari rekaman pengganti: detik pertama biasanya masih goyang karena baru menekan tombol. */
function replaceFrom(m: { kind: Media['kind']; duration: number }, need: number, asked?: number): number {
  if (m.kind === 'image') return 0;
  const room = Math.max(0, m.duration - need);
  if (asked !== undefined) { if (asked >= m.duration - 0.05) throw new OpError(`in (${asked}) melewati durasi media ${m.duration.toFixed(2)} dtk`); return asked; }
  return Math.round(Math.min(1, room / 2) * 1000) / 1000;
}
/** Trek yang isinya diubah sebuah operasi; null = bukan milik trek mana pun. */
function trackFor(p: Project, o: Op): TrackId | null {
  const [what, how] = o.op.split('.') as [string, string];
  if (what === 'clip' || what === 'camera') return 'video';
  // Mengganti rekaman menyentuh semua trek; trek utama yang terkunci cukup untuk menahannya.
  if (o.op === 'media.replace') return 'video';
  if (what === 'overlay' || what === 'group') return 'overlay';
  if (o.op === 'audio.add') return o.item.kind;
  if (o.op === 'audio.update' || o.op === 'audio.remove') return p.audio.find((a) => a.id === o.id)?.kind ?? null;
  if (what === 'caption' || (what === 'captions' && !(how === 'update' && Object.keys((o as { patch: object }).patch).every((k) => k === 'visible')))) return 'caption';
  return null;
}


/** Salinan data polos (JSON). Dipanggil tiap gerakan mouse saat menggeser, dan untuk ratusan klip jauh lebih cepat daripada structuredClone. */
function copy<T>(v: T): T {
  if (Array.isArray(v)) return v.map(copy) as T;
  if (!v || typeof v !== 'object') return v;
  const out: Record<string, unknown> = {};
  for (const k in v) out[k] = copy(v[k]);
  return out as T;
}
/** Mengembalikan proyek baru; proyek lama tidak diubah. Melempar OpError dengan pesan yang bisa ditindaklanjuti. */
export function applyOps(project: Project, input: readonly OpInput[], media: MediaLookup): Project {
  // Titik rute bisa ribuan dan tidak pernah diubah di tempat, jadi dipakai bersama.
  const p: Project = { ...copy({ ...project, routes: [] }), routes: project.routes };
  const checkClip = (c: Clip) => {
    const m = media(c.mediaId);
    if (!m) throw new OpError(`Media "${c.mediaId}" tidak ada`);
    if (m.kind === 'audio') throw new OpError('File audio tidak bisa jadi klip video; pakai audio.add');
    if (m.kind !== 'image' && m.duration > 0) {
      c.out = Math.min(c.out, m.duration);
      if (c.in >= c.out) throw new OpError(`in (${c.in}) harus lebih kecil dari out (${c.out}); durasi media ${m.duration.toFixed(2)} dtk`);
    }
    if (c.out - c.in < 0.05) throw new OpError('Klip terlalu pendek (minimal 0,05 dtk)');
    c.camera = cleanKeys(c.camera);
    const curve = c.speedCurve.sort((a, b) => a.t - b.t);
    if (curve.some((k, i) => i > 0 && k.t - curve[i - 1]!.t < 0.02)) throw new OpError('Dua titik speedCurve terlalu berdekatan (minimal 0,02 dtk)');
    for (const s of [...c.censors, ...c.masks]) s.keys.sort((a, b) => a.t - b.t);
    if (c.group && !p.groups.some((g) => g.id === c.group)) c.group = null;
    c.volumeKeys = cleanVolume(c.volumeKeys);
    const other = c.audioFrom && media(c.audioFrom.mediaId);
    if (c.audioFrom && (!other || other.kind === 'image' || other.hasAudio === false)) throw new OpError('audioFrom butuh mediaId rekaman yang punya suara');
  };
  /** Potongan sebuah `take` yang pembukanya diarahkan ulang punya arah depan sendiri lagi; potongan pertamanya tetap jadi acuan selama kameranya bergerak. */
  const reaimed = (c: Clip, old: readonly CameraKeyframe[]) => {
    if (!c.take || Math.abs(wrapDeg(cameraAt(old, c.in).yaw - cameraAt(c.camera, c.in).yaw)) <= 0.1) return;
    if (!turns(c) || p.clips.find((x) => x.take === c.take)?.id !== c.id) c.take = null;
  };
  const checkOverlay = (o: Overlay) => {
    if (o.type === 'image' && media(o.mediaId)?.kind !== 'image') throw new OpError('Overlay gambar butuh mediaId berjenis image');
    if (o.type === 'video') {
      const m = media(o.mediaId);
      if (!m || m.kind === 'image' || m.kind === 'audio') throw new OpError('Overlay video butuh mediaId berjenis video');
      if (o.in >= m.duration) throw new OpError(`in (${o.in}) melewati durasi media ${m.duration.toFixed(2)} dtk`);
      o.duration = Math.min(o.duration, (m.duration - o.in) / o.speed);
      o.camera = cleanKeys(o.camera);
      o.volumeKeys = cleanVolume(o.volumeKeys);
    }
    o.keys = o.keys.sort((a, b) => a.t - b.t).filter((k, i, all) => i === all.length - 1 || all[i + 1]!.t - k.t >= KEY_EPS / 2);
    if (o.anchor) {
      if (!p.clips.some((c) => c.id === o.anchor!.clipId)) throw new OpError(`Klip jangkar "${o.anchor.clipId}" tidak ada`);
      o.anchor.keys.sort((a, b) => a.t - b.t);
    }
    return o;
  };
  const members = (group: string) => { const list = groupOf(p.overlays, group); if (!list.length) throw new OpError(`Grup "${group}" tidak ditemukan`); return list; };
  const mapGroup = (group: string, fn: (o: Overlay) => Overlay) => { members(group); p.overlays = p.overlays.map((o) => (o.group === group ? checkOverlay(Overlay.parse(fn(o))) : o)); };
  /** Id dari pemanggil harus baru: dua isi ber-id sama tidak bisa lagi diubah atau dihapus satu per satu. */
  const taken = (list: readonly { id: string }[], id: string | undefined) => { if (id && list.some((x) => x.id === id)) throw new OpError(`Id "${id}" sudah dipakai di proyek ini. Kosongkan id-nya supaya dibuatkan yang baru.`); return id; };
  const byTime = <T extends { start: number }>(list: T[]) => list.sort((a, b) => a.start - b.start);
  const open = (track: TrackId | null) => { if (track && p.tracks[track]?.locked) throw new OpError(`Trek ${TRACK_LABEL[track]} terkunci. Buka gemboknya di kepala trek itu dulu, lalu ulangi.`); };
  /** Proyek awal sebagai acuan geseran. Klip yang rekamannya diganti dianggap sudah memakai rekaman baru sejak awal, karena waktu sumbernya tidak lagi sepadan. */
  let origin = project;
  const home = new Map<string, string>(), moved = new Set<string>(), keep = new Set<string>(), swapped = new Map<string, number>();
  let shifts = false;
  const caption = (c: CaptionItem) => { if (c.end - c.start < 0.05) throw new OpError(`Teks "${c.text.slice(0, 30)}" berakhir sebelum mulai`); return c; };
  for (const raw of input) {
    const parsed = Op.safeParse(raw);
    if (!parsed.success) throw new OpError(`Operasi "${(raw as { op?: string }).op ?? '?'}" tidak valid: ${z.prettifyError(parsed.error)}`);
    const o = parsed.data, before = o.op.startsWith('clip.') && o.op !== 'clip.source' && o.op !== 'clip.replace' && p.audio.some((a) => a.clipId) ? layoutClips(p.clips).map((x) => ({ ...x, clip: { ...x.clip } })) : null;
    open(trackFor(p, o));
    if ('ripple' in o && o.ripple) shifts = true;
    switch (o.op) {
      case 'project.update':
        if (o.name) p.name = o.name;
        if (o.canvas) p.canvas = Canvas.parse({ ...p.canvas, ...o.canvas });
        if (o.ducking) p.ducking = { ...p.ducking, ...o.ducking } as Project['ducking'];
        if (o.loudness) p.loudness = o.loudness;
        if (o.output) p.output = o.output;
        if (o.master) p.master = Master.parse(mergeLook(p.master, o.master as object));
        if (o.range !== undefined) {
          if (o.range && o.range.to - o.range.from < 0.05) throw new OpError('Titik keluar harus sesudah titik masuk');
          p.range = o.range;
        }
        break;
      case 'group.add': {
        const g = { ...o.group, id: taken(p.groups, o.group.id) ?? newId('grp') } as ClipGroup;
        if (p.groups.length >= 20) throw new OpError('Paling banyak 20 grup warna. Hapus dulu yang tidak dipakai.');
        p.groups.push(g);
        for (const id of o.clipIds ?? []) find(p.clips, id, 'Klip').group = g.id;
        break;
      }
      case 'group.update': {
        const i = p.groups.indexOf(find(p.groups, o.id, 'Grup warna'));
        p.groups[i] = ClipGroup.parse(mergeLook(p.groups[i]!, o.patch as object));
        break;
      }
      case 'group.remove':
        find(p.groups, o.id, 'Grup warna');
        p.groups = p.groups.filter((g) => g.id !== o.id);
        for (const c of p.clips) if (c.group === o.id) c.group = null;
        break;
      case 'route.add':
        if (p.routes.length >= 10) throw new OpError('Paling banyak 10 rute. Hapus dulu yang tidak dipakai.');
        p.routes = [...p.routes, { ...o.route, id: taken(p.routes, o.route.id) ?? newId('rute') } as Route];
        break;
      case 'route.update': {
        const old = find(p.routes, o.id, 'Rute'), next = Route.parse({ ...old, ...o.patch });
        p.routes = p.routes.map((r) => (r === old ? { ...next, points: old.points, places: next.places.sort((a, b) => a.km - b.km) } : r));
        break;
      }
      case 'route.remove':
        find(p.routes, o.id, 'Rute');
        p.routes = p.routes.filter((r) => r.id !== o.id);
        p.overlays = p.overlays.filter((x) => !((x.type === 'text' || x.type === 'shape') && x.route?.id === o.id));
        break;
      case 'clip.add': {
        const c = { ...o.clip, id: taken(p.clips, o.clip.id) ?? newId('clip') } as Clip;
        checkClip(c);
        p.clips.splice(o.index ?? p.clips.length, 0, c);
        break;
      }
      case 'clip.update': {
        const i = p.clips.indexOf(find(p.clips, o.id, 'Klip')), c = p.clips[i]!;
        const patch = o.patch as Record<string, unknown> & { grade?: object; transition?: object; fx?: object; audioFx?: object; steady?: object; optics?: object; color?: Partial<ColorPlus> };
        if (o.patch.group) find(p.groups, o.patch.group as string, 'Grup warna');
        const next = Clip.parse({ ...c, ...patch, color: mergeColor(c.color, patch.color), fx: { ...c.fx, ...patch.fx }, audioFx: { ...c.audioFx, ...patch.audioFx }, steady: { ...c.steady, ...patch.steady }, optics: { ...c.optics, ...patch.optics }, grade: { ...c.grade, ...patch.grade }, transition: { ...c.transition, ...patch.transition } });
        checkClip(next);
        if (patch.camera) reaimed(next, c.camera);
        p.clips[i] = next;
        break;
      }
      case 'clip.remove': {
        const gone = find(p.clips, o.id, 'Klip');
        if (o.keepAttached) keep.add(home.get(o.id) ?? o.id);
        p.clips = p.clips.filter((c) => c.id !== o.id);
        // Overlay yang menempel pindah ke potongan lain dari rekaman yang sama, atau kembali ke posisi layar.
        const heir = p.clips.find((c) => c.mediaId === gone.mediaId);
        for (const x of p.overlays) if (x.anchor?.clipId === o.id) x.anchor = heir ? { ...x.anchor, clipId: heir.id } : null;
        break;
      }
      case 'clip.move': {
        const ids = new Set([o.id, ...(o.also ?? [])]);
        for (const id of ids) { find(p.clips, id, 'Klip'); moved.add(home.get(id) ?? id); }
        const group = p.clips.filter((x) => ids.has(x.id));
        p.clips = p.clips.filter((x) => !ids.has(x.id));
        p.clips.splice(Math.min(o.index, p.clips.length), 0, ...group);
        break;
      }
      case 'clip.split': {
        const placed = layoutClips(p.clips).find((x) => x.clip.id === o.id);
        if (!placed) throw new OpError(`Klip dengan id "${o.id}" tidak ditemukan`);
        const src = toSourceTime(placed, o.at), c = placed.clip;
        if (src - c.in < 0.05 || c.out - src < 0.05) throw new OpError(`Titik potong ${o.at} harus di dalam klip (${placed.start.toFixed(2)}-${placed.end.toFixed(2)} dtk timeline)`);
        const right: Clip = { ...structuredClone(c), id: taken(p.clips, o.newId) ?? newId('clip'), in: src, transition: { type: 'none', duration: 0.6 }, audioCut: 0 };
        for (const a of p.audio.filter((x) => x.clipId === c.id && x.mediaId === c.mediaId)) {
          // Sisa yang terlalu pendek untuk jadi suara sendiri tidak dibelah. Diukur di timeline: rekaman yang dipercepat jauh lebih pendek di sana.
          const len = clipDuration({ in: a.in, out: src, speed: a.speed, speedCurve: a.speedCurve });
          if (a.in >= src - 0.05 || len < 0.05) a.clipId = right.id;
          else if (a.duration - len >= 0.05) {
            p.audio.push({ ...structuredClone(a), id: newId('aud'), clipId: right.id, in: src, start: a.start + len, duration: a.duration - len, fadeIn: 0 });
            a.duration = len; a.fadeOut = 0;
          }
        }
        // Satu pandangan tetap berlaku untuk kedua sisi; menambah titik akan membuatnya dianggap kamera yang bergerak.
        if (c.camera.length > 1) {
          if (turns(c)) right.take = c.take ??= newId('take');
          const keys = c.camera, i = keys.findLastIndex((k) => k.t <= src);
          // Lengkung kamera di sebuah titik ditentukan titik-titik di sekitarnya, jadi tiap sisi membawa tetangganya walaupun di luar potongannya.
          // Titik baru tepat di potongan akan membuat kameranya berhenti di sana lalu mulai lagi.
          if (i >= 0 && i < keys.length - 1) { c.camera = keys.slice(0, i + 3); right.camera = structuredClone(keys.slice(Math.max(0, i - 1))); }
          else { const still: CameraKeyframe = { ...cameraAt(keys, src), t: src, ease: 'smooth' }; if (i < 0) c.camera = [still]; else right.camera = [still]; }
        }
        c.out = src;
        home.set(right.id, home.get(c.id) ?? c.id);
        p.clips.splice(placed.index + 1, 0, right);
        break;
      }
      case 'clip.duplicate': {
        const c = find(p.clips, o.id, 'Klip');
        const id = taken(p.clips, o.newId) ?? newId('clip'), was = layoutClips(p.clips).find((x) => x.clip === c)!, heard = p.audio.filter((a) => a.clipId === c.id);
        p.clips.splice(p.clips.indexOf(c) + 1, 0, { ...structuredClone(c), id });
        const now = layoutClips(p.clips).find((x) => x.clip.id === id)!;
        for (const a of heard) p.audio.push({ ...structuredClone(a), id: newId('aud'), clipId: id, start: Math.max(0, a.start + now.start - was.start) });
        break;
      }
      case 'clip.detachAudio': {
        const c = find(p.clips, o.id, 'Klip'), m = media(c.mediaId), layout = layoutClips(p.clips), i = p.clips.indexOf(c), at = layout[i]!;
        if (p.audio.some((a) => a.clipId === c.id)) throw new OpError('Suara klip ini sudah dipisahkan');
        if (m?.hasAudio === false || m?.kind === 'image' || c.volume <= 0) throw new OpError('Klip ini tidak punya suara, atau volumenya 0');
        if (c.audioFrom) throw new OpError('Klip ini memakai suara dari rekaman lain. Kembalikan dulu ke suara kamera, baru pisahkan.');
        // Mulai dan selesai tepat seperti yang terdengar sebelumnya, termasuk bagian yang mendahului atau melewati gambarnya.
        const joints = jointsOf(layout, layout.map((x) => x.start), (id) => { const x = media(id); return x && { duration: x.duration, hasAudio: x.hasAudio ?? true }; });
        const start = Math.max(0, joints[i]?.from ?? at.start), end = joints[i + 1]?.to ?? at.end;
        // Geseran yang melebihi isi rekaman selama ini tertahan di batasnya. Sesudah dipisah batas itu hilang, jadi dicatat dulu supaya klip sebelahnya tidak ikut terpotong.
        if (end - start < 0.05) throw new OpError('Suara klip ini terlalu pendek untuk dipisahkan');
        for (const k of [i, i + 1]) { const j = joints[k], x = layout[k]; if (j && x && x.clip.audioCut) x.clip.audioCut = Math.min(Math.max(x.clip.audioCut, j.min - x.start), j.max - x.start); }
        p.audio.push(AudioItem.parse({
          id: taken(p.audio, o.newId) ?? newId('aud'), kind: 'clip', mediaId: c.mediaId, clipId: c.id, start, in: Math.max(0, toSourceTime(at, start)), duration: end - start,
          speed: c.speed, speedCurve: c.speedCurve, volume: c.volume, volumeKeys: c.volumeKeys, enhance: c.audioEnhance, audioFx: c.audioFx, audioMix: c.audioMix,
          fadeIn: at.transition, fadeOut: layout[i + 1]?.transition ?? 0,
        }));
        c.volume = 0;
        break;
      }
      case 'clip.attachAudio': {
        const c = find(p.clips, o.id, 'Klip'), a = p.audio.find((x) => x.clipId === c.id);
        if (!a) throw new OpError('Klip ini tidak punya suara yang dipisahkan');
        const own = media(c.mediaId), other = media(a.mediaId), way = a.mediaId !== c.mediaId && own && other ? remap({ ...other, id: a.mediaId }, { ...own, id: c.mediaId }) : null;
        Object.assign(c, { volume: a.volume || 1, volumeKeys: way ? volumes(a.volumeKeys, way) : a.volumeKeys, audioEnhance: a.enhance, audioFx: a.audioFx, audioMix: a.audioMix });
        p.audio = p.audio.filter((x) => x.clipId !== c.id);
        break;
      }
      case 'clip.source': {
        const i = p.clips.indexOf(find(p.clips, o.id, 'Klip')), c = p.clips[i]!, from = media(c.mediaId), to = media(o.mediaId);
        if (!from || !to) throw new OpError(`Media "${from ? o.mediaId : c.mediaId}" tidak ada`);
        const way = remap({ ...from, id: c.mediaId }, { ...to, id: o.mediaId });
        if (!way) throw new OpError('clip.source hanya untuk media yang dibuat dari rekaman klip ini, atau rekaman asalnya');
        const next = remapClip(c, { ...to, id: o.mediaId }, way);
        if (next.in > to.duration - 0.04 || next.out < 0.04) throw new OpError('Bagian rekaman yang dipakai klip ini tidak ada di media itu. Buat ulang untuk potongan yang sekarang.');
        checkClip(next);
        p.clips[i] = next;
        p.audio = p.audio.map((a) => (a.clipId === c.id && a.mediaId === c.mediaId && to.hasAudio !== false ? remapSound(a, { ...to, id: o.mediaId }, way) : a));
        // Lapisan yang menempel pada klip ini mencatat waktu rekaman yang lama.
        for (const x of p.overlays) if (x.anchor?.clipId === c.id) x.anchor = { ...x.anchor, keys: remapKeys(x.anchor.keys, way) };
        break;
      }
      case 'clip.replace': {
        const i = p.clips.indexOf(find(p.clips, o.id, 'Klip')), c = p.clips[i]!, m = media(o.mediaId), was = media(c.mediaId);
        if (!m) throw new OpError(`Media "${o.mediaId}" tidak ada`);
        // Bagian rekaman yang sama: semua titik waktu, sensor, dan kameranya masih sepadan. Dengan `in` atau `seconds` pemakainya memilih bagian lain.
        if (!isEmptySlot(c) && o.in === undefined && o.seconds === undefined) {
          if (m.kind === 'audio') throw new OpError('File suara tidak bisa menggantikan klip video. Pilih video atau foto.');
          // Media lama bisa saja sudah tidak terdaftar; klipnya tetap harus bisa diperbaiki.
          const { shift } = replaceClip(p, i, { ...(media(c.mediaId) ?? { ...m, duration: c.out }), id: c.mediaId }, { ...m, id: o.mediaId });
          swapped.set(c.id, (swapped.get(c.id) ?? 0) + shift);
          checkClip(p.clips[i]!);
          break;
        }
        const k = o.seconds ? o.seconds / clipDuration(c) : 1, need = (c.out - c.in) * k, from = replaceFrom(m, need, o.in), by = from - c.in;
        // Titik kecepatan, volume, dan zoom ikut pindah ke bagian rekaman yang baru.
        const slide = <T extends { t: number }>(list: readonly T[]) => list.map((x) => ({ ...x, t: Math.max(0, c.in + (x.t - c.in) * k + by) })), flat = !m.is360 && !was?.is360;
        const next = Clip.parse({ ...c, mediaId: o.mediaId, in: from, out: from + need, speedCurve: m.kind === 'image' ? [] : slide(c.speedCurve), speed: m.kind === 'image' ? 1 : c.speed, camera: flat ? slide(c.camera) : [], censors: [], matte: null, masks: c.masks.filter((x) => x.keys.length < 2 && flat), audioFrom: null, audioMix: [], take: null, turnFront: false });
        const base = home.get(c.id) ?? c.id, old = origin.clips.find((x) => x.id === base);
        checkClip(next);
        if (old && old.in === c.in && old.out === c.out) origin = { ...origin, clips: origin.clips.map((x) => (x === old ? { ...next, id: base, in: from, out: from + (c.out - c.in), speed: c.speed, speedCurve: c.speedCurve.map((q) => ({ ...q, t: q.t + by })) } : x)) };
        p.clips[i] = next;
        for (const x of p.overlays) if (x.anchor?.clipId === c.id) x.anchor = null;
        break;
      }
      case 'media.replace': {
        const to = media(o.to), from = { ...(media(o.from) ?? { ...to!, duration: 0 }), id: o.from };
        if (!to) throw new OpError(`Media "${o.to}" tidak ada`);
        const no = cantReplace(p, from, { ...to, id: o.to });
        if (no) throw new OpError(no);
        for (const x of replaceMedia(p, from, { ...to, id: o.to }).swaps) swapped.set(x.clip.id, (swapped.get(x.clip.id) ?? 0) + x.shift);
        p.clips.forEach(checkClip);
        p.overlays.forEach(checkOverlay);
        break;
      }
      case 'camera.set': {
        const c = find(p.clips, o.id, 'Klip');
        const old = c.camera;
        c.camera = cleanKeys([...old.filter((k) => Math.abs(k.t - o.key.t) >= KEY_EPS), o.key]);
        if (o.key.t <= c.in + 0.1) reaimed(c, old);
        break;
      }
      case 'camera.remove': {
        const c = find(p.clips, o.id, 'Klip');
        c.camera = c.camera.filter((k) => Math.abs(k.t - o.t) >= KEY_EPS);
        break;
      }
      case 'overlay.add':
        p.overlays.push(checkOverlay({ ...o.overlay, id: taken(p.overlays, o.overlay.id) ?? newId('ovl') } as Overlay));
        break;
      case 'overlay.update': {
        const i = p.overlays.indexOf(find(p.overlays, o.id, 'Overlay')), cur = p.overlays[i]!;
        // Bagian yang tidak disebut di dalam steady, optics, dan audioFx tetap, sama seperti pada klip.
        const nested = cur.type === 'video' ? { steady: { ...cur.steady, ...(o.patch.steady as object | undefined) }, optics: { ...cur.optics, ...(o.patch.optics as object | undefined) }, audioFx: { ...cur.audioFx, ...(o.patch.audioFx as object | undefined) } } : {};
        const r = Overlay.safeParse({ ...cur, ...o.patch, ...nested, id: cur.id, type: cur.type });
        if (!r.success) throw new OpError(`Perubahan overlay tidak valid: ${z.prettifyError(r.error)}`);
        const odd = Object.keys(o.patch).filter((k) => !(k in r.data) && o.patch[k] !== undefined);
        if (odd.length) throw new OpError(`Overlay jenis ${cur.type} tidak punya pengaturan ${odd.join(', ')}`);
        p.overlays[i] = checkOverlay(r.data);
        break;
      }
      case 'overlay.remove':
        find(p.overlays, o.id, 'Overlay');
        p.overlays = p.overlays.filter((x) => x.id !== o.id);
        break;
      case 'overlays.group':
        for (const id of o.ids) find(p.overlays, id, 'Overlay');
        p.overlays = p.overlays.map((x) => (o.ids.includes(x.id) ? { ...x, group: o.group, groupName: o.group ? o.name : '' } : x));
        break;
      case 'overlays.move': {
        const list = members(o.group), mid = (k: 'x' | 'y') => (Math.min(...list.map((x) => x[k])) + Math.max(...list.map((x) => x[k]))) / 2, px = (o.x ?? mid('x')) + o.dx, py = (o.y ?? mid('y')) + o.dy;
        mapGroup(o.group, (x) => { const at = shiftOverlay(x, o.dx, o.dy); return o.scale === 1 ? at : scaleOverlay(at, o.scale, px, py); });
        break;
      }
      case 'overlays.time': {
        const when = retimeGroup(members(o.group), o.start, o.duration);
        mapGroup(o.group, (x) => ({ ...x, ...when.get(x.id) }));
        break;
      }
      case 'overlays.color': mapGroup(o.group, (x) => recolor(x, o.from, o.to)); break;
      case 'overlays.remove':
        members(o.group);
        p.overlays = p.overlays.filter((x) => x.group !== o.group);
        break;
      case 'overlay.order':
        find(p.overlays, o.id, 'Overlay');
        if (o.to === undefined && o.lane === undefined) throw new OpError('Sebutkan `to` (front, back, up, down) atau `lane`');
        p.overlays = reorderOverlays(p.overlays, o.id, o.to ?? o.lane!);
        break;
      case 'items.move': {
        const left = new Set(o.ids), at = (t: number) => { if (t + o.by < -1e-6) throw new OpError('Tidak bisa digeser sejauh itu: item paling awal akan mulai sebelum detik 0'); return Math.max(0, Math.round((t + o.by) * 1e4) / 1e4); };
        for (const x of p.overlays) if (left.delete(x.id)) { open('overlay'); x.start = at(x.start); }
        for (const x of p.audio) if (left.delete(x.id)) { open(x.kind); x.start = at(x.start); }
        for (const x of p.captions.items) if (left.delete(x.id)) { open('caption'); x.start = at(x.start); x.end = at(x.end); if (x.wordStarts) x.wordStarts = x.wordStarts.map((t) => Math.max(0, t + o.by)); }
        for (const x of p.markers) if (left.delete(x.id)) x.t = at(x.t);
        if (left.size) throw new OpError(`Item dengan id "${[...left][0]}" tidak ditemukan. Klip digeser dengan clip.move.`);
        byTime(p.captions.items);
        p.markers.sort((a, b) => a.t - b.t);
        break;
      }
      case 'track.update':
        p.tracks = { ...p.tracks, [o.track]: Track.parse({ ...p.tracks[o.track], ...o.patch }) };
        break;
      case 'audio.add': {
        const m = media(o.item.mediaId);
        if (!m) throw new OpError(`Media "${o.item.mediaId}" tidak ada`);
        p.audio.push({ ...o.item, volumeKeys: cleanVolume(o.item.volumeKeys), id: taken(p.audio, o.item.id) ?? newId('aud') } as AudioItem);
        break;
      }
      case 'audio.update': {
        const i = p.audio.indexOf(find(p.audio, o.id, 'Audio'));
        const cur = p.audio[i]!, next = AudioItem.parse({ ...cur, ...o.patch, audioFx: { ...cur.audioFx, ...(o.patch.audioFx as Partial<AudioFx> | undefined) } });
        p.audio[i] = { ...next, volumeKeys: cleanVolume(next.volumeKeys) };
        break;
      }
      case 'audio.remove':
        find(p.audio, o.id, 'Audio');
        p.audio = p.audio.filter((x) => x.id !== o.id);
        break;
      case 'captions.update':
        p.captions = Captions.parse({ ...p.captions, ...o.patch });
        break;
      case 'captions.set':
        p.captions.items = byTime(o.items.map((c) => caption({ ...c, id: c.id ?? newId('cap') })));
        break;
      case 'caption.add':
        byTime((p.captions.items.push(caption({ ...o.item, id: taken(p.captions.items, o.item.id) ?? newId('cap') })), p.captions.items));
        break;
      case 'caption.update': {
        const c = find(p.captions.items, o.id, 'Teks');
        // Tulisan aslinya berubah: terjemahan lama tidak cocok lagi, jadi diminta ulang.
        const stale = typeof o.patch.text === 'string' && o.patch.text.trim() !== c.text.trim() && o.patch.translation === undefined;
        Object.assign(c, caption(CaptionItem.parse({ ...c, ...o.patch })));
        if (stale || !c.translation?.trim()) delete c.translation;
        byTime(p.captions.items);
        break;
      }
      case 'caption.remove':
        find(p.captions.items, o.id, 'Teks');
        p.captions.items = p.captions.items.filter((x) => x.id !== o.id);
        break;
      case 'marker.add':
        p.markers = [...p.markers, { ...o.marker, id: taken(p.markers, o.marker.id) ?? newId('mrk') }].sort((a, b) => a.t - b.t);
        break;
      case 'marker.update': {
        const m = find(p.markers, o.id, 'Penanda');
        Object.assign(m, Marker.parse({ ...m, ...o.patch }));
        p.markers.sort((a, b) => a.t - b.t);
        break;
      }
      case 'marker.remove':
        find(p.markers, o.id, 'Penanda');
        p.markers = p.markers.filter((x) => x.id !== o.id);
        break;
      case 'markers.set':
        p.markers = [...p.markers.filter((m) => m.kind !== o.kind), ...o.items.map((m) => ({ ...m, kind: o.kind, id: newId('mrk') }))].sort((a, b) => a.t - b.t);
        break;
    }
    if (before) followClips(p, before);
  }
  // Klip yang rekamannya diganti: letak teks dan penanda di atasnya dihitung menurut waktu rekaman yang baru.
  const was = swapped.size ? { ...origin, clips: origin.clips.map((c) => { const by = swapped.get(c.id); return by ? { ...c, in: c.in + by, out: c.out + by, speedCurve: c.speedCurve.map((k) => ({ ...k, t: k.t + by })) } : c; }) } : origin;
  if (shifts) ripple(was, p, media, { home, moved, keep });
  return p;
}

export function createProject(name: string, canvas: Partial<Canvas> = {}): Project {
  const now = new Date().toISOString();
  return {
    id: newId('prj'), name, rev: 0, createdAt: now, updatedAt: now,
    canvas: { width: 1920, height: 1080, fps: 30, background: { type: 'color', color: '#000000' }, ...canvas },
    clips: [], overlays: [], audio: [], ducking: { enabled: true, amount: 0.7, mode: 'speech', clips: false, attack: 0.25, release: 0.5 },
    captions: Captions.parse({}), markers: [], tracks: {}, range: null, loudness: 'youtube', output: 'flat', master: Master.parse({}), groups: [], routes: [],
  };
}
export { clipDuration };
