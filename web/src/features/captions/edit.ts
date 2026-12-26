/** Perubahan daftar teks otomatis. Semuanya menghasilkan operasi, satu panggilan = satu langkah undo. */
import { captionWords, wordTimes } from '../../../../shared/layers.ts';
import type { OpInput } from '../../../../shared/ops.ts';
import { newId } from '../../../../shared/ops.ts';
import type { CaptionItem } from '../../../../shared/project.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000;
export const MIN_CAPTION = 0.3;

/** Pisah sebelum kata ke-n; waktunya mengikuti saat kata itu diucapkan. */
export function splitOps(c: CaptionItem, word: number): { ops: OpInput[]; id: string } | null {
  const words = captionWords(c.text), times = wordTimes(c);
  if (word < 1 || word >= words.length) return null;
  const at = r3(Math.min(c.end - 0.1, Math.max(c.start + 0.1, times[word]!)));
  if (at <= c.start || at >= c.end) return null;
  const id = newId('cap'), exact = c.wordStarts?.length === words.length;
  return {
    id,
    ops: [
      { op: 'caption.update', id: c.id, patch: { end: at, text: words.slice(0, word).join(' '), wordStarts: exact ? c.wordStarts!.slice(0, word) : [] } },
      { op: 'caption.add', item: { id, start: at, end: c.end, text: words.slice(word).join(' '), ...(exact && { wordStarts: c.wordStarts!.slice(word) }) } },
    ],
  };
}
/** Nomor kata tempat memisah: di kursor teks bila ada, selain itu di playhead, selain itu di tengah. */
export function splitWord(c: CaptionItem, o: { caret?: number; time?: number }): number {
  const words = captionWords(c.text), last = words.length - 1;
  if (o.caret !== undefined) {
    const before = captionWords(c.text.slice(0, o.caret)).length;
    if (before > 0 && before <= last) return before;
  }
  if (o.time !== undefined && o.time > c.start && o.time < c.end) {
    const i = wordTimes(c).findIndex((t) => t >= o.time! - 0.05);
    if (i > 0 && i <= last) return i;
  }
  return Math.ceil(words.length / 2);
}

export function mergeOps(a: CaptionItem, b: CaptionItem): OpInput[] {
  const exact = (c: CaptionItem) => c.wordStarts?.length === captionWords(c.text).length;
  return [
    { op: 'caption.remove', id: b.id },
    { op: 'caption.update', id: a.id, patch: { end: Math.max(a.end, b.end), text: `${a.text} ${b.text}`.slice(0, 500), wordStarts: exact(a) && exact(b) ? [...a.wordStarts!, ...b.wordStarts!] : [], ...(a.translation && b.translation && { translation: `${a.translation} ${b.translation}`.slice(0, 500) }) } },
  ];
}

/** Tempat kosong untuk teks baru di sekitar waktu t; null bila t sudah ditempati. */
export function gapAt(items: readonly CaptionItem[], t: number, total: number): { start: number; end: number } | null {
  if (items.some((c) => t >= c.start - 0.001 && t < c.end - 0.05)) return null;
  const next = items.find((c) => c.start > t), end = Math.min(t + 2, next?.start ?? Infinity, Math.max(total, t + MIN_CAPTION));
  return end - t < MIN_CAPTION ? null : { start: r3(t), end: r3(end) };
}

/** "1:02.5" atau "62,5" -> detik */
export function parseTime(s: string): number | null {
  const parts = s.trim().replace(',', '.').split(':').map(Number);
  if (!parts.length || parts.length > 3 || parts.some((x) => !Number.isFinite(x) || x < 0)) return null;
  return parts.reduce((sum, x) => sum * 60 + x, 0);
}
