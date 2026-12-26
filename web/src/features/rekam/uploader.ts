/** Mengirim satu trek ke server sedikit demi sedikit. Jaringan putus atau server dimulai ulang: dicoba lagi dari letak terakhir. */
export class Refused extends Error {}

/** Sekali kirim paling banyak segini, supaya percobaan ulang tidak mahal. */
const BATCH = 8e6;
export class Uploader {
  /** byte yang belum diterima server */
  pending = 0;
  private queue: Uint8Array[] = [];
  private at = 0;
  private busy: Promise<void> | null = null;
  private url: string;
  private onReply: (r: { low: boolean }) => void;
  private onFail: (e: Refused) => void;
  private post: typeof fetch;

  constructor(url: string, onReply: (r: { low: boolean }) => void, onFail: (e: Refused) => void, post: typeof fetch = (...a) => fetch(...a)) { this.url = url; this.onReply = onReply; this.onFail = onFail; this.post = post; }
  /** Masih ada yang gagal dikirim. */
  stuck = false;

  add(piece: Uint8Array) {
    this.queue.push(piece);
    this.pending += piece.length;
    this.kick();
  }
  private kick() { this.busy ??= this.run().finally(() => { this.busy = null; if (this.queue.length) this.kick(); }); }
  async drained() { while (this.busy) await this.busy; }
  /** Berhenti mencoba; yang belum terkirim hilang. */
  drop() { this.queue = []; this.pending = 0; }

  private async run() {
    for (let wait = 250; this.queue.length;) {
      const parts: Uint8Array[] = [];
      let size = 0;
      while (this.queue[parts.length] && (!size || size + this.queue[parts.length]!.length <= BATCH)) { const p = this.queue[parts.length]!; parts.push(p); size += p.length; }
      let res: Response;
      try { res = await this.post(`${this.url}?at=${this.at}`, { method: 'PUT', body: new Blob(parts as BlobPart[]) }); } catch { res = new Response(null, { status: 503 }); }
      if (res.ok) {
        const r = (await res.json()) as { size: number; gap: boolean; low: boolean };
        this.stuck = false;
        wait = 250;
        // Server kehilangan sebagian (listrik padam sesaat): bagian itu tidak ada lagi di sini, jadi disambung dari yang ada.
        if (r.gap) { this.at = r.size; continue; }
        this.at += size;
        this.queue.splice(0, parts.length);
        this.pending = Math.max(0, this.pending - size);
        this.onReply(r);
        continue;
      }
      if (res.status >= 400 && res.status < 500 || res.status === 507) {
        const { error } = (await res.json().catch(() => ({}))) as { error?: string };
        this.drop();
        this.onFail(new Refused(error ?? `Server menolak rekaman (${res.status})`));
        return;
      }
      this.stuck = true;
      await new Promise((r) => setTimeout(r, wait));
      wait = Math.min(4000, wait * 2);
    }
  }
}
