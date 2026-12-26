/** Topeng orang di depan latar: rumus tepi dan bagian rekaman yang sudah diproses. Dipakai preview dan ekspor. */
import type { Matte } from './project.ts';

/** Baris pemisah antara gambar dan topeng pada video preview gabungan. */
export const MATTE_PAD = 8;
/**
 * Topeng 0..1 dari model -> kepekatan: (a - lo) / (hi - lo), dijepit 0..1.
 * Tepi topeng melebar beberapa piksel, jadi menggeser ambangnya sama dengan menggeser garis tepinya.
 */
export function matteRamp(edge: number): { lo: number; hi: number } { return { lo: Math.max(0, edge) * 0.85, hi: 1 + Math.min(0, edge) * 0.85 }; }
/** Bagian klip yang belum dipisahkan dari latarnya, detik; 0 = semua sudah. */
export const matteGap = (m: Pick<Matte, 'from' | 'to'>, start: number, end: number): number => Math.max(0, m.from - start - 0.02) + Math.max(0, end - m.to - 0.02);
