/** Tindakan suara yang dipakai beberapa tempat: samakan kenyaringan, cocokkan mikrofon, jalur suara. */
import { useEffect } from 'react';
import { newId, type OpInput } from '../../../../shared/ops.ts';
import type { AudioItem, Clip, Media, VolumeKey } from '../../../../shared/project.ts';
import { keyVolume, withKey } from '../../../../shared/sound.ts';
import { layoutClips, sourceAt, toTimelineTime } from '../../../../shared/timeline.ts';
import { getMedia, useApp } from '../../state/app.ts';
import { commit, selectMany, setDraft, useEditor } from '../../state/editor.ts';
import { toast } from '../../state/ui.ts';
import { v2 } from '../common/api.ts';
import { done } from '../common/done.ts';
import { runTask } from '../common/tasks.tsx';

export async function matchLoudness(ids?: string[]) {
  const id = useEditor.getState().project?.id;
  if (!id) return;
  await runTask('loudness', 'Mengukur kerasnya tiap suara', async (c) => {
    const r = await v2.loudness(id, ids);
    c.guard();
    if (r.ops.length && commit(r.ops)) done(`${r.items.length} suara disamakan ke ${r.target.toFixed(0).replace('-', '−')} LUFS${r.short ? `. ${r.short} masih lebih pelan karena rekamannya memang pelan` : ''}${r.quiet ? `. ${r.quiet} yang hampir sunyi dilewati` : ''}`, 5000);
  });
}

/** Pakai suara dari rekaman lain untuk semua potongan rekaman ini. */
export async function attachMic(clip: Clip, mic: Media) {
  const found = await runTask('sync', `Mencocokkan dengan ${mic.name}`, async (c) => { const r = await v2.sync(clip.mediaId, mic.id); c.guard(); return r; });
  const p = useEditor.getState().project;
  if (!found || !p) return;
  const audioFrom = { mediaId: mic.id, offset: Math.round(found.offset * 1e5) / 1e5, rate: found.rate, keep: 0 };
  const same = p.clips.filter((c) => c.mediaId === clip.mediaId), ops: OpInput[] = same.map((c) => ({ op: 'clip.update', id: c.id, patch: { audioFrom } }));
  if (commit(ops)) done(`Suara mikrofon terpasang dan cocok${same.length > 1 ? ` di ${same.length} potongan` : ''}`, 6000);
}
/** Geser item audio supaya jatuh tepat di atas bunyi yang sama pada klip di bawahnya. */
export async function alignToVideo(a: AudioItem) {
  const p = useEditor.getState().project, layout = p ? layoutClips(p.clips) : [], mid = a.start + a.duration / 2;
  const host = [...layout].filter((x) => getMedia(x.clip.mediaId)?.hasAudio && !x.clip.speedCurve.length && x.clip.speed === 1).sort((x, y) => gap(x, mid) - gap(y, mid))[0];
  if (!host) { toast('Butuh klip video bersuara dengan kecepatan normal di timeline untuk dicocokkan.'); return; }
  const found = await runTask('sync', 'Mencocokkan dengan suara video', async (c) => { const r = await v2.sync(host.clip.mediaId, a.mediaId); c.guard(); return r; });
  if (!found) return;
  const start = toTimelineTime(host, a.in - found.offset);
  // Bagian sebelum awal video dipotong, bukan digeser, supaya tetap cocok.
  const patch = start >= 0 ? { start } : { start: 0, in: a.in - start, duration: Math.max(0.1, a.duration + start) };
  if (commit([{ op: 'audio.update', id: a.id, patch }])) done('Suara sudah cocok dengan videonya', 4000);
}
const gap = (x: { start: number; end: number }, t: number) => Math.max(x.start - t, t - x.end, 0);

const asked = new Set<string>();
/** Jalur suara di dalam rekaman. Media lama disiapkan sekali saat pertama dibuka. */
export function useTracks(media: Media | undefined): { name: string; channels: number }[] {
  const id = media?.hasAudio && media.status === 'ready' && media.kind !== 'audio' && !media.audioTracks ? media.id : null;
  useEffect(() => {
    if (!id || asked.has(id)) return;
    asked.add(id);
    // Hasilnya datang lewat siaran media; kegagalan berarti file aslinya sedang tidak ada, dan jalur pertama tetap jalan.
    void v2.tracks(id).then(({ tracks }) => useApp.setState((s) => ({ media: s.media.map((m) => (m.id === id ? { ...m, audioTracks: tracks } : m)) }))).catch(() => {});
  }, [id]);
  return media?.audioTracks ?? [];
}

/** Titik volume setelah `cut` detik sumber di depan `at` dibuang tanpa menggeser awal rekaman; dipakai musik yang berulang. */
export function shiftVolume(keys: readonly VolumeKey[], at: number, cut: number): VolumeKey[] {
  if (!keys.length || !cut) return [...keys];
  return withKey(keys.filter((k) => k.t > at + cut + 0.05).map((k) => ({ ...k, t: k.t - cut })), at, keyVolume(keys, at + cut));
}
/** Bagian kanan sebuah audio yang dibelah `left` detik setelah awalnya. */
export function rightPart(a: AudioItem, left: number, length: number): Pick<AudioItem, 'in' | 'start' | 'duration' | 'volumeKeys'> {
  const at = sourceAt(a, left), wrap = a.loop && length > 0 ? Math.floor(at / length) * length : 0;
  return { in: at - wrap, start: a.start + left, duration: a.duration - left, volumeKeys: wrap ? shiftVolume(a.volumeKeys, at - wrap, wrap) : a.volumeKeys };
}
/** Pasang perubahan: final = satu langkah urungkan, selain itu hanya pratinjau selama digeser. */
export const putOps = (ops: OpInput[], final: boolean) => { if (final) commit(ops); else setDraft(ops); };
/** Suara klip menjadi balok sendiri di timeline, dan sebaliknya. */
export function detachSound(...ids: string[]) {
  // Id ditentukan di sini supaya sama di browser dan server, jadi pilihannya tidak hilang.
  const own = ids.map(() => newId('aud'));
  if (commit(ids.map((id, i) => ({ op: 'clip.detachAudio', id, newId: own[i]! })))) selectMany(own.map((id) => ({ kind: 'audio', id })));
}
export function attachSound(...ids: string[]) { if (commit(ids.map((id) => ({ op: 'clip.attachAudio', id })))) selectMany(ids.map((id) => ({ kind: 'clip', id }))); }
