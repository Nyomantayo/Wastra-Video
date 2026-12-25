/** Mesin suara bersama (shared/sound.ts, dsp.ts, mix.ts): yang diuji di sini berlaku untuk preview dan ekspor sekaligus. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cutOps } from '../shared/cut.ts';
import { LoudnessMeter, SafetyLimiter, SOUND_PRESETS } from '../shared/dsp.ts';
import { Mixdown, type PcmReader } from '../shared/mix.ts';
import { applyOps, createProject, type OpInput } from '../shared/ops.ts';
import { AudioFx, type Project } from '../shared/project.ts';
import { duckAt, hurried, keyVolume, soundsOf, type SpeechLookup } from '../shared/sound.ts';
import { RATE } from '../shared/stretch.ts';
import { layoutClips } from '../shared/timeline.ts';
import { onAir } from '../shared/tracks.ts';
import { pack, unpack } from '../web/src/lib/parcel.ts';

const LEN = 30;
const media = () => ({ kind: 'video' as const, duration: LEN, is360: false, status: 'ready' as const, hasAudio: true });
/** Rekaman buatan: nada yang berbeda per media, atau bip pendek tiap detik bulat ("bip"). */
const wave = (id: string, track: number, i: number) => {
  const t = i / RATE;
  if (id === 'bip') return t % 1 < 0.01 ? 0.8 * Math.sin(2 * Math.PI * 2000 * t) : 0;
  // Mirip ucapan: nadanya naik turun dan ada jedanya, tidak pernah berulang.
  if (id === 'omong') return 0.35 * Math.max(0.02, Math.sin(9.1 * t + 2 * Math.sin(2.3 * t))) * (Math.sin(2 * Math.PI * 170 * t + 40 * Math.sin(1.3 * t)) + 0.4 * Math.sin(2 * Math.PI * 1400 * t + 60 * Math.sin(2.9 * t)));
  return 0.25 * Math.sin(2 * Math.PI * ({ a: 200, b: 330, lagu: 523 }[id] ?? 440) * (track + 1) * t);
};
const reader: PcmReader = { read: async (id, track, from, count) => { const o = new Float32Array(count * 2); for (let i = 0; i < count; i++) o[i * 2] = o[i * 2 + 1] = wave(id, track, from + i); return o; } };
const make = (ops: OpInput[], patch: Partial<Project> = {}) => applyOps({ ...createProject('x'), ...patch }, ops, media);
async function mixOf(p: Project, from = 0, to?: number, speech?: SpeechLookup): Promise<Float32Array> {
  const plan = soundsOf(p, media, speech), m = new Mixdown(plan, reader, Math.round(from * RATE)), n = Math.round(((to ?? plan.duration) - from) * RATE), out = new Float32Array(n * 2);
  for (let at = 0; at < n; at += 5000) out.set(await m.next(Math.min(5000, n - at)), at * 2);
  return out;
}
const rms = (x: Float32Array, a: number, b: number) => { let s = 0; const i0 = Math.round(a * RATE) * 2, i1 = Math.round(b * RATE) * 2; for (let i = i0; i < i1; i++) s += x[i]! ** 2; return Math.sqrt(s / (i1 - i0)); };
const near = (a: number, b: number, e: number, what = '') => assert.ok(Math.abs(a - b) <= e, `${what} ${a} seharusnya ${b} ± ${e}`);
/** Lompatan terbesar antar sampel; bunyi "klik" berasal dari sini. */
const jump = (x: Float32Array, a: number, b: number) => { let m = 0; for (let i = Math.round(a * RATE) * 2; i < Math.round(b * RATE) * 2; i++) m = Math.max(m, Math.abs(x[i + 2]! - x[i]!)); return m; };
const clip = (id: string, mediaId: string, from: number, to: number, more = {}): OpInput => ({ op: 'clip.add', clip: { id, mediaId, in: from, out: to, ...more } });
const TONE = 0.25 / Math.SQRT2;

test('klip yang dibelah berbunyi persis seperti sebelum dibelah', async () => {
  const whole = make([clip('a', 'a', 1, 9)]), cut = applyOps(whole, [{ op: 'clip.split', id: 'a', at: 3.217, newId: 'a2' }], media);
  const x = await mixOf(whole), y = await mixOf(cut);
  let worst = 0;
  for (let i = 0; i < x.length; i++) worst = Math.max(worst, Math.abs(x[i]! - y[i]!));
  assert.ok(worst < 1e-3, `beda ${worst}`);
});
test('potongan antar klip tidak berbunyi klik', async () => {
  // Titik potong di puncak gelombang: tanpa silang halus, lompatannya sebesar gelombangnya sendiri.
  const x = await mixOf(make([clip('a', 'a', 1.00125, 4.00125), clip('b', 'b', 5.0007, 8)])), smooth = 0.25 * 2 * Math.PI * 330 / RATE;
  assert.ok(jump(x, 2.9, 3.1) < smooth * 1.6, `lompatan ${jump(x, 2.9, 3.1)}`);
  near(rms(x, 1, 2.9), TONE, 0.002); near(rms(x, 3.1, 5), TONE, 0.002);
});
test('J-cut dan L-cut: suaranya berganti di titik yang diminta, gambarnya tetap', async () => {
  for (const cut of [-0.8, 0.8]) {
    const p = make([clip('a', 'a', 1, 4), clip('b', 'b', 5, 8, { audioCut: cut })]), x = await mixOf(p), at = 3 + cut;
    assert.equal(layoutClips(p.clips)[1]!.start, 3);
    // Nada klip pertama 200 Hz, klip kedua 330 Hz.
    const power = (hz: number, a: number, b: number) => { let c = 0, s = 0; for (let i = Math.round(a * RATE); i < b * RATE; i++) { c += x[i * 2]! * Math.cos((2 * Math.PI * hz * i) / RATE); s += x[i * 2]! * Math.sin((2 * Math.PI * hz * i) / RATE); } return Math.hypot(c, s) / ((b - a) * RATE / 2); };
    near(power(200, at - 0.31, at - 0.01), 0.25, 0.01); near(power(330, at - 0.31, at - 0.01), 0, 0.01);
    near(power(330, at + 0.01, at + 0.31), 0.25, 0.01); near(power(200, at + 0.01, at + 0.31), 0, 0.01);
  }
});
test('J-cut tidak melampaui bahan rekaman yang ada', () => {
  const p = make([clip('a', 'a', 1, 4), clip('b', 'b', 0.3, 3, { audioCut: -2 })]), b = soundsOf(p, media).sounds.find((s) => s.id === 'b')!;
  near(b.from, 2.7, 1e-6);
});
test('memisahkan suara klip tidak mengubah bunyinya, dan bisa disatukan lagi', async () => {
  const p = make([clip('a', 'a', 1, 4), clip('b', 'b', 5, 9, { audioCut: -0.5, volume: 0.7, volumeKeys: [{ t: 5, v: 1 }, { t: 8, v: 0.3 }], transition: { type: 'dissolve', duration: 0.6 } }), clip('c', 'a', 12, 15)]);
  const split = applyOps(p, [{ op: 'clip.detachAudio', id: 'b', newId: 'lepas' }], media), a = await mixOf(p), b = await mixOf(split);
  assert.equal(split.clips[1]!.volume, 0); assert.equal(split.audio[0]!.kind, 'clip');
  for (let t = 0; t + 0.05 < a.length / 2 / RATE; t += 0.05) near(rms(a, t, t + 0.05), rms(b, t, t + 0.05), 0.012, `detik ${t.toFixed(2)}`);
  const back = applyOps(split, [{ op: 'clip.attachAudio', id: 'b' }], media);
  assert.equal(back.audio.length, 0); assert.deepEqual(back.clips[1], p.clips[1]);
});
test('memisahkan suara tidak membuat celah walau geserannya melebihi isi rekaman', async () => {
  // b mulai dari awal rekamannya, dan rekaman b habis di ujungnya: keduanya tidak punya suara cadangan untuk digeser.
  const p = make([clip('a', 'a', 1, 4), clip('b', 'b', 0, LEN, { audioCut: -0.5 }), clip('c', 'a', 5, 8, { audioCut: 0.8 })]);
  const a = await mixOf(p), b = await mixOf(applyOps(p, [{ op: 'clip.detachAudio', id: 'b' }], media));
  for (let t = 0; t + 0.05 < a.length / 2 / RATE; t += 0.05) near(rms(a, t, t + 0.05), rms(b, t, t + 0.05), 0.012, `detik ${t.toFixed(2)}`);
});
test('suara yang dipisahkan ikut klipnya: digeser, dibelah, diubah kecepatannya, dihapus', () => {
  let p = make([clip('a', 'a', 1, 4), clip('b', 'b', 5, 9)]);
  p = applyOps(p, [{ op: 'clip.detachAudio', id: 'b', newId: 'lepas' }], media);
  const lag = p.audio[0]!.start - 3;
  p = applyOps(p, [{ op: 'clip.move', id: 'b', index: 0 }], media);
  near(p.audio[0]!.start, Math.max(0, lag), 1e-6);
  p = applyOps(p, [{ op: 'clip.move', id: 'b', index: 1 }, { op: 'clip.update', id: 'a', patch: { out: 6 } }], media);
  near(p.audio[0]!.start, 5, 0.02);
  const two = applyOps(p, [{ op: 'clip.split', id: 'b', at: 7, newId: 'b2' }], media);
  assert.deepEqual(two.audio.map((x) => x.clipId), ['b', 'b2']); near(two.audio[1]!.start, 7, 0.02); near(two.audio[1]!.in, 7, 0.02);
  const slow = applyOps(p, [{ op: 'clip.update', id: 'b', patch: { speed: 2 } }], media).audio[0]!;
  assert.equal(slow.speed, 2); near(slow.duration, p.audio[0]!.duration / 2, 1e-6);
  const gone = applyOps(p, [{ op: 'clip.remove', id: 'b' }], media);
  assert.equal(gone.audio.length, 1); assert.equal(gone.audio[0]!.clipId, null);
  // Memotong jeda membuang bagian yang sama dari suaranya.
  const { ops } = cutOps(p, [{ clipId: 'b', from: 6, to: 7 }]), short = applyOps(p, ops, media), heard = short.audio.filter((x) => x.kind === 'clip').sort((x, y) => x.start - y.start);
  assert.equal(heard.length, 2); near(heard[0]!.start + heard[0]!.duration, heard[1]!.start, 0.02); near(heard[1]!.in, 7, 0.02);
});
test('titik volume: garis lurus di antara titik, ikut waktu sumber, tetap benar pada klip cepat', async () => {
  const keys = [{ t: 2, v: 1 }, { t: 4, v: 0 }, { t: 6, v: 2 }];
  assert.deepEqual([1, 2, 3, 4, 5, 9].map((t) => keyVolume(keys, t)), [1, 1, 0.5, 0, 1, 2]);
  const x = await mixOf(make([clip('a', 'a', 1, 9, { volumeKeys: keys })]));
  near(rms(x, 1.99, 2.01), TONE * 0.5, 0.003); near(rms(x, 2.99, 3.01), 0, 0.003); near(rms(x, 6, 7), TONE * 2, 0.003);
  const fast = await mixOf(make([clip('a', 'a', 1, 9, { speed: 2, volumeKeys: keys })]));
  near(rms(fast, 0.98, 1.02), TONE * 0.5, 0.01);
});
test('bip jatuh tepat di waktunya: klip, kecepatan, dan nada', async () => {
  for (const [name, more, at] of [['biasa', {}, 1.5], ['2x', { speed: 2 }, 0.75], ['nada', { audioFx: { pitch: 4 } }, 1.5]] as const) {
    const x = await mixOf(make([clip('k', 'bip', 1.5, 6.5, more)]));
    let first = 0;
    // Bip pertama di detik sumber 2 berada setengah detik (atau seperempat) dari awal; yang dicek bip kedua.
    for (let i = Math.round((at - 0.1) * RATE); i < x.length / 2; i++) if (Math.abs(x[i * 2]!) > 0.2) { first = i / RATE; break; }
    near(first, at, 0.02, name);
  }
});
test('musik ke musik: bersilang hanya bila dinyalakan, dayanya tetap', async () => {
  const song = (id: string, mediaId: string, start: number, more = {}): OpInput => ({ op: 'audio.add', item: { id, kind: 'music', mediaId, start, duration: 6, in: 2, ...more } });
  const on = await mixOf(make([song('1', 'a', 0), song('2', 'lagu', 4, { crossfade: true })])), off = await mixOf(make([song('1', 'a', 0), song('2', 'lagu', 4)]));
  for (let t = 4.05; t < 5.9; t += 0.2) near(rms(on, t, t + 0.1), TONE, TONE * 0.08, `detik ${t}`);
  near(rms(off, 4.5, 5.5), TONE * Math.SQRT2, 0.01);
});
test('ducking mengikuti ucapan; proyek lama tetap sepanjang balok', () => {
  const list: OpInput[] = [clip('a', 'a', 0, 20), { op: 'audio.add', item: { id: 'v', kind: 'voice', mediaId: 'suara', start: 5, duration: 10 } }];
  const said: SpeechLookup = (id) => (id === 'suara' ? [{ start: 1, end: 3 }, { start: 7, end: 8 }] : null), duck = { enabled: true, amount: 1, attack: 0.2, release: 0.4 };
  const p = make([...list, { op: 'project.update', ducking: { ...duck, mode: 'speech' } }]), d = soundsOf(p, media, said).duck, g = (t: number) => duckAt(d, 'music', t);
  near(g(5.5), 1, 1e-6); near(g(6), 0.1, 1e-6); near(g(7), 0.1, 1e-6); near(g(8.2), 0.55, 1e-6); near(g(10), 1, 1e-6); near(g(12.5), 0.1, 1e-6);
  const old = soundsOf(applyOps(p, [{ op: 'project.update', ducking: { mode: 'block' } }], media), media, said).duck;
  near(duckAt(old, 'music', 10), 0.1, 1e-6);
  // Ucapan di dalam klip hanya mengecilkan musik, bukan klipnya sendiri.
  const both = soundsOf(applyOps(p, [{ op: 'project.update', ducking: { clips: true } }], media), media, () => [{ start: 1, end: 2 }]).duck;
  near(duckAt(both, 'music', 1.5), 0.1, 1e-6); near(duckAt(both, 'clip', 1.5), 1, 1e-6);
});
test('jalur suara kedua: dipilih atau dicampur', async () => {
  const x = await mixOf(make([clip('a', 'a', 1, 4, { audioMix: [0, 1] })])), both = await mixOf(make([clip('a', 'a', 1, 4, { audioMix: [1, 0.5] })])), none = await mixOf(make([clip('a', 'a', 1, 4, { audioMix: [0, 0] })]));
  near(rms(x, 1, 2), TONE, 0.002); near(rms(both, 1, 2), TONE * Math.sqrt(1.25), 0.003); assert.equal(rms(none, 1, 2), 0);
});
test('suara dari mikrofon lain mengikuti geseran dan laju jamnya', async () => {
  const x = await mixOf(make([clip('k', 'a', 3.5, 8, { audioFrom: { mediaId: 'bip', offset: 4.25, rate: 1 } })]));
  // Detik gambar 3,75 = detik 8 rekaman mikrofon, yaitu 0,25 dtk dari awal klip.
  let first = 0;
  for (let i = Math.round(0.1 * RATE); i < RATE; i++) if (Math.abs(x[i * 2]!) > 0.2) { first = i / RATE; break; }
  near(first, 0.25, 0.002);
});
test('memutar dari tengah menghasilkan gelombang yang sama dengan memutar dari awal', async () => {
  for (const more of [{}, { speed: 1.7 }, { audioFx: { pitch: -3 } }, { audioFx: { compress: 0.8, bass: 5, pan: 0.4 } }]) {
    const p = make([clip('a', 'omong', 1, 12, more)]), x = await mixOf(p, 0, 5), y = await mixOf(p, 3.337, 5), at = Math.round(3.337 * RATE) * 2;
    if (!/speed|pitch/.test(JSON.stringify(more))) { for (let i = 0; i < y.length - 2; i++) near(y[i]!, x[at + i]!, 2e-3, JSON.stringify(more)); continue; }
    // Sambungan jendelanya boleh jatuh sedikit berbeda; keras dan waktunya tidak.
    for (let t = 0; t < 1.4; t += 0.1) { const a = rms(y, t, t + 0.2), b = rms(x.subarray(at), t, t + 0.2); if (b > 0.03) near(20 * Math.log10(a / b), 0, 1.6, `${JSON.stringify(more)} detik ${t.toFixed(2)}`); }
  }
});
test('semua preset menghasilkan suara yang wajar', async () => {
  for (const [name, preset] of Object.entries(SOUND_PRESETS)) {
    const at = (more: object) => mixOf(make([clip('a', 'omong', 1, 5, more)])), plain = rms(await at({}), 0.5, 3.5), x = await at({ audioFx: AudioFx.parse(preset.fx), audioEnhance: preset.enhance ?? 'none' }), level = rms(x, 0.5, 3.5) / plain;
    assert.ok(x.every(Number.isFinite), name);
    assert.ok(level > 0.4 && level < 2.5, `${name}: ${level}`);
  }
});
test('gema tetap terdengar sesudah klipnya habis, pan memindahkan ke satu sisi', async () => {
  const x = await mixOf(make([clip('a', 'a', 1, 3, { audioFx: { room: 0.8, roomSize: 0.8 } }), clip('b', 'b', 1, 4, { volume: 0 })]));
  assert.ok(rms(x, 2.05, 2.3) > TONE * 0.02 && rms(x, 4, 4.9) < rms(x, 2.05, 2.3) * 0.3);
  const y = await mixOf(make([clip('a', 'a', 1, 3, { audioFx: { pan: 1 } })]));
  let l = 0, r = 0;
  for (let i = RATE; i < RATE * 3; i += 2) { l += y[i]! ** 2; r += y[i + 1]! ** 2; }
  assert.ok(l < r * 1e-3);
});
test('pengukur kenyaringan: acuan EBU, jeda sunyi tidak dihitung; pembatas tidak menyentuh yang di bawah batas', () => {
  const sine = (seconds: number, a: number) => { const o = new Float32Array(Math.round(seconds * RATE) * 2); for (let i = 0; i < o.length; i++) o[i] = a * Math.sin((2 * Math.PI * 1000 * (i >> 1)) / RATE); return o; };
  const m = new LoudnessMeter(); m.push(sine(8, 10 ** (-23 / 20)));
  near(m.integrated(), -23, 0.1);
  m.push(new Float32Array(RATE * 10));
  near(m.integrated(), -23, 0.2);
  const soft = sine(1, 0.9), loud = sine(1, 1.8), same = soft.slice();
  new SafetyLimiter().run(same); new SafetyLimiter().run(loud);
  for (let i = 0; i < 1000; i++) near(same[480 + i]!, soft[i]!, 1e-6);
  assert.ok(loud.every((v) => Math.abs(v) <= 1));
});

test('ikut bergeser: suara yang dipisahkan tetap di jaraknya, dan ikut terhapus bersama klipnya', () => {
  let p = make([clip('a', 'a', 0, 5), clip('b', 'b', 2, 8), clip('c', 'a', 10, 15), { op: 'clip.detachAudio', id: 'b', newId: 's' }, { op: 'audio.update', id: 's', patch: { start: 4.2 } }]);
  const gap = p.audio[0]!.start - layoutClips(p.clips)[1]!.start;
  p = applyOps(p, [{ op: 'clip.update', id: 'a', patch: { out: 3 }, ripple: true }], media);
  near(p.audio[0]!.start - layoutClips(p.clips)[1]!.start, gap, 1e-6, 'jarak');
  p = applyOps(p, [{ op: 'clip.move', id: 'b', index: 2, ripple: true }], media);
  near(p.audio[0]!.start - layoutClips(p.clips)[2]!.start, gap, 1e-6, 'jarak setelah pindah');
  assert.equal(applyOps(p, [{ op: 'clip.remove', id: 'b', ripple: true }], media).audio.length, 0);
  assert.equal(applyOps(p, [{ op: 'clip.remove', id: 'b' }], media).audio[0]!.clipId, null);
});

test('menyalin klip yang suaranya dipisah membawa suaranya, tersambung ke salinannya', () => {
  const look = (id: string) => ({ ...media(), name: id }), p = make([clip('a', 'a', 0, 5), clip('b', 'b', 2, 8), { op: 'clip.detachAudio', id: 'b', newId: 's' }]);
  const parcel = pack(p, [{ kind: 'clip', id: 'b' }], look)!, next = applyOps(p, unpack(p, parcel, { time: 20 }, look).ops, media), copy = next.clips.at(-1)!;
  assert.equal(next.audio.length, 2);
  assert.equal(next.audio[1]!.clipId, copy.id);
  near(next.audio[1]!.start - layoutClips(next.clips)[2]!.start, p.audio[0]!.start - layoutClips(p.clips)[1]!.start, 1e-3, 'jarak');
});

test('trek dibisukan: suara video yang dipisahkan punya treknya sendiri', () => {
  const p = make([clip('a', 'a', 0, 5), clip('b', 'b', 2, 8), { op: 'clip.detachAudio', id: 'b', newId: 's' }, { op: 'track.update', track: 'clip', patch: { muted: true } }]);
  assert.deepEqual(soundsOf(onAir(p), media).sounds.map((x) => x.id), ['a']);
  assert.throws(() => applyOps(applyOps(p, [{ op: 'track.update', track: 'clip', patch: { locked: true } }], media), [{ op: 'audio.update', id: 's', patch: { volume: 0.5 } }], media), /terkunci/);
});

test('diputar 2x lebih cepat: tiap bunyi jatuh di separuh waktunya dan tinggi nadanya tetap', async () => {
  const p = make([clip('a', 'bip', 0.5, 8.5), clip('b', 'a', 0, 4)]), plan = hurried(soundsOf(p, media), 2), m = new Mixdown(plan, reader, 0), n = Math.round(plan.duration * RATE), out = new Float32Array(n * 2);
  near(plan.duration, 6, 1e-6);
  for (let at = 0; at < n; at += 4096) out.set(await m.next(Math.min(4096, n - at)), at * 2);
  for (const t of [0.25, 1.25, 3.25]) assert.ok(rms(out, t - 0.015, t + 0.02) > 20 * rms(out, t + 0.1, t + 0.4), `bip di ${t}`);
  let cross = 0;
  for (let i = Math.round(4.5 * RATE); i < 5.5 * RATE; i++) if (out[i * 2]! <= 0 && out[i * 2 + 2]! > 0) cross++;
  near(cross, 200, 3, 'nada');
});
