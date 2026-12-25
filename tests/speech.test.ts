import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cameraAt } from '../shared/camera.ts';
import { cutOps, piecesOf } from '../shared/cut.ts';
import { captionWords } from '../shared/layers.ts';
import { applyOps, createProject, type OpInput } from '../shared/ops.ts';
import type { Media, Project } from '../shared/project.ts';
import { AIR_AFTER, AIR_BEFORE, fillerOf, planCuts, wordsOnTimeline, type MediaSpeech, type SpokenWord } from '../shared/speech.ts';
import { fronts, layoutClips, overlayPose, pointAt, projectDuration, toSourceTime, toTimelineTime } from '../shared/timeline.ts';
import { levelOf, refineWords } from '../server/lib/words.ts';

const media = (id: string): Pick<Media, 'kind' | 'duration' | 'is360' | 'status'> => ({ kind: id === 'pic' ? 'image' : id.startsWith('a') ? 'audio' : 'insv', duration: 60, is360: true, status: 'ready' });
const build = (ops: OpInput[]) => applyOps(createProject('Tes'), ops, media);
const near = (a: number, b: number, eps = 0.003, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} != ${b}`);
/** "halo@1-1.4 eee@2-2.3" -> kata */
const say = (s: string): MediaSpeech => ({ exact: true, sounds: [], words: s.trim().split(/\s+/).map((x): SpokenWord => { const [, text, a, b] = /^(.+)@([\d.]+)-([\d.]+)$/.exec(x)!; return { text: text!, start: +a!, end: +b! }; }) });
const talk = say('Halo@1-1.4 semua,@1.4-2 eee,@2.2-2.6 kita@2.8-3.2 jalan@3.2-3.7 ke@6-6.2 pasar@6.2-6.9 anu@7-7.3 lama.@7.5-8');
const plan = (p: Project, s: MediaSpeech, o: { remove?: string[]; min?: number }) => {
  const scenes = wordsOnTimeline(p, (id) => (id === 'v1' ? s : undefined)), remove = new Set(scenes.flatMap((x) => x.words).filter((w) => o.remove?.includes(w.text)).map((w) => w.id));
  const r = planCuts(p, scenes, { remove, pauses: o.min ? { min: o.min } : null });
  return { r, q: applyOps(p, r.ops, media) };
};
const clip = (extra: object = {}): OpInput => ({ op: 'clip.add', clip: { id: 'c1', mediaId: 'v1', in: 0, out: 10, ...extra } });

test('kata pengisi: yang pasti, yang meragukan, dan kata biasa', () => {
  for (const w of ['Eee,', 'eh', 'emm', 'Em,', 'anu', 'Uh,', 'um', 'hmm', 'ng', 'uhm', 'Ehm', 'E,', 'M,']) assert.equal(fillerOf(w), 'sure', w);
  for (const w of ['ah', 'Oh,', 'e', 'Hmm?']) assert.equal(fillerOf(w), 'maybe', w);
  for (const w of ['am', 'enak', 'emas', 'ember', 'engga', 'anunya', 'umum', 'error', 'aku', 'nah', 'ada']) assert.equal(fillerOf(w), null, w);
});

test('kata dengan waktu mulai yang sama tetap punya id sendiri', () => {
  const ids = wordsOnTimeline(build([clip()]), () => say('satu@1-1.1 dua@1-1.1 tiga@1-1.2 empat@2-2.2')).flatMap((s) => s.words.map((w) => w.id));
  assert.equal(new Set(ids).size, 4);
});

test('jeda dipotong dengan menyisakan udara, kata pengisi hilang, satu paket operasi', () => {
  const p = build([clip()]), { r, q } = plan(p, talk, { min: 0.7 });
  // di depan 0-1, tengah 3.7-6, belakang 8-10
  assert.equal(r.pauses.length, 3);
  near(r.saved, 1 - AIR_BEFORE + (2.3 - AIR_AFTER - AIR_BEFORE) + (2 - AIR_AFTER));
  near(projectDuration(p) - projectDuration(q), r.saved);
  assert.deepEqual(q.clips.map((c) => [c.in, c.out].map((x) => Math.round(x * 100) / 100)), [[0.85, 3.9], [5.85, 8.2]]);
  assert.equal(q.clips[0]!.id, 'c1');
  const f = plan(p, talk, { remove: ['eee,', 'anu'] });
  assert.equal(f.r.cuts, 2);
  assert.equal(f.r.pauses.length, 0);
  for (const [c, a, b] of [[f.q.clips[0]!, 0, 2.2], [f.q.clips[1]!, 2.65, 7], [f.q.clips[2]!, 7.35, 10]] as const) { near(c.in, a, 0.06); near(c.out, b, 0.06); }
  const both = plan(p, talk, { remove: ['eee,', 'anu'], min: 0.7 });
  near(both.r.saved, r.saved + f.r.saved);
  assert.deepEqual(planCuts(p, wordsOnTimeline(p, () => talk), {}).ops, []);
});

test('bunyi yang tidak dikenali bukan jeda; jeda sangat panjang dan yang terisi dibiarkan', () => {
  const p = build([clip()]), hum: MediaSpeech = { ...talk, sounds: [{ start: 4.6, end: 5.2 }] };
  const { r } = plan(p, hum, { min: 0.7 });
  assert.ok(r.pauses.every((x) => x.at + x.seconds <= 4.6 || x.at >= 5.2));
  const long = build([clip({ out: 40 })]), l = plan(long, talk, { min: 0.7 });
  assert.equal(l.r.kept, 1);
  near(l.q.clips.at(-1)!.out, 40);
  const vo = plan(build([clip(), { op: 'audio.add', item: { kind: 'voice', mediaId: 'a1', start: 4.2, duration: 1 } }]), talk, { min: 0.7 });
  assert.equal(vo.r.pauses.length, 2);
  assert.equal(plan(build([clip({ volume: 0 })]), talk, { min: 0.7 }).r.ops.length, 0);
});

test('isi timeline ikut gambarnya: teks, bab, efek, voice over; musik terus berjalan', () => {
  const p = build([
    clip(), { op: 'clip.add', clip: { id: 'c2', mediaId: 'v2', in: 5, out: 15 } },
    { op: 'overlay.add', overlay: { id: 'judul', type: 'text', text: 'Pasar', start: 6, duration: 3 } },
    { op: 'overlay.add', overlay: { id: 'logo', type: 'image', mediaId: 'pic', start: 0, duration: 20, keys: [{ t: 0, x: 0.1, y: 0.1 }, { t: 12, x: 0.9, y: 0.1 }] } },
    { op: 'audio.add', item: { id: 'lagu', kind: 'music', mediaId: 'a1', start: 0, duration: 20 } },
    { op: 'audio.add', item: { id: 'vo', kind: 'voice', mediaId: 'a2', start: 11, duration: 4 } },
    { op: 'audio.add', item: { id: 'ding', kind: 'sfx', mediaId: 'a3', start: 6.2, duration: 1 } },
    { op: 'marker.add', marker: { id: 'bab', kind: 'chapter', t: 10, name: 'Dua' } },
    { op: 'markers.set', kind: 'beat', items: [{ t: 1 }, { t: 9 }, { t: 19.5 }] },
    { op: 'captions.set', items: [
      { id: 't1', start: 1, end: 2.7, text: 'Halo semua, eee,', wordStarts: [1, 1.4, 2.2] },
      { id: 't2', start: 2.8, end: 6.95, text: 'kita jalan ke pasar', wordStarts: [2.8, 3.2, 6, 6.2] },
      { id: 't3', start: 7, end: 8.4, text: 'Anu lama.', wordStarts: [7, 7.5] },
      { id: 't4', start: 11, end: 15, text: 'narasi di atas scene dua' }] },
  ]);
  const { r, q } = plan(p, talk, { remove: ['eee,', 'anu'], min: 0.7 }), L = layoutClips(q.clips), last = L.at(-1)!;
  assert.equal(q.clips.length, 5);
  const now = (src: number) => { const x = L.find((y) => y.clip.mediaId === 'v1' && src >= y.clip.in - 1e-6 && src < y.clip.out)!; return toTimelineTime(x, src); };
  const items = Object.fromEntries([...q.overlays, ...q.audio].map((x) => [x.id, x]));
  near(items.judul!.start, now(6)); near(items.ding!.start, now(6.2)); near(items.vo!.start, last.start + 1); assert.equal(items.vo!.duration, 4);
  near(items.lagu!.start, 0); near(items.lagu!.duration, projectDuration(q)); near(items.logo!.duration, projectDuration(q));
  const logo = q.overlays.find((o) => o.id === 'logo')!;
  near(logo.keys[1]!.t, last.start + 2, 0.003); near(overlayPose(logo, logo.keys[1]!.t).x, 0.9);
  near(q.markers.find((m) => m.id === 'bab')!.t, last.start);
  assert.deepEqual(q.markers.filter((m) => m.kind === 'beat').map((m) => m.t), [1, 9]);
  assert.deepEqual(q.captions.items.map((x) => x.text), ['Halo semua,', 'kita jalan ke pasar', 'Lama.', 'narasi di atas scene dua']);
  const [c1, c2, c3, c4] = q.captions.items;
  c1!.wordStarts!.forEach((t, i) => near(t, now([1, 1.4][i]!)));
  c2!.wordStarts!.forEach((t, i) => near(t, now([2.8, 3.2, 6, 6.2][i]!)));
  near(c3!.start, now(7.5)); near(c4!.start, last.start + 1); near(c4!.end, last.start + 5);
  assert.ok(q.captions.items.every((x, i, all) => x.end > x.start && (!i || all[i - 1]!.end <= x.start + 1e-6)));
  assert.equal(r.overlaps.length, 0);
});

test('klip dengan kurva kecepatan, kamera, sensor, dan transisi tetap menampilkan gambar yang sama', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  for (let n = 0; n < 60; n++) {
    const smooth = ['smooth', 'ease', 'linear', 'hold'] as const, ops: OpInput[] = [], speech = new Map<string, MediaSpeech>();
    for (let i = 0; i < 3; i++) {
      let t = rnd() * 2;
      speech.set(`v${i}`, { exact: true, sounds: [], words: Array.from({ length: 30 }, (_, k) => { const start = t + (rnd() < 0.3 ? rnd() * 3 : 0), end = start + 0.08 + rnd() * 0.5; t = end; return { text: `k${k}`, start, end }; }) });
      ops.push({ op: 'clip.add', clip: {
        id: `c${i}`, mediaId: `v${i}`, in: rnd() * 3, out: 12 + rnd() * 10, speed: 0.5 + rnd() * 2,
        speedCurve: rnd() < 0.6 ? [{ t: 2, speed: 0.5 + rnd() }, { t: 6, speed: 0.4 + rnd() * 3 }, { t: 11, speed: 1 }] : [],
        camera: Array.from({ length: Math.floor(rnd() * 7) }, (_, k) => ({ t: k * 3 + rnd(), yaw: rnd() * 400 - 200, pitch: rnd() * 90 - 45, fov: 60 + rnd() * 60, ease: smooth[Math.floor(rnd() * 4)]! })),
        censors: [{ id: 's', keys: [{ t: 1, yaw: 0, pitch: 0 }, { t: 9, yaw: 90, pitch: 10 }] }],
        transition: { type: rnd() < 0.5 ? 'dissolve' : 'none', duration: 0.2 + rnd() },
      } });
    }
    const p = build(ops), scenes = wordsOnTimeline(p, (id) => speech.get(id)), all = scenes.flatMap((s) => s.words), remove = new Set(all.filter(() => rnd() < 0.2).map((w) => w.id));
    const r = planCuts(p, scenes, { remove, pauses: { min: 0.5 } }), q = applyOps(p, r.ops, media), L = layoutClips(q.clips);
    near(projectDuration(p) - projectDuration(q), r.saved, 0.01, 'dihemat');
    // Tidak ada kata yang tersisa terpotong, dan tidak ada kata yang dibuang masih terdengar utuh.
    for (const s of scenes) for (const w of s.words) {
      const home = L.filter((x) => x.clip.mediaId === s.clip.mediaId && w.start >= x.clip.in - 1e-3 && w.end <= x.clip.out + 1e-3);
      if (remove.has(w.id)) assert.equal(home.length, 0); else assert.equal(home.length, 1, `${w.text} ${w.start}-${w.end}`);
    }
    for (const x of L) {
      const was = p.clips.find((c) => c.mediaId === x.clip.mediaId)!;
      assert.deepEqual(x.clip.censors, was.censors); assert.deepEqual(x.clip.speedCurve, was.speedCurve);
      assert.ok(x.clip.in >= was.in && x.clip.out <= was.out);
      for (let k = 0; k <= 6; k++) {
        const s = toSourceTime(x, x.start + (x.duration * k) / 6), a = cameraAt(was.camera, s), b = cameraAt(x.clip.camera, s);
        for (const f of ['yaw', 'pitch', 'fov'] as const) near(a[f], b[f], 1e-3, `kamera ${f}`);
        assert.deepEqual(pointAt(x.clip.censors[0]!.keys, s), pointAt(was.censors[0]!.keys, s));
      }
    }
  }
});

test('kata di tepi transisi tidak ikut memudar', () => {
  const p = build([clip({ out: 9 }), { op: 'clip.add', clip: { id: 'c2', mediaId: 'v1', in: 0, out: 9, transition: { type: 'dissolve', duration: 0.8 } } }]);
  for (const o of [{ min: 0.7 }, { remove: ['lama.'] }, { remove: ['Halo', 'semua,'], min: 0.7 }]) {
    const { q } = plan(p, talk, o), L = layoutClips(q.clips), i = L.findIndex((x) => x.clip.id === 'c2'), a = L[i - 1]!, b = L[i]!;
    const last = talk.words.findLast((w) => w.end <= a.clip.out)!, first = talk.words.find((w) => w.start >= b.clip.in)!;
    assert.ok(toTimelineTime(a, last.end) <= b.start + 0.005, `${JSON.stringify(o)} kata terakhir ${toTimelineTime(a, last.end)} > ${b.start}`);
    assert.ok(toTimelineTime(b, first.start) >= a.end - 0.005, `${JSON.stringify(o)} kata pertama`);
  }
});

test('klip habis, video kecil serempak, dan teks tanpa waktu kata', () => {
  const p = build([
    clip({ in: 1, out: 2.1 }), { op: 'clip.add', clip: { id: 'c2', mediaId: 'v1', in: 2.7, out: 9 } },
    { op: 'overlay.add', overlay: { id: 'tempel', type: 'text', text: 'x', start: 0.2, duration: 5, anchor: { clipId: 'c1', keys: [{ t: 1, yaw: 0, pitch: 0 }] } } },
    { op: 'overlay.add', overlay: { id: 'pip', type: 'video', mediaId: 'v1', in: 3, start: 1.4, duration: 5 } },
    { op: 'captions.set', items: [{ id: 't1', start: 0, end: 1, text: 'Halo semua,' }, { id: 't2', start: 1.2, end: 5.3, text: 'kita jalan ke pasar' }] },
  ]);
  const { r, q } = plan(p, talk, { remove: ['Halo', 'semua,'], min: 0.7 }), L = layoutClips(q.clips);
  assert.ok(!q.clips.some((c) => c.id === 'c1')); assert.ok(r.saved > 3);
  assert.equal(q.overlays.find((o) => o.id === 'tempel')!.anchor!.clipId, 'c2');
  const pips = q.overlays.filter((o) => o.type === 'video');
  assert.equal(pips.length, 2);
  for (const o of pips) if (o.type === 'video') { const x = L.findLast((y) => y.start <= o.start + 1e-3)!; near(toSourceTime(x, o.start), o.in, 0.005, 'serempak'); assert.ok(o.start + o.duration <= x.end + 0.01); }
  assert.deepEqual(q.captions.items.map((c) => captionWords(c.text).length), [4]);
  // Semua kata dibuang: tidak ada klip tersisa, pemanggil yang menolaknya.
  const none = cutOps(p, p.clips.map((c) => ({ clipId: c.id, from: 0, to: 60 })));
  assert.equal(none.clips, 0); near(none.saved, projectDuration(p));
  assert.deepEqual(piecesOf(p.clips[1]!, [{ clipId: 'c2', from: 3, to: 4 }, { clipId: 'c2', from: 3.5, to: 5 }, { clipId: 'c2', from: 5.03, to: 6 }]), [[2.7, 3], [6, 9]]);
});

test('batas kata: jatuh di bagian sunyi, letupan di tengah kata tidak dikira batas', () => {
  // 16 kHz: nada = suara, nol = sunyi. "itu" punya sunyi pendek sebelum huruf t; jeda sebenarnya di 1.00-1.40.
  const pcm = new Float32Array(16000 * 3), voice = (a: number, b: number) => { for (let i = Math.round(a * 16000); i < b * 16000; i++) pcm[i] = 0.3 * Math.sin(i * 0.6) * Math.sin(i * 0.05); };
  voice(0.2, 0.55); voice(0.62, 1.0); voice(1.4, 2.0); voice(2.6, 2.9);
  const lv = levelOf(pcm, [{ start: 0.1, end: 3 }]), { words, sounds } = refineWords(['itu', 'besar'], [0.1, 1.2], 0.1, 3, lv);
  near(words[0]!.start, 0.2, 0.03); near(words[0]!.end, 1.0, 0.03); near(words[1]!.start, 1.4, 0.03); near(words[1]!.end, 2.0, 0.03);
  assert.equal(sounds.length, 1); near(sounds[0]!.start, 2.6, 0.03);
});

test('hasil 360: arah depan tidak melompat setelah klip dibelah atau jedanya dipotong', () => {
  const key = (t: number, yaw: number) => ({ t, yaw, pitch: 0, roll: 0, fov: 95, lens: 0.35, ease: 'smooth' as const });
  const path = [key(0, 10), key(2, 30), key(3, 50), key(4, 60), key(5, 80), key(6, 100), key(9, 140)], p = build([clip({ camera: path })]);
  const depan = (q: Project) => q.clips.map((c) => Math.round(fronts(q.clips).get(c.id)!));
  const split = applyOps(p, [{ op: 'clip.split', id: 'c1', at: 2.5, newId: 'c2' }], media);
  assert.deepEqual(depan(split), [10, 10]);
  // Ujung yang dirapikan sesudahnya dan klip lain di antaranya tidak mengubah arah.
  const trimmed = applyOps(split, [{ op: 'clip.update', id: 'c1', patch: { out: 1.5 } }, { op: 'clip.update', id: 'c2', patch: { in: 4.5 } }, { op: 'clip.add', clip: { id: 'x', mediaId: 'v2', in: 0, out: 2 }, index: 1 }], media);
  assert.deepEqual(depan(trimmed), [10, 0, 10]);
  // Beberapa titik kamera berada di bagian yang dibuang.
  const cut = applyOps(p, cutOps(p, [{ clipId: 'c1', from: 1.5, to: 7 }, { clipId: 'c1', from: 8, to: 8.5 }]).ops, media);
  assert.equal(cut.clips.length, 3);
  assert.deepEqual(depan(cut), [10, 10, 10]);
  // Pembuka yang diarahkan ulang punya depan sendiri, juga setelah ujungnya dirapikan. Menggeser pembuka potongan pertama membawa sisanya.
  const aim = (q: Project, id: string, t: number, yaw: number) => applyOps(q, [{ op: 'camera.set', id, key: key(t, yaw) }], media);
  assert.deepEqual(depan(aim(split, 'c2', 2.5, 120)), [10, 120]);
  assert.deepEqual(depan(aim(trimmed, 'c2', 4.5, 120)), [10, 0, 120]);
  assert.deepEqual(depan(aim(split, 'c1', 0, 20)), [20, 20]);
  assert.deepEqual(depan(aim(split, 'c2', 4, 65)), [10, 10]);
  const still = (id: string, yaw: number): OpInput => ({ op: 'clip.update', id, patch: { camera: [key(0, yaw)] } });
  assert.deepEqual(depan(applyOps(split, [still('c1', 120)], media)), [120, 40]);
  assert.deepEqual(depan(applyOps(split, [{ op: 'clip.remove', id: 'c1' }], media)), [40]);
  // Kamera diam: tiap potongan tetap satu pandangan yang bisa diarahkan sendiri-sendiri.
  const calm = applyOps(build([clip({ camera: [key(0, 10)] })]), [{ op: 'clip.split', id: 'c1', at: 4, newId: 'c2' }], media);
  assert.deepEqual(calm.clips.map((c) => [c.camera.length, c.take]), [[1, null], [1, null]]);
  assert.deepEqual(depan(applyOps(calm, [still('c1', 120)], media)), [120, 10]);
});
