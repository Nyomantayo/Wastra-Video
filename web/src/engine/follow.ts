/**
 * Membuat elemen media berjalan mengikuti jam timeline.
 * Selisih kecil dikejar dengan mengubah kecepatan sedikit (tidak terdengar), selisih besar dengan seek.
 */
const correcting = new WeakSet<HTMLMediaElement>();

export function follow(el: HTMLMediaElement, want: number, speed: number, exact = false) {
  if (el.ended && want >= el.duration - 0.1) return;
  const diff = el.currentTime - want, limit = exact ? 0.03 : 0.3 * Math.max(1, speed);
  if (Math.abs(diff) > limit && !el.seeking) {
    // Saat berpindah posisi, video butuh waktu untuk mulai lagi: bidik sedikit ke depan.
    el.currentTime = el.paused ? want : want + 0.05 * speed;
  }
  if (Math.abs(diff) > 0.045 * Math.max(1, speed)) correcting.add(el);
  else if (Math.abs(diff) < 0.012 * Math.max(1, speed)) correcting.delete(el);
  // Dua tingkat saja: mengganti playbackRate terus-menerus membuat suara tersendat.
  const step = Math.abs(diff) > 0.12 * Math.max(1, speed) ? 0.08 : 0.04;
  const nudge = correcting.has(el) ? 1 - Math.sign(diff) * step : 1;
  const rate = Math.max(0.0625, Math.min(16, speed * nudge));
  if (Math.abs(el.playbackRate - rate) > 0.002) el.playbackRate = rate;
  if (el.paused) void el.play().catch(() => { /* dibatalkan oleh pause() atau pergantian sumber */ });
}
