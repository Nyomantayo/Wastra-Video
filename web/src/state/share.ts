type Json = Record<string, unknown>;
const idOf = (v: unknown) => (v && typeof v === 'object' ? (v as Json).id as string | undefined : undefined);

/**
 * `next` dengan bagian yang isinya sama memakai objek lama dari `prev`. Setiap perubahan membuat salinan seluruh proyek,
 * jadi tanpa ini ratusan blok timeline dan panel dirender ulang padahal hanya satu item yang berubah.
 * `next` boleh diubah di tempat: isinya selalu salinan segar yang belum dipakai siapa pun, dan nilainya tidak berubah.
 */
export function share<T>(prev: T, next: T): T {
  if (Object.is(prev, next) || typeof prev !== 'object' || typeof next !== 'object' || !prev || !next) return Object.is(prev, next) ? prev : next;
  if (Array.isArray(prev) !== Array.isArray(next)) return next;
  if (Array.isArray(prev)) {
    const a = prev as unknown[], b = next as unknown[];
    let same = a.length === b.length, byId: Map<string, unknown> | null = null;
    for (let i = 0; i < b.length; i++) {
      const id = idOf(b[i]);
      let old = a[i];
      // Item yang urutannya bergeser (ada yang disisipkan atau dihapus) dicari lewat id.
      if (id !== undefined && idOf(old) !== id) { byId ??= new Map(a.map((x) => [idOf(x)!, x])); old = byId.get(id); }
      const v = share(old, b[i]);
      if (v !== a[i]) same = false;
      b[i] = v;
    }
    return same ? prev : next;
  }
  const a = prev as Json, b = next as Json, keys = Object.keys(b);
  let same = Object.keys(a).length === keys.length;
  for (const k of keys) {
    const v = share(a[k], b[k]);
    if (v !== a[k] || !(k in a)) same = false;
    b[k] = v;
  }
  return same ? prev : next;
}
