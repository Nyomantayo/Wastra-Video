/** Rekaman dari aplikasi: bentuk datanya, dan cara menaruhnya di timeline. Dipakai server, UI, dan MCP. */
import type { OpInput } from './ops.ts';
import type { Background, Canvas, Media, Project } from './project.ts';
import { layoutClips } from './timeline.ts';
import { spotsFromClicks, zoomKeys, type Click } from './zoom.ts';

export const REC_TRACKS = ['layar', 'kamera', 'mik', 'sistem'] as const;
/** layar dan kamera = gambar; mik dan sistem (suara komputer) = suara */
export type RecTrack = (typeof REC_TRACKS)[number];
export interface RecPart { track: RecTrack; width?: number; height?: number; fps?: number }
/** Saat yang ditandai pemakai selama merekam; t = detik rekaman. */
export interface RecMark { t: number }
/**
 * merekam -> menyiapkan -> siap. terputus = tab atau komputer mati di tengah jalan; yang sudah terekam menunggu dipulihkan.
 */
export type RecStatus = 'merekam' | 'terputus' | 'menyiapkan' | 'siap' | 'gagal';
export interface Recording {
  id: string;
  name: string;
  createdAt: string;
  status: RecStatus;
  /** detik yang sudah terekam */
  seconds: number;
  bytes: number;
  /** 0..1 saat menyiapkan */
  progress: number;
  error?: string;
  parts: RecPart[];
  marks: RecMark[];
  /** proyek yang sedang dibuka saat merekam */
  projectId: string | null;
  /** bagian waktu nyata yang terekam (ms sejak 1970); jeda tidak ikut */
  segments: [number, number | null][];
  /** id media hasilnya */
  media: Partial<Record<'layar' | 'kamera' | 'mik' | 'sistem', string>>;
  /** tempat klik pada gambar layar, bila zoom otomatis menyala */
  clicks: Click[];
  /** zoom otomatis diminta, tetapi kliknya tidak bisa dicatat (tab browser, atau diblokir di komputer ini) */
  noClicks?: boolean;
  /** saat (ms sejak 1970) pemakai mengeklik kendali perekam sendiri; klik itu bukan bagian dari yang diperagakan */
  ignore?: number[];
  look: RecLook;
}
/** Tampilan rekaman layar saat masuk timeline. */
export interface RecLook { frame: boolean; camera: 'bulat' | 'kotak'; zoom: boolean }
export const REC_LOOK: RecLook = { frame: true, camera: 'bulat', zoom: false };

export const FRAME = { scale: 0.9, radius: 0.028, shadow: 0.7 };
export const FRAME_BACKGROUNDS: { label: string; bg: Background }[] = [
  { label: 'Laut', bg: { type: 'gradient', from: '#17324f', to: '#2f9e8f', angle: 135 } },
  { label: 'Senja', bg: { type: 'gradient', from: '#e8553f', to: '#f2b632', angle: 135 } },
  { label: 'Anggur', bg: { type: 'gradient', from: '#3b1f4b', to: '#a4586a', angle: 135 } },
  { label: 'Malam', bg: { type: 'gradient', from: '#101314', to: '#4a5a60', angle: 160 } },
  { label: 'Pasir', bg: { type: 'gradient', from: '#f4e9d8', to: '#c98f5a', angle: 135 } },
];

type Lookup = (id: string) => Pick<Media, 'duration' | 'width' | 'height' | 'fps'> | undefined;
/** Laju frame proyek yang masih kosong mengikuti rekamannya. */
const fpsOf = (fps: number): Canvas['fps'] => (fps > 45 ? 60 : 30);

/**
 * Operasi untuk menaruh rekaman di akhir timeline: layar menjadi klip utama, kamera menjadi video kecil di pojok, dan suara
 * komputer menjadi suara sendiri, semuanya mulai pada saat yang sama. `sync` membuat ketiganya terpotong bersama-sama.
 */
export function placeRecording(p: Project, rec: Pick<Recording, 'media' | 'marks' | 'clicks' | 'look' | 'name'>, media: Lookup, newId: (prefix: string) => string): { ops: OpInput[]; start: number; clipId: string | null } {
  const main = rec.media.layar ?? rec.media.kamera, m = main ? media(main) : undefined, start = layoutClips(p.clips).at(-1)?.end ?? 0;
  const mark = (at: number): OpInput[] => rec.marks.map((x, i) => ({ op: 'marker.add', marker: { t: at + x.t, name: `Tanda ${i + 1}`, kind: 'note' } }));
  if (!main || !m) {
    // Hanya suara: ditaruh sebagai voice over di akhir voice over terakhir.
    const id = rec.media.mik ?? rec.media.sistem, a = id ? media(id) : undefined, at = p.clips.length ? start : Math.max(0, ...p.audio.filter((x) => x.kind === 'voice').map((x) => x.start + x.duration));
    return { ops: id && a ? [{ op: 'audio.add', item: { kind: 'voice', mediaId: id, name: rec.name, start: at, duration: Math.max(0.05, a.duration) } }, ...mark(at)] : [], start: at, clipId: null };
  }
  const empty = !p.clips.length, screen = !!rec.media.layar, clipId = newId('clip'), ops: OpInput[] = [], framed = screen && rec.look.frame;
  if (empty) ops.push({ op: 'project.update', canvas: { fps: fpsOf(m.fps), ...(framed ? { background: FRAME_BACKGROUNDS[0]!.bg } : {}) } });
  const camera = screen && rec.look.zoom && rec.clicks.length ? zoomKeys([], spotsFromClicks(rec.clicks, m.duration), 0, m.duration) : [];
  // Layar ditampilkan utuh: tulisan di tepinya tidak boleh terpotong.
  ops.push({ op: 'clip.add', clip: { id: clipId, mediaId: main, name: rec.name, in: 0, out: m.duration, camera, ...(screen ? { fit: 'contain' } : {}), ...(framed ? FRAME : {}) } });
  const cam = screen ? rec.media.kamera : undefined, c = cam ? media(cam) : undefined, { width: W, height: H } = p.canvas;
  if (cam && c) {
    const round = rec.look.camera === 'bulat', size = Math.min(W, H) * (round ? 0.26 : 0.24), aspect = round ? 1 : c.width / c.height, width = (size * aspect) / W, gap = Math.min(W, H) * 0.035;
    ops.push({ op: 'overlay.add', overlay: {
      type: 'video', mediaId: cam, start, in: 0, duration: Math.max(0.1, Math.min(c.duration, m.duration)), width, aspect, radius: round ? 0.5 : 0.1, x: 1 - width / 2 - gap / W, y: 1 - (size / 2 + gap) / H,
      border: { color: '#ffffff', width: 0.02 }, volume: 0, animIn: 'none', animOut: 'none', sync: main,
    } });
  }
  const sound = rec.media.sistem, s = sound ? media(sound) : undefined;
  if (sound && s) ops.push({ op: 'audio.add', item: { kind: 'sfx', mediaId: sound, name: 'Suara komputer', start, duration: Math.max(0.05, Math.min(s.duration, m.duration)), sync: main } });
  return { ops: [...ops, ...mark(start)], start, clipId };
}
