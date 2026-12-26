import { create } from 'zustand';

export type LeftTab = 'media' | 'text' | 'music' | 'voice' | 'background' | 'captions' | 'smart' | 'sound';
export type VoiceMode = 'record' | 'type' | 'file';
export type Dialog = 'export' | 'shortcuts' | 'agent' | 'storage' | 'youtube' | 'shorts' | 'autoedit' | 'photo' | 'viewer' | 'setup' | 'report' | 'board' | 'pastelook' | 'media' | 'queue' | 'versions' | 'streetview' | null;
/** tinggi trek timeline */
export type RowSize = 's' | 'm' | 'l';
export type KeyStyle = 'wastra' | 'premiere';
export interface Toast { id: number; tone: 'info' | 'success' | 'error'; text: string; action?: { label: string; run: () => void }; key?: string }

interface Sizes { left: number; right: number; timeline: number }
const saved = <T>(key: string, fallback: T): T => {
  try { return { ...fallback, ...JSON.parse(localStorage.getItem(key) ?? '{}') }; } catch { return fallback; }
};

type TimelinePrefs = Pick<UiState, 'snap' | 'ripple' | 'rows' | 'keys'>;
interface UiState {
  tab: LeftTab;
  /** bagian yang terbuka di panel Teks */
  titleTab: 'template' | 'text' | 'shape' | 'image';
  dialog: Dialog;
  sizes: Sizes;
  /** piksel per detik di timeline */
  zoom: number;
  snap: boolean;
  /** teks, suara, dan penanda ikut bergeser bersama klipnya */
  ripple: boolean;
  rows: RowSize;
  /** gaya pintasan keyboard */
  keys: KeyStyle;
  minimap: boolean;
  /** saat berhenti, tampilkan hasil render asli yang lebih tajam */
  sharp: boolean;
  /** pengukur suara di samping preview */
  meter: boolean;
  toasts: Toast[];
  /** klip yang animasi kameranya sudah dimulai lewat tombol keyframe */
  armed: Record<string, true>;
  guides: { v: number | null; h: number | null };
  /** garis area aman di preview */
  safe: boolean;
  /** id teks yang sedang diketik langsung di preview */
  typing: string | null;
  /** mode penonton: pandangan video 360 digeser bebas, proyek tidak berubah */
  looking: boolean;
  /** id video kecil yang sedang diarahkan dengan menggeser isinya */
  aim: string | null;
  /** naik setiap kali kolom isi teks perlu difokuskan */
  focusText: number;
  voiceMode: VoiceMode;
  /** naskah text-to-speech yang sedang ditulis; tetap ada walau panel ditutup */
  script: string;
}
export const useUi = create<UiState>(() => ({
  tab: 'media',
  titleTab: 'template',
  dialog: null,
  sizes: saved<Sizes>('editor360.sizes', { left: 272, right: 296, timeline: Math.round(Math.min(350, Math.max(268, innerHeight * 0.32))) }),
  zoom: 40,
  ...saved<TimelinePrefs>('editor360.timeline', { snap: true, ripple: true, rows: 'm', keys: 'wastra' }),
  ...saved('editor360.preview', { minimap: true, sharp: true, safe: false, meter: true }),
  toasts: [],
  armed: {},
  guides: { v: null, h: null },
  typing: null,
  looking: false,
  aim: null,
  focusText: 0,
  voiceMode: 'record',
  script: '',
}));
export const setUi = useUi.setState;

export function setSize(key: keyof Sizes, value: number) {
  const sizes = { ...useUi.getState().sizes, [key]: Math.round(value) };
  setUi({ sizes });
  try { localStorage.setItem('editor360.sizes', JSON.stringify(sizes)); } catch { /* penyimpanan penuh */ }
}

export function setPreview(patch: Partial<Pick<UiState, 'minimap' | 'sharp' | 'safe' | 'meter'>>) {
  setUi(patch);
  const { minimap, sharp, safe, meter } = useUi.getState();
  try { localStorage.setItem('editor360.preview', JSON.stringify({ minimap, sharp, safe, meter })); } catch { /* penyimpanan penuh */ }
}

export function setTimeline(patch: Partial<TimelinePrefs>) {
  setUi(patch);
  const { snap, ripple, rows, keys } = useUi.getState();
  try { localStorage.setItem('editor360.timeline', JSON.stringify({ snap, ripple, rows, keys })); } catch { /* penyimpanan penuh */ }
}

let seq = 0;
export function toast(text: string, o: Partial<Omit<Toast, 'id' | 'text'>> & { ms?: number } = {}) {
  const id = ++seq, { ms, ...rest } = o;
  const t: Toast = { id, text, tone: 'info', ...rest };
  setUi((s) => ({ toasts: [...s.toasts.filter((x) => !t.key || x.key !== t.key), t].slice(-4) }));
  setTimeout(() => closeToast(id), ms ?? (t.tone === 'error' ? 8000 : 4500));
}
export const closeToast = (id: number) => setUi((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
/** Galat yang sama tidak ditumpuk: yang baru menggantikan yang lama. */
export const toastError = (e: unknown) => toast(e instanceof Error ? e.message : String(e), {
  tone: 'error', key: `galat ${e instanceof Error ? e.message : String(e)}`, ...((e as { extra?: string } | null)?.extra ? { action: { label: 'Pasang', run: () => setUi({ dialog: 'setup' }) }, ms: 15_000 } : {}),
});
