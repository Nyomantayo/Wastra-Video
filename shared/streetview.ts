/**
 * Bahan untuk Google Street View: letak dari jejak GPS, arah kompas, dan pemeriksaan sebelum diunggah. Angka-angkanya dari halaman resmi Google
 * (dibaca Desember 2026): support.google.com/maps/answer/7012050 (foto), /7546470 dan /7662671 (video),
 * dan developers.google.com/streetview/spherical-metadata (tanda foto 360).
 */
import { meters, ROUTE_POINTS, type Fix } from './gpx.ts';
import type { Route } from './project.ts';

export const SV_PHOTO = { minWidth: 3840, minHeight: 1920, maxBytes: 75e6 } as const;
export const SV_VIDEO = { minSeconds: 120, maxSeconds: 3600, maxGap: 5 } as const;
export interface Place { lat: number; lon: number; ele: number | null }
/** Titik dengan jam pasti, urut naik. */
export type Track = (Fix & { t: number })[];

export const trackOf = (points: readonly Fix[]): Track => { let last = -Infinity; return points.filter((p): p is Track[number] => { if (p.t === null || p.t <= last) return false; last = p.t; return true; }); };
/**
 * Titik rute sudah dijarangkan, sedangkan Street View menolak jeda di atas 5 detik. Sela yang berasal dari penjarangan diisi tiap detik di garis yang sama;
 * sela yang lebih panjang dari itu berarti GPS-nya memang terputus dan sengaja dibiarkan, karena letaknya saat itu tidak diketahui.
 */
export function trackOfRoute(r: Pick<Route, 'start' | 'points'>): Track {
  if (r.start === null) return [];
  const span = r.points.at(-1)![0], thinned = r.points.length > ROUTE_POINTS * 0.45 ? (2.1 * span) / (ROUTE_POINTS - 2) + 1.5 : 0, out: Track = [];
  r.points.forEach((b, i) => {
    const a = r.points[i - 1];
    if (a && b[0] - a[0] > 1.5 && b[0] - a[0] <= Math.max(SV_VIDEO.maxGap, thinned)) {
      const n = Math.ceil(b[0] - a[0]);
      for (let k = 1; k < n; k++) { const f = k / n; out.push({ t: r.start! + a[0] + (b[0] - a[0]) * f, lat: a[1] + (b[1] - a[1]) * f, lon: a[2] + (b[2] - a[2]) * f, ele: a[3] === null || b[3] === null ? null : a[3] + (b[3] - a[3]) * f }); }
    }
    out.push({ t: r.start! + b[0], lat: b[1], lon: b[2], ele: b[3] });
  });
  return out;
}

const RAD = Math.PI / 180;
/** Arah kompas dari a ke b, 0 = utara, 90 = timur. */
export function bearing(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const d = (b.lon - a.lon) * RAD, y = Math.sin(d) * Math.cos(b.lat * RAD), x = Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos(d);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}
/** Letak pada jam `t`; null bila di luar jejak atau saat GPS-nya terputus lama. */
export function placeAt(track: Track, t: number): Place | null {
  const i = track.findIndex((p) => p.t >= t), b = track[i], a = track[i - 1];
  if (i < 0 || !b) return null;
  if (!a) return b.t - t < 0.5 ? { lat: b.lat, lon: b.lon, ele: b.ele } : null;
  if (b.t - a.t > 60) return null;
  const k = (t - a.t) / (b.t - a.t), mix = (x: number, y: number) => x + (y - x) * k;
  return { lat: mix(a.lat, b.lat), lon: mix(a.lon, b.lon), ele: a.ele === null || b.ele === null ? null : mix(a.ele, b.ele) };
}
/** Arah berjalan di sekitar jam `t`; null saat diam, karena geseran GPS yang diam tidak punya arah. */
export function courseAt(track: Track, t: number): number | null {
  for (const half of [2, 4, 8]) { const a = placeAt(track, t - half) ?? placeAt(track, t), b = placeAt(track, t + half) ?? placeAt(track, t); if (a && b && meters(a, b) >= 4) return Math.round(bearing(a, b)) % 360; }
  return null;
}

export interface TrackCheck { /** bagian video yang jamnya ada di jejak, 0..1 */ covered: number; points: number; /** detik */ longestGap: number; meters: number; /** km/jam */ top: number }
export function checkTrack(track: Track, from: number, to: number): TrackCheck {
  const part = track.filter((p) => p.t >= from - 1 && p.t <= to + 1), a = Math.max(from, track[0]?.t ?? Infinity), b = Math.min(to, track.at(-1)?.t ?? -Infinity);
  let gap = 0, far = 0, top = 0;
  for (let i = 1; i < part.length; i++) gap = Math.max(gap, part[i]!.t - part[i - 1]!.t);
  // Laju dihitung dari titik berjarak beberapa detik supaya getaran GPS tidak terbaca sebagai ngebut.
  for (let i = 0, j = 0; i < part.length; i++) { while (part[i]!.t - part[j]!.t > 4) j++; const s = part[i]!.t - part[j]!.t; if (s >= 2) top = Math.max(top, (meters(part[j]!, part[i]!) / s) * 3.6); }
  let last = part[0];
  for (const p of part) if (last) { const d = meters(last, p); if (d >= 4) { far += d; last = p; } }
  return { covered: to > from ? Math.max(0, Math.min(1, (b - a) / (to - from))) : 0, points: part.length, longestGap: Math.round(gap * 10) / 10, meters: Math.round(far), top: Math.round(top) };
}
/** Gambar per detik yang diminta Google menurut laju, dengan batas bawah 5 supaya jalan kaki pun tetap rapat. */
export const framesFor = (top: number, own = 60) => Math.min(own, top < 45 ? 5 : top < 70 ? 7 : 10);

export interface Check { ok: boolean; text: string }
const span = (s: number) => (s >= 60 ? `${Math.floor(s / 60)} menit${Math.round(s % 60) ? ` ${Math.round(s % 60)} detik` : ''}` : `${Math.round(s)} detik`), comma = (v: number) => String(v).replace('.', ',');
export function videoChecks(seconds: number, width: number, c: TrackCheck | null): Check[] {
  const out: Check[] = [
    { ok: seconds >= SV_VIDEO.minSeconds && seconds <= SV_VIDEO.maxSeconds, text: seconds < SV_VIDEO.minSeconds ? `Panjangnya ${span(seconds)}. Google meminta paling sedikit 2 menit.` : seconds > SV_VIDEO.maxSeconds ? 'Panjangnya lebih dari 60 menit. Bagi menjadi beberapa video.' : `Panjangnya ${span(seconds)}` },
    { ok: width >= 3840, text: `Ukuran ${width}×${width / 2}${width < 3840 ? ', terlalu kecil untuk Street View' : ', bentuk 2:1'}` },
  ];
  if (!c) return [...out, { ok: false, text: 'Belum ada jejak GPS. Tanpa jejak, Google tidak bisa menaruh videonya di peta.' }];
  if (c.covered < 0.02) return [...out, { ok: false, text: 'Jam jejak GPS tidak bertemu dengan jam rekaman ini. Cocokkan jamnya di pengaturan rute.' }];
  out.push({ ok: c.covered > 0.98, text: c.covered > 0.98 ? 'Jejak GPS mencakup seluruh video' : `Jejak GPS hanya mencakup ${Math.round(c.covered * 100)}% video. Persingkat bagiannya supaya semuanya punya letak.` });
  out.push({ ok: c.longestGap <= SV_VIDEO.maxGap, text: c.longestGap <= SV_VIDEO.maxGap ? 'Jejak GPS tidak terputus' : `GPS terputus ${comma(c.longestGap)} detik. Google meminta jedanya paling lama 5 detik, jadi pilih bagian yang tidak terputus.` });
  out.push({ ok: c.meters >= 20, text: c.meters >= 20 ? `Berpindah ${c.meters >= 1000 ? `${comma(Math.round(c.meters / 100) / 10)} km` : `${c.meters} meter`}, paling cepat ${c.top} km/jam` : 'Kameranya hampir tidak berpindah. Untuk satu titik, pakai Foto 360.' });
  if (c.top > 250) out.push({ ok: false, text: `Ada lompatan GPS (${c.top} km/jam). Google bisa menolaknya.` });
  else if (c.top > 70) out.push({ ok: false, text: `Lajunya sampai ${c.top} km/jam. Google menyarankan di bawah 70 km/jam supaya gambarnya bersambung.` });
  return out;
}
export function photoChecks(o: { width: number; height: number; bytes: number; place: Place | null; heading: number | null }): Check[] {
  return [
    { ok: o.width >= SV_PHOTO.minWidth && o.height >= SV_PHOTO.minHeight && o.width === o.height * 2, text: `Ukuran ${o.width}×${o.height}, bentuk 2:1` },
    { ok: o.bytes <= SV_PHOTO.maxBytes, text: `Besar file ${comma(Math.round(o.bytes / 1e5) / 10)} MB (paling besar 75 MB)` },
    { ok: !!o.place, text: o.place ? `Letak ${o.place.lat.toFixed(6)}, ${o.place.lon.toFixed(6)}` : 'Letaknya belum diisi. Fotonya harus ditaruh sendiri di peta saat diunggah.' },
    { ok: o.heading !== null, text: o.heading === null ? 'Arah kompas belum diisi, jadi arah pandang di peta bisa keliru.' : `Tengah foto menghadap ${compass(o.heading)} (${Math.round(o.heading)}°)` },
  ];
}
export const compass = (deg: number) => ['utara', 'timur laut', 'timur', 'tenggara', 'selatan', 'barat daya', 'barat', 'barat laut'][Math.round((((deg % 360) + 360) % 360) / 45) % 8]!;

/** Koordinat yang ditempel: angka biasa, derajat-menit-detik, atau tautan Google Maps yang memuat angkanya. */
export function readPlace(text: string): Place | null {
  const s = text.trim(), fits = (lat: number, lon: number): Place | null => (Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat !== 0 || lon !== 0) ? { lat, lon, ele: null } : null);
  // Di tautan sebuah tempat, !3d!4d adalah letak tempatnya; @ hanya tengah layar peta.
  const link = /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/.exec(s) ?? /[?&](?:q|query|ll|destination)=(-?\d+(?:\.\d+)?)(?:,|%2C)\s*(-?\d+(?:\.\d+)?)/i.exec(s) ?? /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(s);
  if (link) return fits(Number(link[1]), Number(link[2]));
  if (/^https?:/i.test(s)) return null;
  const dms = [...s.matchAll(/(\d+(?:[.,]\d+)?)\s*°\s*(?:(\d+(?:[.,]\d+)?)\s*['′’]\s*)?(?:(\d+(?:[.,]\d+)?)\s*(?:["″”]|''))?\s*(LU|LS|BT|BB|[NSEWUT])/gi)];
  if (dms.length === 2) {
    const v = dms.map((m) => { const n = (x?: string) => Number((x ?? '0').replace(',', '.')), side = m[4]!.toUpperCase(); return { value: (n(m[1]) + n(m[2]) / 60 + n(m[3]) / 3600) * (/^(LS|S|BB|W)$/.test(side) ? -1 : 1), up: /^(LU|LS|N|S|U)$/.test(side) }; });
    return v[0]!.up !== v[1]!.up ? fits(v.find((x) => x.up)!.value, v.find((x) => !x.up)!.value) : null;
  }
  // "-8,65 115,21" memakai koma desimal, "-8.65, 115.21" memakainya sebagai pemisah.
  const plain = /^(-?\d+\.\d+|-?\d+)\s*[,;\s]\s*(-?\d+\.\d+|-?\d+)$/.exec(s) ?? /^(-?\d+,\d+)\s*[;,]?\s+(-?\d+,\d+)$/.exec(s);
  return plain ? fits(Number(plain[1]!.replace(',', '.')), Number(plain[2]!.replace(',', '.'))) : null;
}
