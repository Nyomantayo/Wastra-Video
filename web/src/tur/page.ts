/**
 * Halaman tur virtual yang dibagikan. Berdiri sendiri: tanpa modul, tanpa pengambilan data, tanpa huruf dari internet,
 * supaya tetap jalan saat dibuka langsung dari folder. Dibundel menjadi web/dist/tur.js oleh web/tur.build.ts.
 */
import { clamp, wrapDeg } from '../../../shared/math.ts';
import { arriving, PAGE_TEXT, widthFor, type PageSpot, type TourPage } from '../../../shared/tour-page.ts';
import { across, onScreen, Sphere, turn, zoom, type Look } from '../viewer/sphere.ts';
import css from './tur.css?inline';

declare global { interface Window { TUR?: TourPage; TUR_FOTO?: (name: string, data: string) => void } }

const ICON = {
  go: '<path d="M12 19V6M6 11.5 12 5.5l6 6"/>', info: '<path d="M12 11v6.5M12 7v.01"/>', list: '<path d="M4 6h16M4 12h16M4 18h16"/>', plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>', close: '<path d="M6 6l12 12M18 6 6 18"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
} as const;
const icon = (k: keyof typeof ICON) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[k]}</svg>`;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, o: { class?: string; text?: string; icon?: keyof typeof ICON; label?: string; click?: () => void } = {}, ...inside: (Node | null | undefined)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (o.class) e.className = o.class;
  if (o.icon) e.innerHTML = icon(o.icon);
  if (o.text) e.append(o.text);
  if (o.label) { e.setAttribute('aria-label', o.label); e.title = o.label; }
  if (o.click) e.addEventListener('click', o.click);
  if (e instanceof HTMLButtonElement) e.type = 'button';
  e.append(...inside.filter((x): x is Node => !!x));
  return e;
}

const T = PAGE_TEXT[window.TUR?.lang ?? 'id'];

// ---------- foto ----------
const waiting = new Map<string, (data: string) => void>(), small = new Map<number, Promise<HTMLImageElement>>();
window.TUR_FOTO = (name, data) => waiting.get(name)?.(data);
/** Lewat <script>, karena halaman yang dibuka dari folder tidak boleh mengambil file dengan cara lain. */
function photo(n: number, width: number): Promise<HTMLImageElement> {
  const name = `${n}-${width}`;
  return new Promise<string>((ok, no) => {
    const s = document.createElement('script'), end = () => { s.remove(); waiting.delete(name); };
    waiting.set(name, (d) => { end(); ok(d); });
    s.src = `foto/${name}.js`; s.async = true;
    s.onerror = () => { end(); no(new Error(T.missing)); };
    document.head.append(s);
  }).then(async (d) => { const i = new Image(); i.src = d; await i.decode(); return i; });
}

function start(tour: TourPage) {
  document.head.append(el('style', { text: css }));
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, frugal = !!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData, wait = (ms: number) => new Promise((r) => setTimeout(r, calm ? 0 : ms));
  // Foto 8K menghabiskan memori HP; layarnya kecil, jadi yang 4K sudah tajam.
  const light = frugal || (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600);
  // Garis fokus hanya untuk yang memakai papan ketik. :focus-visible saja ikut menyala setelah layar diketuk.
  addEventListener('keydown', () => document.documentElement.classList.add('keys'), true); addEventListener('pointerdown', () => document.documentElement.classList.remove('keys'), true);
  const canvas = el('canvas'), spots = el('div', { class: 'spots' }), stage = el('div', { class: 'stage' }, canvas, spots), said = el('p', { class: 'said' }), title = el('h1');
  const about: HTMLButtonElement = el('button', { class: 'round', icon: 'info', label: T.about, click: () => card({ label: tour.places[here]!.name, text: tour.places[here]!.text }, about) });
  const count = el('p', { class: 'count' });
  const loading = el('div', { class: 'loading', text: T.loading }), panel = el('div', { class: 'panel' }), menu = el('nav', { class: 'menu' }), hint = el('p', { class: 'hint', text: T.drag });
  const list = el('button', { class: 'bar-button', icon: 'list', text: T.all, click: () => toggleMenu() }), bar = el('div', { class: 'bar' }, tour.places.length > 1 ? list : null, el('button', { class: 'round', icon: 'minus', label: T.out, click: () => scale(140) }), el('button', { class: 'round', icon: 'plus', label: T.in, click: () => scale(-140) }), document.fullscreenEnabled ? el('button', { class: 'round', icon: 'full', label: T.full, click: () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}) }) : null);
  stage.tabIndex = 0; stage.setAttribute('role', 'application'); said.setAttribute('aria-live', 'polite'); loading.setAttribute('role', 'status'); menu.setAttribute('aria-label', T.all); menu.hidden = panel.hidden = loading.hidden = true; panel.setAttribute('role', 'dialog');
  document.body.append(stage, el('header', { class: 'top' }, el('div', {}, title, count), about), loading, hint, menu, panel, bar, said);

  let here = -1, look: Look = { yaw: 0, pitch: 0, fov: 90 }, shown: TexImageSource | null = null, sharp = 0, dirty = false, spin = { x: 0, y: 0 }, glide: { to: Look; from: Look; at: number } | null = null, trip = 0, buttons: { b: HTMLButtonElement; s: PageSpot }[] = [], opener: HTMLElement | null = null;
  let sphere: Sphere | null = null;
  try { sphere = new Sphere(canvas); } catch { stage.classList.add('flat'); }

  // ---------- menggambar ----------
  const size = () => ({ w: stage.clientWidth || 1, h: stage.clientHeight || 1 }), ask = () => { if (!dirty) { dirty = true; requestAnimationFrame(frame); } };
  function frame(now: number) {
    dirty = false;
    if (glide) { const k = clamp((now - glide.at) / 450, 0, 1), e = 1 - (1 - k) ** 3, g = glide; look = { yaw: wrapDeg(g.from.yaw + wrapDeg(g.to.yaw - g.from.yaw) * e), pitch: g.from.pitch + (g.to.pitch - g.from.pitch) * e, fov: g.from.fov + (g.to.fov - g.from.fov) * e }; if (k < 1) ask(); else glide = null; }
    else if (Math.hypot(spin.x, spin.y) > 0.3) { const { w, h } = size(); look = { ...turn(across(look, w, h), spin.x, spin.y, w), fov: look.fov }; spin = { x: spin.x * 0.93, y: spin.y * 0.93 }; ask(); }
    const { w, h } = size(), l = across(look, w, h);
    if (sphere && shown) sphere.draw(l);
    const place = tour.places[here];
    for (const { b, s } of buttons) {
      const p = onScreen(l, s.yaw, s.pitch, w, h), seen = !!p && p.x > -60 && p.y > -60 && p.x < w + 60 && p.y < h + 60;
      // Yang tidak terlihat tetap bisa dicapai dengan tombol Tab; pandangan lalu berputar ke sana.
      b.classList.toggle('away', !seen); b.style.transform = seen ? `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)` : 'translate(50vw, 50vh)';
    }
    if (place && sharp && sphere && widthFor(place.widths, { pixels: canvas.width, fov: l.fov, max: sphere.max, frugal: light }) > sharp) void sharpen(trip);
  }
  const resize = () => { const { w, h } = size(), k = Math.min(2, devicePixelRatio || 1); canvas.width = Math.max(2, Math.round(w * k)); canvas.height = Math.max(2, Math.round(h * k)); ask(); };
  new ResizeObserver(resize).observe(stage);
  function put(i: HTMLImageElement) {
    let image: TexImageSource = i;
    if (sphere && i.naturalWidth > sphere.max) { const c = el('canvas'); c.width = sphere.max; c.height = sphere.max / 2; c.getContext('2d')!.drawImage(i, 0, 0, c.width, c.height); image = c; }
    shown = image;
    if (sphere) sphere.set(image); else stage.style.backgroundImage = `url("${i.src}")`;
    ask();
  }
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); sphere = null; });
  canvas.addEventListener('webglcontextrestored', () => { try { sphere = new Sphere(canvas); if (shown) sphere.set(shown); ask(); } catch { /* menunggu pemulihan berikutnya */ } });

  // ---------- berpindah ----------
  const first = (i: number) => { const p = tour.places[i]!; let w = small.get(i); if (!w) { w = photo(p.photo, p.widths[0]!); w.catch(() => small.delete(i)); small.set(i, w); } return w; };
  async function sharpen(mine: number) {
    const p = tour.places[here]!, { w, h } = size(), width = widthFor(p.widths, { pixels: canvas.width, fov: across(look, w, h).fov, max: sphere?.max ?? 4096, frugal: light });
    if (width <= sharp) return;
    const before = sharp; sharp = width;
    // Gambar kecilnya sudah tampil, jadi kegagalan di sini tidak perlu menghentikan tur.
    try { const i = await photo(p.photo, width); if (mine === trip) put(i); } catch { if (mine === trip) sharp = before || p.widths[0]!; }
  }
  async function go(to: number, from: number | null, focus = false) {
    const mine = ++trip, p = tour.places[to]!;
    shut(); stage.classList.add('leaving'); spin = { x: 0, y: 0 };
    const slow = setTimeout(() => { if (mine === trip) loading.hidden = false; }, 350);
    let image: HTMLImageElement;
    try { [image] = await Promise.all([first(to), wait(here < 0 ? 0 : 200)]); }
    catch (e) { if (mine === trip) { stage.classList.remove('leaving'); card({ label: T.failed, text: (e as Error).message }, null, () => void go(to, from)); } return; }
    finally { clearTimeout(slow); if (mine === trip) loading.hidden = true; }
    if (mine !== trip) return;
    here = to; sharp = 0; glide = null; look = { ...arriving(tour, from, to) };
    put(image); title.textContent = p.name; about.hidden = !p.text; count.textContent = tour.places.length > 1 ? T.of(to + 1, tour.places.length) : '';
    document.title = tour.places.length > 1 ? `${p.name} | ${tour.name}` : tour.name; stage.setAttribute('aria-label', T.stage(p.name));
    said.textContent = p.name;
    try { history.replaceState(null, '', `#${to + 1}`); } catch { /* sebagian browser menolaknya untuk halaman dari folder */ }
    buttons = p.spots.map((s) => {
      const b = el('button', { class: `spot ${s.kind}`, click: () => { if (s.kind === 'go') void go(s.to!, here, document.activeElement === b); else card(s, b); } }, el('span', { class: 'dot', icon: s.kind }), el('span', { class: 'name', text: s.label }));
      b.setAttribute('aria-label', s.kind === 'go' ? T.go(s.label) : s.label);
      b.addEventListener('focus', () => { if (document.documentElement.classList.contains('keys')) face(s.yaw, s.pitch); });
      return { b, s };
    });
    spots.replaceChildren(...buttons.map((x) => x.b));
    if (focus) stage.focus({ preventScroll: true });
    stage.classList.remove('leaving'); ask();
    await sharpen(mine);
    // Tempat berikutnya disiapkan sesudah yang ini tajam, jadi berpindah terasa seketika.
    if (mine === trip && !frugal) for (const s of p.spots) if (s.to !== undefined) await first(s.to).catch(() => {});
  }
  const face = (yaw: number, pitch: number) => { spin = { x: 0, y: 0 }; if (calm) { look = { ...look, yaw, pitch }; ask(); return; } glide = { from: look, to: { ...look, yaw, pitch }, at: performance.now() }; ask(); };
  const scale = (d: number) => { glide = null; look = zoom(look, clamp(d, -120, 120)); if (Math.abs(d) > 120) look = zoom(look, d - Math.sign(d) * 120); ask(); };

  // ---------- kartu dan daftar ----------
  function shut() { const had = !panel.hidden || !menu.hidden; panel.hidden = menu.hidden = true; list.setAttribute('aria-expanded', 'false'); if (had) (opener?.isConnected ? opener : stage).focus({ preventScroll: true }); opener = null; }
  function card(s: { label: string; text?: string; image?: PageSpot['image'] }, from: HTMLElement | null, retry?: () => void) {
    shut(); opener = from;
    const close = el('button', { class: 'round close', icon: 'close', label: T.close, click: shut }), picture = s.image && el('img');
    if (picture) { picture.src = s.image!.file; picture.width = s.image!.width; picture.height = s.image!.height; picture.alt = s.label; }
    panel.setAttribute('aria-label', s.label);
    panel.replaceChildren(close, ...(picture ? [picture] : []), el('h2', { text: s.label }), ...(s.text ?? '').split(/\n+/).filter(Boolean).map((t) => el('p', { text: t })), ...(retry ? [el('button', { class: 'main', text: T.retry, click: retry })] : []));
    panel.hidden = false; close.focus({ preventScroll: true });
  }
  function toggleMenu() {
    if (!menu.hidden) { shut(); return; }
    shut(); opener = list; list.setAttribute('aria-expanded', 'true');
    menu.replaceChildren(...tour.places.map((p, i) => {
      const face = el('span', { class: 'face' }), b = el('button', { click: () => { if (i === here) shut(); else void go(i, null, true); } }, face, el('span', { text: p.name }));
      if (i === here) b.setAttribute('aria-current', 'true');
      void first(i).then((x) => { face.style.backgroundImage = `url("${x.src}")`; face.style.backgroundPosition = `${(((p.look.yaw + 180) / 360 - 0.125) / 0.75) * 100}% 50%`; }, () => {});
      return b;
    }));
    menu.hidden = false; (menu.querySelector<HTMLElement>('[aria-current]') ?? menu.querySelector('button'))?.focus();
  }

  // ---------- jari, tetikus, papan ketik ----------
  const fingers = new Map<number, { x: number; y: number }>();
  let moved = 0, gap = 0, held = false, last = 0;
  stage.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    if (!menu.hidden || !panel.hidden) shut();
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); spin = { x: 0, y: 0 }; glide = null; if (fingers.size === 1) { moved = 0; held = false; } gap = 0;
  });
  stage.addEventListener('pointermove', (e) => {
    const p = fingers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y, { w, h } = size();
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved += Math.hypot(dx, dy);
    if (fingers.size === 2) { const [a, b] = [...fingers.values()], d = Math.hypot(a!.x - b!.x, a!.y - b!.y); if (gap) look = { ...look, fov: clamp((look.fov * gap) / Math.max(1, d), 35, 110) }; gap = d; held = true; ask(); return; }
    // Baru dianggap menggeser setelah enam piksel; sebelum itu ketukan pada titik tetap sampai ke tombolnya.
    if (moved < 6) return;
    if (!held) { held = true; stage.setPointerCapture(e.pointerId); stage.classList.add('held'); hint.classList.add('gone'); }
    look = { ...turn(across(look, w, h), dx, dy, w), fov: look.fov }; spin = calm ? { x: 0, y: 0 } : { x: dx, y: dy }; last = e.timeStamp; ask();
  });
  const up = (e: PointerEvent) => {
    if (!fingers.delete(e.pointerId)) return;
    gap = 0; stage.classList.remove('held');
    // Jari yang berhenti dulu sebelum diangkat tidak melanjutkan putaran.
    if (e.type === 'pointercancel' || e.timeStamp - last > 80) spin = { x: 0, y: 0 };
    ask();
  };
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  stage.addEventListener('click', (e) => { if (held) { e.stopPropagation(); e.preventDefault(); held = false; } }, true);
  stage.addEventListener('wheel', (e) => { e.preventDefault(); scale(clamp(e.deltaY * (e.deltaMode ? 33 : 1), -120, 120)); }, { passive: false });
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') { shut(); return; }
    if (!menu.hidden) { const all = [...menu.querySelectorAll('button')], i = all.indexOf(document.activeElement as HTMLButtonElement), d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (d) { e.preventDefault(); all[(i + d + all.length) % all.length]?.focus(); } return; }
    if (!panel.hidden) return;
    const step = look.fov / 9, by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (by) { e.preventDefault(); hint.classList.add('gone'); const to = glide?.to ?? look; face(wrapDeg(to.yaw + by[0]!), clamp(to.pitch + by[1]!, -90, 90)); }
    else if (e.key === '+' || e.key === '=') scale(-120); else if (e.key === '-' || e.key === '_') scale(120);
    else if (e.key === 'Home' && here >= 0) { const l = tour.places[here]!.look; face(l.yaw, l.pitch); }
  });
  const wanted = () => { const n = Number(location.hash.slice(1)); return Number.isInteger(n) && n >= 1 && n <= tour.places.length ? n - 1 : null; };
  addEventListener('hashchange', () => { const n = wanted(); if (n !== null && n !== here) void go(n, null); });

  resize();
  const direct = wanted();
  void go(direct ?? tour.start, null).then(() => { setTimeout(() => hint.classList.add('gone'), 6000); });
  // Kalimat pembuka hanya untuk yang datang dari depan, bukan yang membuka alamat tempat tertentu.
  if (direct === null) {
    const intro = el('div', { class: 'intro' }), close = () => { intro.remove(); document.body.classList.remove('waiting'); stage.focus({ preventScroll: true }); }, main = el('button', { class: 'main', text: T.start, click: close });
    intro.append(el('div', {}, el('h2', { text: tour.name }), tour.text ? el('p', { text: tour.text }) : null, el('p', { class: 'small', text: tour.places.length > 1 ? T.places(tour.places.length) : '' }), main));
    intro.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
    document.body.classList.add('waiting'); document.body.append(intro); main.focus();
  }
}

if (window.TUR?.places.length) start(window.TUR);
else document.body.append(el('p', { text: 'Isi tur tidak ditemukan. Pastikan semua file dan folder dari paketnya ikut disalin. (Tour data not found.)' }));
