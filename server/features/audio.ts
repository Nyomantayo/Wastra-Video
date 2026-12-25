/** Suara: potongan PCM untuk preview, jalur suara, letak ucapan, mencocokkan rekaman mikrofon, dan menyamakan kenyaringan. */
import { LoudnessMeter } from '../../shared/dsp.ts';
import { Mixdown } from '../../shared/mix.ts';
import type { OpInput } from '../../shared/ops.ts';
import type { Media, Project } from '../../shared/project.ts';
import { soundsOf, type Sound } from '../../shared/sound.ts';
import { RATE } from '../../shared/stretch.ts';
import { body, num, on, sendFile } from '../http.ts';
import { UserError } from '../lib/errors.ts';
import { mediaFile } from '../lib/mediadata.ts';
import { PcmPool, peaksFile, previewPcm } from '../lib/pcm.ts';
import { editProject, findMedia, getMedia, getProject } from '../lib/store.ts';
import { matchRecordings } from '../lib/sync.ts';
import { VOICE_PART, voiceIn } from '../lib/voice.ts';
import { audioTracksOf } from '../media.ts';

function audible(id: string): Media {
  const m = getMedia(id);
  if (!m.hasAudio) throw new UserError(`"${m.name}" tidak punya suara`);
  if (m.status !== 'ready') throw new UserError('Media ini masih diproses, tunggu sebentar', 409);
  return m;
}

/** f32le stereo 48 kHz, tepat `count` sampel mulai sampel `from`; di luar rekaman = sunyi. */
on('GET', '/api/media/:id/pcm', async ({ res, p, q }) => {
  const m = audible(p[0]!), pcm = await previewPcm.read(m.id, num(q, 'track', 0, 0, 15), Math.round(num(q, 'from', 0, 0, 1e10)), Math.round(num(q, 'count', RATE, 1, RATE * 30)));
  // Isi rekaman hanya berubah bila medianya disiapkan ulang; createdAt ada di alamatnya.
  res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': pcm.byteLength, 'cache-control': 'no-store' });
  res.end(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
});
on('POST', '/api/media/:id/tracks', async ({ p }) => ({ tracks: await audioTracksOf(audible(p[0]!)) }));
on('GET', '/api/media/:id/peaks/:track', ({ req, res, p }) => sendFile(req, res, mediaFile(audible(p[0]!).id, peaksFile(Math.max(0, Math.min(15, Number(p[1]) || 0))))));
on('GET', '/api/media/:id/voice', async ({ p, q }) => {
  const m = audible(p[0]!), from = num(q, 'from', 0, 0, 1e6), to = Math.min(m.duration || 1e6, num(q, 'to', from + 1, from, from + 1800));
  return { part: VOICE_PART, spans: await voiceIn(m.id, num(q, 'track', 0, 0, 15), from, to) };
});

/** Letak rekaman lain (`with`) terhadap rekaman ini, dicari dari bunyinya. */
on('POST', '/api/media/:id/sync', async ({ req, p }) => {
  const b = await body(req), a = audible(p[0]!), other = audible(String(b.with ?? ''));
  if (a.id === other.id) throw new UserError('Pilih rekaman lain untuk dicocokkan');
  const file = (m: Media) => ({ file: mediaFile(m.id, 'audio.m4a'), duration: m.duration }), found = await matchRecordings(file(a), file(other));
  if (!found) throw new UserError(`Bunyi "${other.name}" tidak cocok dengan "${a.name}". Pastikan keduanya merekam kejadian yang sama dan suara kameranya terdengar, atau geser sendiri di timeline.`, 422);
  return found;
});

// ---------- samakan kenyaringan ----------
const SLICE = 15, SLICES = 8;
/** Kenyaringan sebuah bunyi sesudah alat suaranya, pada volume 1. Bunyi panjang cukup didengarkan di beberapa tempat. */
async function loudnessOf(s: Sound, pool: PcmPool): Promise<number> {
  const plain: Sound = { ...s, volume: 1, fades: [], fx: { ...s.fx, echo: 0, room: 0 } }, len = s.to - s.from, meter = new LoudnessMeter();
  const spots = len <= SLICE * SLICES ? [[s.from, len]] : Array.from({ length: SLICES }, (_, i) => [s.from + ((len - SLICE) * i) / (SLICES - 1), SLICE]);
  for (const [from, d] of spots as [number, number][]) {
    const at = Math.round(from * RATE), end = at + Math.round(d * RATE), mix = new Mixdown({ sounds: [plain], duration: s.to + 1, duck: null }, pool, at);
    while (mix.at < end) meter.push(await mix.next(Math.min(RATE, end - mix.at)));
  }
  return meter.integrated();
}
const LOUDEST = -16, SOFTEST = -23, QUIET = -50, MOST = 3;
/**
 * Volume baru supaya semua bunyi sama kerasnya. Sasarannya yang tertinggi yang masih bisa dicapai semuanya;
 * bunyi yang hampir sunyi dibiarkan, karena mengeraskannya hanya mengeraskan derau. Satu rekaman yang sangat pelan
 * tidak boleh menyeret semuanya ikut pelan: di bawah SOFTEST ia dikeraskan semampunya saja (`short`).
 */
async function matchLoudness(p: Project, ids: Set<string> | null, wanted?: number) {
  const pool = new PcmPool(), list: { id: string; group: Sound['group']; lufs: number; volume: number }[] = [];
  try {
    for (const s of soundsOf(p, findMedia).sounds) {
      if (s.id.includes('~') || (ids ? !ids.has(s.id) : s.group === 'music' || s.group === 'sfx')) continue;
      list.push({ id: s.id, group: s.group, lufs: await loudnessOf(s, pool), volume: s.volume });
    }
  } finally { pool.close(); }
  const loud = list.filter((x) => x.lufs > QUIET);
  if (!loud.length) throw new UserError(ids ? 'Yang dipilih tidak punya suara yang cukup keras untuk diukur.' : 'Belum ada suara klip atau voice over yang cukup keras untuk diukur.');
  const target = wanted ?? Math.max(SOFTEST, Math.min(LOUDEST, ...loud.map((x) => x.lufs + 20 * Math.log10(MOST))));
  return { target, items: loud.map((x) => ({ ...x, next: Math.round(Math.min(MOST, 10 ** ((target - x.lufs) / 20)) * 1000) / 1000 })), quiet: list.length - loud.length, short: loud.filter((x) => target - x.lufs > 20 * Math.log10(MOST) + 1).length };
}
on('POST', '/api/projects/:id/loudness', async ({ req, p }) => {
  const b = await body(req), id = p[0]!, before = structuredClone(getProject(id).project), ids = Array.isArray(b.ids) && b.ids.length ? new Set<string>(b.ids.map(String)) : null;
  const wanted = b.target === undefined ? undefined : Math.max(-40, Math.min(-8, Number(b.target) || -16)), { target, items, quiet, short } = await matchLoudness(before, ids, wanted), { project } = getProject(id);
  const ops = items.flatMap((x): OpInput[] => {
    const patch = { volume: x.next };
    // Item yang dihapus selama pengukuran berjalan dilewati.
    if (x.group === 'clip' && project.clips.some((c) => c.id === x.id)) return [{ op: 'clip.update', id: x.id, patch }];
    if (x.group === 'pip' && project.overlays.some((o) => o.id === x.id)) return [{ op: 'overlay.update', id: x.id, patch }];
    return project.audio.some((a) => a.id === x.id) ? [{ op: 'audio.update', id: x.id, patch }] : [];
  });
  // Editor memasang `ops` sendiri supaya menjadi satu langkah urungkan; pemanggil lain cukup mengirim apply.
  return { target: Math.round(target * 10) / 10, quiet, short, items: items.map((x) => ({ id: x.id, lufs: Math.round(x.lufs * 10) / 10, volume: x.next })), ops, ...(b.apply === true && ops.length ? editProject(id, ops, b.origin) : {}) };
});
