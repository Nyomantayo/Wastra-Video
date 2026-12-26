import { useEffect, useState, type CSSProperties } from 'react';
import type { Media } from '../../../shared/project.ts';
import { api, mediaUrl, type Peaks, type ThumbInfo } from '../lib/api.ts';

/** Data kecil per media yang tidak pernah berubah: cukup diambil sekali. */
function cached<T>(load: (id: string) => Promise<T>) {
  const values = new Map<string, T | null>(), waiting = new Map<string, Promise<void>>();
  return function useCached(id: string | null, ready: boolean): T | null {
    const [, bump] = useState(0);
    useEffect(() => {
      if (!id || !ready || values.get(id)) return;
      let alive = true;
      let p = waiting.get(id);
      if (!p) {
        p = load(id).then((v) => { values.set(id, v); }).catch(() => { values.set(id, null); }).finally(() => waiting.delete(id));
        waiting.set(id, p);
      }
      void p.then(() => { if (alive) bump((n) => n + 1); });
      return () => { alive = false; };
    }, [id, ready]);
    return id ? values.get(id) ?? null : null;
  };
}
export const useThumbs = cached<ThumbInfo>(api.thumbs);
const useTrackPeaks = cached<Peaks>((key) => { const [id, track] = key.split('#'); return api.peaks(id!, Number(track)); });
/** track = jalur suara di dalam rekaman; 0 yang utama. */
export const usePeaks = (id: string | null, ready: boolean, track = 0) => useTrackPeaks(id && `${id}#${track}`, ready);

export function thumbStyle(id: string, info: ThumbInfo, t: number, height: number): CSSProperties {
  const i = Math.max(0, Math.min(info.count - 1, Math.round(t / Math.max(0.001, info.interval)))), k = height / info.tileH;
  const rows = Math.ceil(info.count / info.cols);
  return {
    backgroundImage: `url(${mediaUrl.thumbs(id)})`,
    backgroundSize: `${info.cols * info.tileW * k}px ${rows * height}px`,
    backgroundPosition: `${-(i % info.cols) * info.tileW * k}px ${-Math.floor(i / info.cols) * height}px`,
  };
}

/** Gambar kecil sebuah media; memenuhi lebar induknya. at = 0..1 posisi pada durasi. */
export function Thumb({ media, at = 0.3 }: { media: Media; at?: number }) {
  const ready = media.status === 'ready', info = useThumbs(media.kind === 'audio' || media.kind === 'image' ? null : media.id, ready);
  if (media.kind === 'image' && ready) return <img className="thumb" src={mediaUrl.proxy(media.id)} alt="" loading="lazy" draggable={false} />;
  if (!info) return <div className="thumb" />;
  const i = Math.max(0, Math.min(info.count - 1, Math.floor(info.count * at))), rows = Math.ceil(info.count / info.cols);
  // Posisi latar dalam persen supaya mengikuti lebar kartu berapa pun.
  return (
    <div className="thumb" style={{
      backgroundImage: `url(${mediaUrl.thumbs(media.id)})`,
      backgroundSize: `${info.cols * 100}% ${rows * 100}%`,
      backgroundPosition: `${info.cols > 1 ? ((i % info.cols) / (info.cols - 1)) * 100 : 0}% ${rows > 1 ? (Math.floor(i / info.cols) / (rows - 1)) * 100 : 0}%`,
    }} />
  );
}
