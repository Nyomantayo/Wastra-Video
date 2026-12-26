/**
 * Timeline untuk aplikasi editing lain: FCPXML 1.9 (DaVinci Resolve, Final Cut Pro) dan EDL CMX3600 (hampir semua aplikasi).
 * Yang ikut: potongan, urutan, kecepatan, transisi (menjadi larut biasa), volume, musik dan suara lain, video kecil, dan penanda.
 */
import { newId, type OpInput } from './ops.ts';
import type { Media, Project } from './project.ts';
import { layoutClips, projectDuration, sourceAt, type PlacedClip } from './timeline.ts';

type Source = Pick<Media, 'id' | 'name' | 'path' | 'duration' | 'width' | 'height' | 'fps' | 'hasAudio' | 'kind'>;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
const rate = (fps: number): [number, number] => { for (const n of [24, 30, 60, 120]) if (Math.abs(fps - (n * 1000) / 1001) < 0.005) return [n * 1000, 1001]; return Number.isInteger(fps) ? [fps, 1] : [Math.round(fps * 1000), 1000]; };
/** C:\Rekaman\a b.mp4 -> file:///C:/Rekaman/a%20b.mp4 */
export const fileUrl = (path: string) => `file:///${path.replaceAll('\\', '/').replace(/^\/+/, '').split('/').map((x, i) => (i === 0 && /^[A-Za-z]:$/.test(x) ? x : encodeURIComponent(x))).join('/')}`;
export const urlPath = (url: string) => { let p = url.replace(/^file:\/\/(localhost)?/, ''); try { p = decodeURIComponent(p); } catch { /* tidak disandikan */ } return /^\/[A-Za-z]:/.test(p) ? p.slice(1) : p; };

// ---------- FCPXML ----------
export function toFcpxml(p: Project, find: (id: string) => Source | undefined): string {
  const [num, den] = rate(p.canvas.fps), frames = (t: number) => Math.round((t * num) / den), time = (t: number) => { const f = frames(t); return f ? `${f * den}/${num}s` : '0s'; };
  const formats = new Map<string, string>(), assets = new Map<string, string>(), resources: string[] = [];
  const format = (w: number, h: number, fps: number) => {
    const [n, d] = rate(fps), key = `${w}x${h}@${n}/${d}`;
    if (!formats.has(key)) { formats.set(key, `f${formats.size + 1}`); resources.push(`<format id="${formats.get(key)}" name="FFVideoFormatRateUndefined" frameDuration="${d}/${n}s" width="${w}" height="${h}" colorSpace="1-1-1 (Rec. 709)"/>`); }
    return formats.get(key)!;
  };
  const main = format(p.canvas.width, p.canvas.height, p.canvas.fps);
  const asset = (id: string) => {
    const m = find(id);
    if (!m) return null;
    if (!assets.has(id)) {
      const video = m.kind !== 'audio', ref = `a${assets.size + 1}`;
      assets.set(id, ref);
      const f = video ? format(m.width || p.canvas.width, m.height || p.canvas.height, m.kind === 'image' ? p.canvas.fps : m.fps || p.canvas.fps) : '';
      resources.push(`<asset id="${ref}" name="${esc(m.name)}" start="0s" duration="${m.kind === 'image' ? '0s' : time(m.duration)}"${video ? ` hasVideo="1" format="${f}" videoSources="1"` : ''}${m.hasAudio || m.kind === 'audio' ? ' hasAudio="1" audioSources="1" audioChannels="2" audioRate="48000"' : ''}><media-rep kind="original-media" src="${esc(fileUrl(m.path))}"/></asset>`);
    }
    return { ref: assets.get(id)!, m };
  };
  const volume = (v: number) => (Math.abs(v - 1) < 0.001 ? '' : `<adjust-volume amount="${v <= 0.001 ? '-96' : (20 * Math.log10(v)).toFixed(1)}dB"/>`);
  /** Peta kecepatan: detik keluaran ke detik rekaman. Sebelum titik masuk keduanya sama, jadi atribut start tetap menunjuk rekaman aslinya. */
  const retime = (c: Parameters<typeof sourceAt>[0], from: number, duration: number) => {
    if (!c.speedCurve?.length && Math.abs(c.speed - 1) < 1e-6) return '';
    const n = c.speedCurve?.length ? Math.max(2, Math.ceil(duration / 0.25)) : 1, start = sourceAt(c, from), at = (t: number) => `${Math.round(t * 1e5)}/100000s`, points = [`<timept time="0s" value="0s" interp="linear"/>`, ...(start > 0 ? [`<timept time="${at(start)}" value="${at(start)}" interp="linear"/>`] : [])];
    for (let i = 1; i <= n; i++) { const t = (duration * i) / n; points.push(`<timept time="${at(start + t)}" value="${at(sourceAt(c, from + t))}" interp="linear"/>`); }
    return `<timeMap>${points.join('')}</timeMap>`;
  };
  const layout = layoutClips(p.clips), spine: string[] = [];
  // Transisi di FCPXML duduk di atas sambungan, dan klipnya bersambung tepat di tengahnya; di sini kedua klip saling menindih.
  const cuts = layout.map((c) => c.start + c.transition / 2), end = projectDuration(p), stop = (i: number) => cuts[i + 1] ?? layout[i]!.end, base = (i: number) => sourceAt(layout[i]!.clip, cuts[i]! - layout[i]!.start);
  const hosted: string[][] = layout.map(() => []), host = (t: number) => { let i = cuts.findLastIndex((x) => x <= t + 1e-6); return i < 0 ? 0 : i; };
  const hang = (t: number, build: (offset: string) => string) => { if (!layout.length) return; const i = host(t); hosted[i]!.push(build(time(base(i) + t - cuts[i]!))); };
  for (const o of p.overlays) if ((o.type === 'video' || o.type === 'image') && o.start < end) {
    const a = asset(o.mediaId);
    if (a) hang(o.start, (offset) => (o.type === 'video' ? `<asset-clip ref="${a.ref}" lane="1" offset="${offset}" name="${esc(a.m.name)}" start="${time(o.in)}" duration="${time(o.duration)}">${retime({ in: o.in, speed: o.speed, speedCurve: [] }, 0, o.duration)}<adjust-transform position="${((o.x - 0.5) * 100 * (p.canvas.width / p.canvas.height)).toFixed(2)} ${((0.5 - o.y) * 100).toFixed(2)}" scale="${o.width.toFixed(4)} ${o.width.toFixed(4)}"/>${volume(o.volume)}</asset-clip>` : `<video ref="${a.ref}" lane="1" offset="${offset}" name="${esc(a.m.name)}" start="0s" duration="${time(o.duration)}"><adjust-transform position="${((o.x - 0.5) * 100 * (p.canvas.width / p.canvas.height)).toFixed(2)} ${((0.5 - o.y) * 100).toFixed(2)}" scale="${o.width.toFixed(4)} ${o.width.toFixed(4)}"/></video>`));
  }
  const lanes = { clip: -1, voice: -2, sfx: -3, music: -4 };
  for (const s of p.audio) if (s.start < end) { const a = asset(s.mediaId); if (a) hang(s.start, (offset) => `<asset-clip ref="${a.ref}" lane="${lanes[s.kind]}" offset="${offset}" name="${esc(s.name || a.m.name)}" start="${time(s.in)}" duration="${time(Math.min(s.duration, end - s.start))}" audioRole="${s.kind === 'music' ? 'music' : s.kind === 'sfx' ? 'effects' : 'dialogue'}">${retime(s, 0, s.duration)}${volume(s.volume)}</asset-clip>`); }
  for (const m of p.markers) if (m.t < end && m.kind !== 'beat') hang(m.t, (offset) => (m.kind === 'chapter' ? `<chapter-marker start="${offset}" duration="${den}/${num}s" value="${esc(m.name || 'Bab')}" posterOffset="0s"/>` : `<marker start="${offset}" duration="${den}/${num}s" value="${esc(m.name || 'Penanda')}"/>`));
  layout.forEach((c, i) => {
    if (c.transition > 0) { if (!resources.some((r) => r.includes('id="larut"'))) resources.push('<effect id="larut" name="Cross Dissolve" uid="FxPlug:4731E73A-8DAC-4113-9A30-AE85B1761265"/>'); spine.push(`<transition name="Cross Dissolve" offset="${time(c.start)}" duration="${time(c.transition)}"><filter-video ref="larut" name="Cross Dissolve"/></transition>`); }
    const a = asset(c.clip.mediaId), from = cuts[i]!, duration = time(stop(i) - from), items = hosted[i]!, hung = [...items.filter((x) => !/^<(chapter-)?marker/.test(x)), ...items.filter((x) => /^<(chapter-)?marker/.test(x))].join('');
    if (!a) spine.push(`<gap name="Hilang" offset="${time(from)}" start="0s" duration="${duration}"/>`);
    else if (a.m.kind === 'image') spine.push(`<video ref="${a.ref}" offset="${time(from)}" name="${esc(c.clip.name || a.m.name)}" start="${time(base(i))}" duration="${duration}">${hung}</video>`);
    else spine.push(`<asset-clip ref="${a.ref}" offset="${time(from)}" name="${esc(c.clip.name || a.m.name)}" start="${time(base(i))}" duration="${duration}" tcFormat="NDF">${retime(c.clip, from - c.start, stop(i) - from)}${volume(c.clip.volume)}${hung}</asset-clip>`);
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n<fcpxml version="1.9">\n<resources>\n${resources.join('\n')}\n</resources>\n<library>\n<event name="${esc(p.name)}">\n<project name="${esc(p.name)}">\n<sequence format="${main}" duration="${time(end)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">\n<spine>\n${spine.join('\n')}\n</spine>\n</sequence>\n</project>\n</event>\n</library>\n</fcpxml>\n`;
}

// ---------- EDL ----------
const code = (t: number, fps: number) => { const r = Math.round(fps), f = Math.max(0, Math.round(t * fps)), s = Math.floor(f / r), p = (n: number) => String(n).padStart(2, '0'); return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(f % r)}`; };
/** Hanya trek video utama beserta suaranya; EDL memang tidak mengenal lapisan. Titik nol hasilnya 01:00:00:00 seperti kebiasaan. */
export function toEdl(p: Project, find: (id: string) => Source | undefined): string {
  const fps = p.canvas.fps, layout = layoutClips(p.clips), zero = 3600 * (Math.round(fps) / fps), src = (c: PlacedClip, t: number) => code(sourceAt(c.clip, t - c.start), fps), rec = (t: number) => code(zero + t, fps), out = [`TITLE: ${p.name.replace(/[\r\n]+/g, ' ')}`, 'FCM: NON-DROP FRAME', ''], base = (path: string) => path.split(/[\\/]/).at(-1)!;
  layout.forEach((c, i) => {
    const m = find(c.clip.mediaId), n = String(i + 1).padStart(3, '0'), end = layout[i + 1]?.start ?? c.end, tr = c.transition, prev = layout[i - 1], line = (kind: string, a: string, b: string, x: string, y: string) => `${n}  AX       AA/V  ${kind.padEnd(8)} ${a} ${b} ${x} ${y}`;
    if (tr > 0 && prev) out.push(line('C', src(prev, c.start), src(prev, c.start), rec(c.start), rec(c.start)), line(`D    ${String(Math.round(tr * fps)).padStart(3, '0')}`, src(c, c.start), src(c, end), rec(c.start), rec(end)), `* FROM CLIP NAME: ${base(find(prev.clip.mediaId)?.path ?? 'hilang')}`, `* TO CLIP NAME: ${base(m?.path ?? 'hilang')}`);
    else out.push(line('C', src(c, c.start), src(c, end), rec(c.start), rec(end)), `* FROM CLIP NAME: ${base(m?.path ?? 'hilang')}`);
    const speed = (sourceAt(c.clip, end - c.start) - c.clip.in) / Math.max(0.01, end - c.start);
    if (Math.abs(speed - 1) > 0.001) out.push(`M2   AX       ${(speed * fps).toFixed(1).padStart(5, '0')}                ${src(c, c.start)}`);
    if (m) out.push(`* SOURCE FILE: ${m.path}`);
    out.push('');
  });
  for (const m of p.markers) if (m.kind !== 'beat') out.push(`* LOC: ${rec(m.t)} ${m.kind === 'chapter' ? 'GREEN  ' : 'RED    '} ${m.name.replace(/[\r\n]+/g, ' ')}`);
  return `${out.join('\r\n')}\r\n`;
}

// ---------- membaca ----------
/** Potongan timeline dari aplikasi lain; waktu dalam detik. */
export interface ForeignClip { file: string; name: string; start: number; duration: number; in: number; out: number; speed: number; volume: number; /** lama larut dari klip sebelumnya */ transition: number }
export interface Foreign { name: string; fps: number; width: number; height: number; clips: ForeignClip[]; /** lane > 0 = di atas video utama, < 0 = suara */ extras: (ForeignClip & { lane: number })[]; markers: { t: number; name: string; chapter: boolean }[] }
interface Node { tag: string; attr: Record<string, string>; kids: Node[]; text: string }
const plain = (s: string) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => (h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(Number(d)) : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" } as Record<string, string>)[n] ?? m));
/** Pembaca XML secukupnya: elemen, atribut, dan teks. Entitas buatan sendiri sengaja tidak dikenal. */
export function parseXml(xml: string): Node {
  const root: Node = { tag: '', attr: {}, kids: [], text: '' }, stack = [root], tag = /<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
  // Maju terus dari depan ke belakang. Satu regex untuk semuanya mencari ulang sampai akhir file pada setiap tanda yang tidak ditutup, dan file 200 KB saja bisa menghentikan aplikasi.
  let at = 0;
  const past = (end: string, from: number) => { const i = xml.indexOf(end, from); if (i < 0) throw new Error('isinya terpotong di tengah'); return i; };
  while (at < xml.length) {
    const top = stack.at(-1)!;
    if (xml[at] !== '<') { const next = xml.indexOf('<', at), to = next < 0 ? xml.length : next; top.text += plain(xml.slice(at, to)); at = to; continue; }
    if (xml.startsWith('<!--', at)) { at = past('-->', at + 4) + 3; continue; }
    if (xml.startsWith('<?', at)) { at = past('?>', at + 2) + 2; continue; }
    if (xml.startsWith('<![CDATA[', at)) { const to = past(']]>', at + 9); top.text += xml.slice(at + 9, to); at = to + 3; continue; }
    if (xml.startsWith('<!DOCTYPE', at)) { const end = past('>', at), own = xml.slice(at, end).indexOf('['); at = (own > 0 ? past('>', past(']', at + own)) : end) + 1; continue; }
    tag.lastIndex = at;
    const m = tag.exec(xml);
    if (!m) { top.text += '<'; at++; continue; }
    at = tag.lastIndex;
    if (m[1]) { if (stack.length < 2 || top.tag !== m[1]) throw new Error(`penutup </${m[1]}> tidak cocok`); stack.pop(); continue; }
    if (stack.length > 200) throw new Error('susunannya terlalu dalam');
    const node: Node = { tag: m[2]!, attr: Object.fromEntries([...m[3]!.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((a) => [a[1]!, plain(a[2] ?? a[3] ?? '')])), kids: [], text: '' };
    top.kids.push(node);
    if (!m[4]) stack.push(node);
  }
  if (stack.length > 1) throw new Error(`<${stack.at(-1)!.tag}> tidak ditutup`);
  return root;
}
const all = (n: Node, tag: string): Node[] => n.kids.flatMap((k) => [...(k.tag === tag ? [k] : []), ...all(k, tag)]);
const sec = (v: string | undefined, dflt = 0) => { if (!v) return dflt; const m = /^(-?[\d.]+)(?:\/([\d.]+))?s$/.exec(v.trim()); return m ? Number(m[1]) / Number(m[2] ?? 1) : dflt; };
/** Di aplikasi lain klip bersambung lalu larutnya ditumpuk di atasnya; di sini kedua klip saling menindih selama larut. `before` = bagian larut yang jatuh sebelum sambungan. */
function overlap(clips: ForeignClip[], before: number): void {
  clips.forEach((c, i) => {
    const prev = clips[i - 1];
    if (!prev || !(c.transition > 0)) { c.transition = 0; return; }
    const head = Math.min(c.transition * before, c.in / c.speed), tail = c.transition * (1 - before);
    c.start -= head; c.duration += head; c.in -= head * c.speed;
    prev.duration += tail; prev.out += tail * prev.speed;
    c.transition = head + tail;
  });
}
export function fromFcpxml(xml: string): Foreign {
  const root = parseXml(xml), doc = all(root, 'fcpxml')[0], seq = doc && all(doc, 'sequence')[0], spine = seq?.kids.find((k) => k.tag === 'spine');
  if (!doc || !seq || !spine) throw new Error('tidak ada timeline di dalamnya');
  const formats = new Map(all(doc, 'format').map((f) => [f.attr.id, f])), assets = new Map(all(doc, 'asset').map((a) => [a.attr.id, a])), f = formats.get(seq.attr.format ?? ''), frame = sec(f?.attr.frameDuration, 1 / 30);
  const out: Foreign = { name: all(doc, 'project')[0]?.attr.name ?? 'Timeline', fps: 1 / frame, width: Number(f?.attr.width) || 1920, height: Number(f?.attr.height) || 1080, clips: [], extras: [], markers: [] };
  const read = (n: Node, start: number): ForeignClip | null => {
    const asset = assets.get(n.attr.ref ?? all(n, 'video')[0]?.attr.ref ?? all(n, 'audio')[0]?.attr.ref ?? '');
    if (!asset) return null;
    const url = asset.attr.src ?? asset.kids.find((k) => k.tag === 'media-rep')?.attr.src ?? '', from = sec(n.attr.start), duration = sec(n.attr.duration, sec(asset.attr.duration)), zero = sec(asset.attr.start), points = (n.kids.find((k) => k.tag === 'timeMap')?.kids ?? []).filter((k) => k.tag === 'timept').map((k) => [sec(k.attr.time), sec(k.attr.value)] as const);
    const at = (t: number) => { if (points.length < 2) return t; let i = points.findLastIndex((x) => x[0] <= t + 1e-9); i = Math.max(0, Math.min(points.length - 2, i)); const [a, b] = [points[i]!, points[i + 1]!]; return b[0] === a[0] ? a[1] : a[1] + ((t - a[0]) * (b[1] - a[1])) / (b[0] - a[0]); };
    const a = at(from) - zero, b = at(from + duration) - zero, gain = /(-?[\d.]+)dB/.exec(n.kids.find((k) => k.tag === 'adjust-volume')?.attr.amount ?? '');
    return { file: urlPath(url), name: n.attr.name ?? asset.attr.name ?? '', start, duration, in: Math.max(0, Math.min(a, b)), out: Math.max(a, b), speed: duration > 0 ? Math.abs(b - a) / duration || 1 : 1, volume: gain ? Math.min(3, Number(gain[1]) <= -90 ? 0 : 10 ** (Number(gain[1]) / 20)) : 1, transition: 0 };
  };
  let cursor = 0, blend = 0;
  for (const n of spine.kids) {
    if (n.tag === 'transition') { blend = sec(n.attr.duration); continue; }
    const start = sec(n.attr.offset, cursor), duration = sec(n.attr.duration), base = sec(n.attr.start), item = ['asset-clip', 'clip', 'video', 'sync-clip', 'ref-clip'].includes(n.tag) ? read(n, start) : null;
    if (item) out.clips.push({ ...item, transition: blend });
    blend = 0;
    cursor = start + duration;
    for (const k of n.kids) {
      const t = start + sec(k.attr.offset) - base, lane = Number(k.attr.lane);
      if (lane && ['asset-clip', 'clip', 'video', 'audio'].includes(k.tag)) { const x = read(k, t); if (x) out.extras.push({ ...x, lane }); }
      if (k.tag === 'marker' || k.tag === 'chapter-marker') out.markers.push({ t: start + sec(k.attr.start) - base, name: k.attr.value ?? '', chapter: k.tag === 'chapter-marker' });
    }
  }
  overlap(out.clips, 0.5);
  return out;
}
/** `fps` tidak tertulis di dalam EDL, jadi harus diberitahukan. */
export function fromEdl(text: string, fps: number): Foreign {
  const r = Math.round(fps), sec = (c: string) => { const [h, m, s, f] = c.split(/[:;.]/).map(Number) as [number, number, number, number]; return ((h * 3600 + m * 60 + s) * r + f) / fps; }, out: Foreign = { name: /^TITLE:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? 'Timeline', fps, width: 1920, height: 1080, clips: [], extras: [], markers: [] };
  const TC = '(\\d\\d[:;.]\\d\\d[:;.]\\d\\d[:;.]\\d\\d)', event = new RegExp(`^(\\d{1,6})\\s+(\\S+)\\s+(\\S+)\\s+(C|D|W\\d*|K\\w*)\\s*(\\d+)?\\s+${TC}\\s+${TC}\\s+${TC}\\s+${TC}`);
  let last: ForeignClip | null = null, blended = false;
  const pending: { t: number; name: string; chapter: boolean }[] = [];
  for (const line of text.split(/\r\n|\r|\n/)) {
    const m = event.exec(line.trim());
    if (m) {
      const a = sec(m[6]!), b = sec(m[7]!), x = sec(m[8]!), y = sec(m[9]!);
      last = null; blended = m[4] !== 'C';
      if (y - x < 0.5 / fps || /^BL$/i.test(m[2]!) || !/V|B/.test(m[3]!.toUpperCase())) continue; // titik awal larut, layar hitam, atau suara saja
      last = { file: m[2]!, name: m[2]!, start: x, duration: y - x, in: a, out: b, speed: (b - a) / (y - x) || 1, volume: 1, transition: blended ? Number(m[5] ?? 0) / fps : 0 };
      out.clips.push(last);
      continue;
    }
    const name = /^\*\s*(FROM|TO) CLIP NAME:\s*(.+)$/i.exec(line), source = /^\*\s*SOURCE FILE:\s*(.+)$/i.exec(line), loc = new RegExp(`^\\*\\s*LOC:\\s*${TC}\\s+(\\w+)\\s*(.*)$`, 'i').exec(line);
    if (loc) pending.push({ t: sec(loc[1]!), name: loc[3]!.trim(), chapter: loc[2]!.toUpperCase() === 'GREEN' });
    else if (last && source) last.file = source[1]!.trim();
    else if (last && name && (name[1]!.toUpperCase() === 'TO' || !blended)) { last.name = name[2]!.trim(); if (!/[\\/]/.test(last.file)) last.file = last.name; }
  }
  if (!out.clips.length) throw new Error('tidak ada potongan video di dalamnya');
  const zero = Math.min(...out.clips.map((c) => c.start));
  // Kebanyakan EDL mulai dari 01:00:00:00.
  for (const c of out.clips) c.start -= zero;
  overlap(out.clips, 0);
  out.markers = pending.map((m) => ({ ...m, t: Math.max(0, m.t - zero) }));
  return out;
}

/** Susun proyek dari timeline aplikasi lain. Yang filenya tidak ada dilewati; ruang kosong di antara klip dirapatkan, jadi waktu yang lain ikut bergeser. */
export function foreignOps(f: Foreign, media: (file: string) => Media | undefined): { ops: OpInput[]; clips: number; skipped: string[]; squeezed: number } {
  const ops: OpInput[] = [], skipped = new Set<string>(), spans: { from: number; to: number; at: number }[] = [], rnd = (n: number) => Math.round(n * 1e4) / 1e4;
  let cursor = 0, squeezed = 0, first = true;
  for (const c of f.clips) {
    const m = media(c.file);
    if (!m || m.kind === 'audio') { skipped.add(c.name || c.file); continue; }
    const still = m.kind === 'image', from = still ? 0 : Math.min(c.in, Math.max(0, m.duration - 0.1)), to = still ? c.duration : Math.min(c.out, m.duration || c.out);
    if (to - from < 0.05) continue;
    const speed = still ? 1 : Math.max(0.1, Math.min(16, c.speed)), join = first ? 0 : c.transition, at = Math.max(0, cursor - join);
    ops.push({ op: 'clip.add', clip: { id: newId('clip'), mediaId: m.id, in: rnd(from), out: rnd(to), speed: rnd(speed), volume: rnd(c.volume), ...(join > 0.04 && { transition: { type: 'dissolve' as const, duration: rnd(join) } }) }, ripple: false });
    squeezed += Math.max(0, c.start + join - (spans.at(-1)?.to ?? 0) - 0.05);
    spans.push({ from: c.start, to: c.start + c.duration, at });
    cursor = at + (to - from) / speed;
    first = false;
  }
  const move = (t: number) => { const s = spans.findLast((x) => x.from <= t + 1e-6) ?? spans[0]; return s ? Math.max(0, rnd(s.at + Math.min(t, s.to) - s.from)) : t; };
  if (spans.length) for (const x of f.extras) {
    const m = media(x.file);
    if (!m) { skipped.add(x.name || x.file); continue; }
    const start = move(x.start), duration = rnd(Math.max(0.1, Math.min(x.duration, m.duration || x.duration)));
    if (m.kind === 'audio' || (x.lane < 0 && m.hasAudio)) ops.push({ op: 'audio.add', item: { id: newId('aud'), kind: /music|musik|lagu/i.test(x.name) || x.duration > 30 ? 'music' : 'voice', mediaId: m.id, start, in: rnd(x.in), duration, volume: rnd(x.volume), speed: rnd(Math.max(0.1, Math.min(16, x.speed))) } });
    else if (m.kind === 'video') ops.push({ op: 'overlay.add', overlay: { id: newId('ovl'), type: 'video', mediaId: m.id, in: rnd(x.in), start, duration, speed: rnd(Math.max(0.25, Math.min(8, x.speed))), x: 0.5, y: 0.5, width: 1, aspect: (m.width || 16) / (m.height || 9), radius: 0, volume: rnd(x.volume) } });
    else ops.push({ op: 'overlay.add', overlay: { id: newId('ovl'), type: 'image', mediaId: m.id, start, duration, x: 0.5, y: 0.5, width: 1 } });
  }
  if (spans.length) for (const m of f.markers) ops.push({ op: 'marker.add', marker: { id: newId('mrk'), t: move(m.t), name: m.name.slice(0, 200), kind: m.chapter ? 'chapter' : 'note' } });
  return { ops, clips: spans.length, skipped: [...skipped], squeezed: rnd(squeezed) };
}
