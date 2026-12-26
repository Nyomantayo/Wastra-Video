interface Wait { signal?: AbortSignal; onProgress?: (p: number) => void }
/**
 * Satu pekerjaan yang diminta beberapa pihak sekaligus (mis. ekspor dan panel yang sedang dibuka) dikerjakan sekali.
 * Yang batal langsung berhenti menunggu; pekerjaannya baru dihentikan bila tidak ada lagi yang menunggunya.
 */
export function sharing<T>(): (key: string, work: (signal: AbortSignal, tell: (p: number) => void) => Promise<T>, o?: Wait) => Promise<T> {
  const busy = new Map<string, { done: Promise<T>; stop: AbortController; tell: Set<(p: number) => void>; waiting: number }>();
  return async (key, work, { signal, onProgress } = {}) => {
    if (signal?.aborted) throw new Error('Dibatalkan');
    let x = busy.get(key);
    if (!x) {
      const stop = new AbortController(), tell = new Set<(p: number) => void>(), done = work(stop.signal, (p) => { for (const f of tell) f(p); });
      const made = x = { done, stop, tell, waiting: 0 }, forget = () => { if (busy.get(key) === made) busy.delete(key); };
      busy.set(key, x);
      done.then(forget, forget);
    }
    let quit = () => {};
    const left = new Promise<never>((_, no) => { quit = () => no(new Error('Dibatalkan')); });
    signal?.addEventListener('abort', quit, { once: true });
    if (onProgress) x.tell.add(onProgress);
    x.waiting++;
    try { return await Promise.race([x.done, left]); } finally {
      signal?.removeEventListener('abort', quit);
      if (onProgress) x.tell.delete(onProgress);
      if (--x.waiting === 0 && signal?.aborted) { if (busy.get(key) === x) busy.delete(key); x.stop.abort(); }
    }
  };
}
