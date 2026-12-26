/** Alamat server untuk fitur v2 (lihat docs/FITUR-V2.md). */
import type { Censor, Clip, Derived, Grade, Job, Matte, Media } from '../../../../shared/project.ts';
import type { OpInput } from '../../../../shared/ops.ts';
import type { MediaSpeech } from '../../../../shared/speech.ts';
import type { ThumbDesign } from '../../../../shared/thumb.ts';
import { ApiError, CLIENT_ID, type ProjectState, type Stabilization } from '../../lib/api.ts';

/** Rute belum dikenal server: biasanya aplikasi belum dimulai ulang setelah diperbarui. */
export class FeatureMissing extends Error {
  constructor() { super('Fitur ini belum aktif di aplikasi yang sedang berjalan. Tutup jendela hitam Wastra Video, buka lagi lewat start.bat, lalu muat ulang halaman ini.'); }
}

export async function call<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch {
    throw new ApiError('Server editor tidak bisa dihubungi. Pastikan aplikasinya masih berjalan.', 0);
  }
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (res.ok) return data as T;
  const message = (data as { error?: string } | null)?.error, extra = (data as { extra?: string } | null)?.extra;
  if (res.status === 405 || (res.status === 404 && (!message || message.startsWith('Alamat ')))) throw new FeatureMissing();
  throw new ApiError(message ?? `Permintaan gagal (${res.status})`, res.status, extra);
}
const id = encodeURIComponent, origin = CLIENT_ID;

export interface Point { t: number; yaw: number; pitch: number }
export interface TrackKey extends Point { size: number; score: number }
export interface TrackResult { keys: TrackKey[]; lost: [number, number] | null; lostRanges?: [number, number][] }
export interface Detected { kind: 'face' | 'person'; yaw: number; pitch: number; size: number; score: number }
export interface SavedFile { file: string; path: string; url: string; size: number }
export interface Beats { bpm: number; beats: number[]; strong: number[] }
export interface Sfx { id: string; name: string; category: string; duration: number; url: string }
/** Kata yang sudah dikenali per media; missing = detik rekaman yang belum pernah didengarkan. */
export interface Speech { language: string; media: Record<string, MediaSpeech>; missing: number; exact: boolean }
export interface AutoEditResult { summary: string; scenes: { clipId: string; reason: string }[] }
export interface YouTubePack {
  title: string;
  description: string;
  tags: string[] | string;
  chapters: { t: number; name: string }[];
  checks: { ok: boolean; text: string }[];
  srt: { file: string; url: string; language: 'id' | 'en' } | null;
  /** terjemahannya, bila teksnya sudah diterjemahkan */
  srt2: { file: string; url: string; language: 'id' | 'en' } | null;
}
export type EditStyle = 'santai' | 'energik' | 'sinematik';
export interface ThumbBase { frame: string; subject: string | null; behind: string | null; box: { x: number; y: number; width: number; height: number } | null }
export interface ThumbPick { t: number; score: number; file: string }
export const thumbUrl = (file: string) => `/api/thumb/${file}`;
export interface PhotoView { t: number; yaw: number; pitch: number; roll: number; fov: number; lens: number; stab: Stabilization; w: number; h: number; projection?: 'equirect' }

export const v2 = {
  job: (j: string) => call<Job>('GET', `/jobs/${id(j)}`),

  track: (m: string, o: { t: number; yaw: number; pitch: number; size: number; from?: number; to?: number; stabilization?: Stabilization }) => call<Job>('POST', `/media/${id(m)}/track`, o),
  steady: (m: string) => call<Job>('POST', `/media/${id(m)}/steady`, {}),
  derive: (m: string, o: { kind: Derived['kind']; start: number; end: number; factor?: number; sound?: boolean; method?: 'auto' | 'basic' }) => call<Job>('POST', `/media/${id(m)}/derive`, o),
  media: (m: string) => call<Media>('GET', `/media/${id(m)}`),
  /** ai = model gambar antara sudah terpasang */
  slowmo: () => call<{ ai: boolean }>('GET', '/slowmo'),
  matte: (m: string, o: { model: Matte['model']; start: number; end: number }) => call<Job>('POST', `/media/${id(m)}/matte`, o),
  matteStatus: () => call<{ ready: boolean; gpu: boolean; hint: string | null }>('GET', '/matte'),
  detect: (m: string, o: { t: number; kinds?: Detected['kind'][]; stabilization?: Stabilization }) => call<{ items: Detected[] }>('POST', `/media/${id(m)}/detect`, o),
  autoCensor: (m: string, o: { from?: number; to?: number; stabilization?: Stabilization }) => call<Job>('POST', `/media/${id(m)}/auto-censor`, o),
  autoGrade: (m: string, o: { t?: number; yaw?: number; pitch?: number; fov?: number }) => call<{ grade: Partial<Grade>; color: { white: [number, number, number] | null } }>('POST', `/media/${id(m)}/auto-grade`, o),
  autoEdit: (p: string, o: { mediaIds: string[]; duration: number; musicId?: string; style?: EditStyle }) => call<Job>('POST', `/projects/${id(p)}/auto-edit`, { ...o, origin }),

  autoCaptions: (p: string, o: { language: 'id' | 'en' | 'auto'; source: 'all' | 'voice' | 'clips' }) => call<Job>('POST', `/projects/${id(p)}/captions/auto`, { ...o, origin }),
  speech: (p: string, language: 'id' | 'en' | 'auto') => call<Speech>('GET', `/projects/${id(p)}/speech?language=${language}`),
  listen: (p: string, language: 'id' | 'en' | 'auto') => call<Job>('POST', `/projects/${id(p)}/speech`, { language }),
  importSrt: (p: string, srt: string) => call<ProjectState>('POST', `/projects/${id(p)}/captions/import`, { srt, origin }),
  exportCaptions: (p: string, kind: 'srt' | 'vtt', text: 'main' | 'second' | 'both') => call<string>('GET', `/projects/${id(p)}/captions.${kind}?text=${text}`),
  translateStatus: () => call<{ ready: boolean; hint: string | null }>('GET', '/translate'),
  translateCaptions: (p: string, o: { to: 'id' | 'en'; all: boolean }) => call<Job>('POST', `/projects/${id(p)}/captions/translate`, { ...o, origin }),
  beats: (m: string) => call<Beats>('POST', `/media/${id(m)}/beats`, {}),
  sfx: () => call<Sfx[]>('GET', '/sfx'),
  tracks: (m: string) => call<{ tracks: { name: string; channels: number }[] }>('POST', `/media/${id(m)}/tracks`, {}),
  sync: (m: string, other: string) => call<{ offset: number; rate: number; confidence: number }>('POST', `/media/${id(m)}/sync`, { with: other }),
  loudness: (p: string, ids?: string[]) => call<{ target: number; quiet: number; short: number; items: { id: string; lufs: number; volume: number }[]; ops: OpInput[] }>('POST', `/projects/${id(p)}/loudness`, { ids }),
  useSfx: (s: string) => call<Media>('POST', `/sfx/${id(s)}/use`, {}),

  thumbnail: (p: string, design: ThumbDesign) => call<SavedFile>('POST', `/projects/${id(p)}/thumbnail`, { design }),
  thumbBase: (p: string, design: ThumbDesign) => call<ThumbBase>('POST', `/projects/${id(p)}/thumbnail/base`, { design }),
  thumbPicks: (p: string) => call<{ picks: ThumbPick[] }>('GET', `/projects/${id(p)}/thumbnail/picks`),
  youtube: (p: string, o: { title?: string; about?: string; language?: 'id' | 'en'; is360?: boolean }) => call<YouTubePack>('POST', `/projects/${id(p)}/youtube`, o),
  export: (p: string, o: { quality: 'high' | 'medium' | 'small'; mode: 'flat' | '360'; scale?: 0.5 | 1 | 2; width?: 3840 | 5760 | 7680 }) => call<Job>('POST', `/projects/${id(p)}/export`, o),
  photo: (m: string, o: PhotoView) => call<SavedFile>('POST', `/media/${id(m)}/photo`, o),
  freeze: (m: string, o: { t: number; stabilization?: Stabilization; steady?: Clip['steady']; optics?: Clip['optics'] }) => call<Media>('POST', `/media/${id(m)}/freeze`, o),
};
export type AutoCensorResult = { censors: Censor[] };
