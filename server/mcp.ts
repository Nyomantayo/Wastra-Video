/**
 * Server MCP: membuat AI agent bisa melihat rekaman, mengedit per scene, dan mengekspor.
 * Hanya berbicara ke editor lewat REST (docs/API.md), jadi bisa juga berjalan sebagai proses stdio terpisah.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js';
import type { CallToolResult, ServerNotification, ServerRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { cameraAt, type CameraState } from '../shared/camera.ts';
import { guessLanguage } from '../shared/language.ts';
import { SOUND_PRESETS } from '../shared/dsp.ts';
import { type Check, kindOf, OUTPUTS, type OutputFormat, SPLITS } from '../shared/deliver.ts';
import { clamp } from '../shared/math.ts';
import { THUMB_PRESETS } from '../shared/thumb.ts';
import { applyOps, OpError, type OpInput } from '../shared/ops.ts';
import { AUDIO_ENHANCE, Background, CANVAS_PRESETS, CAPTION_SHOW, CAPTION_STYLES, Clip, Grade, LOGS, LOOKS, Mask, MAX_CENSOR, MAX_MASK, OVERLAY_ANIMS, TextOverlay, TRACKS, TRANSITIONS, AudioFx, type AudioItem, type CanvasPreset, type Censor, type ClipMatte, type Job, type LogKind, type Matte, type Media, type Project, type Track, type VideoOverlay, type TrackId } from '../shared/project.ts';
import type { Recording } from '../shared/rekam.ts';
import type { Version } from './lib/versions.ts';
import { slowFactor } from '../shared/derive.ts';
import { heardRange } from '../shared/sound.ts';
import { speedKeys, SPEED_PRESETS, type SpeedPresetId } from '../shared/speed.ts';
import { clipDuration, clipsAt, layoutClips, pointAt, projectDuration, sourceAt, toSourceTime, toTimelineTime, type PlacedClip } from '../shared/timeline.ts';
import { BUILTIN_FONTS } from '../shared/fonts.ts';
import { PAUSE, planCuts, wordsOnTimeline, type MediaSpeech, type Scene } from '../shared/speech.ts';
import { roomToFollow, thin, typicalSize } from '../web/src/features/smart/path.ts';
import { beatsOnTimeline, snapCuts } from '../web/src/features/sound/beats.ts';
import { palette, recolor } from '../shared/groups.ts';
import { animSeconds } from '../shared/anim.ts';
import { CONTOH, type OwnBrief } from '../shared/contoh.ts';
import { coverOf, ROUTE_PARTS, routeKm, routeOverlays, spansOf, type RoutePart } from '../shared/route.ts';
import { QR_KINDS, QR_MIN, QR_QUIET, qrOf, qrText, type QrKind } from '../shared/qr.ts';
import { builtinTemplates, placeTemplate, type Template } from '../shared/templates.ts';
import { GUIDE, INSTRUCTIONS, scenarioPrompt } from './mcp/guide.ts';
import {
  anchor, bare, CameraSpec, cameraKeys, captionOps, captionsOf, clock, describe, diagnose, findScene, fitClip, LEAD, moveCaption, newId, PlainCamera, r2, resolveView, rippled, short, stretchCamera, TEXT_POSITIONS, TEXT_STYLES, ToolError, View, withRipple, type MediaMap,
} from './mcp/scenario.ts';
import { areaInput, areaPatch, areaText, ColorSpec, colorPatch, diluted, FxSpec, LayerSpec, layerPatch, motionInput, motionKeys, shiftMotion, zoomKeys, ZoomSpec } from './mcp/looks.ts';
import { MAX_SIDE, plan, sheet, textBox, type Tile, type Wave } from './mcp/sheet.ts';

type Extra = RequestHandlerExtra<ServerRequest, ServerNotification>;
type ProjectView = { project: Project; canUndo: boolean; canRedo: boolean };
interface LibraryFile { path: string; name: string; size: number; kind: string; mediaId: string | null }
interface Voices { ready: boolean; hint: string; voices: { id: string; label: string; lang: string; license?: string; paid?: boolean | null }[] }
interface Sfx { id: string; name: string; category: string; duration: number }
interface Point { t: number; yaw: number; pitch: number; size: number; score: number }
interface Tracked { keys: Point[]; lost: [number, number] | null; lostRanges?: [number, number][] }
interface Detected { kind: 'face' | 'person'; yaw: number; pitch: number; size: number; score: number }
interface ExportFile { file: string; path: string; url: string; size: number; createdAt: string }

const ORIGIN = 'ai-agent';
/** Klien MCP biasanya menyerah setelah 60 detik. */
const MAX_WAIT = 50;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const mb = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${(n / 1e6).toFixed(1)} MB`);

async function pool<T, R>(list: readonly T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (next < list.length) { const i = next++; out[i] = await fn(list[i]!, i); } }));
  return out;
}

function client(baseUrl: string) {
  const base = baseUrl.replace(/\/+$/, '');
  async function request(method: string, path: string, body?: unknown): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(base + path, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
    } catch {
      throw new ToolError(`The editor is not running at ${base}. Ask the user to start it: double-click start.bat in the project folder, then try again.`);
    }
    if (!res.ok) {
      const msg = ((await res.json().catch(() => ({}))) as { error?: string }).error;
      throw new ToolError(msg || `The editor answered HTTP ${res.status} for ${method} ${path.split('?')[0]}.`);
    }
    return res;
  }
  const q = (o: Record<string, string | number | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString();
  return {
    json: async <T>(method: string, path: string, body?: unknown) => (await (await request(method, path, body)).json()) as T,
    image: async (path: string, query: Record<string, string | number | undefined>) => Buffer.from(await (await request('GET', `${path}?${q(query)}`)).arrayBuffer()),
  };
}

// --- Bentuk masukan yang dipakai beberapa alat -----------------------------------------------------------------------

const projectId = z.string().min(1).describe('project id, e.g. prj_ab12 (see get_overview)');
const sceneId = z.union([z.string().min(1), z.number().int().min(1)]).transform(String).describe('scene id (clip_...) or its number in the timeline (1 = first)');
const mediaId = z.string().min(1).describe('media id, e.g. med_ab12 (see get_overview)');
const stab = z.enum(['lock', 'follow', 'off']);
const sec = z.number().min(0).max(36000);
const wait = z.number().min(0).max(MAX_WAIT).default(25).describe(`seconds to wait for it to finish before returning the current progress (max ${MAX_WAIT})`);
const presets = Object.keys(CANVAS_PRESETS) as [CanvasPreset, ...CanvasPreset[]];
const ripple = z.boolean().default(true).describe('keep texts, voice overs and sound effects attached to their scene when scene times shift; music that ran to the end still does');
const TransitionIn = z.strictObject({ type: z.enum(TRANSITIONS), duration: z.number().min(0).max(5).default(0.6) }).describe('transition INTO this scene; both scenes overlap for its duration, so the total gets shorter');
const FILTERS = ['auto', ...Object.keys(LOOKS)] as [string, ...string[]];
/** Gaya suara siap pakai untuk agent; nama kuncinya sama dengan di editor. */
const soundPreset = z.enum(Object.keys(SOUND_PRESETS) as [string, ...string[]]);
const PRESET_HELP = 'ready-made sound: asli = untouched, podcast = clear spoken voice, tebal = fuller voice, lembut = softer, telepon = phone call, radio = old radio, kamar = small room, aula = hall, gua = echo, tetangga = heard through a wall, raksasa = giant, tupai = chipmunk. Fine control: apply_operations with audioFx';
const VolumeKeys = z.array(z.strictObject({ t: sec, v: z.number().min(0).max(4) })).max(500).describe('volume points: t = SOURCE seconds of the recording, v = multiplier on top of `volume`, straight lines between points; [] removes them');
const withPreset = (name: string | undefined, pan = 0) => { const x = name === undefined ? null : SOUND_PRESETS[name]!; return x ? { audioFx: { ...AudioFx.parse({}), ...x.fx, pan }, enhance: x.enhance ?? 'none' as const } : null; };
const sceneLook = {
  speed: z.number().min(0.1).max(16).optional().describe('2 = twice as fast; replaces a speed ramp'),
  speedCurve: z.array(z.strictObject({ t: sec, speed: z.number().min(0.1).max(16) })).max(50).optional().describe('speed ramp: t = SOURCE seconds, speed glides between points. Slow motion on the action: [{"t":4,"speed":1},{"t":4.6,"speed":0.3},{"t":6,"speed":0.3},{"t":6.6,"speed":2}]. [] = back to constant speed'),
  motionBlur: z.number().min(0).max(1).optional().describe('natural blur for sped-up footage, e.g. 0.5 at 4x or faster'),
  denoise: z.number().min(0).max(1).optional().describe('less grain in dark footage; visible in the export only'),
  audioEnhance: z.enum(AUDIO_ENHANCE).optional().describe('original sound: voice = clearer speech, wind = less wind and rumble'),
  volume: z.number().min(0).max(3).optional().describe('original sound of the footage: 1 normal, 0 mute'),
  volumeKeys: VolumeKeys.optional(),
  sound_preset: soundPreset.optional().describe(PRESET_HELP),
  audioCut: z.number().min(-10).max(10).optional().describe('where the sound changes from the previous scene to this one, relative to the picture cut: -0.8 = this scene is heard 0.8 s before it is seen (J-cut), 0.8 = the previous scene keeps sounding 0.8 s (L-cut)'),
  stabilization: stab.optional().describe('lock (default) = directions fixed to the world; follow = level horizon, yaw relative to where the camera heads; off = raw'),
  steady: z.strictObject({ mode: z.enum(['off', 'smooth', 'still']).optional(), amount: z.number().min(0).max(1).optional(), crop: z.number().min(0).max(0.4).nullable().optional() }).optional().describe('normal (not 360) footage only: remove hand shake. mode smooth = like a gimbal, still = like a tripod (only for shots that stay in one place), off. amount 0-1, default 0.5. crop = largest share of the picture that may be lost at the edges; leave it out for automatic. The first use reads the clip once, which takes a few seconds'),
  optics: z.strictObject({ barrel: z.number().min(-1).max(1).optional(), tiltX: z.number().min(-1).max(1).optional(), tiltY: z.number().min(-1).max(1).optional() }).optional().describe('normal footage and photos only: barrel above 0 straightens the bulge of a wide action camera (0.3-0.6 is typical); tiltY above 0 enlarges the top, for buildings that lean back; tiltX above 0 enlarges the right side. Edges are always filled'),
  turnFront: z.boolean().optional().describe('360 output only: true = the front of the viewer turns with the yaw of the camera keyframes, for one long walk along a winding path. Keep turns slow (under about 15 degrees per second). false (default) = the front stays where the scene opens'),
  stepDamping: z.number().min(0).max(1).optional().describe('360 footage: how much of the up-and-down sway of walking is removed, 1 (default) = most. Lower it only for footage from a vehicle or with only far scenery'),
  fit: Clip.shape.fit.unwrap().optional().describe('normal video/photos only: cover fills the canvas, contain shows everything on the background'),
  scale: z.number().min(0.1).max(1).optional().describe('frame size; below 1 the background shows around it'),
  x: z.number().min(-1).max(1).optional().describe('shift of a scaled-down frame, fraction of width'),
  y: z.number().min(-1).max(1).optional(),
  radius: z.number().min(0).max(0.5).optional().describe('rounded corners'),
  shadow: z.number().min(0).max(1).optional().describe('soft shadow behind a scaled-down frame; a screen recording looks good with scale 0.9, radius 0.028, shadow 0.7 on a gradient background'),
  filter: z.enum(FILTERS).optional().describe('ready-made colour look: auto = measured from this footage, asli = original, cerah = bright, sinematik, hangat = warm, dingin = cool, tropis = vivid, film = faded, hitamputih = black & white, malam = rescue dark footage, tealorange = teal shadows and warm skin, senja = sunset, pastel = soft, neon = vivid night; the other names are Indonesian moods (pantai = beach, hutan = forest, kopi = coffee, ...). For one look over the whole video use update_project look'),
  color: ColorSpec.optional(), fx: FxSpec.optional(),
  grade: z.strictObject(Object.fromEntries(Object.entries(Grade.shape).map(([k, v]) => [k, v.unwrap().meta({ description: undefined })])) as unknown as { [K in keyof Grade]: z.ZodNumber }).partial().optional().describe('fine colour control, on top of filter: exposure 0.2-3 (1 = unchanged), contrast 0.5-2 and saturation 0-2 (1 = unchanged); temperature (+ warmer), tint, highlights (- saves a bright sky), shadows (+ opens dark parts) all -1..1; fade, vignette, sharpness 0..1'),
};
const FONT_HELP = `built-in: ${(['judul', 'bersih', 'elegan', 'tangan', 'lucu', 'unik'] as const).map((c) => `${{ judul: 'headline', bersih: 'clean', elegan: 'elegant', tangan: 'handwritten', lucu: 'playful', unik: 'retro/other' }[c]}: ${BUILTIN_FONTS.filter((f) => f.category === c).map((f) => f.name).join(', ')}`).join('; ')}`;
const textLook = {
  style: z.enum(['title', 'subtitle', 'caption', 'lower_third']).default('subtitle').describe('starting look; override any field below'),
  position: z.enum(TEXT_POSITIONS).optional().describe('named place with safe margins; default comes from the style'),
  x: z.number().min(-0.5).max(1.5).optional().describe('exact centre of the text box, fraction of width; wins over position'),
  y: z.number().min(-0.5).max(1.5).optional().describe('exact centre, fraction of height (0 = top)'),
  font: z.string().max(100).optional().describe(`${FONT_HELP}. Any font installed on this computer also works by its name`), size: z.number().min(0.01).max(0.5).optional().describe('letter height as a fraction of the shorter canvas side'),
  bold: z.boolean().optional(), italic: z.boolean().optional(), color: z.string().optional().describe('#rrggbb'),
  align: z.enum(['left', 'center', 'right']).optional(), maxWidth: z.number().min(0.1).max(1).optional().describe('wrap width, fraction of canvas width'),
  boxColor: z.string().nullable().optional().describe('#rrggbb box behind the text, null = none'), boxOpacity: z.number().min(0).max(1).optional(),
  outline: z.string().nullable().optional().describe('#rrggbb outline, null = none'), shadow: z.boolean().optional(), opacity: z.number().min(0).max(1).optional(),
  animIn: z.enum(OVERLAY_ANIMS).optional(), animOut: z.enum(OVERLAY_ANIMS).optional(), ...motionInput,
};
const pin = z.strictObject({ yaw: z.number().min(-3600).max(3600), pitch: z.number().min(-90).max(90) });
const pinTo = pin.optional().describe('needs scene_id: stick it to this direction in the world, like a sign standing there, instead of to the screen. x,y then shift it from that point (0.5,0.5 = exactly on it). To stick it to something that moves use follow_object');
const textBody = z.string().min(1).max(2000).describe('the text; \\n for a new line');
const SceneText = z.strictObject({ text: textBody, offset: sec.default(0.3).describe('seconds after the scene starts'), duration: z.number().min(0.1).max(3600).optional().describe('default: until the scene ends'), ...bare(textLook) }).describe('look fields are explained in add_text');
const Scene = z.strictObject({
  media_id: mediaId, name: z.string().max(200).default('').describe('short scene name'), note: z.string().max(2000).default('').describe('your scenario note; not rendered'),
  in: sec.default(0).describe('source time where the scene starts'), out: sec.optional().describe('source time where it ends; default: end of the media (photos: 5 s)'),
  camera: CameraSpec.optional().describe('360 media only: where the virtual camera looks and how it moves'), zoom: ZoomSpec.optional(),
  narration: z.string().max(5000).optional().describe('voice over text spoken from the start of this scene'),
  texts: z.array(SceneText).max(20).default([]), transition: TransitionIn.optional(), ...sceneLook,
});
type SceneInput = z.infer<typeof Scene>;
const place = {
  scene_id: sceneId.optional().describe('place it relative to this scene (id or number)'),
  offset: sec.default(0).describe('with scene_id: seconds after the scene starts'),
  start: sec.optional().describe('or an absolute TIMELINE time; use this or scene_id'),
};
const voiceInput = z.string().optional().describe('voice id from get_overview, which also says if it may be used in monetised videos; the default is the first one listed');
const speedInput = z.number().min(0.5).max(2).default(1).describe('speaking speed');
const FitScene = z.enum(['extend', 'match', 'off']);

function placeAt(p: Project, a: { scene_id?: string; offset: number; start?: number }): { start: number; scene: PlacedClip | null } {
  if (a.scene_id !== undefined) { const scene = findScene(p, a.scene_id); return { start: r2(scene.start + a.offset), scene }; }
  if (a.start === undefined) throw new ToolError('Say where it goes: scene_id (plus offset) or start (timeline seconds).');
  return { start: a.start, scene: null };
}
function makeText(a: { text: string } & Partial<z.infer<z.ZodObject<typeof textLook>>>, start: number, duration: number, canvas: Project['canvas'], id = newId('ovl')): TextOverlay {
  const { style = 'subtitle', position, x, y, motion, keys, ...given } = a, { position: home, ...look } = TEXT_STYLES[style], portrait = canvas.height > canvas.width;
  const parsed = TextOverlay.safeParse({ type: 'text', id, start, duration, ...look, ...(portrait && 'maxWidth' in look ? { maxWidth: 0.85 } : {}), ...given });
  if (!parsed.success) throw new ToolError(`Text "${short(a.text, 30)}": ${z.prettifyError(parsed.error)}`);
  const box = textBox(parsed.data, canvas.width, canvas.height), spot = anchor(position ?? home, box.w, box.h);
  const placed = { ...parsed.data, x: x ?? spot.x, y: y ?? spot.y };
  return { ...placed, ...motionKeys(placed, duration, { motion, keys }) };
}
/** Tempelan yang diam di satu arah dunia 360. */
function pinned(at: { scene: PlacedClip | null }, to: z.infer<typeof pin> | undefined, media: MediaMap): { anchor?: { clipId: string; keys: { t: number; yaw: number; pitch: number }[] } } {
  if (!to) return {};
  if (!at.scene) throw new ToolError('pin needs scene_id, because a direction belongs to the footage of a scene.');
  const c = at.scene.clip;
  if (media.get(c.mediaId)?.is360 === false) throw new ToolError(`Scene ${at.scene.index + 1} is not 360 footage; place the item with x and y instead of pin.`);
  return { anchor: { clipId: c.id, keys: [{ t: c.in, ...to }] } };
}
const defined = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

// --- Server ----------------------------------------------------------------------------------------------------------

export function createMcpServer(baseUrl: string): McpServer {
  const api = client(baseUrl);
  const server = new McpServer({ name: 'wastra-video', title: 'Wastra Video', version: '1.0.0' }, { instructions: INSTRUCTIONS });

  type Kind = 'look' | 'add' | 'change';
  function tool<S extends z.ZodRawShape>(name: string, c: { title: string; kind: Kind; input: S; description: string }, run: (a: z.infer<z.ZodObject<S>>, extra: Extra) => Promise<CallToolResult>) {
    // strictObject: salah nama parameter harus menjadi galat yang jelas, bukan diabaikan diam-diam.
    server.registerTool(name, { title: c.title, description: c.description, inputSchema: z.strictObject(c.input) as unknown as z.ZodObject<z.ZodRawShape>, annotations: { title: c.title, readOnlyHint: c.kind === 'look', ...(c.kind === 'look' ? {} : { destructiveHint: c.kind === 'change' }), openWorldHint: false } },
      async (args, extra) => {
        try { return await run(args as z.infer<z.ZodObject<S>>, extra); } catch (e) {
          if (!(e instanceof ToolError) && !(e instanceof OpError)) console.error(`[mcp ${name}]`, e);
          return { isError: true, content: [{ type: 'text', text: (e as Error).message }] };
        }
      });
  }
  /** Data mentah ada di _meta, bukan di structuredContent: Claude Code lalu hanya memperlihatkan datanya kepada AI dan membuang teksnya (isi ucapan, teks terjemahan, saran langkah berikutnya). */
  const say = (text: string, data?: Record<string, unknown>): CallToolResult => ({ content: [{ type: 'text', text }], ...(data ? { _meta: { 'wastra-video/data': data } } : {}) });
  const show = (jpeg: Buffer, text: string): CallToolResult => ({ content: [{ type: 'text', text }, { type: 'image', data: jpeg.toString('base64'), mimeType: 'image/jpeg' }] });
  const progress = async (extra: Extra, done: number, total: number, message: string) => {
    const progressToken = extra._meta?.progressToken;
    if (progressToken !== undefined) await extra.sendNotification({ method: 'notifications/progress', params: { progressToken, progress: done, total, message } }).catch(() => {});
  };

  const allMedia = async (): Promise<MediaMap> => new Map((await api.json<Media[]>('GET', '/api/media')).map((m) => [m.id, m]));
  async function getMedia(id: string, media?: MediaMap): Promise<Media> {
    const map = media ?? (await allMedia()), m = map.get(id);
    if (!m) throw new ToolError(`Media "${id}" does not exist. Available: ${[...map.values()].filter((x) => !x.transcript).map((x) => `${x.id} (${x.name})`).join(', ') || 'none yet; use import_media'}`);
    if (m.status !== 'ready') throw new ToolError(m.status === 'error' ? `Media ${m.name} could not be prepared: ${m.error}` : `Media ${m.name} is still being prepared (${Math.round(m.progress * 100)}%). Wait with check_jobs {"id":"${m.id}"}.`);
    return m;
  }
  const load = async (id: string) => { const [v, media] = await Promise.all([api.json<ProjectView>('GET', `/api/projects/${encodeURIComponent(id)}`), allMedia()]); return { ...v, media }; };
  /** Terapkan operasi (dan geser item yang menempel) sebagai satu langkah undo, lalu laporkan keadaan baru. */
  async function commit(p: Project, media: MediaMap, ops: OpInput[], o: { note?: string; ripple?: boolean; drop?: boolean } = {}) {
    if (!ops.length) throw new ToolError('Nothing to change: give at least one field.');
    const all = o.ripple ? withRipple(ops, !o.drop) : ops;
    const v = await api.json<ProjectView>('POST', `/api/projects/${encodeURIComponent(p.id)}/ops`, { ops: all, origin: ORIGIN });
    let extraNote = '';
    if (all.some((x) => 'ripple' in x && x.ripple)) {
      const r = rippled(p, applyOps(p, all.map((x) => ('ripple' in x ? { ...x, ripple: false } : x) as OpInput), (id) => media.get(id)), v.project);
      extraNote = [r.moved && `${r.moved} attached text/audio item(s) adjusted to the new timing`, r.removed && `${r.removed} item(s) attached to the removed footage were removed too`].filter(Boolean).map((x) => `${x}.`).join(' ');
    }
    const d = describe(v.project, media, v);
    return { project: v.project, result: say([[o.note, extraNote].filter(Boolean).join(' '), d.text].filter(Boolean).join('\n\n'), d.data) };
  }
  async function speak(text: string, voice: string | undefined, speed: number): Promise<Media> {
    const m = await api.json<Media>('POST', '/api/tts', { text, voice, speed });
    if (!(m.duration > 0)) throw new ToolError(`The voice over for "${short(text, 40)}" came out empty.`);
    return m;
  }
  /** Gagalkan lebih awal bila TTS belum siap, sebelum apa pun dibuat. */
  async function needVoice(voice?: string): Promise<(text: string) => boolean> {
    const v = await api.json<Voices>('GET', '/api/tts/voices');
    if (!v.ready) throw new ToolError(`Voice over is not installed yet: ${v.hint} Or leave out the narration for now.`);
    if (voice && !v.voices.some((x) => x.id === voice)) throw new ToolError(`Voice "${voice}" does not exist. Choose: ${v.voices.map((x) => `${x.id} (${x.label})`).join(', ')}`);
    const lang = (voice ? v.voices.find((x) => x.id === voice) : v.voices[0])?.lang ?? 'id';
    // Suara dwibahasa membaca sesuai bahasa naskahnya, sama dengan server/lib/tts.ts.
    return (text) => (lang.includes('id') && lang.includes('en') ? guessLanguage(text) === 'en' : !lang.startsWith('id'));
  }
  async function waitFor<T>(read: () => Promise<T>, done: (x: T) => boolean, frac: (x: T) => number, seconds: number, extra: Extra): Promise<T> {
    const end = Date.now() + seconds * 1000;
    let x = await read();
    while (!done(x) && Date.now() < end && !extra.signal.aborted) {
      await progress(extra, Math.round(frac(x) * 100), 100, 'working');
      await sleep(Math.min(1000, Math.max(50, end - Date.now())));
      x = await read();
    }
    return x;
  }
  const finished = (j: Job) => j.status === 'done' || j.status === 'error' || j.status === 'cancelled';
  const jobChecks = (j: Job): Check[] => (j.type === 'export' ? (j.result as { checks?: Check[] } | undefined)?.checks ?? [] : []);
  const loudnessOf = (j: Job) => { const l = j.type === 'export' ? (j.result as { loudness?: { lufs: number | null } } | undefined)?.loudness : undefined; return l ? `, loudness ${l.lufs ?? '?'} LUFS` : ''; };
  const jobLine = (j: Job) => `${j.id} ${j.type} "${j.title}": ${j.status}${j.status === 'running' ? ` ${Math.round(j.progress * 100)}% (${j.message})` : ''}${j.error ? ` - ${j.error}` : ''}${j.output ? ` -> ${(j.outputs ?? [j.output]).map((o) => `${o.path} (${mb(o.size)})`).join(', ')}` : ''}${loudnessOf(j)}${jobChecks(j).filter((c) => !c.ok).map((c) => `\n! ${c.text}`).join('')}`;
  const jobData = (j: Job) => ({ job_id: j.id, type: j.type, title: j.title, status: j.status, progress: r2(j.progress), ...(j.error ? { error: j.error } : {}), ...(j.output ? { output_path: j.output.path, url: baseUrl.replace(/\/+$/, '') + j.output.url, size: j.output.size } : {}), ...(j.outputs && j.outputs.length > 1 ? { output_paths: j.outputs.map((o) => o.path) } : {}), ...(jobChecks(j).length ? { checks: jobChecks(j).map(({ ok, text }) => ({ ok, text })) } : {}), ...(j.type === 'analyze' && j.result && JSON.stringify(j.result).length < 4000 ? { result: j.result } : {}) });
  async function waitJob(id: string, seconds: number, extra: Extra): Promise<Job> {
    return waitFor(async () => {
      const j = (await api.json<Job[]>('GET', '/api/jobs')).find((x) => x.id === id);
      if (!j) throw new ToolError(`Job "${id}" does not exist (the list is cleared when the editor restarts). Finished files are listed by check_jobs without an id.`);
      return j;
    }, finished, (j) => j.progress, seconds, extra);
  }
  /** Tunggu analisis; null = belum selesai dalam waktu yang diberikan. */
  async function analysis<T>(j: Job, seconds: number, extra: Extra): Promise<T | null> {
    const d = await waitJob(j.id, seconds, extra);
    if (d.status === 'error' || d.status === 'cancelled') throw new ToolError(d.error || `"${d.title}" was ${d.status}.`);
    return d.status === 'done' ? (d.result as T) : null;
  }
  const later = (j: Job, tool: string) => say(`${jobLine(j)}\nNot finished yet, nothing was changed so far. Wait with check_jobs {"id":"${j.id}","wait_seconds":45}, then call ${tool} again with the same input plus "job_id":"${j.id}" to use the result.`, jobData(j));
  const findJob = async (id: string) => { const j = (await api.json<Job[]>('GET', '/api/jobs')).find((x) => x.id === id); if (!j) throw new ToolError(`Job "${id}" is gone; call the tool again without job_id.`); return j; };
  /** Nilai warna untuk filter siap pakai atau otomatis, ditambah setelan sendiri. */
  async function gradeFor(a: { filter?: string; grade?: Partial<Grade>; color?: z.infer<typeof ColorSpec> }, m: Media, t: number, cam: { yaw: number; pitch: number; fov: number }): Promise<{ grade?: Partial<Grade>; color?: object }> {
    const own = defined(a.grade ?? {}), extra = colorPatch(a.filter, a.color);
    if (a.color?.lut) { const { luts } = await api.json<{ luts: string[] }>('GET', '/api/luts'); if (!luts.includes(a.color.lut.name)) throw new ToolError(`There is no LUT "${a.color.lut.name}". ${luts.length ? `Available: ${luts.join(', ')}` : 'The user has not added any yet: in the editor, Warna lanjutan > LUT > Tambah file .cube'}.`); }
    if (!a.filter) return { ...(a.grade ? { grade: own } : {}), ...extra };
    const auto = a.filter === 'auto' ? await api.json<{ grade: Grade; color: { white: [number, number, number] | null } }>('POST', `/api/media/${m.id}/auto-grade`, { t: m.kind === 'image' ? 0 : t, yaw: m.is360 ? cam.yaw : 0, pitch: m.is360 ? cam.pitch : 0, fov: clamp(cam.fov, 10, 150) }) : null, base = auto?.grade ?? LOOKS[a.filter]!.grade;
    return { grade: { ...Grade.parse({}), ...base, ...own }, ...(auto ? { color: { ...extra.color, ...auto.color } } : extra) };
  }
  const jobResult = (j: Job, pre = '') => say(`${pre}${jobLine(j)}${finished(j) ? '' : `\nStill working. Call check_jobs {"id":"${j.id}","wait_seconds":45} to keep waiting.`}`, jobData(j));

  // ------------------------------------------------ MELIHAT ------------------------------------------------

  tool('get_overview', {
    title: 'Lihat isi editor', kind: 'look', input: {},
    description: 'Start here. Lists projects, imported media with their ids, footage files on disk that are not imported yet, voices for voice over, and running jobs.',
  }, async () => {
    const [health, projects, media, library, voices, jobs, sfx, luts, kits] = await Promise.all([
      api.json<{ gpu?: { name?: string; opencl?: boolean }; disk?: { freeBytes: number } }>('GET', '/api/health'), api.json<{ id: string; name: string; duration: number; clips: number; width: number; height: number; updatedAt: string }[]>('GET', '/api/projects'),
      allMedia(), api.json<LibraryFile[]>('GET', '/api/library'), api.json<Voices>('GET', '/api/tts/voices'), api.json<Job[]>('GET', '/api/jobs'), api.json<Sfx[]>('GET', '/api/sfx').catch(() => []), api.json<{ luts: string[] }>('GET', '/api/luts').then((r) => r.luts, () => []),
      api.json<{ mine: OwnBrief[] }>('GET', '/api/examples').then((r) => r.mine, () => []),
    ]);
    const list = [...media.values()], shown = list.filter((m) => !m.transcript && !m.hidden), spoken = list.filter((m) => m.transcript).length, fresh = library.filter((f) => !f.mediaId), active = jobs.filter((j) => !finished(j));
    const line = (m: Media) => `- ${m.id} ${m.name}: ${m.is360 ? '360 video' : m.anim ? `moving image, ${r2(animSeconds(m.anim))} s per round` : m.kind}${m.kind === 'image' ? '' : ` ${r2(m.duration)} s`}${m.kind === 'audio' ? '' : ` ${m.width}x${m.height}`}${m.camera ? `, ${m.camera}` : ''}${m.kind !== 'audio' && m.kind !== 'image' ? `, ${m.hasAudio ? 'with' : 'no'} sound` : ''}${m.is360 ? `, ${m.hasMotion ? 'stabilised by gyro' : 'no gyro data (stabilization has no effect)'}` : ''}${m.status === 'ready' ? '' : ` [${m.status} ${Math.round(m.progress * 100)}%${m.error ? `: ${m.error}` : ''}]`}`;
    return say([
      `Editor ready. ${health.disk ? `${mb(health.disk.freeBytes)} disk free.` : ''}`,
      `\nPROJECTS\n${projects.map((p) => `- ${p.id} "${p.name}" ${clock(p.duration)}, ${p.clips} scenes, ${p.width}x${p.height}, edited ${p.updatedAt}`).join('\n') || '(none: use create_project)'}`,
      `\nMEDIA (use the id)\n${shown.map(line).join('\n') || '(none: use import_media)'}${spoken ? `\n- plus ${spoken} generated voice over file(s)` : ''}`,
      fresh.length ? `\nFILES NOT IMPORTED YET (import_media with the path)\n${fresh.map((f) => `- ${f.path} (${f.kind}, ${mb(f.size)})`).join('\n')}` : '',
      `\nVOICES\n${voices.ready ? voices.voices.map((v, i) => `- ${v.id} ${v.label} ${v.lang}${v.paid === undefined ? '' : `, monetised videos: ${v.paid === null ? 'licence unknown' : v.paid ? 'allowed' : 'NOT allowed'}`}${i ? '' : ' (default)'}`).join('\n') : `not installed: ${voices.hint}`}`,
      sfx.length ? `\nSOUND EFFECTS (add_audio with sfx)\n${sfx.map((x) => `${x.id} (${x.name}, ${r2(x.duration)} s)`).join(', ')}` : '',
      luts.length ? `\nCOLOUR LUTS (scene color.lut.name)\n${luts.join(', ')}` : '',
      kits.length ? `\nEXAMPLES SAVED BY THE USER (create_project with example)\n${kits.map((k) => `- ${k.id} "${k.name}" ${k.sections.length} parts, ${clock(k.duration)}, ${k.width}x${k.height}`).join('\n')}` : '',
      active.length ? `\nJOBS\n${active.map((j) => `- ${jobLine(j)}`).join('\n')}` : '',
    ].filter(Boolean).join('\n'), {
      projects: projects.map((p) => ({ id: p.id, name: p.name, duration: r2(p.duration), scenes: p.clips, width: p.width, height: p.height })),
      media: shown.map((m) => ({ id: m.id, name: m.name, kind: m.kind, is_360: m.is360, duration: r2(m.duration), width: m.width, height: m.height, has_audio: m.hasAudio, has_motion: m.hasMotion, status: m.status })),
      not_imported: fresh.map((f) => ({ path: f.path, kind: f.kind, size: f.size })), voices: voices.voices, voice_ready: voices.ready, jobs: active.map(jobData),
    });
  });

  tool('import_media', {
    title: 'Impor media', kind: 'add',
    input: { path: z.string().min(1).describe('absolute path of a file on this computer (.insv, .mp4, .mov, .jpg, .png, .mp3, .wav, ...)'), name: z.string().max(200).optional(), wait_seconds: wait },
    description: 'Add a file from this computer to the media list. The original stays where it is and is never changed or copied. A 360 clip needs roughly its own length to prepare; if it is not ready when this returns, wait with check_jobs using the media id. Importing the same file again returns the same media.',
  }, async (a, extra) => {
    let m = await api.json<Media>('POST', '/api/media/import', { path: a.path });
    if (a.name) m = await api.json<Media>('PATCH', `/api/media/${m.id}`, { name: a.name });
    return mediaResult(await waitMedia(m.id, a.wait_seconds, extra));
  });
  const waitMedia = (id: string, seconds: number, extra: Extra) => waitFor(async () => {
    const m = (await allMedia()).get(id);
    if (!m) throw new ToolError(`Media "${id}" does not exist; see get_overview.`);
    return m;
  }, (m) => m.status !== 'processing', (m) => m.progress, seconds, extra);
  const mediaResult = (m: Media) => {
    if (m.status === 'error') throw new ToolError(`${m.name} could not be prepared: ${m.error}`);
    return say(m.status === 'ready' ? `${m.name} is ready: ${m.id}, ${m.is360 ? '360 video' : m.kind}, ${r2(m.duration)} s. Next: look_at_media.` : `${m.name} (${m.id}) is ${Math.round(m.progress * 100)}% prepared. Call check_jobs {"id":"${m.id}","wait_seconds":45} to keep waiting.`,
      { media_id: m.id, name: m.name, status: m.status, progress: r2(m.progress), duration: r2(m.duration), is_360: m.is360 });
  };

  tool('look_at_media', {
    title: 'Lihat rekaman', kind: 'look',
    input: {
      media_id: mediaId,
      times: z.array(sec).min(1).max(16).optional().describe('exact SOURCE times in seconds; or use from/to/count'),
      from: sec.default(0), to: sec.optional().describe('default: end of the media'),
      count: z.number().int().min(1).max(16).optional().describe('evenly spaced frames; default 6 for 360 (max 8), 12 for normal video. 1-2 gives large, detailed panoramas'),
      stabilization: stab.default('lock').describe('use the same value as the scene, because it decides what yaw means'),
    },
    description: 'See footage as one image with several moments, each labelled with its source time. 360 media is shown as full panoramas with a degree grid: white numbers are yaw (left edge -180, centre 0, right edge +180; both edges are the same direction, behind), blue p-numbers are pitch, yellow lines are yaw 0 and the horizon. Read a subject\'s yaw/pitch off the grid and use them in the camera. A strip at the bottom shows how loud the sound is over time. Works for photos and audio files too.',
  }, async (a) => {
    const m = await getMedia(a.media_id), still = m.kind === 'image', to = Math.min(a.to ?? m.duration, m.duration || Infinity), max = m.is360 ? 8 : 16;
    if (!still && a.from >= to) throw new ToolError(`from (${a.from}) must be before ${r2(to)}; the media is ${r2(m.duration)} s long.`);
    const last = Math.max(0, m.duration - 1.5 / (m.fps || 30)), n = Math.min(max, a.count ?? (m.is360 ? 6 : 12));
    if (a.times && a.times.length > max) throw new ToolError('At most 8 panoramas fit in one readable image. Ask for the rest in a second call.');
    const beyond = a.times?.filter((t) => t > m.duration) ?? [];
    if (!still && beyond.length) throw new ToolError(`Time ${beyond.join(', ')} is past the end; the media is ${r2(m.duration)} s long.`);
    const times = m.kind === 'audio' ? [] : still ? [0] : (a.times ?? Array.from({ length: n }, (_, i) => a.from + ((to - a.from) * (i + 0.5)) / n)).map((t) => r2(Math.min(t, last)));
    let wave: Wave | undefined;
    if (m.hasAudio || m.kind === 'audio') {
      const p = await api.json<{ rate: number; peaks: number[] }>('GET', `/api/media/${m.id}/peaks`).catch(() => null);
      const lo = a.times ? 0 : a.from, hi = a.times ? m.duration : to;
      if (p?.peaks.length) wave = { ...p, from: lo, to: hi, marks: times };
    }
    const aspect = m.is360 ? 2 : (m.width || 16) / (m.height || 9), g = m.is360 && times.length <= 2 ? { cols: 1, w: MAX_SIDE, h: MAX_SIDE / 2 } : plan(times.length || 1, aspect, 1480);
    const tiles = await pool(times, 2, async (t): Promise<Tile> => ({
      image: await api.image(`/api/media/${m.id}/frame`, { t, w: g.w, h: g.h, stab: a.stabilization, projection: m.is360 ? 'equirect' : undefined }),
      label: still ? m.name : `t = ${t.toFixed(2)} s`, ...(m.is360 ? { grid: { type: 'pano' as const } } : {}),
    }));
    if (!tiles.length && !wave) throw new ToolError('This audio file has no level data to show.');
    return show(await sheet(tiles, { ...g, wave }), [
      `${m.name} (${m.id}), ${still ? 'photo' : `${r2(m.duration)} s`}${times.length && !still ? `. Source times shown: ${times.join(', ')} s` : ''}${wave ? '. Bottom strip: sound level over time, yellow marks = the frames' : ''}.`,
      m.is360 ? `Stabilization "${a.stabilization}". Confirm an aim with look_through_camera before building.` : '',
    ].filter(Boolean).join('\n'));
  });

  tool('look_through_camera', {
    title: 'Coba arah kamera', kind: 'look',
    input: {
      media_id: mediaId, t: sec.describe('SOURCE time in seconds'),
      views: z.array(View.extend({ t: sec.optional().describe('source time for this view only') })).min(1).max(6).describe('1-6 candidate views, e.g. [{"yaw":40,"fov":80},{"yaw":55,"fov":60}]'),
      aspect: z.enum(['16:9', '9:16', '1:1', '4:5']).default('16:9').describe('match the project canvas'),
      stabilization: stab.default('lock'), grid: z.boolean().default(true).describe('draw yaw/pitch lines and the centre cross; they never appear in the video'),
    },
    description: '360 media only: see exactly what the virtual camera shows for one or more candidate views, before putting them in a scene. The red cross is the centre; thin lines carry their yaw (white) and pitch (blue p) so you can correct the aim: move yaw/pitch to the values at the subject. fov is across the longest side.',
  }, async (a) => {
    const m = await getMedia(a.media_id);
    if (!m.is360) throw new ToolError(`${m.name} is not 360 footage, so there is no camera to aim. Use look_at_media.`);
    const [aw, ah] = a.aspect.split(':').map(Number) as [number, number], g = plan(a.views.length, aw / ah);
    const tiles = await pool(a.views, 2, async (v, i): Promise<Tile> => {
      const { t: own, ...rest } = v, cam: CameraState = resolveView(rest), t = own ?? a.t;
      return { image: await api.image(`/api/media/${m.id}/frame`, { t, ...cam, stab: a.stabilization, w: g.w, h: g.h }), label: `#${i + 1}  t ${r2(t)}  yaw ${cam.yaw}  pitch ${cam.pitch}  fov ${cam.fov}${cam.lens ? `  lens ${cam.lens}` : ''}${cam.roll ? `  roll ${cam.roll}` : ''}`, ...(a.grid ? { grid: { type: 'view' as const, cam } } : {}) };
    });
    return show(await sheet(tiles, g), `${m.name}, ${a.views.length} view(s), left to right then down, stabilization "${a.stabilization}".`);
  });

  const framesOf = async (p: Project, media: MediaMap, times: number[], maxH = MAX_SIDE) => {
    const layout = layoutClips(p.clips), total = projectDuration(p), g = plan(times.length, p.canvas.width / p.canvas.height, maxH), lines: string[] = [];
    const tiles = await pool(times, 2, async (t, i): Promise<Tile> => {
      const at = clipsAt(layout, t).to, src = at ? Math.max(0, toSourceTime(at, t)) : 0, cam = at && media.get(at.clip.mediaId)?.is360 ? cameraAt(at.clip.camera, src) : null;
      const name = at ? `scene ${at.index + 1}${at.clip.name ? ` ${short(at.clip.name, 22)}` : ''}` : '';
      lines[i] = `#${i + 1} timeline ${clock(t)}${at ? `, ${name} (${at.clip.id}), source ${r2(src)} s` : ''}${cam ? `, camera yaw ${r2(cam.yaw)} pitch ${r2(cam.pitch)} fov ${r2(cam.fov)}` : ''}`;
      return { image: await api.image(`/api/projects/${p.id}/frame`, { t: r2(Math.min(t, Math.max(0, total - 0.04))), w: g.w }), label: `#${i + 1}  ${clock(t)}  ${name}` };
    });
    return { jpeg: await sheet(tiles, g), text: lines.join('\n') };
  };
  /** Waktu contoh di dalam scene, di luar transisi masuk dan transisi scene berikutnya. */
  const spots = (s: PlacedClip, p: Project, n: number) => {
    const from = s.start + s.transition, to = s.end - (layoutClips(p.clips)[s.index + 1]?.transition ?? 0);
    return (n === 1 ? [0.5] : n === 2 ? [0.15, 0.85] : [0.04, 0.5, 0.96]).map((k) => r2(from + Math.max(0, to - from) * k));
  };

  tool('check_frames', {
    title: 'Periksa hasil edit', kind: 'look',
    input: {
      project_id: projectId, times: z.array(sec).min(1).max(12).optional().describe('TIMELINE times; default: automatic, spread over the scenes'),
      scene_ids: z.array(sceneId).min(1).max(12).optional().describe('only these scenes'),
      per_scene: z.number().int().min(1).max(3).optional().describe('1 = middle, 2 = early and late, 3 = start, middle, end (shows the camera move)'),
    },
    description: 'See finished frames of the project exactly as they will be exported: footage, camera, texts, background. Use it after building or changing something, look critically (subject in frame? text readable? horizon level?) and fix what is off.',
  }, async (a) => {
    const { project: p, media } = await load(a.project_id), total = projectDuration(p);
    if (!total) throw new ToolError('The project is empty; use build_scenario first.');
    let times = a.times, rest = '';
    if (times?.some((t) => t > total)) throw new ToolError(`The video is only ${clock(total)} long (${r2(total)} s). times are timeline seconds.`);
    if (!times) {
      const scenes = a.scene_ids ? a.scene_ids.map((s) => findScene(p, s)) : layoutClips(p.clips), n = a.per_scene ?? (scenes.length <= 4 ? 3 : scenes.length <= 6 ? 2 : 1);
      times = scenes.length ? scenes.flatMap((s) => spots(s, p, n)) : [total / 2];
      if (times.length > 12) { rest = `\nOnly the first 12 of ${times.length} frames are shown; use scene_ids for the others.`; times = times.slice(0, 12); }
    }
    const f = await framesOf(p, media, times), w = diagnose(p, media);
    return show(f.jpeg, `${f.text}${rest}${w.length ? `\n\nCHECK THESE\n${w.map((x) => `! ${x}`).join('\n')}` : ''}`);
  });

  tool('get_project', {
    title: 'Baca proyek', kind: 'look', input: { project_id: projectId },
    description: 'Read a project: scenes with timeline and source times, camera keyframes, texts, images, small videos, captions, chapters, audio, plus automatic warnings about likely mistakes. Call it before editing a project you did not just build, because the user may have changed it by hand.',
  }, async (a) => { const { project, media, canUndo, canRedo } = await load(a.project_id), d = describe(project, media, { canUndo, canRedo, captions: true }); return say(d.text, d.data); });

  tool('recordings', {
    title: 'Rekaman dari aplikasi', kind: 'add',
    input: {
      action: z.enum(['list', 'add', 'save_script']).default('list').describe('list = recordings made in the app; add = put one at the end of a project; save_script = store a text for the teleprompter'),
      recording_id: z.string().optional().describe('add: rec_... from the list'), project_id: projectId.optional().describe('add: leave out to make a new project'),
      name: z.string().min(1).max(120).optional().describe('save_script: title of the script'), text: z.string().max(200_000).optional().describe('save_script: what the user will read aloud, plain text'),
    },
    description: 'Screen, webcam and voice recordings the user made in the app. You cannot start a recording: only the user can, with "Rekam" on the home page or in the Media panel, because the browser asks them for permission. When a recording is added, the screen becomes a scene, the webcam a small video in the corner and the computer sound its own audio item. All three stay in sync when the scene is cut.',
  }, async (a) => {
    if (a.action === 'save_script') {
      if (!a.text?.trim()) throw new ToolError('save_script needs text.');
      const s = await api.json<{ id: string; name: string }>('POST', '/api/naskah', { name: a.name ?? 'Naskah', text: a.text });
      return say(`Script "${s.name}" saved. The user finds it under Rekam, with Teleprompter switched on.`, { id: s.id });
    }
    if (a.action === 'add') {
      if (!a.recording_id) throw new ToolError('add needs recording_id. Call recordings {"action":"list"} first.');
      const r = await api.json<{ projectId: string; clipId: string | null; start: number }>('POST', `/api/rekam/${encodeURIComponent(a.recording_id)}/pasang`, { projectId: a.project_id ?? null }), { project, media, canUndo, canRedo } = await load(r.projectId), d = describe(project, media, { canUndo, canRedo });
      return say(`Recording placed at ${r2(r.start)} s.\n${d.text}`, d.data);
    }
    const { recordings } = await api.json<{ recordings: Recording[] }>('GET', '/api/rekam'), state = { merekam: 'being recorded now', terputus: 'interrupted: the user can recover it on the Rekam page', menyiapkan: 'being prepared', siap: 'ready', gagal: 'could not be prepared' };
    return say(recordings.length ? recordings.map((r) => `- ${r.id} "${r.name}" ${clock(r.seconds)}, ${state[r.status]}${Object.entries(r.media).map(([k, m]) => `, ${{ layar: 'screen', kamera: 'webcam', mik: 'microphone', sistem: 'computer sound' }[k]} ${m}`).join('')}${r.marks.length ? `, marked at ${r.marks.map((m) => r2(m.t)).join(', ')} s` : ''}${r.clicks.length ? `, ${r.clicks.length} mouse clicks noted` : ''}`).join('\n') : 'No recordings yet. The user can make one with "Rekam" on the home page.',
      { recordings: recordings.map((r) => ({ id: r.id, name: r.name, status: r.status, seconds: r2(r.seconds), created: r.createdAt, media: r.media, marks: r.marks.map((m) => m.t) })) });
  });

  // ------------------------------------------------ MENGEDIT ------------------------------------------------

  tool('create_project', {
    title: 'Buat proyek', kind: 'add',
    input: { name: z.string().min(1).max(200), preset: z.enum(presets).optional().describe('landscape-1080 YouTube (default), landscape-4k, portrait-1080 Reels/TikTok/Shorts, square-1080, portrait-45 Instagram feed'), copy_of: projectId.optional().describe('duplicate this project instead, e.g. to try another version safely'),
      example: z.string().optional().describe(`start from a ready-made skeleton whose parts wait for footage: ${CONTOH.map((t) => `${t.id} (${t.fields.map((f) => f.id).join(', ')})`).join('; ')}. The names in brackets go into fields. The id of an example the user saved (kit_...) also works`),
      fields: z.record(z.string().max(40), z.string().max(120)).optional().describe('example only: texts filled into its titles, e.g. {"nama":"Desa Wisata Sukamaju"}. A missing one shows a sample text'),
      output: z.enum(['flat', '360']).optional().describe('example only: 360 = viewers look around by themselves') },
    description: 'Make a new empty project, a copy of an existing one, or one from an example. Fill an empty one with build_scenario; fill the parts of an example with update_scene media_id (get_project shows what each part is waiting for). Canvas size, fps and background can be changed later with update_project.',
  }, async (a) => {
    let v: ProjectView;
    if (a.copy_of) {
      v = await api.json<ProjectView>('POST', `/api/projects/${encodeURIComponent(a.copy_of)}/duplicate`);
      const size = a.preset && CANVAS_PRESETS[a.preset];
      v = await api.json<ProjectView>('POST', `/api/projects/${v.project.id}/ops`, { origin: ORIGIN, ops: [{ op: 'project.update', name: a.name, ...(size ? { canvas: { width: size.width, height: size.height } } : {}) }] });
    } else if (a.example) v = await api.json<ProjectView>('POST', `/api/examples/${encodeURIComponent(a.example)}/start`, { name: a.name, goal: a.output === '360' ? '360' : a.preset, values: a.fields ?? {} });
    else v = await api.json<ProjectView>('POST', '/api/projects', { name: a.name, preset: a.preset });
    const d = describe(v.project, await allMedia());
    return say(d.text, d.data);
  });

  tool('build_scenario', {
    title: 'Susun skenario', kind: 'change',
    input: {
      project_id: projectId,
      scenes: z.array(Scene).min(1).max(60).describe('in playing order'),
      mode: z.enum(['append', 'replace']).default('append').describe('append = add after existing scenes; replace = first clear all scenes, texts, images, captions, chapters, voice overs and effects of the project (music stays unless `music` is given). Undoable.'),
      voice: voiceInput, voice_speed: speedInput,
      fit_scene_to_narration: FitScene.default('extend').describe('extend = lengthen a scene that is shorter than its narration, match = also trim a longer one to fit, off = keep in/out as given'),
      captions: z.boolean().default(false).describe('also show the narration as captions, with estimated times; set_captions {"action":"auto"} afterwards times them exactly'),
      music: z.strictObject({ media_id: mediaId, volume: z.number().min(0).max(3).default(0.35), in: sec.default(0).describe('start this many seconds into the song'), fadeIn: z.number().min(0).max(30).default(1), fadeOut: z.number().min(0).max(30).default(2) }).optional().describe('background music under the whole video, looped if needed'),
    },
    description: 'The main editing tool: turn a scenario into a timeline in one call. Each scene takes a piece of footage (in/out = source seconds), optional camera (360), narration, texts, transition and look. Narration is spoken by the offline voice and starts at the scene; the scene is lengthened when needed. Scenes play back to back. Everything is one undo step. Then look at the result with check_frames.',
  }, async (a, extra) => {
    const { project: p, media } = await load(a.project_id);
    // 1. Periksa semuanya dulu, supaya tidak ada suara yang dibuat sia-sia.
    const base = a.mode === 'append' ? p.clips : [], scenes: SceneInput[] = a.scenes;
    const drafts = await Promise.all(scenes.map(async (s, i) => {
      const label = `Scene ${i + 1}${s.name ? ` "${s.name}"` : ''}: `;
      try {
        const m = await getMedia(s.media_id, media);
        if (m.kind === 'audio') throw new ToolError(`${m.name} is an audio file. Use it as \`music\` or with add_audio.`);
        const out = s.out ?? (m.kind === 'image' ? s.in + 5 : m.duration);
        if (m.kind !== 'image' && s.in >= m.duration) throw new ToolError(`in (${s.in}) is past the end of the media (${r2(m.duration)} s).`);
        if (out <= s.in) throw new ToolError(`out (${out}) must be greater than in (${s.in}).`);
        if (s.camera && !m.is360) throw new ToolError(`${m.name} is not 360 footage; leave out camera and use zoom.`);
        if (s.zoom && m.is360) throw new ToolError(`${m.name} is 360 footage; use camera (fov) instead of zoom.`);
        cameraKeys(s.camera, s.in, out, { speed: s.speed ?? 1, speedCurve: s.speedCurve ?? [] });
        s.texts.forEach((t) => makeText(t, 0, 1, p.canvas));
        return { m, s, in: s.in, out: m.kind === 'image' ? out : Math.min(out, m.duration), voice: null as Media | null, id: newId('clip') };
      } catch (e) { throw new ToolError(label + (e as Error).message); }
    }));
    if (a.music && (await getMedia(a.music.media_id, media)).kind !== 'audio') throw new ToolError('music.media_id must be an audio file.');
    // 2. Narasi
    const notes: string[] = [], speakers = drafts.filter((d) => d.s.narration?.trim()), english = speakers.length ? await needVoice(a.voice) : () => false;
    for (const [i, d] of speakers.entries()) {
      await progress(extra, i, speakers.length, `voice over ${i + 1}/${speakers.length}`);
      d.voice = await speak(d.s.narration!, a.voice, a.voice_speed);
      media.set(d.voice.id, d.voice);
    }
    drafts.forEach((d, i) => {
      if (!d.voice) return;
      const trans = (s?: SceneInput) => (s?.transition && s.transition.type !== 'none' ? s.transition.duration : 0);
      const f = fitClip({ in: d.in, out: d.out, speed: d.s.speed ?? 1, speedCurve: d.s.speedCurve }, d.m.kind === 'image' ? null : d.m.duration, d.voice.duration, i || base.length ? trans(d.s) : 0, trans(scenes[i + 1]), a.fit_scene_to_narration);
      if (f.note) notes.push(`Scene ${i + 1}: ${f.note}`);
      d.in = f.in; d.out = f.out;
    });
    // 3. Klip, lalu semua yang menempel padanya
    const clips = await pool(drafts, 2, async (d) => {
      const { media_id: _m, camera, zoom, narration: _n, texts: _t, out: _o, in: _i, transition, filter, grade, color, sound_preset, ...look } = d.s, sound = withPreset(sound_preset), pace = { speed: look.speed ?? 1, speedCurve: look.speedCurve ?? [] }, keys = d.m.is360 ? cameraKeys(camera, d.in, d.out, pace) : zoom ? zoomKeys(zoom, d.in, d.out, pace) : [], mid = (d.in + d.out) / 2;
      return Clip.parse({ id: d.id, mediaId: d.m.id, in: d.in, out: d.out, ...defined(look), ...(sound ? { audioFx: sound.audioFx, audioEnhance: look.audioEnhance ?? sound.enhance } : {}), ...(await gradeFor({ filter, grade, color }, d.m, mid, cameraAt(keys, mid))), transition: transition ?? {}, camera: keys });
    });
    const ops: OpInput[] = [];
    if (a.mode === 'replace') ops.push(...p.clips.map((c) => ({ op: 'clip.remove' as const, id: c.id })), ...p.overlays.map((o) => ({ op: 'overlay.remove' as const, id: o.id })), ...p.captions.items.map((c) => ({ op: 'caption.remove' as const, id: c.id })), ...p.markers.filter((m) => m.kind !== 'beat').map((m) => ({ op: 'marker.remove' as const, id: m.id })), ...p.audio.filter((x) => a.music || x.kind !== 'music').map((x) => ({ op: 'audio.remove' as const, id: x.id })));
    ops.push(...clips.map((clip) => ({ op: 'clip.add' as const, clip })));
    const layout = layoutClips([...base, ...clips]);
    drafts.forEach((d) => {
      const at = layout.find((x) => x.clip.id === d.id)!;
      for (const t of d.s.texts) {
        const { offset, duration, ...look } = t, start = r2(at.start + offset);
        ops.push({ op: 'overlay.add', overlay: makeText(look, start, duration ?? Math.max(0.5, r2(at.end - start)), p.canvas) });
      }
      if (d.voice) {
        const item = { id: newId('aud'), kind: 'voice' as const, mediaId: d.voice.id, name: d.s.name || short(d.s.narration!, 40), start: r2(at.start + at.transition + LEAD), duration: d.voice.duration };
        ops.push({ op: 'audio.add', item });
        if (a.captions) ops.push(...captionOps(d.s.narration!, item, p, english(d.s.narration!)));
      }
    });
    if (a.music) { const { media_id, ...m } = a.music; ops.push({ op: 'audio.add', item: { id: newId('aud'), kind: 'music', mediaId: media_id, name: media.get(media_id)!.name, start: 0, duration: Math.max(0.1, r2(layout.at(-1)!.end)), loop: true, ...m } }); }
    return (await commit(p, media, ops, { note: [`Built ${clips.length} scene(s)${speakers.length ? ` with ${speakers.length} voice over(s)` : ''}. Now look at them with check_frames.`, ...notes].join('\n'), ripple: true })).result;
  });

  tool('update_scene', {
    title: 'Ubah scene', kind: 'change',
    input: { project_id: projectId, scene_id: sceneId, media_id: mediaId.optional().describe('put this footage into the scene instead; length, transition, colours and texts stay. Fills the empty parts of an example. Use alone or with in/out'), name: z.string().max(200).optional(), note: z.string().max(2000).optional(), in: sec.optional().describe('new source start'), out: sec.optional().describe('new source end'), transition: TransitionIn.optional(), zoom: ZoomSpec.optional(), speedPreset: z.enum(Object.keys(SPEED_PRESETS) as [SpeedPresetId, ...SpeedPresetId[]]).optional().describe('ready-made speed ramp over the whole scene: hero = rush, slow at the key moment, rush; bullet = sudden very slow middle; montage = fast and slow in turns; jump, flashIn, flashOut, slowMid, slowEnd. Instead of speed or speedCurve'), ...sceneLook, footage: z.enum(['normal', ...Object.keys(LOGS)] as [string, ...string[]]).optional().describe('how the camera recorded it: flat, pale log footage needs its profile so the colours become normal. Applies to EVERY scene from the same file; usually detected at import'), ripple },
    description: 'Change one scene: its footage, trim (in/out in source seconds), name, speed or speed ramp, sound (volume, volume points, cleanup, presets, J/L cut), colour, effects, transition, framing, and the zoom of normal video and photos. Only the fields you give change. For the camera direction of 360 footage use set_camera; for order, splitting or removing use arrange_scene.',
  }, async (a) => {
    if (a.media_id) {
      const { project: p, media } = await load(a.project_id), s = findScene(p, a.scene_id), m = await getMedia(a.media_id, media), extra = Object.entries(a).filter(([k, v]) => v !== undefined && !['project_id', 'scene_id', 'media_id', 'in', 'out', 'ripple'].includes(k)).map(([k]) => k);
      if (extra.length) throw new ToolError(`Change the footage first, then call update_scene again for ${extra.join(', ')}.`);
      if (a.out !== undefined && a.out <= (a.in ?? 0)) throw new ToolError('out must be later than in.');
      const pace = (s.clip.out - s.clip.in) / clipDuration(s.clip), seconds = a.out === undefined ? undefined : (a.out - (a.in ?? 0)) / pace;
      return (await commit(p, media, [{ op: 'clip.replace', id: s.clip.id, mediaId: m.id, ...(a.in !== undefined || a.out !== undefined ? { in: a.in ?? 0 } : {}), ...(seconds ? { seconds } : {}), ripple: a.ripple }], { note: `Scene ${s.index + 1} now shows ${m.name}.${m.is360 ? ' Aim it with set_camera.' : ''}` })).result;
    }
    const { project: p, media } = await load(a.project_id), s = findScene(p, a.scene_id), { project_id: _p, scene_id: _s, media_id: _m, ripple: rip, filter, grade, color, zoom, speedPreset, footage, sound_preset, ...patch } = a, sound = withPreset(sound_preset, s.clip.audioFx.pan), m = await getMedia(s.clip.mediaId, media), mid = clamp((s.clip.in + s.clip.out) / 2, a.in ?? 0, a.out ?? Infinity);
    if (m.is360 && (a.steady || a.optics)) throw new ToolError(`Scene ${s.index + 1} is 360 footage: use stabilization (lock, follow) instead of steady, and set_camera (lens) instead of optics.`);
    if (speedPreset) { if (m.kind === 'image') throw new ToolError('A photo has no speed.'); if (a.speed !== undefined || a.speedCurve) throw new ToolError('Give speedPreset, speed or speedCurve, not several of them.'); a.speedCurve = patch.speedCurve = speedKeys({ in: a.in ?? s.clip.in, out: Math.min(a.out ?? s.clip.out, m.duration || Infinity) }, SPEED_PRESETS[speedPreset].points); }
    const change = { ...defined(patch), ...(sound ? { audioFx: sound.audioFx, audioEnhance: a.audioEnhance ?? sound.enhance } : {}), ...(a.speed !== undefined && !a.speedCurve ? { speedCurve: [] } : {}), ...(await gradeFor({ filter, grade, color }, m, mid, cameraAt(s.clip.camera, mid))) };
    if (zoom && m.is360) throw new ToolError(`Scene ${s.index + 1} is 360 footage; use set_camera (fov) instead of zoom.`);
    if (footage && (footage === 'normal' ? undefined : footage) !== m.log) await api.json('PATCH', `/api/media/${m.id}`, { log: footage === 'normal' ? null : footage });
    if (footage && !Object.keys(change).length && !zoom) return say(`Every scene from ${m.name} is now read as ${footage === 'normal' ? 'normal footage' : LOGS[footage as LogKind]}. Check the colours with check_frames.`);
    if (!Object.keys(change).length && !zoom) throw new ToolError('Nothing to change: give at least one field, e.g. out, volume or filter.');
    const from = a.in ?? s.clip.in, to = m.kind === 'image' ? a.out ?? s.clip.out : Math.min(a.out ?? s.clip.out, m.duration || Infinity), camera = zoom ? zoomKeys(zoom, from, to, { speed: a.speed ?? s.clip.speed, speedCurve: a.speedCurve ?? (a.speed === undefined ? s.clip.speedCurve : []) }) : stretchCamera(s.clip, from, to);
    return (await commit(p, media, [{ op: 'clip.update', id: s.clip.id, patch: { ...change, ...(camera ? { camera } : {}) } }], { note: `Scene ${s.index + 1} updated.${camera && !zoom ? ' Its camera move was stretched to the new length.' : ''}`, ripple: rip })).result;
  });

  tool('retime_scene', {
    title: 'Putar mundur atau haluskan gerak lambat', kind: 'change',
    input: { project_id: projectId, scene_id: sceneId, play: z.enum(['reverse', 'smooth', 'original']).describe('reverse = play the scene backwards; smooth = calculate in-between pictures so slow motion does not stutter (set speed or speedCurve below 1 with update_scene first); original = back to the untouched footage'), sound: z.boolean().default(false).describe('reverse: keep the original sound, also backwards'), wait_seconds: wait.default(45), job_id: z.string().optional().describe('only when an earlier call ran out of time: the job it returned') },
    description: 'Play a scene backwards, or make its slow motion smooth. The editor renders a new file of just this part and the scene moves to it with its trim, camera, speed and censors intact; the original file stays and play "original" returns to it. Extending the scene afterwards may need the same call again. Smooth is for normal video, not 360.',
  }, async (a, extra) => {
    const { project: p, media } = await load(a.project_id), s = findScene(p, a.scene_id), c = s.clip, m = await getMedia(c.mediaId, media), kind = m.derived?.kind;
    if (m.kind === 'image') throw new ToolError('A photo does not move, so its time cannot be changed.');
    if (a.play === 'original') {
      if (!m.derived) throw new ToolError(`Scene ${s.index + 1} already uses the original footage.`);
      return (await commit(p, media, [{ op: 'clip.source', id: c.id, mediaId: (await getMedia(m.derived.from, media)).id }], { note: `Scene ${s.index + 1} uses the original footage again.` })).result;
    }
    if (kind) throw new ToolError(`Scene ${s.index + 1} already plays ${kind === 'reverse' ? 'backwards' : 'with smooth slow motion'}. Call with play "original" first.`);
    const factor = slowFactor(c, m.fps, p.canvas.fps);
    if (a.play === 'smooth' && m.is360) throw new ToolError('Smooth slow motion is not available for 360 footage.');
    if (a.play === 'smooth' && factor < 2) throw new ToolError(`Scene ${s.index + 1} already has enough pictures for its speed. Slow it down first with update_scene, e.g. {"speed":0.5}.`);
    const job = a.job_id ? await findJob(a.job_id) : await api.json<Job>('POST', `/api/media/${m.id}/derive`, { kind: a.play, ...(a.play === 'smooth' ? { ...heardRange(p.clips, c.id, (x) => media.get(x)), factor } : { start: c.in, end: c.out, sound: a.sound }) });
    const r = await analysis<{ mediaId: string }>(job, a.wait_seconds, extra);
    if (!r) return later(job, 'retime_scene');
    const fresh = await allMedia(), made = await getMedia(r.mediaId, fresh);
    return (await commit(p, fresh, [{ op: 'clip.source', id: c.id, mediaId: made.id }], { note: a.play === 'reverse' ? `Scene ${s.index + 1} now plays backwards. Its in/out are SOURCE times of the new file ${made.id}.` : `The slow motion of scene ${s.index + 1} now has ${factor} pictures for every original one. Its in/out are SOURCE times of the new file ${made.id}.` })).result;
  });

  tool('arrange_scene', {
    title: 'Potong/urutkan scene', kind: 'change',
    input: {
      project_id: projectId, scene_id: sceneId, action: z.enum(['split', 'move', 'duplicate', 'remove']),
      at: sec.optional().describe('split: TIMELINE time of the cut, inside the scene'), position: z.number().int().min(1).optional().describe('move: new place in the order, 1 = first'),
      keep_attached: z.boolean().default(false).describe('remove: keep texts/voice overs of the removed scene instead of removing them with it'), ripple,
    },
    description: 'Change the order or number of scenes. split cuts one scene in two at a timeline time without changing the picture. move puts it at another position. duplicate copies the footage and camera (not its texts or voice). remove takes it out of the timeline; the file on disk is untouched.',
  }, async (a) => {
    const { project: p, media } = await load(a.project_id), s = findScene(p, a.scene_id), id = s.clip.id;
    let op: OpInput, note: string;
    if (a.action === 'split') {
      if (a.at === undefined) throw new ToolError(`split needs \`at\`: a timeline time between ${r2(s.start)} and ${r2(s.end)}.`);
      op = { op: 'clip.split', id, at: a.at, newId: newId('clip') }; note = `Scene ${s.index + 1} split at ${clock(a.at)}; the second half is ${op.newId}.`;
    } else if (a.action === 'move') {
      if (a.position === undefined) throw new ToolError(`move needs \`position\` (1 to ${p.clips.length}).`);
      op = { op: 'clip.move', id, index: a.position - 1 }; note = `Scene moved from position ${s.index + 1} to ${Math.min(a.position, p.clips.length)}.`;
    } else if (a.action === 'duplicate') { op = { op: 'clip.duplicate', id, newId: newId('clip') }; note = `Scene ${s.index + 1} duplicated as ${op.newId}.`; }
    else { op = { op: 'clip.remove', id }; note = `Scene ${s.index + 1} removed from the timeline (undo_redo brings it back).`; }
    return (await commit(p, media, [op], { note, ripple: a.ripple, drop: a.action === 'remove' && !a.keep_attached })).result;
  });

  tool('set_camera', {
    title: 'Atur kamera 360', kind: 'change',
    input: {
      project_id: projectId, scene_id: sceneId, camera: CameraSpec,
      merge: z.boolean().default(false).describe('with move "keyframes": keep existing keyframes and only add/overwrite at these times'),
      preview: z.boolean().default(true).describe('return three frames of the scene so you can judge the new move'),
    },
    description: 'Aim or animate the virtual camera of a 360 scene. Replaces the scene\'s camera unless merge is true. Examples: {"move":"static","look":{"yaw":55,"pitch":-5,"fov":75}} · {"move":"pan","look":{"yaw":-30},"to":{"yaw":40}} · {"move":"push_in","look":{"yaw":55,"fov":55}} · {"move":"drift","look":{"yaw":55}} · {"move":"keyframes","keyframes":[{"t":4,"yaw":20},{"t":6.5,"yaw":48}]} with t in SOURCE seconds. To keep a moving person or object in the middle, follow_object is easier and more exact.',
  }, async (a) => {
    const { project: p, media } = await load(a.project_id), s = findScene(p, a.scene_id), c = s.clip, m = media.get(c.mediaId);
    if (m && !m.is360) throw new ToolError(`Scene ${s.index + 1} uses ${m.name}, which is not 360 footage. Use update_scene with zoom to move or enlarge normal video and photos.`);
    const keys = cameraKeys(a.camera, c.in, c.out, c), outside = keys.filter((k) => k.t < c.in - 0.05 || k.t > c.out + 0.05);
    const ops: OpInput[] = a.merge ? keys.map((key) => ({ op: 'camera.set', id: c.id, key })) : [{ op: 'clip.update', id: c.id, patch: { camera: keys } }];
    const { project, result } = await commit(p, media, ops, { note: `Camera of scene ${s.index + 1} set.${outside.length ? ` Note: ${outside.length} keyframe(s) lie outside the scene's source range ${r2(c.in)}-${r2(c.out)}.` : ''}` });
    if (!a.preview) return result;
    const at = findScene(project, c.id), f = await framesOf(project, media, spots(at, project, 3), 900), now = at.clip.camera.map((k) => `t${r2(k.t)} yaw ${r2(k.yaw)} pitch ${r2(k.pitch)} fov ${r2(k.fov)}`).join(' -> ');
    return show(f.jpeg, `Camera of scene ${s.index + 1} (${c.id}) set: ${now}.${outside.length ? ` Note: ${outside.length} keyframe(s) lie outside the scene's source range ${r2(c.in)}-${r2(c.out)}.` : ''}\n${f.text}`);
  });

  /** Template judul: teksnya diisi berurutan; nomor dan angka berjalan dibiarkan. */
  const addDesign = async (p: Project, media: Awaited<ReturnType<typeof load>>['media'], id: string, texts: string[], at: ReturnType<typeof placeAt>, seconds: number | undefined, color?: string) => {
    const { mine } = await api.json<{ mine: Template[] }>('GET', '/api/templates'), all = [...builtinTemplates(), ...mine], t = all.find((x) => x.id === id);
    if (!t) throw new ToolError(`There is no design "${id}". Designs: ${all.map((x) => x.id).join(', ')}`);
    let items = placeTemplate(t, p.canvas, at.start, seconds ?? (at.scene ? clamp(r2(at.scene.end - at.start), 1, t.duration) : t.duration));
    const words = items.filter((o) => o.type === 'text' && !o.count && /\p{L}/u.test(o.text));
    if (texts.length > words.length) throw new ToolError(`Design "${id}" has ${words.length} text${words.length === 1 ? '' : 's'}: ${words.map((o) => (o.type === 'text' ? `"${short(o.text, 40)}"` : '')).join(', ')}`);
    items = items.map((o) => { const i = words.indexOf(o); return o.type === 'text' && texts[i] !== undefined ? { ...o, text: texts[i] } : o; });
    const main = palette(items)[0];
    if (color && main) items = items.map((o) => recolor(o, main, color));
    const kept = words.slice(texts.length).map((o) => (o.type === 'text' ? `"${short(o.text, 40)}" (${o.id})` : ''));
    return (await commit(p, media, items.map((overlay) => ({ op: 'overlay.add', overlay }) as OpInput), { note: `Design ${id} added as group ${items[0]!.group}.${kept.length ? ` Still the sample text: ${kept.join(', ')}; change it with update_item.` : ''}` })).result;
  };
  tool('add_text', {
    title: 'Tambah teks', kind: 'add',
    input: { project_id: projectId, text: textBody, ...place, duration: z.number().min(0.1).max(36000).optional().describe('seconds; default: until the scene ends, or 4 s with `start`'), ...textLook, pin: pinTo,
      design: z.string().max(64).optional().describe('id of a ready-made animated design (list in the guide, or one the user saved): title card, name tag, location, steps, counter, price... `text` fills its first text and more_texts the next ones; color replaces its main colour; the other look fields and pin are ignored'),
      more_texts: z.array(textBody).max(20).optional().describe('with design: the 2nd, 3rd... text') },
    description: 'Put text on the video: title, subtitle, caption or lower third. With design it becomes a finished animated title made of several parts that move as one group. Place it in a scene (scene_id + offset) or at a timeline time. With pin it becomes a label standing in the 360 world. For spoken words use set_captions. Texts already described in build_scenario do not need this.',
  }, async (a) => {
    const { project: p, media } = await load(a.project_id), { project_id: _p, scene_id, offset, start: abs, duration, pin: to, design, more_texts: more, ...look } = a, at = placeAt(p, { scene_id, offset, start: abs });
    if (design) return addDesign(p, media, design, [a.text, ...(more ?? [])], at, duration, a.color);
    const overlay = { ...makeText({ ...look, ...(to ? { x: a.x ?? 0.5, y: a.y ?? 0.5 } : {}) }, at.start, duration ?? (at.scene ? Math.max(0.5, r2(at.scene.end - at.start)) : 4), p.canvas), ...pinned(at, to, media) };
    return (await commit(p, media, [{ op: 'overlay.add', overlay }], { note: `Text added: ${overlay.id}.` })).result;
  });

  tool('add_image', {
    title: 'Tempel gambar', kind: 'add',
    input: {
      project_id: projectId, media_id: mediaId.optional().describe('the picture; leave out when you give qr or route'),
      qr: z.strictObject({ kind: z.enum(Object.keys(QR_KINDS) as [QrKind, ...QrKind[]]).describe('link, wa = WhatsApp chat, wifi, lokasi = map, telepon = phone call, teks = plain text'), main: z.string().min(1).max(600).describe('the link, phone number (0812... is fine), wifi name, "lat, lng" or place name, or the text'), extra: z.string().max(300).default('').describe('wa: message already typed for the sender; wifi: password') }).optional().describe('make a QR code instead of using a picture. Width counts from the short side of the video and is enlarged when viewers could not scan it. Show it 5 seconds or longer and also put the link in the video description: people watching on a phone cannot scan their own screen'),
      route: z.strictObject({
        path: z.string().optional().describe('GPX or KML file on this computer'), route_id: z.string().optional().describe('a route already in the project, from get_project'), media_id: z.string().optional().describe('360 recording that stored GPS itself'),
        show: z.array(z.enum(Object.keys(ROUTE_PARTS) as [RoutePart, ...RoutePart[]])).min(1).default(['map', 'kecepatan', 'jarak']).describe('map, profile = elevation profile, kecepatan = speed, tinggi = elevation, jarak = distance so far, naik = metres climbed, jam = time of day, tempat = last place passed'),
        by: z.enum(['clock', 'even']).default('clock').describe('clock = position at the moment each scene was filmed; even = the whole route during `duration`, good for an intro'),
        offset: z.number().min(-1e8).max(1e8).optional().describe('seconds added to the camera clock to match the GPS clock; leave out to match automatically'),
        places: z.array(z.strictObject({ name: z.string().min(1).max(60), km: z.number().min(0) })).max(60).optional().describe('place names along the route; replaces the ones from the file'),
      }).optional().describe('instead of media_id: a travel map drawn from a GPS track, with live numbers. No internet map is used. x, y, width and the other look fields do not apply; adjust the parts with update_item'),
      ...place, duration: z.number().min(0.1).max(36000).optional().describe('default: until the scene ends; with `start`: until the video ends'),
      x: z.number().min(-0.5).max(1.5).default(0.5).describe('centre, fraction of width'), y: z.number().min(-0.5).max(1.5).default(0.5), width: z.number().min(0.02).max(2).default(0.3).describe('fraction of canvas width'),
      opacity: z.number().min(0).max(1).default(1), radius: z.number().min(0).max(0.5).default(0), rotation: z.number().min(-360).max(360).default(0), animIn: z.enum(OVERLAY_ANIMS).default('fade'), animOut: z.enum(OVERLAY_ANIMS).default('fade'), pin: pinTo, ...motionInput,
      speed: z.number().min(0.1).max(8).default(1).describe('moving images only (GIF, animated WebP, APNG)'), repeat: z.boolean().default(true).describe('moving images only: false = play once and stay on the last picture'),
    },
    description: 'Lay a photo, logo, watermark, QR code, GPS route map or moving image (GIF, animated WebP, APNG) over the video. Ready-made stickers (new, price, opening hours, parking, wifi, ...) are designs of add_text: stiker-*. To show a photo full screen as its own scene, use it as a scene in build_scenario instead.',
  }, async (a) => {
    if ([a.media_id, a.qr, a.route].filter(Boolean).length !== 1) throw new ToolError('Give one of media_id, qr or route.');
    if (a.route) {
      const q = a.route, from = [q.path, q.route_id, q.media_id].filter(Boolean).length, to = `/api/projects/${encodeURIComponent(a.project_id)}/route`;
      if (from !== 1) throw new ToolError('route needs one of path, route_id or media_id.');
      const id = q.route_id ?? (await api.json<{ id: string }>('POST', q.path ? to : `${to}/from/${encodeURIComponent(q.media_id!)}`, { path: q.path })).id;
      const { project: p, media } = await load(a.project_id), r = p.routes.find((x) => x.id === id);
      if (!r) throw new ToolError(`Route ${id} is not in this project. get_project lists them.`);
      const at = a.scene_id !== undefined || a.start !== undefined ? placeAt(p, a) : { start: 0, scene: null }, end = at.scene?.end ?? projectDuration(p), duration = a.duration ?? (q.by === 'even' ? Math.min(8, Math.max(1, r2(end - at.start))) : Math.max(1, r2(end - at.start)));
      const look = r.points[0]![3] === null ? ['profile', 'tinggi', 'naik'] : [], none = [...look, ...(r.start === null ? ['kecepatan', 'jam'] : [])], show = q.show.filter((x) => !none.includes(x)), overlays = routeOverlays(p.canvas, { id, by: q.by }, show, { start: at.start, duration, group: newId('grp') }).map((o) => ({ ...o, id: newId('ovl') }));
      if (!overlays.length) throw new ToolError(`This track has no data for ${q.show.join(', ')}.`);
      const patch = { ...(q.offset !== undefined && { offset: q.offset }), ...(q.places && { places: q.places }) }, now = { ...r, ...patch }, cover = coverOf(now, spansOf(p.clips, (m) => media.get(m)));
      const clock = q.by === 'even' ? '' : cover === null ? ' There is no clock to match (the track or the footage has no time), so the dot moves evenly.' : ` ${Math.round(cover * 100)}% of the footage falls inside the track, clock offset ${now.offset} s.${cover < 0.9 ? ' Check the offset with check_frames and correct it with route.update.' : ''}`;
      return (await commit(p, media, [...(Object.keys(patch).length ? [{ op: 'route.update' as const, id, patch }] : []), ...overlays.map((overlay) => ({ op: 'overlay.add' as const, overlay }))], { note: `Route ${id} "${r.name}", ${r2(routeKm(r))} km: added ${show.join(', ')} (${overlays.map((o) => o.id).join(', ')}).${none.length && show.length < q.show.length ? ` Left out, not recorded in this track: ${q.show.filter((x) => none.includes(x)).join(', ')}.` : ''}${clock}` })).result;
    }
    if (a.qr) {
      const { project: p, media } = await load(a.project_id), at = placeAt(p, a), code = qrText(a.qr), id = newId('ovl');
      if (!code) throw new ToolError('That number is too short for a QR code.');
      const width = Math.max(a.width, Math.ceil((QR_MIN * (qrOf(code).size + QR_QUIET * 2) * 100) / 1080) / 100), length = a.duration ?? Math.max(5, r2((at.scene?.end ?? projectDuration(p)) - at.start));
      return (await commit(p, media, [{ op: 'overlay.add', overlay: { type: 'shape', shape: 'qr', id, code, start: at.start, duration: length, x: a.x, y: a.y, width, height: width, fill: '#14171a', motifColor: '#ffffff', radius: 0.05, shadow: true, opacity: a.opacity, rotation: a.rotation, animIn: a.animIn, animOut: a.animOut, ...motionKeys({ x: a.x, y: a.y, opacity: a.opacity, rotation: a.rotation }, length, { motion: a.motion, keys: a.keys }), ...pinned(at, a.pin, media) } }], { note: `QR code added: ${id}, content ${code}` })).result;
    }
    const { project: p, media } = await load(a.project_id), at = placeAt(p, a), m = await getMedia(a.media_id!, media);
    if (m.kind !== 'image') throw new ToolError(`${m.name} is ${m.kind}, not an image.`);
    const { project_id: _p, media_id: _m, qr: _q, route: _r, scene_id: _s, offset: _o, start: _t, duration, pin: to, motion, keys, ...look } = a, id = newId('ovl'), length = duration ?? Math.max(0.5, r2((at.scene?.end ?? projectDuration(p)) - at.start));
    return (await commit(p, media, [{ op: 'overlay.add', overlay: { type: 'image', id, mediaId: m.id, start: at.start, duration: length, ...look, ...motionKeys(look, length, { motion, keys }), ...pinned(at, to, media) } }], { note: `Image added: ${id}.` })).result;
  });

  tool('add_audio', {
    title: 'Tambah musik/efek', kind: 'add',
    input: {
      project_id: projectId, media_id: mediaId.optional(), sfx: z.string().optional().describe('instead of media_id: id of a built-in sound effect listed by get_overview, e.g. for a transition or a title'), kind: z.enum(['music', 'sfx', 'voice']).optional().describe('default music; sfx when `sfx` is given; voice = a recorded voice over (music gets quieter under it)'), ...place, in: sec.default(0).describe('start this many seconds into the audio file'),
      duration: z.number().min(0.05).max(36000).optional().describe('default: music to the end of the video, sfx its own length'), volume: z.number().min(0).max(3).optional().describe('default 0.35 for music, 1 for sfx'),
      fadeIn: z.number().min(0).max(30).optional(), fadeOut: z.number().min(0).max(30).optional(), loop: z.boolean().optional().describe('default: on for music that is shorter than the video'), enhance: z.enum(AUDIO_ENHANCE).optional().describe('clean up a recording: voice or wind'),
    },
    description: 'Add background music or a sound effect, from an imported audio file or the built-in effects. Music starts at 0 unless you place it. For spoken text use add_voice_over.',
  }, async (a) => {
    if (!a.media_id === !a.sfx) throw new ToolError('Give either media_id (an imported file) or sfx (a built-in effect).');
    const { project: p, media } = await load(a.project_id), m = a.sfx ? await api.json<Media>('POST', `/api/sfx/${encodeURIComponent(a.sfx)}/use`, {}) : await getMedia(a.media_id!, media), kind = a.kind ?? (a.sfx ? 'sfx' : 'music'), music = kind === 'music', at = placeAt(p, { ...a, start: a.start ?? (music && !a.scene_id ? 0 : undefined) });
    media.set(m.id, m);
    if (!m.hasAudio && m.kind !== 'audio') throw new ToolError(`${m.name} has no sound.`);
    const own = Math.max(0.05, m.duration - a.in), duration = a.duration ?? (music ? Math.max(0.1, r2(projectDuration(p) - at.start)) : own), id = newId('aud');
    if (a.in >= m.duration) throw new ToolError(`in (${a.in}) is past the end of ${m.name} (${r2(m.duration)} s).`);
    const item: OpInput = { op: 'audio.add', item: { id, kind, mediaId: m.id, ...(a.enhance ? { enhance: a.enhance } : {}), name: m.name, start: at.start, in: a.in, duration, volume: a.volume ?? (music ? 0.35 : 1), fadeIn: a.fadeIn ?? (music ? 1 : 0), fadeOut: a.fadeOut ?? (music ? 2 : 0), loop: a.loop ?? (music && duration > own + 0.05) } };
    return (await commit(p, media, [item], { note: `${{ music: 'Music', sfx: 'Sound effect', voice: 'Recorded voice over' }[kind]} added: ${id}.` })).result;
  });

  tool('add_voice_over', {
    title: 'Buat voice over', kind: 'change',
    input: {
      project_id: projectId, text: z.string().min(1).max(5000).describe('what is said; write it as spoken language with punctuation'), ...place, voice: voiceInput, speed: speedInput, volume: z.number().min(0).max(3).default(1),
      fit_scene: FitScene.default('extend').describe('with scene_id: extend a scene that is too short for the speech, match = also trim a longer one, off = leave it'),
      replace_existing: z.boolean().default(false).describe('with scene_id: remove voice overs (and their captions) already in that scene first'), captions: z.boolean().default(false).describe('also show the words as captions (estimated times)'),
    },
    description: 'Turn text into speech with the offline voice and put it on the timeline, normally at a scene (scene_id). Music and clip sound are lowered automatically while it speaks. To reword narration call this again with replace_existing.',
  }, async (a) => {
    const { project: p, media } = await load(a.project_id), at = placeAt(p, a), english = await needVoice(a.voice), layout = layoutClips(p.clips);
    const v = await speak(a.text, a.voice, a.speed), ops: OpInput[] = [], notes: string[] = [];
    media.set(v.id, v);
    let start = at.start;
    if (at.scene) {
      const c = at.scene.clip, m = media.get(c.mediaId), next = layout[at.scene.index + 1], inside = p.audio.filter((x) => x.kind === 'voice' && x.start >= at.scene!.start - 0.01 && x.start < at.scene!.end - (next?.transition ?? 0));
      if (a.replace_existing) for (const x of inside) ops.push(...withCaptions(p, x));
      const f = fitClip(c, !m || m.kind === 'image' ? null : m.duration, v.duration + a.offset, at.scene.transition, next?.transition ?? 0, a.fit_scene);
      if (f.note) notes.push(f.note);
      if (f.in !== c.in || f.out !== c.out) { const camera = stretchCamera(c, f.in, f.out); ops.push({ op: 'clip.update', id: c.id, patch: { in: f.in, out: f.out, ...(camera ? { camera } : {}) } }); }
      start = r2(at.scene.start + at.scene.transition + LEAD + a.offset);
    }
    const id = newId('aud'), item: Pick<AudioItem, 'id' | 'start' | 'duration'> = { id, start, duration: v.duration };
    ops.push({ op: 'audio.add', item: { ...item, kind: 'voice', mediaId: v.id, name: short(a.text, 40), volume: a.volume } });
    if (a.captions) ops.push(...captionOps(a.text, item, p, english(a.text)));
    return (await commit(p, media, ops, { note: [`Voice over added: ${id}, ${v.duration.toFixed(1)} s.`, ...notes].join(' '), ripple: true })).result;
  });
  const withCaptions = (p: Project, v: AudioItem): OpInput[] => [{ op: 'audio.remove', id: v.id }, ...captionsOf(p, v).map((c) => ({ op: 'caption.remove' as const, id: c.id }))];

  const greenScreen = z.strictObject({ color: z.string().describe('#rrggbb of the plain background'), similarity: z.number().min(0.01).max(0.6).default(0.16).describe('raise when some background is left'), blend: z.number().min(0).max(0.5).default(0.06), spill: z.number().min(0).max(1).default(0.8) }).nullable().describe('small video filmed or animated on a plain green or blue background: make that colour see-through; null = off');
  const itemChanges = z.strictObject({
    text: textBody, mediaId, name: z.string().max(200), start: sec.describe('TIMELINE time'), duration: z.number().min(0.05).max(36000), x: z.number().min(-0.5).max(1.5), y: z.number().min(-0.5).max(1.5), opacity: z.number().min(0).max(1),
    animIn: z.enum(OVERLAY_ANIMS), animOut: z.enum(OVERLAY_ANIMS), font: z.string().max(100).describe('see add_text'), size: z.number().min(0.01).max(0.5), bold: z.boolean(), italic: z.boolean(), color: z.string(), align: z.enum(['left', 'center', 'right']), maxWidth: z.number().min(0.1).max(1),
    boxColor: z.string().nullable(), boxOpacity: z.number().min(0).max(1), outline: z.string().nullable(), shadow: z.boolean(), width: z.number().min(0.02).max(2), radius: z.number().min(0).max(0.5), softness: z.number().min(0).max(1).describe('small video: edges fade inward, 0 = crisp, 1 = from the centre'),
    in: sec, volume: z.number().min(0).max(3), fadeIn: z.number().min(0).max(30), fadeOut: z.number().min(0).max(30), loop: z.boolean(), enhance: z.enum(AUDIO_ENHANCE), volumeKeys: VolumeKeys, sound_preset: soundPreset.describe(PRESET_HELP), crossfade: z.boolean().describe('music: fade over from the previous song while both overlap'),
    rotation: z.number().min(-360).max(360), pin: pin.nullable().describe('new direction in the 360 world, null = back to a fixed place on the screen'), speed: z.number().min(0.1).max(16), repeat: z.boolean().describe('moving image: false = play once'), height: z.number().min(0.002).max(8).describe('shapes only, fraction of the short side'), aspect: z.number().min(0.2).max(5),
    border: z.strictObject({ color: z.string(), width: z.number().min(0).max(0.1) }).nullable(), camera: PlainCamera.describe('small video from 360 footage; fields as in set_camera'), green_screen: greenScreen, ...bare(motionInput),
    layer: z.enum(['front', 'back', 'up', 'down']).describe('which covers which when they overlap: front = above every other text, image and small video, up = one step'),
  }).partial();
  const ALL = ['start', 'duration', 'x', 'y', 'opacity', 'rotation', 'animIn', 'animOut', 'pin', 'motion', 'keys', 'layer'];
  const FIELDS = {
    text: ['text', ...ALL, 'font', 'size', 'bold', 'italic', 'color', 'align', 'maxWidth', 'boxColor', 'boxOpacity', 'outline', 'shadow'],
    shape: [...ALL, 'width', 'height', 'radius'], image: ['mediaId', ...ALL, 'width', 'radius', 'speed', 'repeat'], video: ['mediaId', ...ALL, 'width', 'radius', 'softness', 'aspect', 'border', 'in', 'speed', 'volume', 'volumeKeys', 'sound_preset', 'camera', 'green_screen'], audio: ['name', 'start', 'duration', 'in', 'volume', 'volumeKeys', 'fadeIn', 'fadeOut', 'loop', 'enhance', 'sound_preset', 'crossfade'],
  };
  tool('update_item', {
    title: 'Ubah teks/gambar/audio', kind: 'change', input: { project_id: projectId, item_id: z.string().min(1).describe('ovl_... or aud_... id from get_project'), changes: itemChanges.describe('only the fields to change') },
    description: 'Change an existing text, image, small video, music, effect or voice over: timing, position, look, volume. To change the words of a voice over use add_voice_over with replace_existing. Captions of a voice over move with it; edit the captions themselves with set_captions.',
  }, async (a) => {
    const { project: p, media } = await load(a.project_id), o = p.overlays.find((x) => x.id === a.item_id), s = p.audio.find((x) => x.id === a.item_id), type = o?.type ?? (s ? 'audio' : null);
    if (!type) throw new ToolError(`There is no text, image or audio "${a.item_id}" in this project. Ids: ${[...p.overlays, ...p.audio].map((x) => x.id).join(', ') || 'none'}${p.captions.items.some((c) => c.id === a.item_id) ? '. That one is a caption: use set_captions.' : ''}`);
    const patch = defined(a.changes) as Record<string, unknown>, wrong = Object.keys(patch).filter((k) => !FIELDS[type].includes(k));
    if (wrong.length) throw new ToolError(`${wrong.join(', ')} cannot be set on ${{ audio: 'an audio item', image: 'an image', video: 'a small video', text: 'a text', shape: 'a shape' }[type]}. Possible: ${FIELDS[type].join(', ')}`);
    if (o && 'pin' in patch) {
      const scene = clipsAt(layoutClips(p.clips), a.changes.start ?? o.start).to, moved = a.changes.pin ? pinned({ scene }, a.changes.pin, media) : { anchor: null };
      delete patch.pin;
      Object.assign(patch, moved, a.changes.pin && !o.anchor ? { x: a.changes.x ?? 0.5, y: a.changes.y ?? 0.5 } : {});
    }
    if (o?.type === 'video' && a.changes.camera) { const from = a.changes.in ?? o.in; patch.camera = cameraKeys(a.changes.camera, from, from + (a.changes.duration ?? o.duration) * (a.changes.speed ?? o.speed)); }
    if (o) {
      const { motion, keys, green_screen: chroma, x, y, rotation, opacity } = a.changes, now = { x: x ?? o.x, y: y ?? o.y, rotation: rotation ?? o.rotation, opacity: opacity ?? o.opacity };
      delete patch.motion;
      delete patch.green_screen;
      Object.assign(patch, motion || keys ? motionKeys(now, a.changes.duration ?? o.duration, { motion, keys }) : shiftMotion(o, { x, y, rotation, opacity }), chroma === undefined ? {} : { chroma });
    }
    const own = o?.type === 'video' ? o : s, sound = withPreset(a.changes.sound_preset, own?.audioFx.pan);
    delete patch.sound_preset;
    if (sound) Object.assign(patch, { audioFx: sound.audioFx }, s ? { enhance: a.changes.enhance ?? sound.enhance } : { audioEnhance: sound.enhance });
    delete patch.layer;
    const ops: OpInput[] = Object.keys(patch).length ? [{ op: o ? 'overlay.update' : 'audio.update', id: a.item_id, patch } as OpInput] : [];
    if (a.changes.layer) ops.push({ op: 'overlay.order', id: a.item_id, to: a.changes.layer });
    if (s?.kind === 'voice' && typeof patch.start === 'number') ops.push(...captionsOf(p, s).map((c) => moveCaption(c, (patch.start as number) - s.start)));
    return (await commit(p, media, ops, { note: `${a.item_id} updated.` })).result;
  });

  tool('remove_items', {
    title: 'Lepas teks/gambar/audio', kind: 'change', input: { project_id: projectId, item_ids: z.array(z.string().min(1)).min(1).max(200) },
    description: 'Take texts, images, small videos, music, effects or voice overs off the timeline (not scenes: use arrange_scene). Captions go with their voice over. Files on disk stay, and undo_redo brings items back.',
  }, async (a) => {
    const { project: p, media } = await load(a.project_id), ops = new Map<string, OpInput>();
    for (const id of a.item_ids) {
      const s = p.audio.find((x) => x.id === id);
      if (s) for (const op of withCaptions(p, s)) ops.set((op as { id: string }).id, op);
      else if (p.overlays.some((x) => x.id === id)) ops.set(id, { op: 'overlay.remove', id });
      else if (p.captions.items.some((x) => x.id === id)) ops.set(id, { op: 'caption.remove', id });
      else if (p.markers.some((x) => x.id === id)) ops.set(id, { op: 'marker.remove', id });
      else throw new ToolError(`"${id}" is not a text, image, audio, caption or marker of this project; nothing was removed.`);
    }
    return (await commit(p, media, [...ops.values()], { note: `Removed ${ops.size} item(s).` })).result;
  });

  tool('add_small_video', {
    title: 'Video kecil di atas video', kind: 'add',
    input: {
      project_id: projectId, media_id: mediaId, ...place, in: sec.default(0).describe('SOURCE second of the small video where it starts'), duration: z.number().min(0.1).max(36000).optional().describe('default: until the scene ends, at most the footage left'),
      camera: PlainCamera.optional().describe('360 footage: where the small picture looks, e.g. a face while the main picture shows the view; fields as in set_camera'),
      position: z.enum(TEXT_POSITIONS).default('top-right'), x: z.number().min(-0.5).max(1.5).optional().describe('exact centre, wins over position'), y: z.number().min(-0.5).max(1.5).optional(),
      width: z.number().min(0.05).max(1).default(0.3).describe('fraction of canvas width'), shape: z.enum(['wide', 'square', 'tall', 'circle']).default('wide'), border: z.string().nullable().default('#ffffff').describe('#rrggbb border, null = none'),
      speed: z.number().min(0.1).max(16).default(1), volume: z.number().min(0).max(3).default(0).describe('its own sound; 0 = silent'), stabilization: stab.default('lock'), animIn: z.enum(OVERLAY_ANIMS).default('pop'), animOut: z.enum(OVERLAY_ANIMS).default('fade'), green_screen: greenScreen.optional(), ...bare(motionInput),
    },
    description: 'Picture in picture: show a second video in a corner, or another direction of the same 360 recording at the same moment (use the scene\'s media with `in` = the source time at that point).',
  }, async (a) => {
    const { project: p, media } = await load(a.project_id), at = placeAt(p, a), m = await getMedia(a.media_id, media);
    if (m.kind === 'image' || m.kind === 'audio') throw new ToolError(`${m.name} is ${m.kind}; use ${m.kind === 'image' ? 'add_image' : 'add_audio'}.`);
    if (a.camera && !m.is360) throw new ToolError(`${m.name} is not 360 footage; leave out camera.`);
    if (a.in >= m.duration) throw new ToolError(`in (${a.in}) is past the end of ${m.name} (${r2(m.duration)} s).`);
    const duration = Math.max(0.1, r2(Math.min(a.duration ?? (at.scene?.end ?? projectDuration(p)) - at.start, (m.duration - a.in) / a.speed)));
    const aspect = { wide: 16 / 9, square: 1, tall: 9 / 16, circle: 1 }[a.shape], spot = anchor(a.position, a.width, (a.width * p.canvas.width) / aspect / p.canvas.height), id = newId('ovl');
    const pos = { x: a.x ?? spot.x, y: a.y ?? spot.y }, overlay = {
      type: 'video' as const, id, mediaId: m.id, start: at.start, duration, in: a.in, speed: a.speed, width: a.width, aspect, radius: a.shape === 'circle' ? 0.5 : a.green_screen ? 0 : 0.08, chroma: a.green_screen ?? null, border: a.border && !a.green_screen ? { color: a.border, width: 0.012 } : null,
      volume: a.volume, stabilization: a.stabilization, ...pos, ...motionKeys({ ...pos, rotation: 0, opacity: 1 }, duration, a), animIn: a.animIn, animOut: a.animOut, camera: m.is360 ? cameraKeys(a.camera, a.in, a.in + duration * a.speed) : [],
    };
    return (await commit(p, media, [{ op: 'overlay.add', overlay }], { note: `Small video added: ${id}. Check that it does not cover anything important.` })).result;
  });

  tool('find_people', {
    title: 'Cari orang & wajah', kind: 'look',
    input: { media_id: mediaId, t: sec.describe('SOURCE time in seconds'), kinds: z.array(z.enum(['face', 'person'])).min(1).default(['face', 'person']), stabilization: stab.default('lock').describe('same value as the scene') },
    description: 'Find faces and people in one moment of a video, with their exact yaw, pitch and size in degrees (normal video: percent from the centre), and a close-up of each. Use the numbers for set_camera, follow_object or censor. It sometimes mistakes objects for people and misses small or far-away ones, so judge the close-ups.',
  }, async (a) => {
    const m = await getMedia(a.media_id);
    const { items } = await api.json<{ items: Detected[] }>('POST', `/api/media/${m.id}/detect`, { t: a.t, kinds: a.kinds, stabilization: a.stabilization });
    if (!items.length) return say(`Nobody found in ${m.name} at ${r2(a.t)} s. Try another moment, or read the direction from look_at_media.`, { items: [] });
    const unit = m.is360 ? 'deg' : '% from centre', shown = [...items].sort((x, y) => y.size - x.size).slice(0, m.is360 ? 8 : 1), g = plan(shown.length, m.is360 ? 1 : (m.width || 16) / (m.height || 9), 900);
    const tiles = await pool(shown, 2, async (x, i): Promise<Tile> => ({
      image: await api.image(`/api/media/${m.id}/frame`, { t: a.t, ...(m.is360 ? { yaw: x.yaw, pitch: x.pitch, fov: clamp(x.size * 2.6, 14, 110) } : {}), stab: a.stabilization, w: g.w, h: g.h }),
      label: m.is360 ? `#${i + 1} ${x.kind}  yaw ${r2(x.yaw)}  pitch ${r2(x.pitch)}` : `t = ${r2(a.t)} s`,
    }));
    return show(await sheet(tiles, g), [`${items.length} found in ${m.name} at source ${r2(a.t)} s, largest first:`, ...[...items].sort((x, y) => y.size - x.size).map((x, i) => `#${i + 1} ${x.kind}: yaw ${r2(x.yaw)}, pitch ${r2(x.pitch)}, size ${r2(x.size)} ${unit}, certainty ${Math.round(x.score * 100)}%`)].join('\n'));
  });

  tool('follow_object', {
    title: 'Ikuti objek', kind: 'change',
    input: {
      project_id: projectId, scene_id: sceneId, t: sec.describe('SOURCE time inside the scene where you see the object clearly'),
      yaw: z.number().min(-3600).max(3600).describe('its centre at that time, from find_people or look_through_camera (normal video: percent from the centre, + = right)'), pitch: z.number().min(-90).max(90).describe('normal video: percent from the centre, + = up'),
      size: z.number().min(0.3).max(150).describe('its width in degrees (normal video: percent of the width); a tight box works best'),
      use: z.enum(['camera', 'censor', 'item', 'none']).describe('camera = keep it in the middle of the picture (normal video: the visible part slides along, e.g. for a vertical version), censor = pixelate it, item = make an existing text or image stick to it, none = only report where it goes'),
      fov: z.number().min(10).max(150).optional().describe('camera: zoom while following (normal video: percent of the picture shown); default keeps the current zoom'), feel: z.enum(['calm', 'normal', 'tight']).default('normal').describe('camera: how closely it follows'),
      item_id: z.string().optional().describe('item: id of the text or image'), shape: z.enum(['circle', 'box']).default('circle').describe('censor shape'), name: z.string().max(100).optional().describe('censor name'),
      wait_seconds: wait.default(45), job_id: z.string().optional().describe('only when an earlier call ran out of time: the job it returned'),
    },
    description: 'Track a person, vehicle or thing through a scene and use its path: the camera follows it, a censor covers it, or a text/image sticks to it. Give one moment where it is clearly visible; tracking runs in both directions from there.',
  }, async (a, extra) => {
    const { project: p, media } = await load(a.project_id), s = findScene(p, a.scene_id), c = s.clip, m = await getMedia(c.mediaId, media), item = p.overlays.find((o) => o.id === a.item_id);
    if (m.kind === 'image') throw new ToolError('A photo does not move, so there is nothing to follow.');
    if (a.use === 'item' && !item) throw new ToolError(`use "item" needs item_id of a text or image in this project: ${p.overlays.map((o) => o.id).join(', ') || 'none yet; add_text first'}.`);
    if (a.use === 'censor' && c.censors.length >= MAX_CENSOR) throw new ToolError(`Scene ${s.index + 1} already has ${MAX_CENSOR} censors, the maximum. Remove one with censor first.`);
    if (a.t < c.in - 0.05 || a.t > c.out + 0.05) throw new ToolError(`t (${a.t}) must be a SOURCE time inside scene ${s.index + 1}: ${r2(c.in)}-${r2(c.out)}.`);
    const job = a.job_id ? await findJob(a.job_id) : await api.json<Job>('POST', `/api/media/${m.id}/track`, { t: clamp(a.t, c.in, c.out), yaw: a.yaw, pitch: a.pitch, size: a.size, from: c.in, to: c.out, stabilization: c.stabilization });
    const r = await analysis<Tracked>(job, a.wait_seconds, extra);
    if (!r) return later(job, 'follow_object');
    const keys = [...r.keys].sort((x, y) => x.t - y.t);
    if (keys.length < 2) throw new ToolError('The object could not be followed. Try a moment where it is larger and sharper, and a size that fits tightly around it.');
    const a0 = keys[0]!, z0 = keys.at(-1)!, gaps = r.lostRanges ?? (r.lost ? [r.lost] : []), unit = m.is360 ? '' : '%';
    const path = `Followed from source ${r2(a0.t)} to ${r2(z0.t)} s (scene uses ${r2(c.in)}-${r2(c.out)}): ${[0, 0.25, 0.5, 0.75, 1].map((k) => keys[Math.round(k * (keys.length - 1))]!).map((k) => `t${r2(k.t)} yaw ${r2(k.yaw)}${unit} pitch ${r2(k.pitch)}${unit}`).join(' -> ')}.${gaps.length ? ` It was out of sight during ${gaps.map(([x, y]) => `${r2(x)}-${r2(y)} s`).join(', ')}.` : ''}`;
    if (a.use === 'none') return say(path, { from: r2(a0.t), to: r2(z0.t), path: thin(keys, 0.5).slice(0, 200), lost: gaps });
    let ops: OpInput[], note: string;
    if (a.use === 'camera') {
      const now = cameraAt(c.camera, a.t), room = roomToFollow(c, m, p.canvas.width, p.canvas.height), camera = room.camera(keys, m.is360 ? { ...now, roll: 0, ...(a.fov ? { fov: a.fov, lens: 0 } : {}) } : a.fov ? { ...now, fov: Math.min(100, a.fov) } : room.view(now), ({ calm: 'santai', normal: 'normal', tight: 'rapat' } as const)[a.feel]);
      ops = [{ op: 'clip.update', id: c.id, patch: { ...room.patch, camera } }]; note = camera.length > 1 ? `The camera of scene ${s.index + 1} follows it with ${camera.length} smooth keyframes.` : `It hardly moves, so the camera of scene ${s.index + 1} simply points at it.`;
    } else if (a.use === 'censor') {
      const whole = a0.t <= c.in + 0.2 && z0.t >= c.out - 0.2, size = r2(clamp(typicalSize(keys.map((k) => k.size)) * 1.2, 0.5, 120)), censor = { id: newId('sen'), name: a.name ?? 'Objek yang diikuti', shape: a.shape, size, from: whole ? null : a0.t, to: whole ? null : z0.t, keys: thin(keys, 0.25).slice(0, 5000) };
      ops = [{ op: 'clip.update', id: c.id, patch: { censors: [...c.censors, censor] } }]; note = `Censor ${censor.id} covers it.`;
    } else {
      const start = r2(clamp(toTimelineTime(s, Math.max(c.in, a0.t)), s.start, s.end)), end = clamp(toTimelineTime(s, Math.min(c.out, z0.t)), start, s.end);
      ops = [{ op: 'overlay.update', id: item!.id, patch: { start, duration: Math.max(0.1, r2(end - start)), x: 0.5, y: 0.36, anchor: { clipId: c.id, keys: thin(keys, 0.25).slice(0, 5000) } } }]; note = `${item!.id} now sticks just above it; shift it with update_item x,y (0.5,0.5 = exactly on it).`;
    }
    const { project, result } = await commit(p, media, ops, { note: `${note} ${path}` }), at = findScene(project, c.id), f = await framesOf(project, media, spots(at, project, 3), 900);
    return { ...result, ...show(f.jpeg, `${note} ${path}\n${f.text}`) };
  });

  tool('censor', {
    title: 'Sensor wajah/area', kind: 'change',
    input: {
      project_id: projectId, scene_id: sceneId, action: z.enum(['faces', 'add', 'remove']).describe('faces = find all faces in the scene and pixelate them, add = one fixed area, remove = take censors away'),
      yaw: z.number().min(-3600).max(3600).optional().describe('add: centre (normal video: percent from the centre, + = right)'), pitch: z.number().min(-90).max(90).optional(), size: z.number().min(0.5).max(120).optional().describe('add: width in degrees (normal video: percent)'),
      shape: z.enum(['circle', 'box']).default('circle'), name: z.string().max(100).default(''), from: sec.optional().describe('add: SOURCE time it starts; default the whole scene'), to: sec.optional(),
      censor_ids: z.array(z.string()).optional().describe('remove: default all of this scene'), wait_seconds: wait.default(45), job_id: z.string().optional().describe('faces: the job of an earlier call that ran out of time'),
    },
    description: 'Pixelate faces, number plates or other private things in a scene. For something that moves use follow_object with use "censor". Automatic face finding can miss faces that are small, turned away or blurred: always check the frames, and tell the user to watch the whole scene before publishing.',
  }, async (a, extra) => {
    const { project: p, media } = await load(a.project_id), s = findScene(p, a.scene_id), c = s.clip, m = await getMedia(c.mediaId, media);
    let censors: Censor[], note: string;
    if (a.action === 'remove') {
      const wrong = a.censor_ids?.filter((x) => !c.censors.some((k) => k.id === x)) ?? [];
      if (wrong.length || !c.censors.length) throw new ToolError(`Scene ${s.index + 1} has no censor ${wrong.join(', ')}. Its censors: ${c.censors.map((x) => `${x.id} "${x.name}"`).join(', ') || 'none'}.`);
      censors = c.censors.filter((x) => a.censor_ids && !a.censor_ids.includes(x.id)); note = `${c.censors.length - censors.length} censor(s) removed from scene ${s.index + 1}.`;
    } else if (a.action === 'add') {
      if (a.yaw === undefined || a.pitch === undefined || a.size === undefined) throw new ToolError('add needs yaw, pitch and size.');
      censors = [...c.censors, { id: newId('sen'), name: a.name, shape: a.shape, size: a.size, from: a.from ?? null, to: a.to ?? null, keys: [{ t: a.from ?? c.in, yaw: a.yaw, pitch: a.pitch }] }]; note = `Censor added to scene ${s.index + 1}.`;
    } else {
      if (m.kind === 'image') throw new ToolError('Automatic faces work on video only; use action "add" for a photo.');
      const job = a.job_id ? await findJob(a.job_id) : await api.json<Job>('POST', `/api/media/${m.id}/auto-censor`, { from: c.in, to: c.out, stabilization: c.stabilization });
      const r = await analysis<{ censors: Censor[]; found?: number }>(job, a.wait_seconds, extra);
      if (!r) return later(job, 'censor');
      if (!r.censors.length) return say(`No faces found in scene ${s.index + 1}; nothing was changed. If you do see a face, cover it with follow_object use "censor".`, { found: 0 });
      const free = MAX_CENSOR - c.censors.length, kept = r.censors.slice(0, free), missing = Math.max(r.found ?? 0, r.censors.length) - kept.length;
      censors = [...c.censors, ...kept]; note = `${kept.length} face censor(s) added to scene ${s.index + 1}.${missing > 0 ? ` ${missing} more face(s) did NOT fit (at most ${MAX_CENSOR} per scene): split the scene or cover them separately.` : ''}`;
    }
    if (censors.length > MAX_CENSOR) throw new ToolError(`A scene can hold at most ${MAX_CENSOR} censors.`);
    const { project } = await commit(p, media, [{ op: 'clip.update', id: c.id, patch: { censors } }]), f = await framesOf(project, media, spots(findScene(project, c.id), project, 3), 900);
    return show(f.jpeg, `${note} Censors now: ${censors.map((x) => `${x.id} "${x.name}" size ${r2(x.size)}`).join(', ') || 'none'}.\n${f.text}`);
  });

  tool('remove_background', {
    title: 'Hapus latar', kind: 'change',
    input: {
      project_id: projectId, scene_id: sceneId.optional().describe('the scene whose background is replaced'), item_id: z.string().optional().describe('or a small video (overlay id): only the person stays visible on top of the main video'),
      action: z.enum(['remove', 'restore']).default('remove').describe('restore = show the original background again'), method: z.enum(['people', 'precise']).default('people').describe('people = fast, finds people; precise = also products, animals and people with props, cleaner edges, about 5 times slower'),
      background: Background.default({ type: 'blur', amount: 0.6 }).describe('scene only, what appears behind the person: {"type":"color","color":"#101014"} | {"type":"gradient","from":"#..","to":"#..","angle":180} | {"type":"image","mediaId":"med_.."} | {"type":"blur","amount":0.6}'),
      edge: z.number().min(-1).max(1).default(0.15).describe('raise when a rim of the old background is left, lower when hair or fingers are cut off'), wait_seconds: wait.default(45), job_id: z.string().optional().describe('the job of an earlier call that ran out of time'),
    },
    description: 'Remove the background behind a person without a green screen, in a scene or a small video. Normal video only, not 360 and not photos. It runs on this computer. For a VIDEO as new background: put that video in the main track, add the person with add_small_video (width 1 for full size), then use item_id here. Always look at the returned frames: thin things and fast hands can be cut off.',
  }, async (a, extra) => {
    const { project: p, media } = await load(a.project_id);
    if (!a.scene_id === !a.item_id) throw new ToolError('Give either scene_id or item_id.');
    const s = a.scene_id ? findScene(p, a.scene_id) : null, o = a.item_id ? p.overlays.find((x) => x.id === a.item_id) : null;
    if (a.item_id && o?.type !== 'video') throw new ToolError(`${a.item_id} is not a small video. Small videos: ${p.overlays.filter((x) => x.type === 'video').map((x) => x.id).join(', ') || 'none; add_small_video first'}.`);
    const v = o as VideoOverlay | null, m = await getMedia(s ? s.clip.mediaId : v!.mediaId, media), name = s ? `scene ${s.index + 1}` : v!.id;
    const put = (matte: ClipMatte | Matte | null): OpInput[] => s ? [{ op: 'clip.update', id: s.clip.id, patch: { matte: matte && { ...matte, background: a.background } } }] : [{ op: 'overlay.update', id: v!.id, patch: { matte } }];
    let matte: Matte | null = null;
    if (a.action === 'remove') {
      if (m.is360 || m.kind === 'image' || m.kind === 'audio') throw new ToolError(`${m.name} is ${m.is360 ? '360 footage' : m.kind}; only normal video works.`);
      const span = s ? { start: s.clip.in, end: s.clip.out } : { start: v!.in, end: Math.min(m.duration, v!.in + v!.duration * v!.speed) };
      const job = a.job_id ? await findJob(a.job_id) : await api.json<Job>('POST', `/api/media/${m.id}/matte`, { model: a.method === 'people' ? 'orang' : 'teliti', ...span });
      const r = await analysis<{ matte: Omit<Matte, 'edge'> }>(job, a.wait_seconds, extra);
      if (!r) return later(job, 'remove_background');
      matte = { ...r.matte, edge: a.edge };
    }
    const note = matte ? `The background of ${name} is gone.${s ? '' : ' Only the person is visible now.'}` : `${name} shows its original background again.`;
    const { project } = await commit(p, media, put(matte)), f = await framesOf(project, media, s ? spots(findScene(project, s.clip.id), project, 3) : [0.15, 0.5, 0.85].map((k) => v!.start + v!.duration * k), 900);
    return show(f.jpeg, `${note}\n${f.text}`);
  });

  tool('color_area', {
    title: 'Warna sebagian', kind: 'change',
    input: {
      project_id: projectId, scene_id: sceneId, action: z.enum(['add', 'update', 'remove']), area_id: z.string().optional().describe('update/remove: which area; ids are in get_project'), ...areaInput,
      from: sec.nullable().optional().describe('SOURCE time it starts; null or left out = the whole scene'), to: sec.nullable().optional(),
      follow: z.boolean().default(false).describe('ellipse and box: track the thing that is inside the area at time `t` and keep the area on it'), t: sec.optional().describe('follow: SOURCE time where yaw, pitch and width fit the thing tightly'), wait_seconds: wait.default(45), job_id: z.string().optional().describe('follow: the job of an earlier call that ran out of time'),
    },
    description: 'Change the colour of one part of the picture only: a darker, bluer sky (shape line), a brighter face (ellipse with follow), one colour everywhere (shape all with only_color). On 360 footage the area stays on its world direction. Read positions from look_at_media or look_through_camera. At most 6 per scene; they are applied in order.',
  }, async (a, extra) => {
    const { project: p, media } = await load(a.project_id), s = findScene(p, a.scene_id), c = s.clip, m = await getMedia(c.mediaId, media), old = c.masks.find((x) => x.id === a.area_id), names = c.masks.map(areaText).join(', ') || 'none';
    if (a.action !== 'add' && !old) throw new ToolError(`Scene ${s.index + 1} has no colour area "${a.area_id ?? ''}". Its areas: ${names}.`);
    if (a.action === 'add' && c.masks.length >= MAX_MASK) throw new ToolError(`A scene can hold at most ${MAX_MASK} colour areas. Its areas: ${names}.`);
    if (a.action === 'add' && !a.grade && !a.hue) throw new ToolError('add needs grade or hue: what should change in the area, e.g. "grade":{"exposure":1.3}.');
    const patch = { ...areaPatch(a, old), ...(a.from === undefined ? {} : { from: a.from }), ...(a.to === undefined ? {} : { to: a.to }) }, id = old?.id ?? newId('area');
    let next = Mask.parse({ ...old, ...patch, id }), note = a.action === 'remove' ? `Colour area ${id} removed.` : `Colour area ${id} ${a.action === 'add' ? 'added to' : 'changed in'} scene ${s.index + 1}.`;
    if (a.follow && a.action !== 'remove') {
      if (m.kind === 'image' || (next.shape !== 'ellipse' && next.shape !== 'box')) throw new ToolError('follow works for an ellipse or box on video.');
      const at = clamp(a.t ?? next.keys[0]!.t, c.in, c.out), spot = pointAt(next.keys, at), job = a.job_id ? await findJob(a.job_id) : await api.json<Job>('POST', `/api/media/${m.id}/track`, { t: at, yaw: spot.yaw, pitch: spot.pitch, size: clamp(Math.min(next.width, next.height), 0.5, 120), from: c.in, to: c.out, stabilization: c.stabilization }), r = await analysis<Tracked>(job, a.wait_seconds, extra);
      if (!r) return later(job, 'color_area');
      if (r.keys.length < 2) throw new ToolError('The thing inside the area could not be followed. Make the area fit tightly around it, at a moment where it is clearly visible.');
      next = { ...next, keys: thin([...r.keys].sort((x, y) => x.t - y.t), 0.25).slice(0, 5000) }; note += ` It follows the thing inside it (${next.keys.length} points).`;
    }
    const masks = a.action === 'remove' ? c.masks.filter((x) => x !== old) : old ? c.masks.map((x) => (x === old ? next : x)) : [...c.masks, next];
    const { project } = await commit(p, media, [{ op: 'clip.update', id: c.id, patch: { masks } }]), f = await framesOf(project, media, spots(findScene(project, c.id), project, 3), 900);
    return show(f.jpeg, `${note} Areas now: ${masks.map(areaText).join(', ') || 'none'}.\n${f.text}`);
  });

  tool('match_colors', {
    title: 'Samakan warna', kind: 'change',
    input: {
      project_id: projectId, like_scene: sceneId.optional().describe('the scene whose colours are right (its id)'), like_media: z.string().optional().describe('instead of like_scene: a photo or video with the mood to copy'),
      scene_ids: z.array(z.string()).max(500).optional().describe('scenes to change; default all others'), strength: z.number().min(0).max(1).default(1),
      copy: z.boolean().default(false).describe('true = copy the settings of like_scene as they are, for footage from the same camera and light; false = measure and match'),
    },
    description: 'Make scenes look as if they were filmed in the same light: brightness, contrast and colour cast are measured and matched to a reference, skin is protected. The result is ordinary colour settings (it replaces the filter, grade and wheels of those scenes, not their LUT, colour areas or effects). Good order: fix one scene, match the others, then one look for everything with update_project look.',
  }, async (a) => {
    const { project: p, media } = await load(a.project_id), goal = a.like_scene ? findScene(p, a.like_scene) : null;
    if (!goal === !a.like_media) throw new ToolError('Give either like_scene or like_media.');
    if (a.copy && !goal) throw new ToolError('copy needs like_scene.');
    const ids = (a.scene_ids?.map((x) => findScene(p, x).clip.id) ?? p.clips.map((c) => c.id)).filter((x) => x !== goal?.clip.id);
    if (!ids.length) throw new ToolError('There is no other scene to change.');
    const looks = a.copy ? ids.map((id) => ({ id, ...diluted(goal!.clip, a.strength) })) : (await api.json<{ clips: { id: string; grade: Grade; color: Clip['color'] }[] }>('POST', `/api/projects/${encodeURIComponent(p.id)}/match-color`, { clipIds: ids, strength: a.strength, ...(goal ? { clipId: goal.clip.id } : { mediaId: a.like_media }) })).clips;
    const { project } = await commit(p, media, looks.map(({ id, grade, color }) => ({ op: 'clip.update', id, patch: { grade, color } }))), all = layoutClips(project.clips).filter((x) => ids.includes(x.clip.id) || x.clip.id === goal?.clip.id).slice(0, 9), f = await framesOf(project, media, all.map((x) => (x.start + x.end) / 2), 1100);
    return show(f.jpeg, `${looks.length} scene(s) matched${goal ? ` to scene ${goal.index + 1}` : ''}. Compare them below; lower strength when it is too much.\n${f.text}`);
  });

  tool('set_captions', {
    title: 'Teks otomatis', kind: 'change',
    input: {
      project_id: projectId, action: z.enum(['auto', 'srt', 'edit', 'translate', 'clear', 'style']).default('style').describe('auto = listen to the voice overs and the speech in the footage and make timed captions (replaces all captions), srt = replace all with subtitles in SRT form, edit = change some lines, translate = add an Indonesian/English translation to every line, same timing, original kept, clear = remove all, style = only the look'),
      language: z.enum(['id', 'en', 'auto']).default('id').describe('auto: spoken language'), source: z.enum(['all', 'voice', 'clips']).default('all').describe('auto: voice overs, original sound of the clips, or both. Use voice when people only chat in the background of the footage'),
      srt: z.string().max(500000).optional().describe('srt: the subtitle text, TIMELINE times'),
      edits: z.array(z.strictObject({ id: z.string().describe('cap_... id from get_project'), text: z.string().min(1).max(500).optional(), translation: z.string().max(500).optional(), start: sec.optional(), end: sec.optional(), remove: z.boolean().optional() })).max(500).optional().describe('edit: only the lines and fields to change; a new text drops the old translation unless you give one; times are TIMELINE seconds'),
      to: z.enum(['id', 'en']).optional().describe('translate: target language; default is the other one of the two. Lines that already have a translation are kept'), again: z.boolean().default(false).describe('translate: redo the lines that were already translated'),
      show: z.enum(CAPTION_SHOW).optional().describe('what is drawn on the video: main = original, second = translation, both = original with the smaller translation below. Subtitle files for each language come from youtube_package'),
      visible: z.boolean().optional(), style: z.enum(CAPTION_STYLES).optional().describe('klasik = white with outline, kotak = box behind, tebal = big bold, sorot = the spoken word lights up, minimal = small'),
      size: z.number().min(0.02).max(0.15).optional().describe('letter height, fraction of the shorter canvas side; default 0.05'), y: z.number().min(0.05).max(0.95).optional().describe('height on screen, 0 = top; default 0.86, use about 0.72 for TikTok/Reels'),
      color: z.string().optional().describe('#rrggbb'), accent: z.string().optional().describe('#rrggbb of the box or the highlighted word'), wait_seconds: wait.default(45),
    },
    description: 'Captions (subtitles) of the whole project: make them automatically from speech, import, correct, translate (Indonesian/English) or style them. Look fields can be combined with any action. Speech recognition makes mistakes with names and slang, so read the result with get_project and correct lines with action "edit". Titles and labels belong in add_text.',
  }, async (a, extra) => {
    let { project: p, media } = await load(a.project_id);
    const look = defined({ visible: a.visible, show: a.show, style: a.style, size: a.size, y: a.y, color: a.color, accent: a.accent }), ops: OpInput[] = Object.keys(look).length ? [{ op: 'captions.update', patch: look }] : [];
    const url = `/api/projects/${encodeURIComponent(p.id)}/captions`, done = async (note: string) => { const v = await load(p.id), d = describe(v.project, v.media, { ...v, captions: true }); return say(`${note}\n\n${d.text}`, d.data); };
    if (a.action === 'srt' && !a.srt) throw new ToolError('Action "srt" needs `srt`.');
    if (a.action === 'edit') {
      if (!a.edits?.length) throw new ToolError('Action "edit" needs `edits`, e.g. [{"id":"cap_x","text":"..."}].');
      for (const { id, remove, ...patch } of a.edits) {
        if (!p.captions.items.some((c) => c.id === id)) throw new ToolError(`There is no caption "${id}"; ids are in get_project.`);
        ops.push(remove ? { op: 'caption.remove', id } : { op: 'caption.update', id, patch: defined(patch) });
      }
    }
    if (a.action === 'clear') ops.push({ op: 'captions.set', items: [] });
    if (!ops.length && (a.action === 'style' || a.action === 'edit')) throw new ToolError('Nothing to change: give an action (auto, srt, edit, translate, clear) or a look field such as style or y.');
    // Gaya dulu, karena panjang barisnya mengikuti gaya dan ukuran huruf.
    if (ops.length) ({ project: p } = await commit(p, media, ops));
    if (a.action === 'srt') { await api.json('POST', `${url}/import`, { srt: a.srt, origin: ORIGIN }); return done('Subtitles imported.'); }
    if (a.action === 'translate') {
      if (!p.captions.items.length) throw new ToolError('There are no captions to translate yet; make them first with action "auto" or "srt".');
      const job = await api.json<Job>('POST', `${url}/translate`, { ...(a.to ? { to: a.to } : {}), all: a.again, origin: ORIGIN }), r = await analysis<{ count: number; language: string }>(job, a.wait_seconds, extra);
      if (!r) return say(`${jobLine(job)}\nStill translating; the translation appears in the project by itself. Wait with check_jobs {"id":"${job.id}","wait_seconds":45}, then read it with get_project.`, jobData(job));
      return done(`${r.count} captions translated (${r.language}), on this computer by a small model: read them and correct mistakes with action "edit" and \`translation\`.${(a.show ?? p.captions.show) === 'main' ? ' The video still shows the original; set `show` to second or both to draw the translation.' : ''}`);
    }
    if (a.action !== 'auto') return done('Captions updated.');
    const job = await api.json<Job>('POST', `${url}/auto`, { language: a.language, source: a.source, origin: ORIGIN }), r = await analysis<{ count: number; language: string }>(job, a.wait_seconds, extra);
    if (!r) return say(`${jobLine(job)}\nStill listening; the captions appear in the project by themselves. Wait with check_jobs {"id":"${job.id}","wait_seconds":45}, then read them with get_project.`, jobData(job));
    return r.count ? done(`${r.count} captions made (${r.language}). Read them and correct mistakes with action "edit".`) : say('Nobody speaks in this project, so no captions were made. Existing captions were left as they are.', { count: 0 });
  });

  tool('cut_speech', {
    title: 'Edit lewat teks', kind: 'change',
    input: {
      project_id: projectId, action: z.enum(['read', 'cut']).default('read').describe('read = show what is said, word by word with numbers, and the pauses; changes nothing. cut = remove the parts below from the video and close the gaps'),
      pauses: z.number().min(PAUSE.lowest).max(30).optional().describe(`cut: remove silences longer than this many seconds (0.7 is a good start), leaving a short breath. Pauses above ${PAUSE.max} s, and pauses filled with a voice over, text or effect, are kept`),
      fillers: z.boolean().default(false).describe('cut: remove filler sounds such as eee, emm, anu, uh, um (marked * by read)'),
      keep: z.array(z.number().int().min(1)).max(500).optional().describe('cut: numbers of filler words that must stay, e.g. when "anu" is meant'),
      remove: z.array(z.strictObject({ from: z.number().int().min(1), to: z.number().int().min(1).optional() })).max(500).optional().describe('cut: words to remove, by their numbers from read; `to` is included'),
      scene_id: sceneId.optional().describe('only this scene; default the whole video'), language: z.enum(['id', 'en', 'auto']).default('id').describe('spoken language'),
      preview: z.boolean().default(false).describe('cut: only report what would be cut and how much shorter the video gets'), wait_seconds: wait.default(50),
    },
    description: 'Edit the video by its transcript, for footage in which somebody talks: read the words, then cut pauses, filler sounds, slips of the tongue or whole sentences. Captions, texts, chapters and voice overs stay with the picture they belong to and music keeps playing. One undo step. Word numbers change after every cut, so read again before the next one. Voice overs are not part of the transcript.',
  }, async (a, extra) => {
    const { project: p, media } = await load(a.project_id), url = `/api/projects/${encodeURIComponent(p.id)}/speech`;
    const read = () => api.json<{ media: Record<string, MediaSpeech>; missing: number; exact: boolean }>('GET', `${url}?language=${a.language}`);
    let s = await read();
    if (s.missing > 0) {
      const job = await api.json<Job>('POST', url, { language: a.language });
      if (!(await analysis(job, a.wait_seconds, extra))) return say(`${jobLine(job)}\nStill listening, nothing was changed. Wait with check_jobs {"id":"${job.id}","wait_seconds":45}, then call cut_speech again with the same input; what was heard is remembered.`, jobData(job));
      s = await read();
    }
    const all = wordsOnTimeline(p, (id) => s.media[id]), words = all.flatMap((x) => x.words), number = new Map(words.map((w, i) => [w.id, i + 1])), only = a.scene_id ? findScene(p, a.scene_id).clip.id : null, scenes = only ? all.filter((x) => x.clip.id === only) : all;
    if (!scenes.some((x) => x.words.length)) return say(`Nobody speaks in ${only ? 'this scene' : 'the scenes of this project'}, as far as the recogniser can tell (language "${a.language}").`, { words: 0 });
    const rough = s.exact ? '' : ' Word times are only estimates because the alignment model is missing (the user can install "Pengenal ucapan" under "Komputer & fitur" on the home page), so check the cuts.';
    if (a.action === 'read') {
      const line = (x: Scene) => {
        const gap = (from: number, to: number) => (to - from >= PAUSE.min ? ` (pause ${r2(to - from)} s)` : ''), last = x.words.at(-1);
        return `Scene ${x.index + 1} ${x.clip.id}${x.clip.name ? ` "${x.clip.name}"` : ''} ${clock(x.start)}-${clock(x.end)}:${last ? x.words.map((w, i) => `${gap(x.words[i - 1]?.until ?? x.start, w.at)} [${number.get(w.id)}]${w.text}${w.filler === 'sure' ? '*' : ''}`).join('') + gap(last.until, x.end) : ' (no speech)'}`;
      };
      const plan = planCuts(p, scenes, { remove: new Set(scenes.flatMap((x) => x.words).filter((w) => w.filler === 'sure').map((w) => w.id)), pauses: { min: PAUSE.min } });
      return say(`${scenes.map(line).join('\n')}\n\n* = filler sound, … = a voice without recognisable words. Cutting all fillers and pauses over ${PAUSE.min} s would make the video ${r2(plan.saved)} s shorter: cut_speech {"action":"cut","fillers":true,"pauses":${PAUSE.min}}.${rough}`, { words: scenes.reduce((n, x) => n + x.words.length, 0), fillers: plan.words.length, pauses: plan.pauses.length, would_save: r2(plan.saved) });
    }
    if (a.pauses === undefined && !a.fillers && !a.remove?.length) throw new ToolError('Action "cut" needs at least one of `pauses` (e.g. 0.7), `fillers`: true, or `remove`: [{"from":12,"to":15}].');
    const inside = new Set(scenes.flatMap((x) => x.words).map((w) => w.id)), gone = new Set<string>();
    for (const r of a.remove ?? []) {
      const to = r.to ?? r.from;
      if (to < r.from || to > words.length) throw new ToolError(`Words ${r.from}-${to} do not exist: the transcript has words 1-${words.length}. Read it again, because numbers change after every cut.`);
      for (const w of words.slice(r.from - 1, to)) { if (!inside.has(w.id)) throw new ToolError(`Word ${number.get(w.id)} "${w.text}" is not in scene ${a.scene_id}.`); gone.add(w.id); }
    }
    if (a.fillers) for (const x of scenes) for (const w of x.words) if (w.filler === 'sure' && !a.keep?.includes(number.get(w.id)!)) gone.add(w.id);
    const plan = planCuts(p, scenes, { remove: gone, pauses: a.pauses === undefined ? null : { min: a.pauses } }), total = projectDuration(p);
    if (!plan.cuts) return say(`Nothing to cut: no ${[a.pauses !== undefined && `pause over ${a.pauses} s`, a.fillers && 'filler sounds'].filter(Boolean).join(' and no ')} found.${plan.kept ? ` ${plan.kept} pause(s) were kept because they are very long or filled with a voice over, text or effect.` : ''}`, { cuts: 0 });
    if (!plan.clips) throw new ToolError('This would remove the whole video. Keep at least a few words.');
    const cutWords = plan.words.length ? ` Words: ${short(plan.words.map((w) => w.text).join(' '), 400)}.` : '';
    const note = `${a.preview ? 'Preview, nothing changed: ' : ''}${plan.cuts} part(s) ${a.preview ? 'would be ' : ''}cut (${plan.pauses.length} pause(s), ${plan.words.length} word(s)), ${r2(plan.saved)} s shorter: ${clock(total)} -> ${clock(total - plan.saved)}.${cutWords}${plan.kept ? ` ${plan.kept} long or filled pause(s) kept.` : ''}${plan.removed ? ` ${plan.removed} text/effect item(s) lay entirely inside a cut and go with it.` : ''}${plan.overlaps.length ? ` These voice overs now overlap an earlier one, move them: ${plan.overlaps.join(', ')}.` : ''}${rough}`;
    if (a.preview) return say(note, { cuts: plan.cuts, pauses: plan.pauses.length, words: plan.words.length, saved: r2(plan.saved) });
    return (await commit(p, media, plan.ops, { note: `${note} Undo with undo_redo.` })).result;
  });

  tool('set_markers', {
    title: 'Bab & penanda', kind: 'change',
    input: {
      project_id: projectId, kind: z.enum(['chapter', 'note']).default('chapter').describe('chapter = shown as YouTube chapters, note = reminder in the editor'),
      items: z.array(z.strictObject({ name: z.string().min(1).max(200), scene_id: sceneId.optional().describe('start of this scene'), t: sec.optional().describe('or a TIMELINE time') })).max(200).describe('all markers of this kind; [] removes them'),
    },
    description: 'Set the chapters (or notes) of the video; this replaces the earlier ones of the same kind. YouTube shows chapters when there are at least 3, the first at 0:00, each at least 10 s long.',
  }, async (a) => {
    const { project: p, media } = await load(a.project_id), total = projectDuration(p);
    const items = a.items.map((x) => { const t = x.t ?? (x.scene_id ? r2(findScene(p, x.scene_id).start) : undefined); if (t === undefined || t > total) throw new ToolError(`"${x.name}" needs scene_id or t within the video (0-${r2(total)}).`); return { t, name: x.name }; }).sort((x, y) => x.t - y.t);
    const close = a.kind === 'chapter' && items.length > 0 && (items.length < 3 || items[0]!.t > 0.5 || items.some((x, i) => (items[i + 1]?.t ?? total) - x.t < 10));
    return (await commit(p, media, [{ op: 'markers.set', kind: a.kind, items }], { note: `${items.length} ${a.kind}(s) set.${close ? ' Note: YouTube will not show them like this (it needs at least 3, starting at 0:00, each at least 10 s).' : ''}` })).result;
  });

  tool('match_beats', {
    title: 'Cocokkan ke ketukan', kind: 'change',
    input: {
      project_id: projectId, audio_id: z.string().optional().describe('music item (aud_...) from get_project; default the first music'), every: z.enum(['bar', 'beat']).default('bar').describe('bar = only the strong first beat of each bar, calmer; beat = every beat'),
      snap_cuts: z.boolean().default(false).describe('also shorten or lengthen scenes slightly so every cut falls on a beat'),
    },
    description: 'Find the beat of the music, mark it on the timeline and optionally move the scene cuts onto it. Works for music with a clear rhythm. Do this after the music and scenes are in place.',
  }, async (a) => {
    const { project: p, media } = await load(a.project_id), music = p.audio.filter((x) => x.kind === 'music').sort((x, y) => x.start - y.start), it = a.audio_id ? p.audio.find((x) => x.id === a.audio_id) : music[0];
    if (!it) throw new ToolError(a.audio_id ? `There is no audio "${a.audio_id}". Music: ${music.map((x) => x.id).join(', ') || 'none'}.` : 'The project has no music yet; add it with add_audio.');
    const m = await getMedia(it.mediaId, media), b = await api.json<{ bpm: number; beats: number[]; strong: number[] }>('POST', `/api/media/${m.id}/beats`, {});
    const times = beatsOnTimeline(it, m.duration, a.every === 'bar' ? b.strong : b.beats, projectDuration(p));
    if (!times.length) throw new ToolError(`No clear beat found in ${m.name}.`);
    const snap = a.snap_cuts ? snapCuts(p.clips, times, (id) => { const x = media.get(id); return !x || x.kind === 'image' ? Infinity : x.duration; }) : null;
    const note = `${times.length} ${a.every}s marked, about ${Math.round(b.bpm)} per minute: ${times.slice(0, 24).map(r2).join(', ')}${times.length > 24 ? ' ...' : ''} (timeline s).${snap ? ` ${snap.moved} cut(s) moved, at most ${r2(snap.biggest)} s.` : ''}`;
    return (await commit(p, media, [...(snap?.ops ?? []), { op: 'markers.set', kind: 'beat', items: times.slice(0, 5000).map((t) => ({ t })) }], { note, ripple: !!snap })).result;
  });

  tool('fix_sound', {
    title: 'Rapikan suara', kind: 'change',
    input: {
      project_id: projectId, action: z.enum(['match_loudness', 'use_microphone', 'camera_sound', 'detach', 'attach']), scene_id: sceneId.optional().describe('needed for every action except match_loudness'),
      media_id: mediaId.optional().describe('use_microphone: the separate recording of the same event'), camera_sound: z.number().min(0).max(1).default(0).describe('use_microphone: how much of the camera sound stays audible'),
    },
    description: 'Sound jobs that need listening. match_loudness measures every scene and voice over and sets their volumes so they are equally loud (music is left alone). use_microphone finds where a separately recorded microphone file fits the camera sound and uses it for all scenes of that footage; camera_sound undoes that. detach turns the sound of a scene into its own audio item that can be moved and trimmed freely, attach puts it back. For a simple J or L cut use audioCut in update_scene.',
  }, async (a) => {
    const { project: p, media } = await load(a.project_id);
    if (a.action === 'match_loudness') {
      const r = await api.json<{ target: number; quiet: number; short: number; items: { id: string; lufs: number; volume: number }[]; ops: OpInput[] }>('POST', `/api/projects/${encodeURIComponent(p.id)}/loudness`, {});
      return (await commit(p, media, r.ops, { note: `Matched to ${r.target} LUFS: ${r.items.map((x) => `${x.id} was ${x.lufs}, volume ${x.volume}`).join('; ')}.${r.short ? ` ${r.short} stay quieter because the recording is too soft.` : ''}${r.quiet ? ` ${r.quiet} nearly silent item(s) skipped.` : ''}` })).result;
    }
    if (!a.scene_id) throw new ToolError(`${a.action} needs scene_id.`);
    const s = findScene(p, a.scene_id), c = s.clip, same = p.clips.filter((x) => x.mediaId === c.mediaId);
    if (a.action === 'detach') { const id = newId('aud'); return (await commit(p, media, [{ op: 'clip.detachAudio', id: c.id, newId: id }], { note: `The sound of scene ${s.index + 1} is now audio item ${id}.` })).result; }
    if (a.action === 'attach') return (await commit(p, media, [{ op: 'clip.attachAudio', id: c.id }], { note: `Scene ${s.index + 1} has its own sound again.` })).result;
    if (a.action === 'camera_sound') return (await commit(p, media, same.map((x) => ({ op: 'clip.update' as const, id: x.id, patch: { audioFrom: null } })), { note: `${same.length} scene(s) use the camera sound again.` })).result;
    if (!a.media_id) throw new ToolError('use_microphone needs media_id: the separate sound recording (import_media first).');
    const f = await api.json<{ offset: number; rate: number; confidence: number }>('POST', `/api/media/${encodeURIComponent(c.mediaId)}/sync`, { with: a.media_id });
    return (await commit(p, media, same.map((x) => ({ op: 'clip.update' as const, id: x.id, patch: { audioFrom: { mediaId: a.media_id!, offset: f.offset, rate: f.rate, keep: a.camera_sound } } })), { note: `Microphone sound fitted to ${same.length} scene(s): second 0 of the footage is second ${r2(f.offset)} of the recording.` })).result;
  });

  tool('auto_edit', {
    title: 'Edit otomatis', kind: 'change',
    input: {
      project_id: projectId, media_ids: z.array(mediaId).min(1).max(50), duration: z.number().min(5).max(3600).describe('wanted length in seconds'), music_id: mediaId.optional().describe('imported song; cuts follow its beat'),
      style: z.enum(['santai', 'energik', 'sinematik']).default('santai').describe('calm, energetic or cinematic'), wait_seconds: wait.default(45),
    },
    description: 'Let the editor pick good moments from the footage and build a first timeline by itself. Handy for a quick draft; when the user has a scenario use build_scenario instead. It REPLACES everything on the timeline of this project (undoable), so use a new or copied project if there is already work in it. Always look at the result with check_frames and improve it.',
  }, async (a, extra) => {
    const { project: p, media } = await load(a.project_id);
    for (const id of a.media_ids) if ((await getMedia(id, media)).kind === 'audio') throw new ToolError(`${id} is audio; give songs as music_id.`);
    const job = await api.json<Job>('POST', `/api/projects/${encodeURIComponent(p.id)}/auto-edit`, { mediaIds: a.media_ids, duration: a.duration, musicId: a.music_id, style: a.style, origin: ORIGIN });
    const r = await analysis<{ summary: string; scenes: { clipId: string; reason: string }[] }>(job, a.wait_seconds, extra);
    if (!r) return say(`${jobLine(job)}\nStill choosing; the timeline fills by itself. Wait with check_jobs {"id":"${job.id}","wait_seconds":45}, then get_project.`, jobData(job));
    const v = await load(p.id), d = describe(v.project, v.media, v);
    return say(`${r.summary}\n${r.scenes.map((x) => `- ${x.clipId}: ${x.reason}`).join('\n')}\n\n${d.text}`, d.data);
  });

  tool('save_photo', {
    title: 'Simpan foto', kind: 'add',
    input: {
      media_id: mediaId, t: sec.describe('SOURCE time in seconds'), as: z.enum(['file', 'scene_photo', 'street_view']).default('file').describe('file = JPG in the exports folder. street_view = 360 JPG with position and compass heading, ready for Google Maps (needs project_id; the user uploads it). scene_photo = a still that becomes media, so it can be a scene (freeze frame); a 360 still stays 360'),
      view: View.optional().describe('file, 360 media: camera direction'), aspect: z.enum(['16:9', '9:16', '1:1', '4:5']).default('16:9'), panorama: z.boolean().default(false).describe('file, 360 media: save the whole panorama instead'), stabilization: stab.default('lock'),
      project_id: projectId.optional().describe('street_view: its GPS tracks give the position when place is left out'), place: z.string().max(400).optional().describe('street_view: "-8.4095, 115.1889" or a long Google Maps link'), heading: z.number().min(0).max(360).optional().describe('street_view: compass direction of what is at view.yaw (0 north, 90 east). Leave out when unknown, never guess'),
    },
    description: 'Take a full-quality photo out of a video, make a freeze frame to use as a scene, or prepare a 360 photo for Google Street View.',
  }, async (a) => {
    const m = await getMedia(a.media_id);
    if (a.as === 'scene_photo') { const x = await api.json<Media>('POST', `/api/media/${m.id}/freeze`, { t: a.t, stabilization: a.stabilization }); return say(`Still made: ${x.id} "${x.name}"${x.is360 ? ' (360, so aim it with a camera)' : ''}. Use it as media_id of a scene (in 0, out = seconds to show).`, { media_id: x.id, name: x.name, is_360: x.is360 }); }
    if (a.as === 'street_view') {
      if (!a.project_id) throw new Error('street_view needs project_id');
      const f = await api.json<ExportFile & { checks: { ok: boolean; text: string }[] }>('POST', `/api/projects/${encodeURIComponent(a.project_id)}/streetview/photo`, { mediaId: m.id, t: a.t, yaw: a.view?.yaw ?? 0, stab: a.stabilization, ...(a.place && { place: a.place }), ...(a.heading !== undefined && { heading: a.heading }) });
      return say(`Street View photo saved: ${f.path} (${mb(f.size)}).\n${f.checks.map((c) => `${c.ok ? 'ok ' : '!! '}${c.text}`).join('\n')}\nNothing is uploaded. Tell the user to open the place in Google Maps, choose "Tambahkan foto" and pick this file.`, { path: f.path, size: f.size });
    }
    const [aw, ah] = a.aspect.split(':').map(Number) as [number, number], long = m.is360 ? 3840 : Math.max(m.width, m.height) || 1920, even = (v: number) => Math.round(v / 2) * 2;
    const size = a.panorama && m.is360 ? { w: 7680, h: 3840, projection: 'equirect' } : m.is360 ? { w: even(aw >= ah ? long : (long * aw) / ah), h: even(aw >= ah ? (long * ah) / aw : long) } : { w: m.width, h: m.height };
    const f = await api.json<ExportFile>('POST', `/api/media/${m.id}/photo`, { t: a.t, ...(m.is360 ? resolveView(a.view) : {}), stab: a.stabilization, ...size });
    return say(`Photo saved: ${f.path} (${mb(f.size)}).`, { path: f.path, size: f.size });
  });

  tool('make_thumbnail', {
    title: 'Buat sampul YouTube', kind: 'add',
    input: {
      project_id: projectId, t: sec.optional().describe('TIMELINE time of the picture. Leave out to see the sharpest, brightest moments first (nothing is saved)'),
      title: z.string().max(100).default('').describe('2-5 strong words; *word* gets the accent colour'), subtitle: z.string().max(60).default('').describe('small line, or the place for tempat'),
      style: z.enum(THUMB_PRESETS).default('tebal').describe('tebal = big bold at the bottom, raksasa = huge in the middle, samping = left half, kotak = boxes, bersih = clean, tempel = tilted ribbon, tempat = place name with pin, tanpa = no text'),
      accent: z.string().regex(/^#[0-9a-f]{6}$/i).default('#ffd60a'), text_scale: z.number().min(0.4).max(2).default(1), text_move: z.object({ x: z.number().min(-1).max(1), y: z.number().min(-1).max(1) }).default({ x: 0, y: 0 }).describe('shift from the place of the style, fractions of the picture'),
      yaw: z.number().min(-3600).max(3600).optional().describe('360 scenes: another direction than the scene camera'), pitch: z.number().min(-90).max(90).optional(), fov: z.number().min(10).max(340).optional(), lens: z.number().min(0).max(1).optional(),
      crop: z.object({ zoom: z.number().min(1).max(5), x: z.number().min(0).max(1).default(0.5), y: z.number().min(0).max(1).default(0.5) }).optional().describe('use a part of the picture; x, y = its centre'),
      cut_out: z.object({ what: z.enum(['person', 'object']).default('person'), background: z.enum(['same', 'blur', 'dark']).or(z.string().regex(/^#[0-9a-f]{6}$/i)).default('blur'), outline: z.boolean().default(true), scale: z.number().min(0.3).max(3).default(1), x: z.number().min(-1).max(1).default(0), y: z.number().min(-1).max(1).default(0), over_text: z.boolean().default(false).describe('the subject stands in front of the title') }).optional().describe('separate the main subject from the background'),
      marks: z.array(z.object({ kind: z.enum(['arrow', 'circle', '360', 'burst']), x: z.number().min(0).max(1), y: z.number().min(0).max(1), size: z.number().min(0.05).max(1).default(0.3).describe('fraction of the height'), turn: z.number().min(-180).max(180).default(0).describe('arrow: 0 points right, 90 down') })).max(6).default([]),
      erase: z.array(z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0.005).max(0.6), h: z.number().min(0.005).max(0.8) })).max(6).default([]).describe('small things to remove: ellipses (centre, width, height) on the uncropped picture'),
    },
    description: 'Make a 1280x720 YouTube thumbnail from a moment of the project and look at it. Without t it shows the best moments to choose from. Most styles put the title on the left or at the bottom, so choose a view with the subject on the right. Calling it again replaces the previous thumbnail of this project.',
  }, async (a) => {
    const at = `/api/projects/${encodeURIComponent(a.project_id)}/thumbnail`;
    if (a.t === undefined) {
      const { picks } = await api.json<{ picks: { t: number; file: string }[] }>('GET', `${at}/picks`), images = await Promise.all(picks.map((p) => api.image(`/api/thumb/${p.file}`, {})));
      return { content: picks.flatMap((p, i) => [{ type: 'text' as const, text: `t = ${p.t}` }, { type: 'image' as const, data: images[i]!.toString('base64'), mimeType: 'image/jpeg' }]).concat({ type: 'text' as const, text: 'Nothing is saved yet. Call make_thumbnail again with one of these t values and a title.' } as never) };
    }
    const { yaw, pitch, fov, lens, cut_out: c } = a, view = Object.fromEntries(Object.entries({ yaw, pitch, fov, lens }).filter(([, v]) => v !== undefined)), back = c?.background ?? 'same';
    const design = {
      t: a.t, title: a.title, sub: a.subtitle, preset: a.style, accent: a.accent, scale: a.text_scale, move: a.text_move, erase: a.erase, view: Object.keys(view).length ? view : null, ...(a.crop && { crop: a.crop }),
      ...(c && { subject: { model: c.what === 'person' ? 'orang' : 'teliti', x: c.x, y: c.y, scale: c.scale, outline: c.outline ? '#ffffff' : null, front: c.over_text } }), ...(back.startsWith('#') ? { back: 'warna', backColor: back } : { back: { same: 'asli', blur: 'buram', dark: 'gelap' }[back] }),
      extras: a.marks.map((m) => ({ ...m, kind: { arrow: 'panah', circle: 'lingkaran', 360: '360', burst: 'ledakan' }[m.kind] })),
    };
    const f = await api.json<ExportFile & { notes?: string[] }>('POST', at, { design });
    return show(await api.image(f.url, {}), `Thumbnail saved: ${f.path} (${mb(f.size)}).${f.notes?.length ? `\nCHECK THESE: ${f.notes.join(' ')}` : ''}\nIs the title readable and the subject free of text? If not, try another t, yaw or style.`);
  });

  tool('youtube_package', {
    title: 'Paket YouTube', kind: 'add',
    input: { project_id: projectId, title: z.string().max(100).optional().describe('your title idea; without it one is made from the project'), about: z.string().max(1500).optional().describe('1-3 sentences on what the viewer will see, in the language of the video'), language: z.enum(['id', 'en']).default('id') },
    description: 'Prepare everything to type or paste on YouTube: title, description with chapters and credits, tags, a subtitle file (one per language when the captions were translated), and a checklist of problems (licences, chapters, 360 metadata). It does not upload anything; the user does that.',
  }, async (a) => {
    const { project_id, ...b } = a, r = await api.json<{ title: string; description: string; tags: string[]; chapters: { t: number; name: string }[]; checks: { ok: boolean; text: string }[]; srt: { file: string; url: string; language?: string } | null; srt2?: { file: string; url: string; language: string } | null }>('POST', `/api/projects/${encodeURIComponent(project_id)}/youtube`, b);
    const files = r.srt ? await api.json<ExportFile[]>('GET', '/api/exports').catch(() => []) : [], where = (s: { file: string; language?: string } | null | undefined) => s && `${files.find((x) => x.file === s.file)?.path || `${s.file} in the exports folder`}${s.language ? ` (${s.language})` : ''}`;
    const subtitles = [where(r.srt), where(r.srt2)].filter(Boolean).join('\n');
    return say(`TITLE\n${r.title}\n\nDESCRIPTION\n${r.description}\n\nTAGS\n${r.tags.join(', ')}\n\nCHECKLIST\n${r.checks.map((c) => `${c.ok ? 'ok ' : '!! '}${c.text}`).join('\n')}${subtitles ? `\n\nSUBTITLES\n${subtitles}` : ''}\n\nTell the user about every "!!" line.`, { ...r });
  });

  tool('update_project', {
    title: 'Atur proyek', kind: 'change',
    input: {
      project_id: projectId, name: z.string().min(1).max(200).optional(), preset: z.enum(presets).optional().describe('canvas shape'), fps: z.union([z.literal(24), z.literal(25), z.literal(29.97), z.literal(30), z.literal(50), z.literal(59.94), z.literal(60)]).optional(),
      background: Background.optional().describe('visible behind scaled-down or "contain" scenes: {"type":"color","color":"#101014"} | {"type":"gradient","from":"#..","to":"#..","angle":180} | {"type":"blur","amount":0.6} | {"type":"image","mediaId":"med_.."}'),
      ducking: z.strictObject({ enabled: z.boolean().optional(), amount: z.number().min(0).max(1).optional(), mode: z.enum(['speech', 'block']).optional(), clips: z.boolean().optional(), attack: z.number().min(0.02).max(3).optional(), release: z.number().min(0.02).max(5).optional() }).optional().describe('lower music and clip sound while a voice over speaks; amount 0-1, default 0.7. mode speech = only while words are heard, block = during the whole voice over. clips = speech inside the footage lowers the music too. attack/release = seconds to go down and back up'),
      output: z.enum(['flat', '360']).optional().describe('360 = a video for YouTube 360 where viewers look around by themselves; flat = normal video (default). Decides what export_project and youtube_package do by default'),
      loudness: z.enum(['youtube', 'off']).optional().describe('youtube (default) = match the final volume to YouTube, -14 LUFS'),
      look: LayerSpec.optional(),
      tracks: z.partialRecord(z.enum(TRACKS), z.strictObject({ muted: z.boolean().optional(), solo: z.boolean().optional(), hidden: z.boolean().optional(), locked: z.boolean().optional() })).optional().describe('whole tracks: {"music":{"muted":true}}. muted/solo = sound, hidden = picture (overlay = texts, images and small videos; video = the scenes), locked = protected from edits. Applies to preview and export'),
      marked_range: z.strictObject({ from: z.number().min(0), to: z.number().positive() }).nullable().optional().describe('in and out point on the timeline ruler, TIMELINE seconds; null = clear. export_project {"part":"marked"} exports just this'),
    },
    description: 'Change settings of the whole project: name, canvas shape, frame rate, background, automatic volume ducking, normal or 360 output, one colour look for the whole video, loudness, tracks (mute, solo, hide, lock), marked part. After switching between landscape and portrait, check aim and texts with check_frames.',
  }, async (a) => {
    const { project: p, media } = await load(a.project_id), size = a.preset && CANVAS_PRESETS[a.preset];
    const canvas = defined({ ...(size ? { width: size.width, height: size.height } : {}), fps: a.fps, background: a.background });
    const op = defined({ name: a.name, output: a.output, loudness: a.loudness, ducking: a.ducking && defined(a.ducking), canvas: Object.keys(canvas).length ? canvas : undefined, range: a.marked_range, master: a.look && layerPatch(a.look) }), tracks = Object.entries(a.tracks ?? {}) as [TrackId, Partial<Track>][];
    if (!Object.keys(op).length && !tracks.length) throw new ToolError('Nothing to change: give name, preset, fps, background, ducking, output, look, loudness, tracks or marked_range.');
    const ops: OpInput[] = [...(Object.keys(op).length ? [{ op: 'project.update', ...op } as OpInput] : []), ...tracks.map(([track, patch]): OpInput => ({ op: 'track.update', track, patch: defined(patch) }))], settings = ops.length;
    // Bentuk layar berubah: geser teks yang tadinya utuh supaya tidak terpotong tepi.
    if (size) for (const o of p.overlays) if (o.type === 'text') {
      const keep = (v: number, w: number) => (w > 0.94 ? 0.5 : Math.round(Math.max(0.03 + w / 2, Math.min(0.97 - w / 2, v)) * 1000) / 1000), b = textBox(o, size.width, size.height), old = textBox(o, p.canvas.width, p.canvas.height);
      const x = Math.abs(o.x - 0.5) + old.w / 2 <= 0.5 ? keep(o.x, b.w) : o.x, y = Math.abs(o.y - 0.5) + old.h / 2 <= 0.5 ? keep(o.y, b.h) : o.y;
      if (x !== o.x || y !== o.y) ops.push({ op: 'overlay.update', id: o.id, patch: { x, y } });
    }
    return (await commit(p, media, ops, { note: `Project settings updated.${ops.length > settings ? ` ${ops.length - settings} text(s) nudged to stay inside the new canvas.` : ''}` })).result;
  });

  tool('apply_operations', {
    title: 'Operasi mentah', kind: 'change',
    input: { project_id: projectId, operations: z.array(z.record(z.string(), z.unknown())).min(1).max(500).describe('objects with an `op` field; the full list is in the resource editor360://guide'), ripple: ripple.default(false) },
    description: 'Escape hatch for bulk or unusual edits: apply raw timeline operations, all or nothing, as one undo step. Prefer the other tools; they check more. Examples: {"op":"clip.update","id":"clip_x","patch":{"grade":{"exposure":1.3}}} · {"op":"camera.set","id":"clip_x","key":{"t":3.2,"yaw":40,"pitch":0,"fov":80}} (t = source time) · {"op":"overlay.update","id":"ovl_x","patch":{"color":"#ffd60a"}}.',
  }, async (a) => { const { project: p, media } = await load(a.project_id); return (await commit(p, media, a.operations as unknown as OpInput[], { note: `${a.operations.length} operation(s) applied.`, ripple: a.ripple })).result; });

  tool('undo_redo', {
    title: 'Undo/redo dan versi', kind: 'change',
    input: {
      project_id: projectId, action: z.enum(['undo', 'redo', 'list_versions', 'save_version', 'restore_version']), steps: z.number().int().min(1).max(20).default(1).describe('undo and redo only'),
      name: z.string().trim().min(1).max(80).optional().describe('save_version: a name the user will recognise, e.g. "before shortening"'), version_id: z.string().optional().describe('restore_version: id from list_versions'),
      restore_as: z.enum(['copy', 'replace']).default('copy').describe('copy = open the old version as a new project and leave this one alone. replace = put it back in this project; the current state is kept as a version first'),
    },
    description: 'Step back or forward through the edit history, or go back to an older version. One tool call that edited the project = one step. The history is shared with the user, so undo may also revert what they did by hand last. Versions survive a restart: the editor saves one by itself every few minutes of editing, and save_version keeps a named one for good, useful right before a big rework.',
  }, async (a) => {
    const at = `/api/projects/${encodeURIComponent(a.project_id)}/versions`;
    if (a.action === 'list_versions' || a.action === 'save_version') {
      if (a.action === 'save_version' && !a.name) throw new ToolError('save_version needs "name".');
      const list = await api.json<Version[]>(a.action === 'save_version' ? 'POST' : 'GET', at, a.action === 'save_version' ? { name: a.name } : undefined);
      return say(`${a.action === 'save_version' ? `Saved "${a.name}".\n\n` : ''}VERSIONS, newest first\n${list.slice(0, 40).map((v) => `- ${v.id} ${v.at}${v.name ? ` "${v.name}"` : ' (automatic)'}: ${v.clips} scene(s), ${clock(v.duration)}`).join('\n') || '(none yet)'}`, { versions: list.slice(0, 40).map(({ id, at: saved, kind, name, clips, duration }) => ({ id, at: saved, kind, ...(name ? { name } : {}), scenes: clips, duration: r2(duration) })) });
    }
    if (a.action === 'restore_version') {
      if (!a.version_id) throw new ToolError('restore_version needs "version_id"; see list_versions.');
      const back = await api.json<ProjectView>('POST', `${at}/${encodeURIComponent(a.version_id)}/restore`, { as: a.restore_as, origin: ORIGIN }), d = describe(back.project, await allMedia(), back);
      return say(`${a.restore_as === 'copy' ? `Opened as a new project: ${back.project.id}. The original is unchanged.` : 'Restored. The state from before is kept as a version, and undo also works.'}\n\n${d.text}`, d.data);
    }
    let v: ProjectView | null = null, done = 0;
    for (; done < a.steps; done++) try { v = await api.json<ProjectView>('POST', `/api/projects/${encodeURIComponent(a.project_id)}/${a.action}`, { origin: ORIGIN }); } catch (e) { if (!v) throw e; break; }
    const d = describe(v!.project, await allMedia(), v!);
    return say(`${a.action}: ${done} step(s).\n\n${d.text}`, d.data);
  });

  // ------------------------------------------------ HASIL ------------------------------------------------

  tool('export_project', {
    title: 'Ekspor video', kind: 'add',
    input: {
      project_id: projectId, quality: z.enum(['high', 'medium', 'small']).default('high'), mode: z.enum(['flat', '360']).optional().describe('default: the project output setting. flat = normal video as edited. 360 = full panorama with 360 metadata for YouTube; the viewer looks around, so camera moves are ignored and only the opening yaw of each scene counts (it becomes the front)'),
      scale: z.union([z.literal(0.5), z.literal(1), z.literal(2)]).default(1).describe('flat only: 0.5 = quick draft'), width: z.union([z.literal(3840), z.literal(5760), z.literal(7680)]).optional().describe('360 only: panorama width; default 3840. 5760 looks clearly sharper on YouTube 360 and takes longer'),
      part: z.union([z.literal('marked'), z.strictObject({ from: z.number().min(0), to: z.number().positive() })]).optional().describe('only this piece of the timeline, e.g. to try a section: {"from":12,"to":20} in TIMELINE seconds, or "marked" = the in and out point the user set. Already rendered parts are reused'), ten_bit: z.boolean().default(false).describe('10-bit HEVC: smoother skies, for a file that will be edited again; some phones and older apps cannot play it'),
      format: z.enum(Object.keys(OUTPUTS) as [OutputFormat, ...OutputFormat[]]).optional().describe('default mp4 (H.264, plays everywhere). hevc or av1 = smaller file, newer devices only. master = near lossless H.264, prores = ProRes 422 HQ, both for editing further. gif, webp = short loop without sound (30 s at most, use part). mp3, m4a, wav = sound only. png, jpg = one still, see still_at'),
      size: z.number().int().min(120).max(4320).optional().describe('shortest side of the result in pixels: 1080 = Full HD, 720 = HD. Default: the project size. Not for 360'), fps: z.number().min(1).max(60).optional().describe('default: the project frame rate'),
      max_mb: z.number().min(0.2).max(1e6).optional().describe('mp4 only: keep the file under this size, e.g. 16 for WhatsApp; the picture gets smaller when needed'),
      split: z.enum(Object.keys(SPLITS) as [keyof typeof SPLITS, ...(keyof typeof SPLITS)[]]).optional().describe('one file per chapter, marker or scene'), still_at: z.number().min(0).optional().describe('png and jpg only: TIMELINE second of the still'), wait_seconds: wait,
    },
    description: 'Render the project to a file in the exports folder: MP4 by default, or another format, only the sound, a GIF, or one file per chapter. The finished video is checked (length, picture, sound level) and problems are listed. Runs as a job: returns the file path when finished in time, otherwise a job id for check_jobs. Never overwrites earlier exports.',
  }, async (a, extra) => {
    const { project, media } = await load(a.project_id), w = diagnose(project, media);
    if (!project.clips.length) throw new ToolError('The project has no scenes to export.');
    if (a.still_at !== undefined && (!a.format || kindOf(a.format) !== 'still')) throw new ToolError('still_at only works with format png or jpg.');
    if (a.max_mb !== undefined && a.format && a.format !== 'mp4') throw new ToolError('max_mb only works with format mp4.');
    const extraOptions = { ...(a.format ? { format: a.format } : {}), ...(a.size ? { size: a.size } : {}), ...(a.fps ? { fps: a.fps } : {}), ...(a.max_mb ? { targetBytes: Math.round(a.max_mb * 1e6) } : {}), ...(a.split ? { split: a.split } : {}), ...(a.still_at !== undefined ? { t: a.still_at } : {}) };
    const j = await api.json<Job>('POST', `/api/projects/${encodeURIComponent(a.project_id)}/export`, { quality: a.quality, scale: a.scale, ...(a.mode ? { mode: a.mode } : {}), ...(a.width ? { width: a.width } : {}), ...(a.part ? { range: a.part } : {}), ...(a.ten_bit ? { depth: 10 } : {}), ...extraOptions });
    return jobResult(await waitJob(j.id, a.wait_seconds, extra), w.length ? `Exporting, but check these:\n${w.map((x) => `! ${x}`).join('\n')}\n\n` : '');
  });

  tool('convert_media', {
    title: 'Konversi file', kind: 'add',
    input: {
      media_id: mediaId, format: z.enum(['mp4-360-4k', 'mp4-360-8k', 'mov-prores-360', 'mp4-flat-1080', 'street-view']).describe('street-view: 360 MP4 plus a .gpx with the same name for Google Street View Studio; needs project_id of a project with a GPS track (add_image route). mp4-360-4k: 3840x1920 H.264 panorama, plays and edits everywhere. mp4-360-8k: 7680x3840 H.265, best quality. mov-prores-360: ProRes for professional editors, very large file. mp4-flat-1080: normal 16:9 video looking straight ahead'),
      stabilization: stab.default('lock'), project_id: projectId.optional().describe('street-view only'), from: sec.optional().describe('street-view: SOURCE start; Google wants 2 to 60 minutes'), to: sec.optional().describe('street-view: SOURCE end'), wait_seconds: wait,
    },
    description: 'Convert a whole clip (for example .insv) to a format other apps can open, without editing it. The original is untouched. For edited video use export_project.',
  }, async (a, extra) => {
    const m = await getMedia(a.media_id);
    if (a.format === 'street-view') {
      if (!a.project_id) throw new Error('street-view needs project_id');
      const j = await waitJob((await api.json<Job>('POST', `/api/projects/${encodeURIComponent(a.project_id)}/streetview/video`, { mediaId: m.id, stab: a.stabilization, ...(a.from !== undefined && { from: a.from }), ...(a.to !== undefined && { to: a.to }) })).id, a.wait_seconds, extra), checks = (j.result as { checks?: { ok: boolean; text: string }[] } | undefined)?.checks ?? [];
      return jobResult(j, checks.length ? `${checks.map((c) => `${c.ok ? 'ok ' : '!! '}${c.text}`).join('\n')}\nThe user uploads the MP4 in Street View Studio, then the .gpx through More, Upload GPX file.\n` : '');
    }
    return jobResult(await waitJob((await api.json<Job>('POST', '/api/convert', { mediaId: m.id, format: a.format, stabilization: a.stabilization })).id, a.wait_seconds, extra));
  });

  tool('check_jobs', {
    title: 'Cek pekerjaan', kind: 'look',
    input: { id: z.string().optional().describe('job id, or a media id that is still being prepared; leave out to list recent jobs and finished files'), wait_seconds: wait },
    description: 'Progress of an export, conversion, import or analysis. With an id it waits until that one is finished (up to wait_seconds). Without an id it lists recent jobs and all exported files with their paths.',
  }, async (a, extra) => {
    if (a.id?.startsWith('med_')) return mediaResult(await waitMedia(a.id, a.wait_seconds, extra));
    if (a.id) return jobResult(await waitJob(a.id, a.wait_seconds, extra));
    const [jobs, files, queue] = await Promise.all([api.json<Job[]>('GET', '/api/jobs'), api.json<ExportFile[]>('GET', '/api/exports'), api.json<{ paused: boolean; order: string[] }>('GET', '/api/queue')]);
    return say(`${queue.paused ? 'The export queue is PAUSED. cancel_job {"action":"resume_queue"} continues it.\n\n' : ''}JOBS\n${jobs.slice(0, 15).map((j) => `- ${jobLine(j)}`).join('\n') || '(none)'}\n\nEXPORTED FILES\n${files.slice(0, 40).map((f) => `- ${f.path} (${mb(f.size)}, ${f.createdAt})`).join('\n') || '(none)'}`, { queue_paused: queue.paused, jobs: jobs.slice(0, 15).map(jobData), exports: files.slice(0, 40).map(({ path, size, createdAt }) => ({ path, size, created_at: createdAt })) });
  });

  tool('cancel_job', {
    title: 'Batalkan pekerjaan atau atur antrean', kind: 'change',
    input: { job_id: z.string().min(1).optional().describe('needed for cancel and do_first'), action: z.enum(['cancel', 'do_first', 'pause_queue', 'resume_queue']).default('cancel').describe('do_first = move a waiting export to the front. pause_queue = stop exporting for now and keep the finished parts; resume_queue continues where it stopped') },
    description: 'Stop a queued or running export or conversion that you started, or arrange the export queue. After a restart of the editor unfinished exports wait in a paused queue.',
  }, async (a, extra) => {
    if (a.action === 'pause_queue' || a.action === 'resume_queue') { const q = await api.json<{ paused: boolean; order: string[] }>('POST', '/api/queue', { paused: a.action === 'pause_queue' }); return say(`Queue ${q.paused ? 'paused' : 'running'}, ${q.order.length} export(s) waiting.`, { queue_paused: q.paused, waiting: q.order }); }
    if (!a.job_id) throw new ToolError(`${a.action} needs "job_id"; see check_jobs.`);
    if (a.action === 'do_first') { const q = await api.json<{ paused: boolean; order: string[] }>('POST', '/api/queue', { order: [a.job_id] }); if (!q.order.includes(a.job_id)) throw new ToolError(`Job "${a.job_id}" is not waiting in the queue.`); return say(`Order now: ${q.order.join(', ')}`, { queue_paused: q.paused, waiting: q.order }); }
    await api.json<Job>('POST', `/api/jobs/${encodeURIComponent(a.job_id)}/cancel`, {}); return jobResult(await waitJob(a.job_id, 5, extra));
  });

  // ------------------------------------------------ PANDUAN ------------------------------------------------

  server.registerResource('guide', 'editor360://guide', { title: 'Panduan mengedit dari skenario', description: 'How to plan, aim, build and check a video, with an example and all raw operations', mimeType: 'text/markdown' }, (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: GUIDE }] }));
  server.registerPrompt('edit_skenario', {
    title: 'Edit video dari skenario', description: 'Ubah skenario (naskah, daftar scene, atau ide singkat) menjadi video jadi di Wastra Video',
    argsSchema: { skenario: z.string().describe('naskah, daftar scene, atau ide videonya'), format: z.string().optional().describe('mis. "TikTok 9:16" atau "YouTube 16:9"'), durasi: z.string().optional().describe('mis. "30 detik"') },
  }, (a) => ({ messages: [{ role: 'user', content: { type: 'text', text: scenarioPrompt(a) } }, { role: 'user', content: { type: 'text', text: `Panduan alat:\n\n${GUIDE}` } }] }));
  return server;
}

/** Streamable HTTP tanpa sesi: tiap permintaan berdiri sendiri, jadi editor bisa di-restart tanpa memutus agent. */
export async function handleMcpRequest(req: IncomingMessage, res: ServerResponse, baseUrl: string): Promise<void> {
  const refuse = (status: number, message: string) => { res.writeHead(status, { 'content-type': 'application/json', ...(status === 405 ? { allow: 'POST' } : {}) }).end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null })); };
  const local = (h: string | undefined) => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(h ?? '');
  const from = req.headers.origin;
  // Cegah halaman web lain memerintah editor lewat browser (DNS rebinding / CSRF).
  if (!local(req.headers.host) || (from && !(URL.canParse(from) && local(new URL(from).host)))) return refuse(403, 'Only programs on this computer may connect.');
  if (req.method !== 'POST') return refuse(405, 'This MCP server is stateless: use POST.');
  const server = createMcpServer(baseUrl), transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => { void transport.close(); void server.close(); });
  await server.connect(transport as Parameters<McpServer['connect']>[0]);
  await transport.handleRequest(req, res);
}
