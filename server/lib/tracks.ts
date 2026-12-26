/** Jalur suara sebuah rekaman: disalin ke file sendiri-sendiri, lalu dibuat data gelombangnya. */
import { writeFileSync } from 'node:fs';
import { ffmpeg, ffmpegFrames } from './ffmpeg.ts';
import { mediaFile } from './mediadata.ts';
import { peaksFile, trackFile } from './pcm.ts';

export interface AudioTrack { name: string; channels: number }
const PEAK_RATE = 50, MOST = 16;

/** Nama yang ditulis alat perekam, kecuali nama bawaan yang tidak berarti apa-apa. */
function nameOf(s: any, i: number): string {
  const raw = String(s.tags?.title ?? s.tags?.handler_name ?? '').trim(), n = /^track\s*(\d+)$/i.exec(raw)?.[1];
  return !raw || n || /handler|core media|iso media|^sound$|^audio$|recording|^mainconcept|^gpac/i.test(raw) ? `Jalur ${n ?? i + 1}` : raw.slice(0, 60);
}
/** Salin tanpa encode ulang bila sudah AAC; selain itu ubah ke AAC supaya semua browser bisa memutar. */
function copyArgs(id: string, s: any, k: number, track: number, start: number): string[] {
  // Suara yang mulai belakangan diberi hening di depannya; tanpa ini suaranya maju dan bibir tidak cocok.
  const late = (Number(s.start_time) || 0) - start > 0.02;
  return ['-vn', '-map', `0:a:${k}`, ...(s.codec_name === 'aac' && !late ? ['-c:a', 'copy'] : ['-af', 'aresample=48000:async=1:first_pts=0', '-c:a', 'aac', '-b:a', '224k']), '-movflags', '+faststart', mediaFile(id, `part.${trackFile(track)}`)];
}

/**
 * Siapkan jalur suara mulai dari `first`. Jalur tambahan yang tidak bisa dibaca (mis. suara spasial iPhone) dilewati
 * supaya rekamannya tetap bisa dipakai; jalur pertama yang rusak tetap dilaporkan sebagai galat.
 */
export async function extractTracks(id: string, path: string, info: any, commit: (name: string) => Promise<void>, first = 0): Promise<AudioTrack[]> {
  const streams = (info.streams as any[]).filter((s) => s.codec_type === 'audio').slice(0, MOST), start = Number(info.format.start_time) || 0;
  const out: AudioTrack[] = streams.slice(0, first).map((s, i) => ({ name: nameOf(s, i), channels: Number(s.channels) || 2 }));
  const rest = streams.slice(first).map((s, i) => ({ s, k: first + i })), add = async (s: any, k: number, track: number) => {
    await commit(trackFile(track));
    await writePeaks(id, track);
    out.push({ name: nameOf(s, k), channels: Number(s.channels) || 2 });
  };
  if (rest.length > 1) try {
    // Sekali baca untuk semua jalur; file rekaman layar bisa puluhan gigabita.
    await ffmpeg({ args: ['-i', path, ...rest.flatMap(({ s, k }) => copyArgs(id, s, k, k, start))] });
    for (const { s, k } of rest) await add(s, k, k);
    return out;
  } catch { out.length = first; }
  for (const { s, k } of rest) try {
    await ffmpeg({ args: ['-i', path, ...copyArgs(id, s, k, out.length, start)] });
    await add(s, k, out.length);
  } catch (e) { if (!k) throw e; }
  return out;
}

/** Puncak dan keras rata-rata tiap 20 ms, untuk gambar gelombang di timeline. */
export async function writePeaks(id: string, track: number): Promise<number> {
  const peaks: number[] = [], rms: number[] = [], round = (v: number) => Math.round(v * 1000) / 1000;
  await ffmpegFrames({
    args: ['-i', mediaFile(id, trackFile(track)), '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], frameBytes: (8000 / PEAK_RATE) * 2,
    onFrame: (b) => { let p = 0, s = 0; for (let i = 0; i < b.length; i += 2) { const v = b.readInt16LE(i); p = Math.max(p, Math.abs(v)); s += v * v; } peaks.push(round(p / 32768)); rms.push(round(Math.sqrt(s / (b.length / 2)) / 32768)); },
  });
  writeFileSync(mediaFile(id, peaksFile(track)), JSON.stringify({ rate: PEAK_RATE, peaks, rms }));
  return peaks.length / PEAK_RATE;
}
