import { z } from 'zod';
import { UserError } from './errors.ts';

/** Isi permintaan yang sudah diperiksa, atau pesan yang menyebut bagian mana yang salah. */
export function valid<T extends z.ZodType>(schema: T, data: unknown): z.output<T> {
  const r = schema.safeParse(data);
  if (!r.success) throw new UserError(`Isi permintaan tidak sesuai: ${r.error.issues.slice(0, 3).map((i) => `${i.path.join('.') || 'isi'}: ${i.message}`).join('; ')}`);
  return r.data;
}
