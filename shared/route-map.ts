/** Peta rute dan profil ketinggian. Seluruhnya dari titik jejak, tanpa ubin peta internet, jadi bebas dipakai di video apa pun. */
import { fontFace } from './fonts.ts';
import type { Pen } from './pen.ts';
import type { Route, ShapeOverlay } from './project.ts';
import { routeKm, type RouteNow } from './route.ts';
import type { Pt } from './shapes.ts';

const RAD = Math.PI / 180, TAU = Math.PI * 2;
export interface Plan { /** titik rute, piksel dari tengah bentuk */ line: Pt[]; /** letak pada satu saat */ at: (n: Pick<RouteNow, 'lat' | 'lon' | 'km' | 'ele'>) => Pt; text: number; inner: { x: number; y: number; w: number; h: number } }

export function planOf(o: ShapeOverlay, r: Route, w: number, h: number): Plan {
  const box = Math.min(w, h), text = Math.max(box * (o.shape === 'profile' ? 0.115 : 0.062), 6), pad = box * 0.1;
  if (o.shape === 'profile') {
    const high = r.points.map((p) => p[3] ?? 0), lo = Math.min(...high), hi = Math.max(...high), inner = { x: -w / 2 + pad, y: -h / 2 + pad + text * 1.5, w: w - pad * 2, h: h - pad * 2 - text * 3 };
    // Jalur yang nyaris datar tidak dibesar-besarkan menjadi pegunungan.
    const span = Math.max(30, hi - lo), total = routeKm(r), at = (n: { km: number; ele: number | null }): Pt => [inner.x + (n.km / total) * inner.w, inner.y + inner.h - (((n.ele ?? lo) - lo) / span) * inner.h];
    return { line: r.points.map((p) => at({ km: p[5], ele: p[3] })), at, text, inner };
  }
  let s = 90, n = -90, e = -Infinity, west = Infinity;
  for (const p of r.points) { s = Math.min(s, p[1]); n = Math.max(n, p[1]); west = Math.min(west, p[2]); e = Math.max(e, p[2]); }
  const c = Math.cos(((s + n) / 2) * RAD), dx = (e - west) * c, dy = n - s, room = r.places.length ? text * 0.6 : 0, inner = { x: -w / 2 + pad + room, y: -h / 2 + pad + room, w: w - (pad + room) * 2, h: h - (pad + room) * 2 };
  const k = Math.min(inner.w / Math.max(dx, 1e-6), inner.h / Math.max(dy, 1e-6)), mx = (west + e) / 2, my = (s + n) / 2, at = (p: { lat: number; lon: number }): Pt => [(p.lon - mx) * c * k, (my - p.lat) * k];
  return { line: r.points.map((p) => at({ lat: p[1], lon: p[2] })), at, text, inner };
}

const path = (pen: Pen, p: readonly Pt[]) => { pen.beginPath(); p.forEach((q, i) => { if (i) pen.lineTo(...q); else pen.moveTo(...q); }); };
const dot = (pen: Pen, [x, y]: Pt, r: number, color: string) => { pen.fillStyle = color; pen.beginPath(); pen.moveTo(x + r, y); pen.ellipse(x, y, r, r, 0, 0, TAU); pen.fill(); };
/** Terang warna dasar menentukan warna tulisan di atasnya. */
const isDark = (hex: string) => { const n = parseInt(hex.slice(1), 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) < 140; };

/** Digambar berpusat di 0,0. `drawn` 0..1 = animasi "digambar" saat masuk. */
export function drawRoute(pen: Pen, o: ShapeOverlay, S: number, r: Route | null, plan: Plan | null, now: RouteNow | null, drawn: number): void {
  const w = o.width * S, h = o.height * S, box = Math.min(w, h), alpha = pen.globalAlpha, base = o.fill ?? '#14201f', dark = o.fill === null || o.fillOpacity < 0.35 || isDark(base), ink = dark ? '#ffffff' : '#14201f', halo = dark ? '#0b1110' : '#ffffff', way = o.stroke ?? '#f2b632';
  pen.save();
  pen.lineJoin = 'round'; pen.lineCap = 'round';
  if (o.fill) {
    pen.save();
    pen.globalAlpha = alpha * o.fillOpacity;
    if (o.shadow) { pen.shadowColor = 'rgba(0,0,0,0.45)'; pen.shadowBlur = 0.03 * S; pen.shadowOffsetY = 0.008 * S; }
    pen.fillStyle = o.fill; pen.beginPath(); pen.roundRect(-w / 2, -h / 2, w, h, o.radius * box); pen.fill();
    pen.restore();
  }
  if (!r || !plan || !now) { pen.restore(); return; }
  const wide = Math.max(1, o.strokeWidth * S), { line, text, inner } = plan, here = plan.at(now), count = Math.max(2, Math.ceil(line.length * drawn)), shown = drawn < 1 ? line.slice(0, count) : line;
  let k = r.points.findIndex((p) => p[5] > now.km);
  if (k < 0) k = line.length;
  const past = [...line.slice(0, k), here], write = (s: string, x: number, y: number, align: string) => { pen.textAlign = align; pen.lineWidth = text * 0.28; pen.strokeStyle = halo; pen.globalAlpha = alpha * 0.75; pen.strokeText(s, x, y); pen.globalAlpha = alpha; pen.fillStyle = ink; pen.fillText(s, x, y); };
  pen.font = `${text}px "${fontFace({ font: 'Poppins', bold: true, italic: false })}", sans-serif`;
  pen.textBaseline = 'middle';

  if (o.shape === 'profile') {
    const floor = inner.y + inner.h + wide, area = (p: readonly Pt[]) => { path(pen, p); pen.lineTo(p.at(-1)![0], floor); pen.lineTo(p[0]![0], floor); pen.closePath(); };
    pen.globalAlpha = alpha * 0.28; pen.fillStyle = o.motifColor; area(shown); pen.fill();
    pen.globalAlpha = alpha * 0.75; pen.strokeStyle = o.motifColor; pen.lineWidth = wide * 0.6; path(pen, shown); pen.stroke();
    if (drawn >= 1) {
      pen.globalAlpha = alpha * 0.5; pen.fillStyle = way; area(past); pen.fill();
      pen.globalAlpha = alpha; pen.strokeStyle = way; pen.lineWidth = wide; path(pen, past); pen.stroke();
      const high = r.points.map((p) => p[3]).filter((v) => v !== null), m = (v: number) => `${String(Math.round(v)).replace(/\B(?=(\d{3})+$)/g, '.')} m`;
      if (high.length) { write(m(Math.max(...high)), inner.x, inner.y - text, 'left'); write(m(Math.min(...high)), inner.x, floor + text * 0.95, 'left'); }
      write(`${routeKm(r).toFixed(1).replace('.', ',')} km`, inner.x + inner.w, floor + text * 0.95, 'right');
    }
  } else {
    pen.globalAlpha = alpha * 0.6; pen.strokeStyle = o.motifColor; pen.lineWidth = wide * 0.7; path(pen, shown); pen.stroke();
    if (drawn >= 1) {
      pen.globalAlpha = alpha; pen.strokeStyle = way; pen.lineWidth = wide; path(pen, past); pen.stroke();
      dot(pen, line[0]!, wide * 1.1, ink); dot(pen, line[0]!, wide * 0.55, way);
      dot(pen, line.at(-1)!, wide * 1.1, ink); dot(pen, line.at(-1)!, wide * 0.55, halo);
      // Nama tempat dipasang di sisi yang paling sedikit menutupi jalurnya; yang tidak muat dilewati daripada bertumpuk.
      const used: { x0: number; y0: number; x1: number; y1: number }[] = [];
      for (const q of r.places) {
        const i = Math.max(1, r.points.findIndex((p) => p[5] >= q.km)), a = r.points[i - 1]!, b = r.points[i]!, f = b[5] > a[5] ? Math.max(0, Math.min(1, (q.km - a[5]) / (b[5] - a[5]))) : 0, [x, y] = plan.at({ lat: a[1] + (b[1] - a[1]) * f, lon: a[2] + (b[2] - a[2]) * f, km: q.km, ele: null });
        dot(pen, [x, y], wide * 0.95, ink); dot(pen, [x, y], wide * 0.5, q.km <= now.km + 0.03 ? way : halo);
        const l = pen.measureText(q.name).width, gap = wide * 1.4 + text * 0.25;
        const up = y - gap - text * 0.45, down = y + gap + text * 0.45;
        let best: { cost: number; at: (typeof used)[number]; draw: () => void } | null = null;
        for (const [tx, ty, align] of [[x + gap, y, 'left'], [x - gap, y, 'right'], [x, up, 'center'], [x, down, 'center'], [x, up, 'left'], [x, down, 'left'], [x, up, 'right'], [x, down, 'right']] as const) {
          const x0 = align === 'left' ? tx : align === 'right' ? tx - l : tx - l / 2, at = { x0, y0: ty - text * 0.6, x1: x0 + l, y1: ty + text * 0.6 }, edge = text * 0.4;
          if (at.x0 < -w / 2 + edge || at.x1 > w / 2 - edge || at.y0 < -h / 2 + edge || at.y1 > h / 2 - edge || used.some((u) => at.x0 < u.x1 && at.x1 > u.x0 && at.y0 < u.y1 && at.y1 > u.y0)) continue;
          const cost = line.reduce((s, [a, b]) => s + (a > at.x0 && a < at.x1 && b > at.y0 && b < at.y1 ? 1 : 0), 0);
          if (!best || cost < best.cost) best = { cost, at, draw: () => write(q.name, tx, ty, align) };
        }
        if (best) { used.push(best.at); best.draw(); }
      }
    }
  }
  if (drawn >= 1) {
    pen.globalAlpha = alpha * 0.3; dot(pen, here, wide * 2.6, way);
    pen.globalAlpha = alpha; dot(pen, here, wide * 1.6, '#ffffff'); dot(pen, here, wide * 1.05, way);
  }
  pen.restore();
}
