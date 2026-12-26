/** Perubahan di antrean yang masih berlaku: yang sudah diurungkan sesudahnya tidak ikut ditampilkan, walau server belum menjawab. */
export function alive<T extends { type: 'ops' | 'undo' | 'redo' }>(tasks: readonly T[]): T[] {
  const live: T[] = [], undone: T[] = [];
  for (const t of tasks) {
    if (t.type === 'ops') { live.push(t); undone.length = 0; } else {
      const [from, to] = t.type === 'undo' ? [live, undone] : [undone, live], x = from.pop();
      if (x) to.push(x);
    }
  }
  return live;
}
