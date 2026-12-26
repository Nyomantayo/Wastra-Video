/** Logika edit tingkat scene untuk AI agent: gerakan kamera, narasi, pemeriksaan, ringkasan. Murni, tanpa I/O. */
import { z } from 'zod';
import { captionLimit } from '../lib/captions.ts';
import { normalizeEnglish, normalizeIndonesian, splitSegments } from '../lib/tts-text.ts';
import { layerText, lookText } from './looks.ts';
import { anchorPoint } from '../../shared/layers.ts';
import { cameraMove } from '../../shared/moves.ts';
import { newId, type OpInput } from '../../shared/ops.ts';
import { EASES, Grade, VIEW_PRESETS, type AudioItem, type CameraKeyframe, type CaptionItem, type Clip, type Media, type Overlay, type Project, type TextOverlay, type Track, type TrackId, type ViewPreset } from '../../shared/project.ts';
import { plainFx } from '../../shared/sound.ts';
import { qrWarnings } from '../../shared/qr.ts';
import { emptySlots, isEmptySlot } from '../../shared/slot.ts';
import { clipUnder } from '../../shared/ripple.ts';
import { routeKm } from '../../shared/route.ts';
import { clipDuration, layoutClips, projectDuration, sourceAt, type PlacedClip } from '../../shared/timeline.ts';

export class ToolError extends Error {}
export type MediaMap = Map<string, Media>;
export const r2 = (n: number) => Math.round(n * 100) / 100;
export const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

// --- Kamera ------------------------------------------------------------------------------------------------------

const views = Object.keys(VIEW_PRESETS) as [ViewPreset, ...ViewPreset[]];
export const View = z.object({
  yaw: z.number().min(-3600).max(3600).optional().describe('degrees, + = right, read it off the look_at_media grid (default 0)'),
  pitch: z.number().min(-90).max(90).optional().describe('degrees, + = up (default 0)'),
  roll: z.number().min(-360).max(360).optional().describe('degrees, + = tilts clockwise; keep 0 for a level horizon'),
  fov: z.number().min(10).max(340).optional().describe('degrees across the LONGEST side of the canvas; 50 close-up, 70-90 natural, 100 default, 115+ wide'),
  lens: z.number().min(0).max(1).optional().describe('0 = straight lines (use up to fov ~120), 0.35 wide, 0.7 ultra-wide, 1 = stereographic/tiny planet'),
  view: z.enum(views).optional().describe('ready-made fov+lens: normal 90, wide 115, ultrawide 150, closeup 50, tiny-planet, rabbit-hole. Explicit values win.'),
}).strict();
export type View = z.infer<typeof View>;
/** Salinan tanpa keterangan, untuk skema yang mengulang field yang sudah dijelaskan (menghemat token daftar alat). */
export const bare = <S extends z.ZodRawShape>(shape: S): S => Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, (v as z.ZodType).meta({ description: undefined })])) as unknown as S;
const PlainView = z.strictObject(bare(View.shape));
export const MOVES = ['static', 'pan', 'spin', 'push_in', 'pull_out', 'planet_in', 'planet_out', 'drift', 'look_back', 'barrel_roll', 'keyframes'] as const;
/** Gerakan yang rumusnya sama dengan tombol di UI (shared/moves.ts). */
const SHARED = { drift: 'geser-pelan', look_back: 'menoleh', barrel_roll: 'jungkir' } as const;
export const CameraSpec = z.object({
  move: z.enum(MOVES).default('static').describe('static: hold `look`. pan: glide from `look` to `to` (yaw, pitch and/or fov) over the scene. spin: rotate `turns` full circles starting at `look`. push_in / pull_out: slow zoom towards / away from `look`. planet_in: open as a tiny planet, then dive into `look`. planet_out: the reverse at the end. drift: a slow slide of 36 degrees across `look`, so a still view feels alive. look_back: quick turn to the opposite direction halfway. barrel_roll: the picture rolls once around halfway. keyframes: your own `keyframes`, e.g. to follow a moving subject.'),
  look: View.optional().describe('main direction of the scene'),
  to: PlainView.optional().describe('pan only: end view, same fields as `look`; omitted fields stay as in `look`'),
  turns: z.number().min(-10).max(10).optional().describe('spin only: default 1; negative = to the left'),
  keyframes: z.array(PlainView.extend({ t: z.number().min(0).describe('SOURCE time of the media in seconds (the time printed on look_at_media), not timeline time'), ease: z.enum(EASES).optional().describe('motion from this key to the next: smooth (default), ease, linear, hold') })).min(1).max(200).optional(),
}).strict();
/** Bentuk yang sama tanpa keterangan, untuk alat yang jarang memakainya. */
export const PlainCamera = z.strictObject({ ...bare(CameraSpec.shape), look: PlainView.optional(), keyframes: z.array(PlainView.extend({ t: z.number().min(0), ease: z.enum(EASES).optional() })).min(1).max(200).optional() });
export type CameraSpec = z.input<typeof CameraSpec>;

type Cam = Omit<CameraKeyframe, 't' | 'ease'>;
export function resolveView(v: View = {}, base: Cam = { yaw: 0, pitch: 0, roll: 0, fov: 100, lens: 0 }): Cam {
  const p: Partial<Cam> = v.view ? VIEW_PRESETS[v.view] : {};
  return { yaw: v.yaw ?? base.yaw, pitch: v.pitch ?? p.pitch ?? base.pitch, roll: v.roll ?? base.roll, fov: v.fov ?? p.fov ?? base.fov, lens: v.lens ?? p.lens ?? base.lens };
}
/**
 * Yaw yang dibaca dari panorama selalu -180..180. Subjek yang melewati batas itu (170 -> -170) harus bergerak 20 derajat,
 * bukan berputar 340 derajat, jadi nilai berikutnya digeser kelipatan 360. Nilai di luar -180..180 dianggap disengaja.
 */
export function unwrapYaw<T extends { yaw: number }>(keys: T[]): T[] {
  let turn = 0;
  return keys.map((k, i) => {
    const prev = keys[i - 1];
    if (prev && Math.abs(k.yaw) <= 180 && Math.abs(prev.yaw) <= 180) {
      if (k.yaw - prev.yaw > 180) turn -= 360;
      else if (k.yaw - prev.yaw < -180) turn += 360;
    }
    return { ...k, yaw: k.yaw + turn };
  });
}
export function cameraKeys(spec: CameraSpec | undefined, from: number, to: number, pace: Pick<Clip, 'speed' | 'speedCurve'> = { speed: 1, speedCurve: [] }): CameraKeyframe[] {
  const s = CameraSpec.parse(spec ?? {}), look = resolveView(s.look), len = to - from;
  const key = (t: number, c: Cam, ease: CameraKeyframe['ease'] = 'ease'): CameraKeyframe => ({ t: Math.round(t * 1000) / 1000, ...c, ease });
  const planet: Cam = { yaw: look.yaw - 100, pitch: -90, roll: 0, fov: 290, lens: 1 };
  if (s.keyframes && s.move !== 'keyframes') throw new ToolError('`keyframes` were given but `move` is not "keyframes". Set move:"keyframes", or drop the keyframes.');
  switch (s.move) {
    case 'static': return [key(from, look, 'smooth')];
    case 'pan': {
      if (!s.to) throw new ToolError('move "pan" needs `to`, e.g. {"move":"pan","look":{"yaw":-30},"to":{"yaw":40}}');
      return unwrapYaw([key(from, look), key(to, resolveView(s.to, look))]);
    }
    case 'spin': return [key(from, look, 'linear'), key(to, { ...look, yaw: look.yaw + 360 * (s.turns ?? 1) }, 'linear')];
    case 'push_in': return [key(from, { ...look, fov: Math.min(look.fov * 1.45, Math.max(look.fov, 125)) }), key(to, look)];
    case 'pull_out': return [key(from, look), key(to, { ...look, fov: Math.min(look.fov * 1.45, Math.max(look.fov, 125)) })];
    case 'planet_in': { const hold = Math.min(1, len * 0.2), land = Math.min(hold + 2.4, len * 0.75); return [key(from, { ...planet, yaw: planet.yaw - 25 }, 'linear'), key(from + hold, planet), key(from + land, look, 'smooth')]; }
    case 'planet_out': { const hold = Math.min(1, len * 0.2), leave = Math.min(hold + 2.4, len * 0.75), end = { ...planet, yaw: look.yaw + 100 }; return [key(to - leave, look), key(to - hold, end, 'linear'), key(to, { ...end, yaw: end.yaw + 25 }, 'linear')]; }
    case 'drift': case 'look_back': case 'barrel_roll': return cameraMove(SHARED[s.move], { ...pace, in: from, out: to, camera: [] }, look).map((k) => ({ ...k, t: Math.round(k.t * 1000) / 1000 }));
    case 'keyframes': {
      if (!s.keyframes) throw new ToolError('move "keyframes" needs `keyframes`: [{t, yaw, pitch, fov}, ...] with t = source time.');
      const sorted = [...s.keyframes].sort((a, b) => a.t - b.t);
      let prev = look;
      return unwrapYaw(sorted.map((k) => { prev = resolveView(k, { ...prev, roll: 0 }); return key(k.t, prev, k.ease ?? 'smooth'); }));
    }
  }
}

// --- Teks --------------------------------------------------------------------------------------------------------

export const TEXT_STYLES = {
  title: { font: 'Poppins', bold: true, size: 0.11, animIn: 'slide-up', position: 'center' },
  subtitle: { font: 'Poppins', bold: false, size: 0.055, animIn: 'slide-up', position: 'lower' },
  caption: { font: 'Inter', bold: true, size: 0.05, boxColor: '#000000', boxOpacity: 0.55, shadow: false, animIn: 'none', animOut: 'none', position: 'bottom' },
  lower_third: { font: 'Poppins', bold: true, size: 0.055, align: 'left', boxColor: '#000000', boxOpacity: 0.55, animIn: 'slide-left', position: 'lower-left', maxWidth: 0.6 },
} as const;
export const TEXT_POSITIONS = ['center', 'top', 'upper', 'lower', 'bottom', 'top-left', 'top-right', 'lower-left', 'lower-right', 'bottom-left', 'bottom-right'] as const;
export type TextPosition = (typeof TEXT_POSITIONS)[number];
/** Titik tengah kotak teks (pecahan layar) untuk posisi bernama; w,h = ukuran kotak sebagai pecahan layar. */
export function anchor(pos: TextPosition, w: number, h: number): { x: number; y: number } {
  const m = 0.05, x = pos.endsWith('-left') ? m + w / 2 : pos.endsWith('-right') ? 1 - m - w / 2 : 0.5;
  const y = pos.startsWith('top') ? m + 0.02 + h / 2 : pos.startsWith('bottom') ? 1 - m - 0.02 - h / 2 : pos === 'upper' ? 0.3 : pos === 'lower' ? 0.7 : pos.startsWith('lower-') ? 0.74 : 0.5;
  return { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 };
}

// --- Narasi ------------------------------------------------------------------------------------------------------

export const LEAD = 0.25, TAIL = 0.35;
export type NarrationFit = 'extend' | 'match' | 'off';
/** Sesuaikan panjang klip dengan narasi. Mengubah in/out saja; kembalikan catatan bila rekaman tidak cukup. */
export function fitClip(c: Pick<Clip, 'in' | 'out' | 'speed'> & { speedCurve?: Clip['speedCurve'] }, mediaDuration: number | null, narration: number, transIn: number, transOut: number, fit: NarrationFit): { in: number; out: number; note?: string } {
  const need = transIn + LEAD + narration + TAIL + transOut, have = clipDuration(c);
  if (fit === 'off' || (have >= need && fit === 'extend') || Math.abs(have - need) < 0.02) return { in: c.in, out: c.out };
  let from = c.in, out = sourceAt(c, need);
  // Kurva kecepatan terikat pada waktu sumber, jadi awalnya tidak digeser.
  if (mediaDuration !== null && out > mediaDuration) { out = mediaDuration; if (!c.speedCurve?.length) from = Math.max(0, out - need * c.speed); }
  const short = need - clipDuration({ ...c, in: from, out });
  const note = short > 0.05 ? `narration is ${short.toFixed(1)} s longer than all the footage available; it will run into the next scene. Shorten the text, raise voice_speed, lower the scene speed, or split it over two scenes.`
    : from < c.in - 0.01 ? `source start moved earlier (${r2(c.in)} -> ${r2(from)}) because the media ends before the narration does.` : undefined;
  return { in: from, out, note };
}

/** Potongan teks dengan perkiraan waktu dari panjang bacaannya; captions/auto menghitungnya dari suaranya. */
export function captionCues(text: string, start: number, duration: number, maxChars: number, english = false): { text: string; start: number; duration: number }[] {
  const spoken = english ? normalizeEnglish : normalizeIndonesian, cues: { text: string; weight: number; gap: number }[] = [];
  for (const s of splitSegments(text)) {
    const words = s.text.split(/\s+/), count = Math.max(1, Math.ceil(s.text.length / maxChars)), target = s.text.length / count;
    let line = '';
    const push = (gap: number) => { cues.push({ text: line, weight: Math.max(2, spoken(line).length), gap }); line = ''; };
    words.forEach((w, i) => {
      line = line ? `${line} ${w}` : w;
      // Lebih enak dibaca bila putus di koma, asal potongannya tidak terlalu pendek.
      if (i < words.length - 1 && (line.length >= target || (/[,;:]$/.test(w) && line.length >= target * 0.5) || line.length + 1 + words[i + 1]!.length > maxChars)) push(0);
    });
    push(s.pause);
  }
  if (!cues.length) return [];
  cues.at(-1)!.gap = 0;
  const gaps = cues.reduce((a, c) => a + c.gap, 0), k = Math.min(1, (duration * 0.4) / Math.max(gaps, 1e-6)), perChar = (duration - gaps * k) / cues.reduce((a, c) => a + c.weight, 0);
  let t = start;
  return cues.map((c) => { const d = c.weight * perChar, cue = { text: c.text, start: r2(t), duration: Math.max(0.1, r2(d + c.gap * k * 0.5)) }; t += d + c.gap * k; return cue; });
}
export function captionOps(text: string, voice: Pick<AudioItem, 'id' | 'start' | 'duration'>, p: Pick<Project, 'canvas' | 'captions'>, english: boolean): OpInput[] {
  return captionCues(text, voice.start, voice.duration, captionLimit(p.canvas, p.captions), english).map((c) => ({ op: 'caption.add', item: { id: newId('cap'), start: c.start, end: r2(c.start + c.duration), text: c.text } }));
}
/** Teks otomatis yang muncul selama sebuah voice over berbunyi. */
export const captionsOf = (p: Project, v: Pick<AudioItem, 'start' | 'duration'>): CaptionItem[] => p.captions.items.filter((c) => { const mid = (c.start + c.end) / 2; return mid > v.start && mid < v.start + v.duration; });
export const moveCaption = (c: CaptionItem, by: number): OpInput => ({ op: 'caption.update', id: c.id, patch: { start: Math.max(0, r2(c.start + by)), end: r2(c.end + by), ...(c.wordStarts ? { wordStarts: c.wordStarts.map((t) => Math.max(0, r2(t + by))) } : {}) } });

// --- Item yang menempel pada scene ----------------------------------------------------------------------------------

/** Scene tempat sebuah item menempel, atau null bila item itu berlaku untuk banyak scene (watermark, dsb.). */
export function anchorScene(layout: PlacedClip[], it: { start: number; duration: number }): PlacedClip | null {
  const a = clipUnder(layout, it), next = a && layout[a.index + 1];
  return a && !(it.start <= a.start + 0.05 && next && it.start + it.duration >= next.end - 0.05) ? a : null;
}
/** Operasi klip yang ikut menggeser item di atasnya (lihat shared/ripple.ts). keep = item di scene yang dihapus tetap ada. */
export const withRipple = (ops: readonly OpInput[], keep: boolean): OpInput[] => ops.map((o) => (!o.op.startsWith('clip.') || 'ripple' in o ? o : { ...o, ripple: true, ...(o.op === 'clip.remove' && keep ? { keepAttached: true } : {}) } as OpInput));
/** Berapa item yang ikut bergeser atau terhapus, untuk dilaporkan ke agent. plain = hasil operasinya sendiri tanpa penggeseran. */
export function rippled(before: Project, plain: Project, after: Project): { moved: number; removed: number } {
  const spans = (p: Project) => new Map([...p.captions.items.map((c) => [c.id, c.start, c.end] as const), ...p.overlays.map((o) => [o.id, o.start, o.duration] as const), ...p.audio.map((a) => [a.id, a.start, a.duration] as const), ...p.markers.map((m) => [m.id, m.t, 0] as const)].map(([id, a, b]) => [id, { a, b }]));
  const old = spans(before), now = spans(after);
  let moved = 0, removed = 0;
  for (const [id, x] of spans(plain)) {
    const y = now.get(id);
    if (!old.has(id)) continue;
    if (!y) removed++;
    else if (Math.abs(y.a - x.a) > 0.011 || Math.abs(y.b - x.b) > 0.011) moved++;
  }
  return { moved, removed };
}
/** Gerakan dua titik yang mengisi seluruh scene (pan, zoom, putar) ikut memanjang/memendek; keyframe pelacak subjek dibiarkan. */
export function stretchCamera(c: Clip, from: number, to: number): CameraKeyframe[] | null {
  const [a, b] = c.camera;
  if (c.camera.length !== 2 || Math.abs(a!.t - c.in) > 0.05 || Math.abs(b!.t - c.out) > 0.05 || (from === c.in && to === c.out)) return null;
  return [{ ...a!, t: from }, { ...b!, t: to }];
}

// --- Pemeriksaan & ringkasan -----------------------------------------------------------------------------------------

export function diagnose(p: Project, media: MediaMap): string[] {
  const out: string[] = [], layout = layoutClips(p.clips), total = projectDuration(p);
  const voices = p.audio.filter((a) => a.kind === 'voice').sort((a, b) => a.start - b.start);
  voices.forEach((v, i) => {
    const next = voices[i + 1];
    if (next && v.start + v.duration > next.start + 0.05) out.push(`Voice overs ${v.id} and ${next.id} overlap by ${(v.start + v.duration - next.start).toFixed(1)} s: extend the scene (fit_scene), shorten the text, or move one.`);
    if (layout.length && v.start + v.duration > total + 0.05) out.push(`Voice over ${v.id} ends ${(v.start + v.duration - total).toFixed(1)} s after the last scene and will be cut off.`);
  });
  for (const a of p.audio) if (a.kind === 'music' && layout.length && a.start + a.duration < total - 0.5) out.push(`Music ${a.id} stops at ${clock(a.start + a.duration)} but the video runs to ${clock(total)}. Set its duration (and loop) with update_item if that is not intended.`);
  for (const o of p.overlays) {
    const what = o.type === 'text' ? `Text "${short(o.text, 24)}" (${o.id})` : `${o.type === 'video' ? 'Small video' : o.type === 'shape' ? `Shape ${o.shape}` : 'Image overlay'} ${o.id}`;
    if (layout.length && o.start >= total - 0.05) out.push(`${what} starts at ${clock(o.start)}, after the end of the video (${clock(total)}).`);
    // Pada video 360 penonton menoleh sendiri, jadi arah mana pun bisa terlihat.
    if (o.anchor && p.output !== '360' && layout.length && ![0.05, 0.25, 0.5, 0.75, 0.95].some((k) => {
      const at = anchorPoint(o, layout, o.start + o.duration * k, (id) => media.get(id), p.canvas.width, p.canvas.height);
      return at?.visible && at.x > 0 && at.x < p.canvas.width && at.y > 0 && at.y < p.canvas.height;
    })) out.push(`${what} is pinned to a direction the camera never shows while it is on, so nobody will see it. Check yaw/pitch, its time, or the camera of its scene.`);
    if (o.type === 'shape' && o.shape === 'qr') for (const w of qrWarnings(o)) out.push(`${what}: ${w}`);
    if (o.type === 'text' && o.text.length / o.duration > 22) out.push(`${what} is shown ${o.duration.toFixed(1)} s: too short to read ${o.text.length} characters.`);
  }
  const empty = emptySlots(p).length;
  if (empty) out.push(`${empty} part(s) are still empty. They are left out of the export together with the texts that lie on them.`);
  const late = p.captions.items.filter((c) => layout.length && c.start >= total - 0.02);
  if (late.length) out.push(`${late.length} caption(s) start after the end of the video (${late.slice(0, 3).map((c) => `${c.id} at ${clock(c.start)}`).join(', ')}).`);
  if (p.tracks.video?.hidden && layout.length) out.push('The video track is hidden, so only the background and overlays show, also in the export: update_project {"tracks":{"video":{"hidden":false}}}.');
  if (p.captions.items.length && !p.captions.visible) out.push('Captions exist but are hidden; set_captions {"visible":true} shows them.');
  for (const c of layout) {
    const m = media.get(c.clip.mediaId), label = `Scene ${c.index + 1} (${c.clip.id})`;
    if (!m) { out.push(`${label} uses media ${c.clip.mediaId}, which is no longer in the list.`); continue; }
    if (m.status !== 'ready') out.push(`${label}: media ${m.id} is ${m.status}${m.error ? ` (${m.error})` : ''}; frames and export need it to be ready.`);
    if (!m.is360) continue;
    const keys = c.clip.camera;
    if (!keys.length) out.push(`${label} is 360 footage without a camera direction, so it just looks at yaw 0. Aim it with set_camera.`);
    else if (keys.length > 1 && keys.every((k) => k.t > c.clip.out || k.t < c.clip.in)) out.push(`${label}: every camera keyframe is outside the used source range ${r2(c.clip.in)}-${r2(c.clip.out)}, so the camera does not move. Remember keyframe t is SOURCE time.`);
  }
  return out;
}

export const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s).replaceAll('\n', ' / ');
const bg = (b: Project['canvas']['background']) => (b.type === 'color' ? b.color : b.type === 'gradient' ? `gradient ${b.from}->${b.to} ${b.angle}deg` : b.type === 'blur' ? `blur ${b.amount}` : `image ${b.mediaId}`);
const keyText = (k: CameraKeyframe) => `t${r2(k.t)} yaw ${r2(k.yaw)} pitch ${r2(k.pitch)}${k.roll ? ` roll ${r2(k.roll)}` : ''} fov ${r2(k.fov)}${k.lens ? ` lens ${r2(k.lens)}` : ''} ${k.ease}`;
const zoomText = (k: CameraKeyframe) => `t${r2(k.t)} zoom ${r2(100 / k.fov)}x at x ${r2(k.yaw)} y ${r2(k.pitch)}${k.roll ? ` tilt ${r2(k.roll)}` : ''} ${k.ease}`;
const PLAIN = Grade.parse({});
const extras = (c: Clip) => [
  c.speedCurve.length ? `speed ramp ${c.speedCurve.slice(0, 8).map((k) => `${r2(k.t)}s:${r2(k.speed)}x`).join(' ')}` : c.speed !== 1 && `speed ${c.speed}`, c.volume !== 1 && `clip volume ${c.volume}`, c.volumeKeys.length && `${c.volumeKeys.length} volume points`, c.audioCut && `sound changes ${Math.abs(c.audioCut)} s ${c.audioCut < 0 ? 'before' : 'after'} the cut`, c.audioFrom && `sound from ${c.audioFrom.mediaId}`, !plainFx(c.audioFx) && 'sound effects on', c.stabilization !== 'lock' && `stabilization ${c.stabilization}`, c.turnFront && 'front turns with the camera yaw in 360 output', c.stepDamping !== 1 && `step damping ${c.stepDamping}`, c.fit !== 'cover' && `fit ${c.fit}`,
  c.scale !== 1 && `scale ${c.scale}`, (c.x || c.y) && `offset ${c.x},${c.y}`, c.radius && `radius ${c.radius}`, c.shadow && `shadow ${c.shadow}`,
  c.steady.mode !== 'off' && `steady ${c.steady.mode}${c.steady.mode === 'smooth' ? ` ${r2(c.steady.amount)}` : ''}`, (c.optics.barrel || c.optics.tiltX || c.optics.tiltY) && `optics barrel ${r2(c.optics.barrel)} tiltX ${r2(c.optics.tiltX)} tiltY ${r2(c.optics.tiltY)}`,
  c.motionBlur && `motion blur ${c.motionBlur}`, c.denoise && `denoise ${c.denoise}`, c.audioEnhance !== 'none' && `sound cleanup ${c.audioEnhance}`,
  Object.entries(c.grade).some(([k, v]) => v !== PLAIN[k as keyof Grade]) && `grade ${JSON.stringify(Object.fromEntries(Object.entries(c.grade).filter(([k, v]) => v !== PLAIN[k as keyof Grade])))}`,
  lookText(c), c.censors.length && `censors ${c.censors.map((x) => `${x.id}${x.name ? ` "${x.name}"` : ''}`).join(', ')}`,
].filter(Boolean).join(', ');

/** Ringkasan proyek yang enak dibaca LLM beserta bentuk datanya. */
export function describe(p: Project, media: MediaMap, state: { canUndo?: boolean; canRedo?: boolean; captions?: boolean } = {}) {
  const layout = layoutClips(p.clips), total = projectDuration(p), warnings = diagnose(p, media);
  const sceneNo = (it: Overlay | AudioItem) => { const a = anchorScene(layout, it); return a ? a.index + 1 : null; };
  const lines = [
    `Project "${p.name}" (${p.id}) rev ${p.rev}: ${p.canvas.width}x${p.canvas.height} ${p.canvas.fps} fps, ${clock(total)} long, background ${bg(p.canvas.background)}, ducking ${p.ducking.enabled ? p.ducking.amount : 'off'}, output ${p.output === '360' ? '360 (viewers look around by themselves)' : 'flat'}${p.loudness === 'off' ? ', loudness not matched' : ''}${state.canUndo ? ', undo available' : ''}${state.canRedo ? ', redo available' : ''}`,
    '', `SCENES (${layout.length}), timeline start-end | source in-out`,
  ];
  for (const { clip: c, index, start, end, transition } of layout) {
    const m = media.get(c.mediaId);
    lines.push(`${index + 1}. ${c.id} "${c.name}" ${clock(start)}-${clock(end)} | ${m ? `${m.name} (${m.id}${m.is360 ? ', 360' : ''})` : c.mediaId} ${r2(c.in)}-${r2(c.out)}${transition ? ` | ${c.transition.type} ${r2(transition)}s in` : ''}${extras(c) ? ` | ${extras(c)}` : ''}`);
    if (c.camera.length) lines.push(`   ${m && !m.is360 ? 'zoom' : 'camera'} (source time): ${c.camera.slice(0, 12).map(m && !m.is360 ? zoomText : keyText).join(' -> ')}${c.camera.length > 12 ? ` ... +${c.camera.length - 12} more` : ''}`);
    if (isEmptySlot(c)) lines.push(`   EMPTY PART, waiting for footage${c.slot?.hint ? ` (${short(c.slot.hint, 300)})` : ''}: fill it with update_scene {"scene_id":"${c.id}","media_id":...}`);
    if (c.note) lines.push(`   note: ${short(c.note, 300)}`);
  }
  if (!layout.length) lines.push('(empty: use build_scenario)');
  const span = (i: { start: number; duration: number }) => `${clock(i.start)}-${clock(i.start + i.duration)}`, at = (i: Overlay | AudioItem) => { const n = sceneNo(i); return n ? ` [scene ${n}]` : ''; };
  if (p.overlays.length) lines.push('', 'TEXT, SHAPES, IMAGES & SMALL VIDEOS (timeline time)');
  for (const o of p.overlays) lines.push(`- ${o.id} ${o.type} ${o.type === 'text' ? `"${short(o.text, 80)}" ${o.font} size ${o.size}` : o.type === 'shape' ? `${o.shape}${o.code ? ` "${short(o.code, 90)}"` : ''} ${r2(o.width)}x${r2(o.height)} of the short side` : `${media.get(o.mediaId)?.name ?? o.mediaId} width ${o.width}`}${o.group ? ` [group ${o.group}${o.groupName ? ` "${short(o.groupName, 30)}"` : ''}]` : ''} ${span(o)}${at(o)} ${o.anchor ? `pinned to yaw ${r2(o.anchor.keys[0]!.yaw)} pitch ${r2(o.anchor.keys[0]!.pitch)}${o.anchor.keys.length > 1 ? ` and following (${o.anchor.keys.length} points)` : ''}` : `at ${o.x},${o.y}`}${o.keys.length ? `, moving (${o.keys.slice(0, 4).map((k) => `t${r2(k.t)} ${r2(k.x)},${r2(k.y)} x${r2(k.scale)}`).join(' -> ')}${o.keys.length > 4 ? ` ... ${o.keys.length} keys` : ''})` : ''}${o.type === 'video' && o.chroma ? `, green screen ${o.chroma.color}` : ''}`);
  const cap = p.captions;
  if (cap.items.length) {
    lines.push('', `CAPTIONS (timeline time): ${cap.items.length} lines, style ${cap.style}, size ${cap.size}, y ${cap.y}${cap.second ? `, translated to ${cap.second} (after =), showing ${cap.show}` : ''}${cap.visible ? '' : ', HIDDEN'}`);
    if (state.captions) lines.push(...cap.items.slice(0, 150).map((c) => `- ${c.id} ${clock(c.start)}-${clock(c.end)} "${short(c.text, 100)}"${c.translation ? ` = "${short(c.translation, 100)}"` : ''}`), ...(cap.items.length > 150 ? [`... +${cap.items.length - 150} more`] : []));
  }
  if (p.routes.length) lines.push('', 'GPS ROUTES (maps and numbers that follow one have route.id; change with route.update)', ...p.routes.map((r) => `- ${r.id} "${short(r.name, 60)}" ${routeKm(r).toFixed(1)} km${r.start === null ? ', no time recorded' : `, clock offset ${r.offset} s`}${r.places.length ? `, places: ${r.places.slice(0, 20).map((q) => `${short(q.name, 30)} (${q.km.toFixed(1)} km)`).join(', ')}` : ''}`));
  const beats = p.markers.filter((m) => m.kind === 'beat').length, marks = p.markers.filter((m) => m.kind !== 'beat');
  if (p.markers.length) lines.push('', 'MARKERS (timeline time)', ...marks.slice(0, 60).map((m) => `- ${m.id} ${m.kind} ${clock(m.t)} "${short(m.name, 80)}"`), ...(beats ? [`- ${beats} music beats`] : []));
  if (p.audio.length) lines.push('', 'AUDIO (timeline time)');
  for (const a of p.audio) {
    const m = media.get(a.mediaId);
    lines.push(`- ${a.id} ${a.kind} "${short(a.name || m?.name || a.mediaId, 50)}" ${span(a)}${a.kind === 'music' ? '' : at(a)} volume ${a.volume}${a.loop ? ' loop' : ''}${a.enhance !== 'none' ? ` cleanup ${a.enhance}` : ''}${a.volumeKeys.length ? ` ${a.volumeKeys.length} volume points` : ''}${plainFx(a.audioFx) ? '' : ' sound effects on'}${a.clipId ? ` (detached sound of ${a.clipId})` : ''}${m?.transcript ? `\n   says: ${short(m.transcript, 220)}` : ''}`);
  }
  const set = (Object.entries(p.tracks) as [TrackId, Track][]).map(([id, t]) => [id, (['muted', 'solo', 'hidden', 'locked'] as const).filter((k) => t[k]).join('+')] as const).filter(([, v]) => v);
  if (set.length) lines.push('', `TRACKS: ${set.map(([id, v]) => `${id} ${v}`).join(', ')} (change with update_project tracks)`);
  if (layerText(p.master)) lines.push('', `WHOLE-VIDEO COLOUR: ${layerText(p.master)} (change with update_project look)`);
  if (p.groups.length) lines.push('', `COLOUR GROUPS: ${p.groups.map((g) => `${g.id} "${g.name}" ${layerText(g) || 'no colour yet'} (${p.clips.filter((c) => c.group === g.id).length} scenes)`).join(', ')}`);
  if (p.range) lines.push('', `MARKED PART (in and out point): ${clock(p.range.from)}-${clock(p.range.to)}`);
  if (warnings.length) lines.push('', 'CHECK THESE', ...warnings.map((w) => `! ${w}`));
  const data = {
    project_id: p.id, name: p.name, rev: p.rev, duration: r2(total), canvas: p.canvas, output: p.output, ducking: p.ducking, captions: cap.items.length, warnings,
    scenes: layout.map(({ clip: c, index, start, end }) => ({ scene: index + 1, id: c.id, name: c.name, media_id: c.mediaId, start: r2(start), end: r2(end), source_in: r2(c.in), source_out: r2(c.out), speed: c.speed, camera_keyframes: c.camera.length, ...(isEmptySlot(c) && { empty: true, hint: c.slot?.hint ?? '' }) })),
    overlays: p.overlays.map((o) => ({ id: o.id, type: o.type, start: r2(o.start), end: r2(o.start + o.duration), scene: sceneNo(o), ...(o.type === 'text' ? { text: short(o.text, 80) } : o.type === 'shape' ? { shape: o.shape } : { media_id: o.mediaId }), ...(o.group && { group: o.group }) })),
    chapters: marks.filter((m) => m.kind === 'chapter').map((m) => ({ id: m.id, t: r2(m.t), name: m.name })),
    audio: p.audio.map((a) => ({ id: a.id, kind: a.kind, media_id: a.mediaId, start: r2(a.start), end: r2(a.start + a.duration), volume: a.volume })),
  };
  return { text: lines.join('\n'), data };
}

/** Cari scene lewat id atau nomor urut ("2"). */
export function findScene(p: Project, ref: string): PlacedClip {
  const layout = layoutClips(p.clips), hit = layout.find((c) => c.clip.id === ref) ?? (/^\d+$/.test(ref) ? layout[Number(ref) - 1] : undefined);
  if (!hit) throw new ToolError(`Scene "${ref}" does not exist. ${layout.length ? `Scenes: ${layout.map((c) => `${c.index + 1}=${c.clip.id}${c.clip.name ? ` "${c.clip.name}"` : ''}`).join(', ')}` : 'The project has no scenes yet; use build_scenario.'}`);
  return hit;
}
export { newId, type TextOverlay };
