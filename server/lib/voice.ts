/** Mencari kapan ada ucapan di sebuah rekaman, untuk pengecilan musik otomatis. Hasilnya disimpan per bagian di folder medianya. */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Project } from '../../shared/project.ts';
import { speechNeeds, type Span, type SpeechLookup } from '../../shared/sound.ts';
import { voicedRuns } from './captions.ts';
import { mediaDir, mediaFile } from './mediadata.ts';
import { trackFile } from './pcm.ts';
import { findMedia } from './store.ts';
import { speechProbability, speechSpans } from './vad.ts';
import { monoPcm, WHISPER_DIR } from './whisper.ts';

const RATE = 16000, LEAD = 2;
/** panjang satu bagian, detik */
export const VOICE_PART = 120;
const MODEL = join(WHISPER_DIR, 'ggml-silero-v6.2.0.bin');
/** Hasil dari model dan dari pengukur keras-pelan disimpan terpisah, supaya diperbarui begitu modelnya terpasang. */
const cacheFile = (id: string, track: number) => mediaFile(id, `voice${track ? `-${track + 1}` : ''}.${existsSync(MODEL) ? 'vad' : 'level'}.json`);
type Parts = Record<string, [number, number][]>;
const read = (file: string): Parts => { try { return JSON.parse(readFileSync(file, 'utf8')) as Parts; } catch { return {}; } };

async function listen(id: string, track: number, part: number, signal?: AbortSignal): Promise<[number, number][]> {
  const from = part * VOICE_PART, lead = Math.min(LEAD, from), pcm = await monoPcm(mediaFile(id, trackFile(track)), from - lead, VOICE_PART + lead, signal), len = pcm.length / RATE;
  if (!pcm.length) return [];
  let spans: Span[];
  if (existsSync(MODEL)) spans = speechSpans(await speechProbability(pcm, MODEL, { signal }), len, { pad: 0.06, minSpeech: 0.15 });
  else {
    // Tanpa model: bagian yang jelas lebih keras dari latarnya.
    let top = 0;
    for (const v of pcm) top = Math.max(top, Math.abs(v));
    spans = top < 0.01 ? [] : voicedRuns(pcm, RATE, 0, len);
  }
  return spans.map((s): [number, number] => [Math.max(from, s.start + from - lead), s.end + from - lead]).filter(([a, b]) => b > a);
}

const running = new Map<string, Promise<unknown>>();
/** Ucapan pada bagian-bagian rekaman yang menyentuh [from, to] (detik media). */
export async function voiceIn(id: string, track: number, from: number, to: number, signal?: AbortSignal): Promise<Span[]> {
  const file = cacheFile(id, track), out: Span[] = [], last = Math.floor(Math.max(from, to - 1e-6) / VOICE_PART);
  for (let part = Math.floor(from / VOICE_PART); part <= last; part++) {
    let have = read(file)[part];
    if (!have) {
      const key = `${file}|${part}`;
      const run = (running.get(key) as Promise<[number, number][]> | undefined) ?? listen(id, track, part, signal).then((spans) => {
        // Dibaca lagi karena bagian lain bisa selesai lebih dulu.
        if (existsSync(mediaDir(id))) { writeFileSync(`${file}.tmp`, JSON.stringify({ ...read(file), [part]: spans })); renameSync(`${file}.tmp`, file); }
        return spans;
      }).finally(() => running.delete(key));
      running.set(key, run);
      have = await run;
    }
    out.push(...have.map(([start, end]) => ({ start, end })));
  }
  return out;
}
/** Dengarkan semua rekaman yang memengaruhi ducking proyek ini. */
export async function speechOf(p: Project, o: { signal?: AbortSignal; onProgress?: (p: number) => void } = {}): Promise<SpeechLookup> {
  const needs = speechNeeds(p, findMedia), known = new Map<string, Span[]>();
  for (const [i, n] of needs.entries()) {
    const key = `${n.mediaId}/${n.track}`;
    known.set(key, [...(known.get(key) ?? []), ...await voiceIn(n.mediaId, n.track, n.start, n.end, o.signal)]);
    o.onProgress?.((i + 1) / needs.length);
  }
  return (id, track) => known.get(`${id}/${track}`) ?? null;
}
