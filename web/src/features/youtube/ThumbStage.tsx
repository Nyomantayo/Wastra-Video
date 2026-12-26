import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { clamp } from '../../../../shared/math.ts';
import { cropOf, drawThumb, THUMB_H, THUMB_W, thumbFonts, type Pic, type ThumbCtx, type ThumbDesign, type ThumbPictures, type ThumbText } from '../../../../shared/thumb.ts';
import { cleanCamera } from '../../lib/camera-edit.ts';
import { loadFonts } from '../../lib/fonts.ts';
import { dragCamera } from '../../preview/look.ts';
import { track } from '../../ui/drag.ts';
import { cx, Spinner } from '../../ui/kit.tsx';
import { thumbUrl, type ThumbBase } from '../common/api.ts';

export interface View { yaw: number; pitch: number; fov: number; lens: number }
type Box = { x: number; y: number; w: number; h: number };
type Hit = { kind: 'extra'; i: number } | { kind: 'text' } | { kind: 'subject' } | { kind: 'back' };

const fresh = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c.getContext('2d')! as unknown as ThumbCtx; };
const open = (file: string) => new Promise<Pic>((ok, no) => { const i = new Image(); i.onload = () => ok({ image: i, width: i.naturalWidth, height: i.naturalHeight }); i.onerror = () => no(new Error('Gambar sampul tidak bisa dibuka')); i.src = thumbUrl(file); });

/** Gambar dari server yang sudah termuat di browser. */
export function usePictures(base: ThumbBase | null): ThumbPictures | null {
  const [p, set] = useState<ThumbPictures | null>(null);
  useEffect(() => {
    if (!base) return;
    let on = true;
    void Promise.all([open(base.frame), base.subject ? open(base.subject) : null, base.behind ? open(base.behind) : null]).then(([frame, subject, behind]) => { if (on) set({ frame, subject, behind, box: base.box }); }, () => {});
    return () => { on = false; };
  }, [base]);
  return p;
}

/** Sampulnya sendiri. Tulisan, orang, dan tanda bisa digeser langsung; latarnya diputar (360) atau digeser saat diperbesar. */
export function ThumbStage({ design: d, pictures, busy, erasing, look, viewUrl, onChange, onErased, onDrawn }: {
  design: ThumbDesign; pictures: ThumbPictures | null; busy: string | null; erasing: boolean;
  /** arah pandang sekarang; null = bukan klip 360 */ look: View | null; viewUrl: (v: View) => string;
  onChange: (patch: Partial<ThumbDesign>) => void; onErased: () => void; onDrawn: (c: HTMLCanvasElement, words: ThumbText | null) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null), words = useRef<ThumbText | null>(null), [fonts, setFonts] = useState(0), [live, setLive] = useState<View | null>(null), [mark, setMark] = useState<Box | null>(null), [over, setOver] = useState<Hit['kind']>('back');
  const need = thumbFonts(d).join();
  useEffect(() => { let on = true; void loadFonts(need.split(',')).then(() => { if (on) setFonts((n) => n + 1); }); return () => { on = false; }; }, [need]);
  useEffect(() => {
    if (!pictures || !canvas.current) return;
    words.current = drawThumb(canvas.current.getContext('2d') as unknown as ThumbCtx, d, pictures, fresh);
    onDrawn(canvas.current, words.current);
  }, [d, pictures, fonts]);
  const boxes = useMemo(() => {
    const c = cropOf(d.crop), b = pictures?.box, s = d.subject;
    return { subject: s && b ? { x: ((b.x + b.width / 2 - c.x) / c.width + s.x) * THUMB_W - (b.width / c.width / 2) * s.scale * THUMB_W, y: ((b.y + b.height / 2 - c.y) / c.height + s.y) * THUMB_H - (b.height / c.height / 2) * s.scale * THUMB_H, w: (b.width / c.width) * s.scale * THUMB_W, h: (b.height / c.height) * s.scale * THUMB_H } : null };
  }, [d.crop, d.subject, pictures]);

  const at = (e: { clientX: number; clientY: number }) => { const r = canvas.current!.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, w: r.width, h: r.height }; };
  const hit = (x: number, y: number): Hit => {
    const X = x * THUMB_W, Y = y * THUMB_H, inside = (b: Box | null | undefined) => !!b && X > b.x && X < b.x + b.w && Y > b.y && Y < b.y + b.h;
    for (let i = d.extras.length - 1; i >= 0; i--) { const e = d.extras[i]!; if (Math.hypot(X - e.x * THUMB_W, Y - e.y * THUMB_H) < Math.max(30, (e.size * THUMB_H) / 2)) return { kind: 'extra', i }; }
    const t = words.current?.box, text = t && { x: t.x, y: t.y, w: t.width, h: t.height };
    // Orang yang berdiri di depan tulisan dipilih lebih dulu.
    if (d.subject?.front && inside(boxes.subject)) return { kind: 'subject' };
    return inside(text) ? { kind: 'text' } : inside(boxes.subject) ? { kind: 'subject' } : { kind: 'back' };
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !pictures) return;
    const p = at(e), c = cropOf(d.crop);
    if (erasing) {
      let box: Box | null = null;
      track(e, (dx, dy) => { const w = dx / p.w, h = dy / p.h; box = { x: Math.min(p.x, p.x + w), y: Math.min(p.y, p.y + h), w: Math.abs(w), h: Math.abs(h) }; setMark(box); }, () => {
        setMark(null);
        if (!box || box.w < 0.01 || box.h < 0.01) return;
        onChange({ erase: [...d.erase, { x: clamp(c.x + (box.x + box.w / 2) * c.width, 0, 1), y: clamp(c.y + (box.y + box.h / 2) * c.height, 0, 1), w: clamp(box.w * c.width, 0.005, 0.6), h: clamp(box.h * c.height, 0.005, 0.8) }].slice(-6) });
        onErased();
      });
      return;
    }
    const h = hit(p.x, p.y);
    if (h.kind === 'extra') { const from = d.extras[h.i]!; track(e, (dx, dy) => onChange({ extras: d.extras.map((x, i) => (i === h.i ? { ...x, x: clamp(from.x + dx / p.w, -0.1, 1.1), y: clamp(from.y + dy / p.h, -0.1, 1.1) } : x)) }), () => {}); }
    else if (h.kind === 'text') { const from = d.move; track(e, (dx, dy) => onChange({ move: { x: clamp(from.x + dx / p.w, -1, 1), y: clamp(from.y + dy / p.h, -1, 1) } }), () => {}); }
    else if (h.kind === 'subject') { const from = d.subject!; track(e, (dx, dy) => onChange({ subject: { ...from, x: clamp(from.x + dx / p.w, -1, 1), y: clamp(from.y + dy / p.h, -1, 1) } }), () => {}); }
    else if (look) {
      let next = look;
      track(e, (dx, dy) => { next = { ...look, ...dragCamera({ ...look, roll: 0 }, dx, dy, p.w) }; setLive(next); }, (moved) => { setLive(null); if (moved) { const { yaw, pitch, fov, lens } = cleanCamera({ ...next, roll: 0 }); onChange({ view: { yaw, pitch, fov, lens }, erase: [] }); } });
    } else if (d.crop.zoom > 1) { const from = d.crop, half = 0.5 / from.zoom; track(e, (dx, dy) => onChange({ crop: { ...from, x: clamp(from.x - dx / p.w / from.zoom, half, 1 - half), y: clamp(from.y - dy / p.h / from.zoom, half, 1 - half) } }), () => {}); }
  };
  const outline = over === 'text' && words.current ? words.current.box : null, person = over === 'subject' ? boxes.subject : null, show = outline ? { x: outline.x, y: outline.y, w: outline.width, h: outline.height } : person;
  return (
    <div className={cx('thumb-view', erasing ? 'erase' : over !== 'back' ? 'move' : (look || d.crop.zoom > 1) && 'look')} onPointerDown={down} onPointerMove={(e) => { if (e.buttons) return; const p = at(e); setOver(hit(p.x, p.y).kind); }} onPointerLeave={() => setOver('back')}>
      <canvas ref={canvas} width={THUMB_W} height={THUMB_H} aria-label="Sampul video" />
      {live && <LookPreview src={viewUrl(live)} />}
      {show && !live && !erasing && <i className="thumb-box" style={{ left: `${(show.x / THUMB_W) * 100}%`, top: `${(show.y / THUMB_H) * 100}%`, width: `${(show.w / THUMB_W) * 100}%`, height: `${(show.h / THUMB_H) * 100}%` }} />}
      {mark && <i className="thumb-hole" style={{ left: `${mark.x * 100}%`, top: `${mark.y * 100}%`, width: `${mark.w * 100}%`, height: `${mark.h * 100}%` }} />}
      {busy && <span className="wait"><Spinner size={18} />{busy}</span>}
    </div>
  );
}

/** Selama diseret hanya gambar terakhir yang diminta, supaya server tidak kebanjiran. */
function LookPreview({ src }: { src: string }) {
  const [shown, setShown] = useState<string | null>(null), wanted = useRef(src), loading = useRef(false);
  wanted.current = src;
  useEffect(() => {
    if (loading.current) return;
    const load = () => {
      const url = wanted.current, img = new Image();
      loading.current = true;
      img.onload = img.onerror = () => { loading.current = false; setShown(url); if (wanted.current !== url) load(); };
      img.src = url;
    };
    load();
  }, [src]);
  return shown ? <img src={shown} alt="" draggable={false} /> : null;
}
