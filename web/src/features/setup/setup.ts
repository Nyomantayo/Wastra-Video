/** Data “Komputer & fitur”: hasil pemeriksaan komputer, fitur pilihan, dan versi baru. */
import { create } from 'zustand';
import type { BrowserInfo, ExtraInfo, PcInfo } from '../../../../shared/pc.ts';
import type { Job } from '../../../../shared/project.ts';
import { api, call } from '../../lib/api.ts';
import { useApp } from '../../state/app.ts';
import { toast, toastError } from '../../state/ui.ts';

export interface Update { current: string; enabled: boolean; latest: { version: string; url: string } | null }
interface State { pc: PcInfo | null; extras: ExtraInfo[] | null; update: Update | null; checking: boolean; error: string | null }
export const useSetup = create<State>(() => ({ pc: null, extras: null, update: null, checking: false, error: null }));
const set = useSetup.setState;

/** again = baca ulang kemampuan komputer, misalnya setelah driver diperbarui. */
export async function loadSetup(again = false): Promise<void> {
  set({ checking: true, error: null });
  try {
    const pc = again ? await call<PcInfo>('POST', '/pc/check', {}) : await call<PcInfo>('GET', '/pc');
    set({ pc, extras: await call<ExtraInfo[]>('GET', '/extras') });
    useApp.setState({ health: await api.health() });
  } catch (e) { set({ error: (e as Error).message }); } finally { set({ checking: false }); }
}
const read = () => call<Update>('GET', '/update').then((update) => set({ update })).catch(() => {});
export const loadUpdate = () => { void read(); /* pemeriksaan ke internet berjalan di belakang; hasilnya dibaca sekali lagi */ setTimeout(() => void read(), 9000); };
export const setUpdates = (enabled: boolean) => call<Update>('POST', '/update', { enabled }).then((update) => set({ update })).catch(toastError);
export const checkUpdate = () => call<Update>('POST', '/update', { check: true }).then((update) => { set({ update }); if (!update.latest) toast('Kamu sudah memakai versi terbaru, atau internet sedang tidak tersambung.'); }).catch(toastError);

const jobOf = (jobs: readonly Job[], id: string) => jobs.find((j) => j.type === 'install' && (j.result as { extra?: string } | undefined)?.extra === id);
export const useInstall = (id: string) => useApp((s) => jobOf(s.jobs, id));
export const install = (id: string) => call<Job>('POST', `/extras/${encodeURIComponent(id)}/install`, {}).then((j) => useApp.setState((s) => (s.jobs.some((x) => x.id === j.id) ? s : { jobs: [j, ...s.jobs] }))).catch(toastError);
// Selesai dipasang: semua yang menunggu fitur itu langsung bisa dipakai, di panel mana pun pemakainya sedang berada.
useApp.subscribe((now, before) => {
  if (now.jobs === before.jobs) return;
  for (const j of now.jobs) if (j.type === 'install' && j.status === 'done') {
    const was = before.jobs.find((x) => x.id === j.id);
    if (!was || was.status === 'done') continue;
    toast(`${j.title.replace(/^Memasang /, '')} siap dipakai`, { tone: 'success' });
    void loadSetup();
  }
});

let browser: BrowserInfo | null = null;
export function browserInfo(): BrowserInfo {
  if (browser) return browser;
  const ua = navigator.userAgent, m = /(Edg|OPR|Firefox|Chrome)\/(\d+)/.exec(/Edg\/|OPR\//.test(ua) ? ua.replace(/Chrome\/\d+/, '') : ua) ?? /(Version)\/(\d+).*Safari/.exec(ua);
  const name = { Edg: 'Microsoft Edge', OPR: 'Opera', Firefox: 'Firefox', Chrome: 'Google Chrome', Version: 'Safari' }[m?.[1] ?? ''] ?? 'Browser ini';
  const gl = document.createElement('canvas').getContext('webgl2'), info = gl?.getExtension('WEBGL_debug_renderer_info');
  const renderer = gl ? String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : '';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return (browser = { name, version: Number(m?.[2] ?? 0), webgl2: !!gl, renderer });
}

const flag = (key: string) => ({ get: () => { try { return localStorage.getItem(key); } catch { return null; } }, set: (v: string) => { try { localStorage.setItem(key, v); } catch { /* penyimpanan penuh */ } } });
/** sambutan pertama sudah dilihat */
export const greeted = flag('wastra.sambutan');
/** versi baru yang pemberitahuannya sudah ditutup */
export const skipped = flag('wastra.versi-lewat');
