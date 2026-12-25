import { Pause, Play, Plus } from 'lucide-react';
import { create } from 'zustand';
import type { Media } from '../../../shared/project.ts';
import { player } from '../engine/player.ts';
import { mediaUrl } from '../lib/api.ts';
import { startMediaDrag } from '../lib/drag-media.ts';
import { clock } from '../lib/format.ts';
import { IconButton, Progress } from '../ui/kit.tsx';

/** Dengarkan contoh: hanya satu file yang berbunyi pada satu waktu. */
const useListen = create<{ id: string | null }>(() => ({ id: null }));
let el: HTMLAudioElement | null = null;
export function stopListening() {
  el?.pause();
  el = null;
  useListen.setState({ id: null });
}
function listen(id: string) {
  const same = useListen.getState().id === id;
  stopListening();
  if (same) return;
  player.pause();
  el = new Audio(mediaUrl.proxy(id));
  el.onended = stopListening;
  void el.play().catch(stopListening);
  useListen.setState({ id });
}

export function AudioRow({ m, onAdd, addLabel, note }: { m: Media; onAdd: () => void; addLabel: string; note?: string }) {
  const playing = useListen((s) => s.id === m.id), ready = m.status === 'ready';
  return (
    <li className="audio-row" draggable={ready} onDragStart={(e) => startMediaDrag(e, m)}>
      <IconButton icon={playing ? Pause : Play} tip={playing ? 'Berhenti' : 'Dengarkan'} disabled={!ready} on={playing} onClick={() => listen(m.id)} />
      <span className="grow"><b className="ellipsis" title={m.name}>{note ?? m.name}</b>{ready ? <span className="hint num">{clock(m.duration)}</span> : m.status === 'error' ? <span className="hint" style={{ color: 'var(--danger)' }}>{m.error ?? 'Gagal dibaca'}</span> : <Progress value={m.progress} />}</span>
      <IconButton icon={Plus} tip={addLabel} disabled={!ready} onClick={onAdd} />
    </li>
  );
}
