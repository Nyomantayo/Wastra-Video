/** Warna lanjutan: LUT, kurva, roda warna, satu warna saja, dan grafik warna. */
import { Plus, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { curveAt, plainColor, tintOf } from '../../../shared/color.ts';
import { clamp } from '../../../shared/math.ts';
import { ColorPlus, HUES, type Clip, type Curves, type Hue, type HueShift, type Wheels } from '../../../shared/project.ts';
import { player } from '../engine/player.ts';
import { useColor } from '../features/color/state.ts';
import { addLut, loadLuts, useLuts } from '../lib/luts.ts';
import { toastError } from '../state/ui.ts';
import { pickFiles } from '../state/uploads.ts';
import { track } from '../ui/drag.ts';
import { Button, Section, Segmented, Slider, Switch } from '../ui/kit.tsx';
import { changeClip, type ClipPatch } from './change.ts';

type Put = (patch: NonNullable<ClipPatch['color']>, final?: boolean) => void;
type Tab = 'hues' | 'wheels' | 'curves' | 'lut';
const NONE = ColorPlus.parse({});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function ColorPlusSection({ clip }: { clip: Clip }) {
  const c = clip.color, set = changeClip(clip.id), used = (['lut', 'curves', 'wheels', 'hues'] as const).filter((k) => !same(c[k], NONE[k])).length;
  return <Section title="Warna lanjutan" aside={plainColor(c) || !used ? undefined : `${used} dipakai`} open={false}><PlusParts value={c} put={(color, final = true) => set({ color }, final)} /></Section>;
}
/** Per warna, roda, kurva, dan LUT; dipakai juga untuk seluruh video, grup, video kecil, dan gambar. */
export function PlusParts({ value: c, put }: { value: ColorPlus; put: Put }) {
  const [tab, setTab] = useState<Tab>('hues'), [graph, setGraph] = useState(false);
  return (
    <>
      <Segmented label="Bagian warna" value={tab} onChange={setTab} options={[{ value: 'hues', label: 'Per warna' }, { value: 'wheels', label: 'Roda' }, { value: 'curves', label: 'Kurva' }, { value: 'lut', label: 'LUT' }]} />
      {tab === 'hues' ? <HuePart value={c.hues} put={put} /> : tab === 'wheels' ? <WheelPart value={c.wheels} put={put} /> : tab === 'curves' ? <CurvePart value={c.curves} put={put} /> : <LutPart value={c.lut} put={put} />}
      <div className="row">
        <Button size="small" tone="ghost" aria-pressed={graph} onClick={() => setGraph(!graph)}>{graph ? 'Tutup grafik warna' : 'Lihat grafik warna'}</Button>
        <span className="grow" />
        {!same(c[tab], NONE[tab]) && <Button size="small" tone="ghost" icon={RotateCcw} onClick={() => put({ [tab]: NONE[tab] })}>Kembalikan</Button>}
      </div>
      {graph && <Scopes />}
    </>
  );
}

// ---------- satu warna ----------
const HUE_LIST = Object.entries(HUES) as [Hue, (typeof HUES)[Hue]][];
const paint = (at: number) => `hsl(${at} 72% 52%)`;
function HuePart({ value, put }: { value: ColorPlus['hues']; put: Put }) {
  const [hue, setHue] = useState<Hue>(() => (Object.keys(value)[0] as Hue | undefined) ?? 'hijau'), now: HueShift = value[hue] ?? { hue: 0, saturation: 0, light: 0 }, i = HUE_LIST.findIndex(([h]) => h === hue);
  const change = (p: Partial<HueShift>, final: boolean) => put({ hues: { ...value, [hue]: { ...now, ...p } } }, final);
  const next = HUE_LIST[(i + 1) % HUE_LIST.length]![1], before = HUE_LIST[(i + HUE_LIST.length - 1) % HUE_LIST.length]![1];
  return (
    <>
      <p className="hint">Ubah satu warna tanpa mengganggu yang lain. Biru untuk langit dan laut, hijau untuk daun.</p>
      <div className="hue-row" role="group" aria-label="Warna yang diubah">{HUE_LIST.map(([id, h]) => <button key={id} type="button" aria-pressed={id === hue} aria-label={h.label} data-tip={h.label} data-on={value[id] && !same(value[id], { hue: 0, saturation: 0, light: 0 }) ? '1' : undefined} style={{ background: paint(h.at) }} onClick={() => setHue(id)} />)}</div>
      <Slider label="Kepekatan" value={now.saturation} min={-1} max={1} mul={100} origin={0} onChange={(saturation, f) => change({ saturation }, f)} />
      <Slider label="Terang" value={now.light} min={-1} max={1} mul={100} origin={0} onChange={(light, f) => change({ light }, f)} />
      <Slider label="Geser warna" hint={`Ke kiri mendekati ${before.label.toLowerCase()}, ke kanan mendekati ${next.label.toLowerCase()}`} value={now.hue} min={-1} max={1} mul={100} origin={0} onChange={(v, f) => change({ hue: v }, f)} />
    </>
  );
}

// ---------- roda ----------
const ZONES = [['shadows', 'Gelap'], ['mids', 'Tengah'], ['highlights', 'Terang']] as const;
function WheelPart({ value, put }: { value: Wheels; put: Put }) {
  return (
    <>
      <p className="hint">Tarik titiknya ke warna yang diinginkan. Klik dua kali untuk mengembalikan.</p>
      <div className="wheels">{ZONES.map(([id, label]) => {
        const w = value[id], a = (w.hue * Math.PI) / 180, change = (p: Partial<typeof w>, final: boolean) => put({ wheels: { [id]: { ...w, ...p } } }, final);
        const drag = (e: PointerEvent<HTMLDivElement>) => {
          if (e.button !== 0) return;
          const r = e.currentTarget.getBoundingClientRect(), R = r.width / 2, x0 = Math.cos(a) * w.amount * R, y0 = -Math.sin(a) * w.amount * R;
          let last: Partial<typeof w> = {};
          track(e, (dx, dy) => { const x = x0 + dx * 0.7, y = y0 + dy * 0.7, m = Math.min(1, Math.hypot(x, y) / R); last = { hue: Math.round(((Math.atan2(-y, x) * 180) / Math.PI + 360) % 360), amount: m < 0.03 ? 0 : Math.round(m * 1000) / 1000 }; change(last, false); }, (moved) => { if (moved) change(last, true); });
        };
        return (
          <div key={id} className="wheel-box">
            <span className="label">{label}</span>
            <div className="wheel" role="slider" tabIndex={0} aria-label={`Roda warna ${label.toLowerCase()}`} aria-valuenow={Math.round(w.amount * 100)} aria-valuetext={w.amount ? `${Math.round(w.amount * 100)} persen` : 'netral'} onPointerDown={drag} onDoubleClick={() => change({ hue: 0, amount: 0 }, true)}
              onKeyDown={(e) => { const d = { ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, 0.03], ArrowDown: [0, -0.03] }[e.key]; if (!d) return; e.preventDefault(); change({ hue: (w.hue + d[0]! + 360) % 360, amount: clamp(w.amount + d[1]!, 0, 1) }, true); }}>
              <i style={{ left: `${50 + Math.cos(a) * w.amount * 50}%`, top: `${50 - Math.sin(a) * w.amount * 50}%`, background: w.amount ? `rgb(${tintOf(w.hue).map((v) => Math.round(150 + v * 105 * w.amount)).join()})` : undefined }} />
            </div>
            <Level label={`Terang ${label.toLowerCase()}`} value={w.level} onChange={(level, f) => change({ level }, f)} />
          </div>
        );
      })}</div>
    </>
  );
}
/** Penggeser ramping tanpa angka, di bawah roda. */
function Level({ label, value, onChange }: { label: string; value: number; onChange: (v: number, final: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null), latest = useRef(onChange), at = `${(value + 1) * 50}%`;
  latest.current = onChange;
  useEffect(() => { const el = ref.current!, done = () => latest.current(Number(el.value), true); el.addEventListener('change', done); return () => el.removeEventListener('change', done); }, []);
  return <input ref={ref} type="range" min={-1} max={1} step={0.01} value={value} aria-label={label} data-tip={`${label}: ${Math.round(value * 100)}`} style={{ '--lo': value < 0 ? at : '50%', '--hi': value < 0 ? '50%' : at } as CSSProperties} onChange={(e) => onChange(Number(e.target.value), false)} onDoubleClick={() => onChange(0, true)} />;
}

// ---------- kurva ----------
const CHANNELS = [['all', 'Semua', 'var(--text)'], ['r', 'Merah', '#ef6a5b'], ['g', 'Hijau', '#5fbf7a'], ['b', 'Biru', '#6aa5ee']] as const;
type Point = [number, number];
const START: Point[] = [[0, 0], [1, 1]];
/** Bentuk siap pakai untuk kurva utama. */
const SHAPES: { label: string; points: Point[] }[] = [{ label: 'Kontras', points: [[0, 0], [0.25, 0.18], [0.75, 0.82], [1, 1]] }, { label: 'Lembut', points: [[0, 0.06], [0.25, 0.3], [0.75, 0.74], [1, 0.95]] }, { label: 'Film', points: [[0, 0.09], [0.2, 0.18], [0.6, 0.64], [1, 0.93]] }];
function CurvePart({ value, put }: { value: Curves; put: Put }) {
  const [ch, setCh] = useState<keyof Curves>('all'), points: Point[] = value[ch].length ? value[ch] : START, box = useRef<SVGSVGElement>(null);
  const save = (p: Point[], final: boolean) => put({ curves: { [ch]: same(p, START) ? [] : p } }, final);
  const line = (p: readonly Point[]) => { const f = curveAt(p); return Array.from({ length: 65 }, (_, i) => `${(i / 64) * 100},${(1 - f(i / 64)) * 100}`).join(' '); };
  const color = CHANNELS.find((c) => c[0] === ch)![2];
  const move = (e: PointerEvent, list: Point[], i: number) => {
    const r = box.current!.getBoundingClientRect(), [x0, y0] = list[i]!;
    let last = list;
    track(e, (dx, dy) => {
      const lo = i ? list[i - 1]![0] + 0.02 : 0, hi = i < list.length - 1 ? list[i + 1]![0] - 0.02 : 1;
      // Ditarik keluar kotak: titiknya dibuang, kecuali kedua ujung.
      const out = i > 0 && i < list.length - 1 && (y0 - dy / r.height < -0.12 || y0 - dy / r.height > 1.12);
      last = out ? list.filter((_, k) => k !== i) : list.map((p, k) => (k === i ? [Math.round(clamp(x0 + dx / r.width, lo, hi) * 1000) / 1000, Math.round(clamp(y0 - dy / r.height, 0, 1) * 1000) / 1000] : p));
      save(last, false);
    }, (moved) => { if (moved || list !== points) save(last, true); });
  };
  const down = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const r = box.current!.getBoundingClientRect(), x = clamp((e.clientX - r.left) / r.width, 0, 1), y = clamp(1 - (e.clientY - r.top) / r.height, 0, 1);
    const near = points.findIndex(([px, py]) => Math.hypot((px - x) * r.width, (py - y) * r.height) < 13);
    if (near >= 0) { move(e, points, near); return; }
    if (points.length >= 16 || x < 0.02 || x > 0.98) return;
    const list = [...points, [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000] as Point].sort((a, b) => a[0] - b[0]);
    save(list, false);
    move(e, list, list.findIndex((p) => Math.abs(p[0] - x) < 0.001));
  };
  return (
    <>
      <div className="chip-grid four">{CHANNELS.map(([id, label, c]) => <button key={id} type="button" aria-pressed={ch === id} onClick={() => setCh(id)}><i className="dot" style={{ background: c }} />{label}</button>)}</div>
      <svg ref={box} className="curve" viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Kurva warna. Klik untuk menambah titik, geser untuk mengubah, klik dua kali titik untuk menghapus." onPointerDown={down}
        onDoubleClick={(e) => { const r = box.current!.getBoundingClientRect(), i = points.findIndex(([px, py]) => Math.hypot(px * r.width - e.clientX + r.left, (1 - py) * r.height - e.clientY + r.top) < 13); if (i > 0 && i < points.length - 1) save(points.filter((_, k) => k !== i), true); }}>
        <path className="grid" d="M25 0V100M50 0V100M75 0V100M0 25H100M0 50H100M0 75H100M0 100L100 0" />
        {CHANNELS.map(([id, , c]) => id !== ch && value[id].length > 0 && <polyline key={id} points={line(value[id])} style={{ stroke: c, opacity: 0.4 }} />)}
        <polyline points={line(points)} style={{ stroke: color }} />
        {points.map(([x, y], i) => <path key={i} className="knot" d={`M${x * 100} ${(1 - y) * 100}h0.001`} style={{ stroke: color }} />)}
      </svg>
      <p className="hint">Kiri = bagian gelap, kanan = bagian terang. Klik garis untuk menambah titik, tarik keluar kotak untuk menghapusnya.</p>
      {ch === 'all' && <div className="chip-grid">{SHAPES.map((s) => <button key={s.label} type="button" aria-pressed={same(value.all, s.points)} onClick={() => save(s.points, true)}>{s.label}</button>)}</div>}
    </>
  );
}

// ---------- LUT ----------
function LutPart({ value, put }: { value: ColorPlus['lut']; put: Put }) {
  const list = useLuts((s) => s.list);
  useEffect(() => { void loadLuts(); }, []);
  const add = async () => {
    const files = await pickFiles('.cube');
    let name = '';
    for (const f of files) try { name = await addLut(f); } catch (e) { toastError(e); }
    if (name) put({ lut: { name, amount: 1 } });
  };
  return (
    <>
      <p className="hint">LUT adalah file warna siap pakai (.cube) buatan orang lain. Rekaman I-Log yang tampak pucat butuh LUT “I-Log ke Rec.709”; cari di halaman unduhan Insta360.</p>
      {!!list?.length && <select className="field" aria-label="LUT" value={value?.name ?? ''} onChange={(e) => put({ lut: e.target.value ? { name: e.target.value, amount: value?.amount ?? 1 } : null })}><option value="">Tanpa LUT</option>{value && !list.includes(value.name) && <option value={value.name}>{value.name} (tidak ditemukan)</option>}{list.map((n) => <option key={n} value={n}>{n}</option>)}</select>}
      {value && <Slider label="Kekuatan" value={value.amount} min={0} max={1} mul={100} unit="%" onChange={(amount, f) => put({ lut: { ...value, amount } }, f)} />}
      <Button size="small" block icon={Plus} onClick={() => void add()}>Tambah file .cube</Button>
    </>
  );
}

// ---------- grafik ----------
const SW = 256, SH = 110;
type Graph = 'histogram' | 'wave' | 'parade' | 'vector';
/** Sebaran terang dan warna dari frame yang sedang tampil. */
function Scopes() {
  const [kind, setKind] = useState<Graph>('histogram'), zebra = useColor((s) => s.zebra), out = useRef<HTMLCanvasElement>(null), small = useMemo(() => { const c = document.createElement('canvas'); c.width = 192; c.height = 108; return c.getContext('2d', { willReadFrequently: true })!; }, []);
  useEffect(() => {
    let last = 0;
    const draw = () => {
      const now = performance.now(), ctx = out.current?.getContext('2d');
      if (!ctx || (now - last < 120 && player.playing)) return;
      last = now;
      player.copy(small);
      scope(ctx, small.getImageData(0, 0, small.canvas.width, small.canvas.height), kind);
    };
    const off = player.onFrame(draw);
    player.invalidate();
    return off;
  }, [kind, small]);
  return (
    <div className="stack" style={{ gap: 6 }}>
      <canvas ref={out} className="scope" data-kind={kind} width={SW} height={SH} aria-label="Grafik warna" />
      <div className="chip-grid four">{([['histogram', 'Histogram'], ['wave', 'Terang'], ['parade', 'RGB'], ['vector', 'Vektor']] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={kind === id} onClick={() => setKind(id)}>{label}</button>)}</div>
      <p className="hint">{{ histogram: 'Kiri gelap, kanan terang. Menumpuk di ujung berarti detailnya hilang.', wave: 'Dibaca seperti gambarnya: makin ke atas makin terang. Usahakan tidak menempel di atas atau bawah.', parade: 'Merah, hijau, dan biru berdampingan. Kalau benda putih tidak sama tinggi di ketiganya, warnanya condong.', vector: 'Makin jauh dari tengah makin pekat. Garisnya arah warna kulit.' }[kind]}</p>
      <Switch label="Tandai bagian tanpa detail" hint="Garis merah: terlalu terang. Garis biru: terlalu gelap." checked={zebra} onChange={(v) => useColor.setState({ zebra: v })} />
    </div>
  );
}
function scope(ctx: CanvasRenderingContext2D, { data, width }: ImageData, kind: Graph) {
  const img = ctx.createImageData(SW, SH), px = img.data, n = data.length / 4;
  const add = (x: number, y: number, r: number, g: number, b: number) => { if (x < 0 || y < 0 || x >= SW || y >= SH) return; const o = (Math.floor(y) * SW + Math.floor(x)) * 4; px[o]! += r; px[o + 1]! += g; px[o + 2]! += b; px[o + 3] = 255; };
  if (kind === 'histogram') {
    const bins = [new Uint32Array(SW), new Uint32Array(SW), new Uint32Array(SW)];
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) bins[k]![data[i * 4 + k]!]!++;
    const sorted = bins.flatMap((b) => [...b.slice(2, 254)]).sort((a, b) => a - b), top = Math.max(1, sorted[Math.floor(sorted.length * 0.99)]!) * 1.15;
    for (let x = 0; x < SW; x++) for (let k = 0; k < 3; k++) { const h = Math.min(SH, (bins[k]![x]! / top) * SH); for (let y = SH - 1; y >= SH - h; y--) add(x, y, k === 0 ? 205 : 25, k === 1 ? 185 : 25, k === 2 ? 215 : 25); }
  } else for (let i = 0; i < n; i++) {
    const r = data[i * 4]!, g = data[i * 4 + 1]!, b = data[i * 4 + 2]!, Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (kind === 'wave') add(((i % width) / width) * SW, (1 - Y / 255) * (SH - 1), 46, 58, 54);
    // Tiga gambar kecil berdampingan, masing-masing satu warna.
    else if (kind === 'parade') { const x = ((i % width) / width) * (SW / 3 - 4) + 2; add(x, (1 - r / 255) * (SH - 1), 105, 22, 18); add(x + SW / 3, (1 - g / 255) * (SH - 1), 18, 92, 26); add(x + (SW * 2) / 3, (1 - b / 255) * (SH - 1), 26, 44, 125); }
    else add(SW / 2 + ((b - Y) / 1.8556 / 255) * SH, SH / 2 - ((r - Y) / 1.5748 / 255) * SH, 30 + r / 4, 30 + g / 4, 30 + b / 4);
  }
  ctx.putImageData(img, 0, 0);
  if (kind !== 'vector') return;
  ctx.strokeStyle = 'rgb(255 255 255 / 22%)';
  ctx.beginPath(); ctx.arc(SW / 2, SH / 2, SH * 0.46, 0, 7); ctx.moveTo(SW / 2, SH / 2); ctx.lineTo(SW / 2 - SH * 0.25, SH / 2 - SH * 0.39); ctx.stroke();
}
