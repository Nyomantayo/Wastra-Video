/** Data dan tindakan "Edit lewat teks": kata yang diucapkan di timeline, lalu memotong video lewat kata-kata itu. */
import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type { Project } from '../../../../shared/project.ts';
import { hasSound } from '../../../../shared/sound.ts';
import { PAUSE, planCuts, wordsOnTimeline, type MediaSpeech, type Plan, type PlanOptions, type Scene, type TimelineWord } from '../../../../shared/speech.ts';
import { player } from '../../engine/player.ts';
import { getMedia, useApp } from '../../state/app.ts';
import { commit, settled, useEditor } from '../../state/editor.ts';
import { toast } from '../../state/ui.ts';
import { v2, type Speech } from '../common/api.ts';
import { done } from '../common/done.ts';
import { runTask } from '../common/tasks.tsx';

export type Language = 'id' | 'en' | 'auto';
export type Mode = 'pauses' | 'fillers' | null;
interface SpeechState {
  language: Language; data: (Speech & { projectId: string }) | null; error: string | null;
  mode: Mode; min: number; keepLong: boolean;
  /** kata pengisi yang centangnya diubah pengguna */
  ticks: Record<string, boolean>;
  /** pilihan kata: nomor urut kata pertama yang diklik dan yang terakhir */
  range: [number, number] | null;
}
const saved = (): Language => { try { const v = localStorage.getItem('ucapan-bahasa'); return v === 'en' || v === 'auto' ? v : 'id'; } catch { return 'id'; } };
export const useSpeech = create<SpeechState>(() => ({ language: saved(), data: null, error: null, mode: null, min: PAUSE.min, keepLong: true, ticks: {}, range: null }));
export const setSpeech = useSpeech.setState;
export function setLanguage(language: Language) {
  try { localStorage.setItem('ucapan-bahasa', language); } catch { /* hanya kenyamanan */ }
  setSpeech({ language, data: null, mode: null, range: null, ticks: {} });
}

const load = async (projectId: string, language: Language) => {
  try {
    const data = await v2.speech(projectId, language);
    if (useEditor.getState().project?.id === projectId && useSpeech.getState().language === language) setSpeech({ data: { ...data, projectId }, error: null });
  } catch (e) { setSpeech({ error: e instanceof Error ? e.message : String(e) }); }
};

/** Kata-kata di timeline. Yang sudah pernah didengarkan diambil dari simpanan server, jadi langsung tampil. */
export function useScenes(): { scenes: Scene[]; words: TimelineWord[]; data: Speech | null; error: string | null } {
  const id = useEditor((s) => s.project!.id), clips = useEditor((s) => s.project!.clips), audio = useEditor((s) => s.project!.audio), language = useSpeech((s) => s.language), error = useSpeech((s) => s.error);
  const raw = useSpeech((s) => s.data), data = raw?.projectId === id ? raw : null, ready = useApp((s) => s.media.filter((m) => m.status === 'ready').length);
  const key = clips.map((c) => `${c.mediaId} ${hasSound(c, audio)} ${Math.floor(c.in)} ${Math.ceil(c.out)}`).join('|');
  useEffect(() => {
    // Server harus sudah menerima perubahan terakhir, kalau tidak jawabannya untuk susunan klip yang lama.
    let timer = 0;
    const ask = () => { if (settled()) void load(id, language); else timer = window.setTimeout(ask, 150); };
    timer = window.setTimeout(ask, 80);
    return () => clearTimeout(timer);
  }, [id, key, language, ready]);
  const scenes = useMemo(() => (data ? wordsOnTimeline({ clips, audio }, (m): MediaSpeech | undefined => data.media[m]) : []), [clips, audio, data]);
  return { scenes, words: useMemo(() => scenes.flatMap((s) => s.words), [scenes]), data, error };
}
export const audible = (p: Pick<Project, 'clips' | 'audio'>) => p.clips.some((c) => hasSound(c, p.audio) && getMedia(c.mediaId)?.hasAudio);

export async function listenNow() {
  const id = useEditor.getState().project?.id, { language } = useSpeech.getState();
  if (!id) return;
  const n = await runTask('speech', 'Mendengarkan ucapan', async (c) => { const j = await c.job(() => v2.listen(id, language)); await load(id, language); return (j.result as { words?: number } | undefined)?.words ?? 0; });
  if (n === 0) toast('Tidak ada ucapan yang dikenali di klip-klip ini. Coba pilih bahasa lain.', { ms: 8000 });
}

export const seconds = (n: number) => `${n.toFixed(1).replace('.', ',')} dtk`;
export const planFor = (scenes: readonly Scene[], o: PlanOptions): Plan => planCuts(useEditor.getState().project!, scenes, o);
export function applyPlan(plan: Plan, what: string) {
  if (!plan.cuts) return;
  if (!plan.clips) { toast('Dengan pilihan ini seluruh video akan terbuang. Sisakan beberapa kata dulu.', { tone: 'error' }); return; }
  const at = Math.min(...[...plan.words.map((w) => w.at), ...plan.pauses.map((x) => x.at)]);
  player.pause();
  if (!commit(plan.ops)) return;
  player.seek(Math.max(0, at - 0.4));
  setSpeech({ range: null, mode: null, ticks: {} });
  done(`${what}. Video ${seconds(plan.saved)} lebih pendek.${plan.overlaps.length ? ' Periksa voice over: ada yang sekarang bertumpuk.' : ''}`, 10000);
}
