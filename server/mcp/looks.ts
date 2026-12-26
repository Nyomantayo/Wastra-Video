/** Bentuk masukan AI agent untuk warna lanjutan, efek, zoom media biasa, dan gerak teks/gambar, beserta terjemahannya ke data proyek. */
import { z } from 'zod';
import { FLAT_MOVES, cameraMove, overlayMove } from '../../shared/moves.ts';
import { blendLook, plainLayer } from '../../shared/color.ts';
import { pickFrom } from '../../shared/mask.ts';
import { ColorPlus, EASES, Grade, LOOKS, MASK_SHAPES, MaskGrade, type CameraKeyframe, type Clip, type ColorPick, type Hue, type LookLayer, type Mask, type Overlay, type OverlayKey } from '../../shared/project.ts';
import { overlayPose, type Pose } from '../../shared/timeline.ts';
import { ToolError } from './scenario.ts';

// --- Warna dan efek ------------------------------------------------------------------------------------------------

const HUE: Record<string, Hue> = { red: 'merah', orange: 'jingga', yellow: 'kuning', green: 'hijau', aqua: 'toska', blue: 'biru', purple: 'ungu', pink: 'merahmuda' };
const unit = z.number().min(0).max(1), both = z.number().min(-1).max(1);
const curve = z.array(z.tuple([unit, unit])).max(16);
const wheel = z.strictObject({ hue: z.number().min(0).max(360).default(0), amount: unit.default(0), level: both.default(0) });
export const ColorSpec = z.strictObject({
  lut: z.strictObject({ name: z.string().min(1).max(200), amount: unit.default(1) }).nullable().optional(),
  curves: z.strictObject({ all: curve, r: curve, g: curve, b: curve }).partial().optional(),
  wheels: z.strictObject({ shadows: wheel, mids: wheel, highlights: wheel }).partial().optional(),
  hues: z.partialRecord(z.enum(Object.keys(HUE) as [string, ...string[]]), z.strictObject({ hue: both.default(0), saturation: both.default(0), light: both.default(0) })).optional(),
}).describe('advanced colour, on top of filter and grade. hues changes ONE colour family only, -1..1: {"blue":{"saturation":0.4,"light":-0.2}} deepens sky and sea, {"green":{"hue":-0.3}} makes leaves warmer. wheels tints dark/middle/bright parts (hue degrees: 0 red, 120 green, 240 blue; amount 0.1-0.4 is plenty; level = brighter). curves: [[in,out],...] 0..1, e.g. {"all":[[0,0.06],[0.25,0.22],[0.75,0.8],[1,0.96]]}; [] = straight. lut = a .cube file of the user, names in get_overview; null = none. Parts you leave out stay');
export type ColorSpec = z.infer<typeof ColorSpec>;
export const FxSpec = z.strictObject({ glow: unit, grain: unit, split: unit, glitch: unit, shake: unit, blur: unit }).partial()
  .describe('picture effects 0-1, use sparingly: glow = dreamy highlights, grain = film grain (0.2-0.4), split = colour fringes, glitch = signal jumps, shake = handheld feel (flat output only), blur = soft backdrop for titles');

type ColorPatch = Partial<Pick<Clip['color'], 'lut' | 'curves' | 'wheels' | 'hues'>>;
/** Filter siap pakai mengganti warna lanjutan yang lama, kecuali LUT pilihan pengguna. */
export function colorPatch(filter: string | undefined, own: ColorSpec | undefined): { color?: ColorPatch } {
  if (!filter && !own) return {};
  const hues = own?.hues && Object.fromEntries(Object.entries(own.hues).map(([k, v]) => [HUE[k]!, v]));
  if (!filter) return { color: { ...own, ...(hues ? { hues } : {}) } as ColorPatch };
  const base = ColorPlus.parse(LOOKS[filter]?.color ?? {});
  return { color: { ...(own?.lut === undefined ? {} : { lut: own.lut }), curves: { ...base.curves, ...own?.curves }, wheels: { ...base.wheels, ...own?.wheels }, hues: { ...base.hues, ...hues } } };
}
const ENGLISH = Object.fromEntries(Object.entries(HUE).map(([en, id]) => [id, en]));
const NONE = JSON.stringify(ColorPlus.parse({}).wheels.mids);
/** Ringkasan warna lanjutan dan efek untuk daftar scene. */
export function lookText(c: Pick<Clip, 'color' | 'fx'> & Partial<Pick<Clip, 'masks' | 'group'>>): string {
  const { lut, curves, wheels, hues, white } = c.color;
  return [
    white && 'white balance corrected', c.masks?.length && `colour areas ${c.masks.map(areaText).join('; ')}`, c.group && `colour group ${c.group}`,
    lut && `LUT "${lut.name}" ${lut.amount}`, ...Object.entries(curves).map(([k, v]) => v.length > 0 && `curve ${k} ${JSON.stringify(v)}`),
    ...Object.entries(wheels).map(([k, v]) => JSON.stringify(v) !== NONE && `${k} wheel hue ${v.hue} amount ${v.amount}${v.level ? ` level ${v.level}` : ''}`),
    ...Object.entries(hues).map(([k, v]) => v && (v.hue || v.saturation || v.light) && `${ENGLISH[k]} ${JSON.stringify(v)}`), ...Object.entries(c.fx).map(([k, v]) => v > 0 && `${k} ${v}`),
  ].filter(Boolean).join(', ');
}

// --- Warna sebagian dan warna seluruh video ----------------------------------------------------------------------------

const degrees = z.number().min(0.5).max(360), plain = <T extends z.ZodRawShape>(shape: T) => Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, (v as unknown as z.ZodDefault<z.ZodNumber>).unwrap().meta({ description: undefined })])) as unknown as { [K in keyof T]: z.ZodNumber };
/** Field area warna; sengaja memakai nama dan satuan yang sama dengan censor. */
export const areaInput = {
  shape: z.enum(MASK_SHAPES).optional().describe('ellipse, box, line = everything ABOVE a line (sky), all = the whole picture, use it together with only_color'),
  yaw: z.number().min(-3600).max(3600).optional().describe('centre (normal video: percent from the centre, + = right)'), pitch: z.number().min(-90).max(90).optional().describe('centre, + = up; for line = where the line is, e.g. the horizon'),
  width: degrees.optional().describe('degrees (normal video: percent of the picture width)'), height: degrees.optional().describe('same unit; for line = how gradual the change is'), turn: z.number().min(-180).max(180).optional().describe('tilt in degrees'),
  soft: unit.optional().describe('soft edge: 0 = hard, 1 = fades from the middle; default 0.5'), invert: z.boolean().optional().describe('change everything OUTSIDE the area'),
  only_color: z.string().regex(/^#[0-9a-f]{6}$/i).nullable().optional().describe('limit to one colour inside the area: a hex colour read from the frame, e.g. "#6fa8dc" for blue sky, or skin; null = all colours'),
  color_range: z.number().min(1).max(180).optional().describe('how many degrees of hue around only_color, default 20'),
  grade: z.strictObject(plain(MaskGrade.shape)).partial().optional().describe('what changes there: exposure 0.2-3, contrast, saturation (1 = unchanged); temperature, tint, highlights, shadows -1..1'),
  hue: z.number().min(-180).max(180).optional().describe('turn the colours, degrees, e.g. make a red shirt blue'), amount: unit.optional().describe('strength'), name: z.string().max(100).optional(),
};
type AreaIn = z.infer<z.ZodObject<typeof areaInput>>;
/** Masukan AI agent menjadi perubahan pada satu area. */
export function areaPatch(a: AreaIn, old?: Mask): Partial<Omit<Mask, 'id'>> {
  const { yaw, pitch, only_color, color_range, grade, ...rest } = a, first = old?.keys[0], out: Partial<Omit<Mask, 'id'>> = Object.fromEntries(Object.entries(rest).filter(([k, v]) => k in areaInput && v !== undefined));
  if (grade) out.grade = MaskGrade.parse({ ...old?.grade, ...grade });
  if (yaw !== undefined || pitch !== undefined) {
    const dy = (yaw ?? first?.yaw ?? 0) - (first?.yaw ?? 0), dp = (pitch ?? first?.pitch ?? 0) - (first?.pitch ?? 0);
    out.keys = (old?.keys ?? [{ t: 0, yaw: 0, pitch: 0 }]).map((k) => ({ t: k.t, yaw: k.yaw + dy, pitch: Math.min(90, Math.max(-90, k.pitch + dp)) }));
  }
  let pick: ColorPick | null | undefined = only_color === null || only_color === undefined ? only_color : pickFrom([1, 3, 5].map((i) => parseInt(only_color.slice(i, i + 2), 16) / 255) as [number, number, number]);
  if (color_range !== undefined) { const now = pick === undefined ? old?.pick : pick; if (!now) throw new ToolError('color_range needs only_color.'); pick = { ...now, range: color_range }; }
  if (pick !== undefined) out.pick = pick;
  return out;
}
export const areaText = (m: Mask) => `${m.id}${m.name ? ` "${m.name}"` : ''} ${m.shape}${m.on ? '' : ' OFF'}${m.keys.length > 1 ? ' following' : ''}`;

export const LayerSpec = z.strictObject({
  filter: z.enum(Object.keys(LOOKS) as [string, ...string[]]).optional().describe('ready-made look, the same names as the filter of update_scene; asli = remove the look'),
  strength: unit.optional().describe('0-1, default 1; 0.4-0.7 usually looks best'),
  grade: z.strictObject(plain(Grade.shape)).partial().optional(), color: ColorSpec.optional(), small_videos: z.boolean().optional().describe('also colour the small videos (default true)'),
}).describe('one look for the WHOLE video, applied after the colour of each scene, so scene corrections stay. First make the scenes match (match_colors), then set this');
export function layerPatch(a: z.infer<typeof LayerSpec>): Partial<LookLayer> & { small?: boolean } {
  const look = a.filter === undefined ? null : LOOKS[a.filter]!, grade = look ? Grade.parse({ ...look.grade, ...a.grade }) : a.grade;
  return { ...(grade ? { grade: grade as Grade } : {}), ...(look ? { name: a.filter === 'asli' ? '' : look.label } : {}), ...(colorPatch(a.filter, a.color) as { color?: ColorPlus }), ...(a.strength === undefined ? {} : { amount: a.strength }), ...(a.small_videos === undefined ? {} : { small: a.small_videos }) };
}
export const layerText = (l: LookLayer & { small?: boolean }) => (plainLayer(l) ? '' : `${l.name || 'custom'} at ${Math.round(l.amount * 100)}%${l.small === false ? ', not on small videos' : ''}`);
/** Warna hasil penyamaan dengan kekuatan tertentu. */
export const diluted = (m: { grade: Grade; color: ColorPlus }, k: number) => { const b = blendLook(m.grade, m.color, k); return { grade: b.grade, color: { ...b.color, lut: m.color.lut } }; };

// --- Zoom video dan foto biasa ---------------------------------------------------------------------------------------

const ZOOM_MOVES = { static: 'diam', in: 'mendekat', out: 'menjauh', left: 'geser-kiri', right: 'geser-kanan', up: 'geser-atas' } as const;
const spot = {
  zoom: z.number().min(1).max(20).optional().describe('1 = whole picture, 2 = twice as close'), x: z.number().min(-50).max(50).optional().describe('what to look at: percent from the picture centre, + = right'),
  y: z.number().min(-50).max(50).optional().describe('percent from the centre, + = up'), tilt: z.number().min(-45).max(45).optional().describe('degrees, to level a crooked picture'),
};
export const ZoomSpec = z.strictObject({
  move: z.enum(Object.keys(ZOOM_MOVES) as [keyof typeof ZOOM_MOVES, ...(keyof typeof ZOOM_MOVES)[]]).default('static').describe('in = slowly towards x,y (nice on photos), out = from there back to the whole picture, left/right/up = slide across, static = hold'),
  ...spot, to: z.strictObject(spot).optional().describe('instead of move: glide from the view above to this one'),
}).describe('normal video and photos only: zoom, slide or level the picture. Edges never show; for 360 footage use camera');
export type ZoomSpec = z.infer<typeof ZoomSpec>;
export function zoomKeys(z: ZoomSpec, from: number, to: number, pace: Pick<Clip, 'speed' | 'speedCurve'>): CameraKeyframe[] {
  const at = (v: { zoom?: number; x?: number; y?: number; tilt?: number }) => ({ yaw: v.x ?? 0, pitch: v.y ?? 0, roll: v.tilt ?? 0, fov: 100 / (v.zoom ?? 1), lens: 0 });
  if (z.to) {
    if (z.move !== 'static') throw new ToolError('zoom: give either `move` or `to`, not both.');
    return [{ t: from, ...at(z), ease: 'ease' }, { t: to, ...at({ ...z, ...z.to }), ease: 'smooth' }];
  }
  return cameraMove(ZOOM_MOVES[z.move], { ...pace, in: from, out: to, camera: [] }, at(z), FLAT_MOVES).map((k) => ({ ...k, t: Math.round(k.t * 1000) / 1000 }));
}

// --- Gerak teks, gambar, dan video kecil ------------------------------------------------------------------------------

const MOTIONS = { grow: 'membesar', pass: 'lewat', credits: 'naik', pulse: 'berdenyut', float: 'melayang', swing: 'berayun' } as const;
export const Motion = z.enum(['none', ...(Object.keys(MOTIONS) as (keyof typeof MOTIONS)[])]);
export const MotionKeys = z.array(z.strictObject({
  t: z.number().min(0).max(36000), x: z.number().min(-0.5).max(1.5).optional(), y: z.number().min(-0.5).max(1.5).optional(), scale: z.number().min(0.05).max(8).optional(), rotation: z.number().min(-3600).max(3600).optional(), opacity: unit.optional(), ease: z.enum(EASES).optional(),
})).max(200);
export const motionInput = {
  motion: Motion.optional().describe('moves while it is shown: grow = slowly bigger, pass = crosses the screen, credits = scrolls up, pulse = beats (subscribe button), float, swing; none = stop'),
  keys: MotionKeys.optional().describe('own movement instead of motion: [{"t":0,"x":0.2,"y":0.8},{"t":1.5,"x":0.5,"scale":1.5}], t = seconds after it appears; a field left out keeps its previous value'),
};
export function motionKeys(o: Pick<Overlay, 'x' | 'y' | 'rotation' | 'opacity'>, seconds: number, a: { motion?: z.infer<typeof Motion>; keys?: z.infer<typeof MotionKeys> }): { keys?: OverlayKey[] } {
  if (a.motion && a.motion !== 'none' && a.keys?.length) throw new ToolError('Give either `motion` or `keys`, not both.');
  let now: Pose = { x: o.x, y: o.y, scale: 1, rotation: o.rotation, opacity: o.opacity };
  if (a.keys) return { keys: [...a.keys].sort((x, y) => x.t - y.t).map(({ t, ease = 'smooth', ...k }) => { now = { ...now, ...k }; return { t, ...now, ease }; }) };
  if (!a.motion) return {};
  return { keys: a.motion === 'none' ? [] : overlayMove(MOTIONS[a.motion], now, seconds) };
}
/** Letak baru untuk item yang sedang bergerak: seluruh gerakannya ikut digeser. */
export function shiftMotion(o: Overlay, patch: Partial<Pick<Pose, 'x' | 'y' | 'rotation' | 'opacity'>>): { keys?: OverlayKey[] } {
  const p = overlayPose(o, 0), dx = (patch.x ?? p.x) - p.x, dy = (patch.y ?? p.y) - p.y, turn = (patch.rotation ?? p.rotation) - p.rotation, lim = (v: number) => Math.min(1.5, Math.max(-0.5, v));
  if (!o.keys.length || (patch.x ?? patch.y ?? patch.rotation ?? patch.opacity) === undefined) return {};
  return { keys: o.keys.map((k) => ({ ...k, x: lim(k.x + dx), y: lim(k.y + dy), rotation: k.rotation + turn, opacity: patch.opacity ?? k.opacity })) };
}
