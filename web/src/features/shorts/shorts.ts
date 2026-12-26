/** Versi tegak 9:16 sebagai proyek baru. Proyek asli tidak pernah diubah. */
import { cameraAt, type CameraState } from '../../../../shared/camera.ts';
import { clamp, DEG } from '../../../../shared/math.ts';
import type { OpInput } from '../../../../shared/ops.ts';
import type { Clip, Media, Project } from '../../../../shared/project.ts';
import type { Detected } from '../common/api.ts';

export const SHORTS = { width: 1080, height: 1920 };
/** Bagian bawah layar Shorts tertutup judul dan tombol, jadi tulisan dinaikkan. */
const SAFE = { top: 0.14, bottom: 0.7 };

export function layoutOps(p: Project, media: (id: string) => Media | undefined): OpInput[] {
  // Dengan teks otomatis, tulisan lain berhenti sedikit di atasnya supaya tidak bertumpuk.
  const { width: W, height: H } = p.canvas, wide = W / H, low = p.captions.visible && p.captions.items.length ? SAFE.bottom - 0.12 : SAFE.bottom;
  const ops: OpInput[] = [{ op: 'project.update', name: `${p.name.replace(/ \(salinan\)$/, '')} (Shorts)`.slice(0, 200), canvas: SHORTS, output: 'flat' }];
  ops.push({ op: 'captions.update', patch: { y: SAFE.bottom, size: Math.max(p.captions.size, 0.062) } });
  for (const c of p.clips) if (!media(c.mediaId)?.is360 && c.scale === 1 && c.fit === 'contain') ops.push({ op: 'clip.update', id: c.id, patch: { fit: 'cover' } });
  for (const o of p.overlays) {
    const patch: Record<string, unknown> = {};
    if (!o.anchor) {
      const y = clamp(o.y, SAFE.top, low);
      if (y !== o.y) patch.y = y;
      if (o.keys.length) patch.keys = o.keys.map((k) => ({ ...k, y: clamp(k.y, SAFE.top, low) }));
    }
    // Ukuran gambar adalah bagian dari lebar layar: di layar tegak perlu diperbesar supaya sama jelasnya.
    if (o.type !== 'text' && wide > 1) {
      patch.width = Math.min(0.9, o.width * Math.min(1.8, wide));
      if (!o.anchor) patch.x = clamp(o.x, (patch.width as number) / 2 + 0.03, 1 - (patch.width as number) / 2 - 0.03);
    }
    if (o.type === 'text' && !o.anchor && Math.abs(o.x - 0.5) > 0.01) patch.x = 0.5;
    if (Object.keys(patch).length) ops.push({ op: 'overlay.update', id: o.id, patch });
  }
  return ops;
}

/** Klip 360 dengan pandangan tetap: hanya ini yang perlu dibidik ulang. Gerakan kamera buatan pengguna dibiarkan. */
export const aimable = (c: Clip, m: Media | undefined) => !!m?.is360 && m.kind !== 'image' && c.camera.length <= 1;

/** Arahkan pandangan ke orang yang paling menonjol di dalam bingkai lama; null bila tidak ada. */
export function aimAt(view: CameraState, found: readonly Detected[], aspect: number): Pick<CameraState, 'yaw' | 'pitch'> | null {
  const half = view.fov / 2, tall = aspect < 1;
  const score = (d: Detected) => {
    // Tebakan yang ragu-ragu sering bukan orang: lebih baik arah kamera dibiarkan.
    if (d.score < (d.kind === 'person' ? 0.55 : 0.8)) return -1;
    const dy = ((((d.yaw - view.yaw + 180) % 360) + 360) % 360) - 180, dp = d.pitch - view.pitch, off = Math.hypot(dy * Math.cos(d.pitch * DEG), dp);
    // Orang di luar bingkai lama bukan subjek yang dipilih pengguna.
    if (Math.abs(dy) > (tall ? half * aspect : half) || Math.abs(dp) > (tall ? half : half / aspect)) return -1;
    return d.score * d.size * (1 - 0.6 * (off / half)) * (d.kind === 'person' ? 1 : 1.6);
  };
  const best = [...found].sort((a, b) => score(b) - score(a))[0];
  if (!best || score(best) <= 0) return null;
  const dy = ((((best.yaw - view.yaw + 180) % 360) + 360) % 360) - 180;
  return { yaw: view.yaw + dy, pitch: clamp(view.pitch + (best.pitch - view.pitch) * 0.6, -90, 90) };
}
/** Video biasa yang bingkainya belum diatur sendiri: di layar tegak hanya sepertiga lebarnya yang terlihat, jadi bingkainya mengikuti orangnya. */
export const followable = (c: Clip, m: Media | undefined) => !!m && !m.is360 && m.kind !== 'image' && c.camera.length <= 1 && c.scale === 1;
/** Saat-saat yang diperiksa: orangnya belum tentu terlihat tepat di tengah klip. */
export const looks = (c: Clip) => [0.5, 0.2, 0.8].map((f) => Math.round((c.in + (c.out - c.in) * f) * 100) / 100);
/** Orang yang paling menonjol pada gambar biasa: besar, jelas, dan dekat tengah. */
export function lead(found: readonly Detected[]): { spot: Detected; score: number } | null {
  // Muka sering ikut terdeteksi di dalam tubuhnya; tubuhnya lebih mudah diikuti. Yang sangat kecil hanya orang lewat di kejauhan.
  const score = (d: Detected) => (d.score < (d.kind === 'person' ? 0.55 : 0.8) || d.size < (d.kind === 'person' ? 4 : 2) ? 0 : d.score * Math.sqrt(d.size) * (1 - (0.5 * Math.abs(d.yaw)) / 50) * (d.kind === 'person' ? 1 : 0.8));
  const best = found.map((spot) => ({ spot, score: score(spot) })).sort((a, b) => b.score - a.score)[0];
  return best && best.score > 0 ? best : null;
}
export const middle = (c: Clip) => ({ t: (c.in + c.out) / 2, view: cameraAt(c.camera, (c.in + c.out) / 2) });
