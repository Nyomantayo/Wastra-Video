/** Teks otomatis: memberi waktu pada tiap kata, memotong menjadi teks yang enak dibaca, dan membaca/menulis SRT. */
import type { CaptionItem, Captions, Project } from '../../shared/project.ts';
import type { Lang } from '../../shared/language.ts';
import { UserError } from './errors.ts';
import { normalizeEnglish, normalizeIndonesian, splitSegments } from './tts-text.ts';

/** by = asal ucapan; satu tampilan teks tidak pernah mencampur dua asal. */
export interface Word { text: string; start: number; end: number; by?: string }
export { guessLanguage, type Lang } from '../../shared/language.ts';

// ---------- waktu tiap kata ----------
/** Lamanya sebuah kata diucapkan, kira-kira sebanding jumlah suku katanya ("25" dibaca "dua puluh lima"). */
export function spokenWeight(word: string, lang: Lang): number {
  const read = (lang === 'en' ? normalizeEnglish : normalizeIndonesian)(word);
  return 0.6 + (read.match(lang === 'en' ? /[aeiouy]+/gi : /[aiueo]/gi)?.length ?? 1) + (/[.!?:]$/.test(word) ? 0.4 : 0);
}
const HOP = 0.01;
/** Bagian yang terdengar pada [from, to) detik, celah di bawah 0,12 dtk diabaikan. */
export function voicedRuns(pcm: Float32Array, rate: number, from: number, to: number): { start: number; end: number }[] {
  const n = Math.round(rate * HOP), first = Math.floor(from / HOP), level: number[] = [];
  for (let k = first; k * HOP < to; k++) { let s = 0; for (let i = k * n; i < (k + 1) * n; i++) s += (pcm[i] ?? 0) ** 2; level.push(Math.sqrt(s / n)); }
  const sorted = [...level].sort((a, b) => a - b), loud = sorted[Math.floor(sorted.length * 0.9)] ?? 0, floor = sorted[Math.floor(sorted.length * 0.05)] ?? 0;
  const limit = Math.max(loud * 0.1, Math.min(floor * 2.5, loud * 0.4)), runs: { start: number; end: number }[] = [];
  level.forEach((v, i) => {
    if (v < limit) return;
    const t = (first + i) * HOP, last = runs.at(-1);
    if (last && t - last.end < 0.12) last.end = t + HOP; else runs.push({ start: t, end: t + HOP });
  });
  return runs.filter((r) => r.end - r.start >= 0.04);
}
/**
 * Bagi waktu [start, end) ke kata-kata. Jeda yang terdengar dipasangkan dengan batas kata terdekat (tanda baca diutamakan),
 * lalu di antara jeda waktunya dibagi menurut suku kata.
 */
export function alignWords(texts: readonly string[], start: number, end: number, lang: Lang, runs: readonly { start: number; end: number }[] = []): Word[] {
  if (!texts.length) return [];
  const on = runs.map((r) => ({ start: Math.max(start, r.start), end: Math.min(end, r.end) })).filter((r) => r.end > r.start);
  if (!on.length) on.push({ start, end });
  const weights = texts.map((t) => spokenWeight(t, lang)), blocks: { from: number; to: number; start: number; end: number }[] = [];
  let word = 0;
  on.forEach((r, i) => {
    if (word >= texts.length) { blocks.at(-1)!.end = r.end; return; }
    if (i === on.length - 1) { blocks.push({ from: word, to: texts.length, start: r.start, end: r.end }); word = texts.length; return; }
    const restTime = on.slice(i).reduce((s, x) => s + x.end - x.start, 0), rest = weights.slice(word).reduce((a, b) => a + b, 0), want = (rest * (r.end - r.start)) / restTime;
    const gap = on[i + 1]!.start - r.end;
    let sum = 0, best = -1, cost = Infinity;
    for (let k = word; k < texts.length - 1; k++) {
      sum += weights[k]!;
      const c = Math.abs(sum - want) - (/[.!?]$/.test(texts[k]!) ? 2.5 : /[,;:]$/.test(texts[k]!) ? 1.5 : 0);
      if (c < cost) { cost = c; best = k + 1; }
      if (sum > want + 6) break;
    }
    // Celah pendek yang tidak pas dengan batas kata mana pun hanyalah huruf mati; satukan dengan bagian berikutnya.
    if (best < 0 || (gap < 0.3 && cost > 0.8)) { on[i + 1] = { start: r.start, end: on[i + 1]!.end }; return; }
    blocks.push({ from: word, to: best, start: r.start, end: r.end });
    word = best;
  });
  return blocks.flatMap((b) => {
    const total = weights.slice(b.from, b.to).reduce((a, x) => a + x, 0), scale = (b.end - b.start) / total;
    let t = b.start;
    return texts.slice(b.from, b.to).map((text, i) => { const w = { text, start: t, end: t + weights[b.from + i]! * scale }; t = w.end; return w; });
  });
}
/** Naskah voice over buatan aplikasi: waktu tiap kalimat sudah diketahui dari mesin suaranya. */
export function alignScript(text: string, segments: readonly { start: number; duration: number }[], lang: Lang): Word[] | null {
  const parts = splitSegments(text);
  if (parts.length !== segments.length) return null;
  return parts.flatMap((p, i) => alignWords(p.text.split(/\s+/).filter(Boolean), segments[i]!.start, segments[i]!.start + segments[i]!.duration, lang));
}

// ---------- potongan yang enak dibaca ----------
/** Huruf maksimum satu tampilan (dua baris), mengikuti lebar kanvas dan ukuran huruf. */
export function captionLimit(canvas: Pick<Project['canvas'], 'width' | 'height'>, c: Pick<Captions, 'size' | 'style'>): number {
  const wide = c.style === 'tebal' ? 0.76 : c.style === 'sorot' ? 0.74 : c.style === 'minimal' ? 0.52 : 0.58;
  const line = Math.min(42, Math.floor((0.86 * canvas.width) / (c.size * Math.min(canvas.width, canvas.height) * wide)));
  // Gaya besar untuk video pendek lebih enak bila muncul beberapa kata saja.
  return Math.max(10, Math.min(c.style === 'tebal' || c.style === 'sorot' ? 32 : 84, Math.floor(line * 1.85)));
}
/** Kata yang tidak enak berada di ujung baris. */
const CLINGY = /^(di|ke|yang|dan|dari|untuk|dengan|atau|pada|ini|itu|para|si|sang|the|a|an|to|of|and|or|in|on|at|for|with|is|are)$/i;
const MAX_SECONDS = 6.5, MAX_GAP = 0.7;
export function buildCaptions(words: readonly Word[], maxChars: number, total = Infinity): Omit<CaptionItem, 'id'>[] {
  const n = words.length, best = new Float64Array(n + 1).fill(Infinity), from = new Int32Array(n + 1);
  best[0] = 0;
  for (let j = 1; j <= n; j++) {
    const last = words[j - 1]!, next = words[j];
    const edge = !next || next.by !== last.by || /[.!?…]["”’)]?$/.test(last.text) || next.start - last.end > MAX_GAP ? 0 : /[,;:]$/.test(last.text) || next.start - last.end > 0.3 ? 0.35 : CLINGY.test(last.text) ? 2 : 1;
    let chars = -1;
    for (let i = j - 1; i >= 0; i--) {
      chars += words[i]!.text.length + 1;
      const span = last.end - words[i]!.start;
      if (i < j - 1 && (chars > maxChars || span > MAX_SECONDS || words[i + 1]!.start - words[i]!.end > MAX_GAP || words[i + 1]!.by !== words[i]!.by)) break;
      const stops = words.slice(i, j - 1).filter((w) => /[.!?…]$/.test(w.text)).length;
      const cost = best[i]! + 0.55 + edge + 0.8 * stops + (span < 1 ? 0.8 * (1 - span) : 0) + (j - i === 1 && n > 1 ? 0.6 : 0);
      if (cost < best[j]!) { best[j] = cost; from[j] = i; }
    }
  }
  const cuts: [number, number][] = [];
  for (let j = n; j > 0; j = from[j]!) cuts.unshift([from[j]!, j]);
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return cuts.map(([i, j], k) => {
    const part = words.slice(i, j), text = part.map((w) => w.text).join(' ').slice(0, 500), start = part[0]!.start, limit = cuts[k + 1] ? words[cuts[k + 1]![0]]!.start : total;
    // Beri waktu baca: minimal 1 dtk dan sekitar 18 huruf per detik, selama tidak menabrak teks berikutnya.
    const end = Math.min(limit, Math.max(part.at(-1)!.end + 0.25, Math.min(start + Math.max(1, text.length / 18), part.at(-1)!.end + 1.5)));
    return { start: r(start), end: r(Math.max(end, start + 0.1)), text, wordStarts: part.map((w) => r(w.start)) };
  });
}
// ---------- SRT ----------
const stampSrt = (t: number) => { const ms = Math.round(t * 1000), p = (v: number, w = 2) => String(Math.floor(v)).padStart(w, '0'); return `${p(ms / 3600000)}:${p((ms / 60000) % 60)}:${p((ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
/** Dua baris seimbang bila lebih dari 42 huruf. */
function twoLines(text: string): string {
  if (text.length <= 42) return text;
  const w = text.split(' ');
  let best = 1, off = Infinity;
  for (let i = 1; i < w.length; i++) { const d = Math.abs(w.slice(0, i).join(' ').length - w.slice(i).join(' ').length) + (CLINGY.test(w[i - 1]!) ? 6 : 0); if (d < off) { off = d; best = i; } }
  return w.length > 1 ? `${w.slice(0, best).join(' ')}\n${w.slice(best).join(' ')}` : text;
}
type Cue = Pick<CaptionItem, 'start' | 'end' | 'text'>;
/** Tiap baris di `text` (asli dan terjemahannya) dibagi sendiri-sendiri. */
const cueText = (text: string) => text.split('\n').map((l) => twoLines(l.replace(/\s+/g, ' ').trim())).filter(Boolean).join('\n');
export const toSrt = (items: readonly Cue[]) => items.map((c, i) => `${i + 1}\n${stampSrt(c.start)} --> ${stampSrt(c.end)}\n${cueText(c.text)}\n`).join('\n');
/** WebVTT, untuk pemutar di situs web. Tanda < dan & punya arti sendiri di format ini. */
export const toVtt = (items: readonly Cue[]) => `WEBVTT\n\n${items.map((c) => `${stampSrt(c.start).replace(',', '.')} --> ${stampSrt(c.end).replace(',', '.')}\n${cueText(c.text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}\n`).join('\n')}`;
/** Isi file subtitle: tulisan asli, terjemahannya, atau keduanya (asli di atas). Yang belum diterjemahkan memakai aslinya. */
export const captionText = (items: readonly CaptionItem[], which: 'main' | 'second' | 'both'): Cue[] => items.map((c) => {
  const text = c.text.replace(/\s+/g, ' ').trim(), tr = c.translation?.trim();
  return { start: c.start, end: c.end, text: !tr || which === 'main' ? text : which === 'second' ? tr : `${text}\n${tr}` };
});

const TIME = String.raw`(?:(\d{1,2}):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})`;
export function parseSrt(srt: string): { start: number; end: number; text: string }[] {
  const arrow = new RegExp(`^\\s*${TIME}\\s*-->\\s*${TIME}`), out: { start: number; end: number; text: string }[] = [];
  const sec = (m: RegExpExecArray, i: number) => Number(m[i] ?? 0) * 3600 + Number(m[i + 1]) * 60 + Number(m[i + 2]) + Number(m[i + 3]!.padEnd(3, '0')) / 1000;
  const lines = srt.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = arrow.exec(lines[i]!);
    if (!m) continue;
    const text: string[] = [];
    while (i + 1 < lines.length && lines[i + 1]!.trim() && !arrow.test(lines[i + 1]!)) text.push(lines[++i]!);
    // Tanpa baris kosong di antaranya, nomor urut berikutnya ikut terbaca; buang.
    if (i + 1 < lines.length && arrow.test(lines[i + 1]!) && /^\s*\d+\s*$/.test(text.at(-1) ?? '')) text.pop();
    const clean = text.join(' ').slice(0, 5000).replace(/<[^>]*>|\{\\[^}]*\}/g, '').replace(/&(amp|lt|gt|nbsp);/g, (_, k: 'amp' | 'lt' | 'gt' | 'nbsp') => ({ amp: '&', lt: '<', gt: '>', nbsp: ' ' })[k]).replace(/\s+/g, ' ').trim().slice(0, 500), start = sec(m, 1), end = sec(m, 5);
    if (clean && end - start >= 0.05) out.push({ start, end, text: clean });
  }
  if (!out.length) throw new UserError('Tidak ada teks yang bisa dibaca. Pastikan isinya file .srt atau .vtt, dengan baris waktu seperti 00:00:01,000 --> 00:00:03,500.');
  if (out.length > 5000) throw new UserError('Teks terlalu banyak (maksimal 5000 baris).');
  return out.sort((a, b) => a.start - b.start);
}
