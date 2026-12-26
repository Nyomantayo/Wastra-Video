/** Edit timeline: ikut bergeser, trek, urutan lapisan, geser rombongan, dan rentang ekspor. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyOps, createProject, OpError, type OpInput } from '../shared/ops.ts';
import type { Project } from '../shared/project.ts';
import { layoutClips, projectDuration } from '../shared/timeline.ts';
import { onAir, overlayLanes, roomFor, trackGain } from '../shared/tracks.ts';
import { lookOps, lookParts, pack, unpack, type LookPart } from '../web/src/lib/parcel.ts';
import { share } from '../web/src/state/share.ts';

process.env.EDITOR_WORKSPACE = mkdtempSync(join(tmpdir(), 'wastra-timeline-'));
const media = (id: string) => ({
  vid: { kind: 'video' as const, duration: 100, is360: false, status: 'ready' as const },
  lagu: { kind: 'audio' as const, duration: 60, is360: false, status: 'ready' as const },
  foto: { kind: 'image' as const, duration: 0, is360: false, status: 'ready' as const },
})[id];
const run = (p: Project, ...ops: OpInput[]) => applyOps(p, ops, media);
const near = (a: number | undefined, b: number, e = 2e-3) => assert.ok(a !== undefined && Math.abs(a - b) < e, `${a} != ${b}`);
const clip = (id: string, from: number, to: number, more = {}): OpInput => ({ op: 'clip.add', clip: { id, mediaId: 'vid', in: from, out: to, ...more } });
const text = (id: string, start: number, duration: number, more = {}): OpInput => ({ op: 'overlay.add', overlay: { id, type: 'text', text: id, start, duration, ...more } });
const sound = (id: string, kind: 'music' | 'voice' | 'sfx', start: number, duration: number): OpInput => ({ op: 'audio.add', item: { id, kind, mediaId: 'lagu', start, duration } });
/** Tiga klip 10 detik (a, b, c), masing-masing dengan teks di detik ke-4, plus musik sepanjang video. */
const base = () => run(createProject('uji'), clip('a', 0, 10), clip('b', 20, 30), clip('c', 40, 50), text('ta', 4, 2), text('tb', 14, 2), text('tc', 24, 2), sound('m', 'music', 0, 30), sound('vb', 'voice', 12, 5), sound('fc', 'sfx', 21, 1),
  { op: 'captions.set', items: [{ id: 'kb', start: 15, end: 16, text: 'halo' }, { id: 'kc', start: 25, end: 26, text: 'dunia', wordStarts: [25.2] }] },
  { op: 'marker.add', marker: { id: 'bab', t: 20, kind: 'chapter', name: 'C' } }, { op: 'marker.add', marker: { id: 'ketuk', t: 25, kind: 'beat' } });
const at = (p: Project, id: string) => p.overlays.find((o) => o.id === id)?.start ?? p.audio.find((o) => o.id === id)?.start ?? p.captions.items.find((o) => o.id === id)?.start ?? p.markers.find((o) => o.id === id)?.t;
const dur = (p: Project, id: string) => p.overlays.find((o) => o.id === id)?.duration ?? p.audio.find((o) => o.id === id)?.duration;

test('tanpa ripple, waktu teks dan suara tidak berubah', () => {
  const p = run(base(), { op: 'clip.remove', id: 'a' });
  assert.deepEqual(['ta', 'tb', 'tc', 'vb', 'kc', 'bab'].map((id) => at(p, id)), [4, 14, 24, 12, 25, 20]);
});
test('ripple: klip dihapus, isinya ikut hilang dan sisanya merapat', () => {
  const p = run(base(), { op: 'clip.remove', id: 'b', ripple: true });
  assert.deepEqual(['ta', 'tb', 'tc', 'vb', 'fc', 'kb', 'kc', 'bab', 'ketuk', 'm'].map((id) => at(p, id)), [4, undefined, 14, undefined, 11, undefined, 15, 10, 25, 0]);
  near(p.captions.items[0]!.wordStarts![0], 15.2);
  assert.equal(dur(p, 'm'), 20); // musik yang sampai akhir video tetap sampai akhir
  const kept = run(base(), { op: 'clip.remove', id: 'b', ripple: true, keepAttached: true });
  assert.deepEqual(['tb', 'vb', 'kb', 'tc'].map((id) => at(kept, id)), [14, 12, 15, 14]);
});
test('ripple: dipangkas, item tetap di atas gambar yang sama', () => {
  let p = run(base(), { op: 'clip.update', id: 'a', patch: { in: 3 }, ripple: true });
  assert.deepEqual(['ta', 'tb', 'tc', 'bab'].map((id) => at(p, id)), [1, 11, 21, 17]);
  p = run(base(), { op: 'clip.update', id: 'a', patch: { out: 7 }, ripple: true });
  assert.deepEqual(['ta', 'tb', 'tc'].map((id) => at(p, id)), [4, 11, 21]);
  // Bagian yang ditempeli terpangkas: teksnya bergeser ke dalam klip, bukan ke klip berikutnya.
  p = run(base(), { op: 'clip.update', id: 'a', patch: { out: 3 }, ripple: true });
  near(at(p, 'ta'), 1); near(at(p, 'tb'), 7);
  // Teks ucapan mengikuti voice over-nya; tanpa voice over, yang gambarnya terpangkas ikut hilang.
  assert.equal(at(run(base(), { op: 'clip.update', id: 'b', patch: { in: 27 }, ripple: true }), 'kb'), 13);
  assert.equal(at(run(base(), { op: 'audio.remove', id: 'vb' }, { op: 'clip.update', id: 'b', patch: { in: 27 }, ripple: true }), 'kb'), undefined);
});
test('ripple: judul pembuka menempel pada awal klip, dan yang selesai bersama klip tetap begitu', () => {
  const p = run(run(base(), text('judul', 10.3, 3), text('penuh', 10, 10)), { op: 'clip.update', id: 'b', patch: { in: 24 }, ripple: true });
  near(at(p, 'judul'), 10.3); near(at(p, 'penuh'), 10); near(dur(p, 'penuh'), 6);
});
test('ripple: dipercepat, waktu mengikuti rekaman', () => {
  const p = run(base(), { op: 'clip.update', id: 'a', patch: { speed: 2 }, ripple: true });
  assert.deepEqual(['ta', 'tb', 'tc'].map((id) => at(p, id)), [2, 9, 19]);
  const curve = run(base(), { op: 'clip.update', id: 'b', patch: { speedCurve: [{ t: 20, speed: 1 }, { t: 30, speed: 4 }] }, ripple: true }), l = layoutClips(curve.clips);
  near(at(curve, 'tc'), l[2]!.start + 4); assert.ok(at(curve, 'tb')! > 10 && at(curve, 'tb')! < 14);
});
test('ripple: disisipkan dan digandakan', () => {
  assert.deepEqual(['ta', 'tb', 'tc', 'm'].map((id) => at(run(base(), { ...clip('x', 60, 65), index: 1, ripple: true } as OpInput), id)), [4, 19, 29, 0]);
  assert.deepEqual(['ta', 'tb', 'tc'].map((id) => at(run(base(), { op: 'clip.duplicate', id: 'a', ripple: true }), id)), [4, 24, 34]);
  assert.equal(at(run(base(), { ...clip('x', 60, 65), index: 0, ripple: true } as OpInput), 'ta'), 9);
});
test('ripple: dipindah, isi klip ikut; rombongan pindah bersama', () => {
  const p = run(base(), { op: 'clip.move', id: 'c', index: 0, ripple: true });
  assert.deepEqual(['ta', 'tb', 'tc', 'fc', 'kc', 'bab'].map((id) => at(p, id)), [14, 24, 4, 1, 5, 0]);
  const g = run(run(base(), clip('d', 60, 70)), { op: 'clip.move', id: 'c', also: ['a'], index: 1, ripple: true });
  assert.deepEqual(g.clips.map((c) => c.id), ['b', 'a', 'c', 'd']);
  assert.deepEqual(['ta', 'tb', 'tc'].map((id) => at(g, id)), [14, 4, 24]);
});
test('ripple: yang membentang banyak klip mengikuti ujung-ujungnya', () => {
  const wide = () => run(base(), clip('d', 60, 70), text('logo', 0, 40), text('bagian', 10, 20), sound('narasi', 'voice', 11, 18));
  let p = run(wide(), { op: 'clip.remove', id: 'b', ripple: true });
  assert.deepEqual([at(p, 'logo'), dur(p, 'logo')], [0, 30]);
  assert.deepEqual([at(p, 'bagian'), dur(p, 'bagian')], [10, 10]);
  assert.deepEqual([at(p, 'narasi'), dur(p, 'narasi')], [10, 18]); // rekaman suara tidak dipotong
  p = run(wide(), { ...clip('x', 80, 85), index: 0, ripple: true } as OpInput);
  assert.deepEqual([at(p, 'logo'), dur(p, 'logo'), at(p, 'bagian'), dur(p, 'bagian')], [0, 45, 15, 20]);
  p = run(wide(), { op: 'clip.move', id: 'b', index: 3, ripple: true });
  assert.deepEqual([at(p, 'bagian'), dur(p, 'bagian'), at(p, 'logo'), dur(p, 'logo')], [10, 10, 0, 40]);
  // Klip ditambah di belakang: hanya yang memang sepanjang video yang ikut memanjang.
  p = run(run(base(), text('akhir', 26, 4), text('logo', 0, 30)), { ...clip('d', 60, 70), ripple: true } as OpInput);
  assert.deepEqual([dur(p, 'akhir'), dur(p, 'logo'), dur(p, 'm')], [4, 40, 40]);
});
test('ripple: voice over yang baru mulai di klip yang dihapus tidak ikut terhapus', () => {
  const p = run(run(base(), sound('v', 'voice', 8, 6)), { op: 'clip.remove', id: 'a', ripple: true });
  assert.deepEqual([at(p, 'v'), dur(p, 'v')], [0, 6]);
});
test('ripple: suara yang dipisah dari klip dipangkas bersama gambarnya', () => {
  const p = run(run(base(), { op: 'audio.add', item: { id: 's', kind: 'sfx', mediaId: 'vid', in: 20, start: 10, duration: 10 } }), { op: 'clip.update', id: 'b', patch: { in: 23, out: 28 }, ripple: true }), s = p.audio.find((x) => x.id === 's')!;
  assert.deepEqual([s.start, s.in, s.duration], [10, 23, 5]);
});
test('ripple: membelah lalu menghapus potongan depan', () => {
  const p = run(base(), { op: 'clip.split', id: 'b', at: 13, newId: 'b2' }, { op: 'clip.remove', id: 'b', ripple: true });
  assert.deepEqual(['ta', 'tb', 'tc'].map((id) => at(p, id)), [4, 11, 21]);
  assert.equal(at(run(base(), { op: 'clip.split', id: 'b', at: 13, ripple: true }), 'tb'), 14);
});
test('ripple: transisi ikut diperhitungkan, trek terkunci dibiarkan, timeline kosong tidak menghapus apa pun', () => {
  near(at(run(base(), { op: 'clip.update', id: 'b', patch: { transition: { type: 'dissolve', duration: 1 } }, ripple: true }), 'tc'), 23);
  const p = run(base(), { op: 'track.update', track: 'overlay', patch: { locked: true } }, { op: 'clip.remove', id: 'a', ripple: true });
  assert.equal(at(p, 'tc'), 24); assert.equal(at(p, 'fc'), 11);
  const none = run(base(), ...['a', 'b', 'c'].map((id): OpInput => ({ op: 'clip.remove', id, ripple: true })));
  assert.equal(none.overlays.length, 3); assert.equal(none.audio.length, 3);
});
test('ripple: item yang diatur sendiri dalam panggilan yang sama dan rentang kerja', () => {
  const p = run(run(base(), { op: 'project.update', range: { from: 12, to: 24 } }), { op: 'clip.remove', id: 'a', ripple: true }, { op: 'overlay.update', id: 'tc', patch: { start: 3 } });
  assert.equal(at(p, 'tc'), 3); assert.deepEqual(p.range, { from: 2, to: 14 });
  assert.throws(() => run(base(), { op: 'project.update', range: { from: 5, to: 5 } }), OpError);
});

test('geser rombongan: semua jenis sekaligus, tidak melewati detik 0', () => {
  const p = run(base(), { op: 'items.move', ids: ['ta', 'vb', 'kc', 'bab'], by: 1.5 });
  assert.deepEqual(['ta', 'vb', 'kc', 'bab', 'tb'].map((id) => at(p, id)), [5.5, 13.5, 26.5, 21.5, 14]);
  near(p.captions.items.at(-1)!.wordStarts![0], 26.7);
  assert.throws(() => run(base(), { op: 'items.move', ids: ['ta', 'tb'], by: -5 }), /detik 0/);
  assert.throws(() => run(base(), { op: 'items.move', ids: ['a'], by: 1 }), /clip\.move/);
});

test('trek terkunci menolak perubahan, tetapi bisa dibuka lagi', () => {
  const p = run(base(), { op: 'track.update', track: 'music', patch: { locked: true } });
  assert.throws(() => run(p, { op: 'audio.update', id: 'm', patch: { volume: 0 } }), /Musik terkunci/);
  assert.throws(() => run(p, sound('m2', 'music', 0, 3)), OpError);
  assert.equal(run(p, { op: 'audio.update', id: 'vb', patch: { volume: 0 } }).audio.find((a) => a.id === 'vb')!.volume, 0);
  assert.equal(run(p, { op: 'track.update', track: 'music', patch: { locked: false } }, { op: 'audio.remove', id: 'm' }).audio.length, 2);
  const c = run(base(), { op: 'track.update', track: 'caption', patch: { locked: true } });
  assert.equal(run(c, { op: 'captions.update', patch: { visible: false } }).captions.visible, false);
  assert.throws(() => run(c, { op: 'caption.remove', id: 'kb' }), OpError);
});
test('bisukan, solo, dan sembunyikan', () => {
  const p = base();
  assert.equal(onAir(p), p);
  const mute = onAir(run(p, { op: 'track.update', track: 'voice', patch: { muted: true } }, { op: 'track.update', track: 'video', patch: { muted: true } }));
  assert.deepEqual(mute.audio.map((a) => a.id), ['m', 'fc']); assert.ok(mute.clips.every((c) => c.volume === 0));
  const solo = run(p, { op: 'track.update', track: 'music', patch: { solo: true } });
  assert.deepEqual((['music', 'voice', 'video', 'overlay'] as const).map((t) => trackGain(solo, t)), [1, 0, 0, 0]);
  assert.deepEqual(onAir(solo).audio.map((a) => a.id), ['m']);
  assert.equal(onAir(run(p, { op: 'track.update', track: 'overlay', patch: { hidden: true } })).overlays.length, 0);
});

test('lajur mengikuti urutan tumpukan, dan urutannya bisa diubah', () => {
  const p = run(createProject('uji'), text('x', 0, 5), text('y', 2, 5), text('z', 4, 5), text('w', 20, 2)), order = (q: Project) => q.overlays.map((o) => o.id).join(''), lanes = (q: Project) => { const l = overlayLanes(q.overlays); return ['x', 'y', 'z', 'w'].map((id) => l.get(id)); };
  assert.deepEqual(lanes(p), [0, 1, 2, 0]);
  const front = run(p, { op: 'overlay.order', id: 'x', to: 'front' });
  assert.equal(order(front).at(-1), 'x'); assert.deepEqual(lanes(front).slice(0, 3), [2, 0, 1]);
  const up = run(p, { op: 'overlay.order', id: 'x', to: 'up' });
  assert.ok(order(up).indexOf('y') < order(up).indexOf('x') && order(up).indexOf('x') < order(up).indexOf('z'));
  const down = run(p, { op: 'overlay.order', id: 'z', to: 'down' });
  assert.ok(order(down).indexOf('x') < order(down).indexOf('z') && order(down).indexOf('z') < order(down).indexOf('y'));
  assert.equal(order(run(p, { op: 'overlay.order', id: 'z', to: 'back' }))[0], 'z');
  assert.deepEqual(lanes(run(p, { op: 'overlay.order', id: 'w', lane: 2 })), [0, 1, 2, 2]);
  // Lajur baru di bawah semuanya.
  assert.deepEqual(lanes(run(p, { op: 'overlay.order', id: 'z', lane: -1 })), [1, 2, 0, 1]);
  // Urutan item yang tidak dipindah tidak pernah tertukar.
  for (const to of ['front', 'back', 'up', 'down'] as const) for (const id of ['x', 'y', 'z']) { const rest = order(run(p, { op: 'overlay.order', id, to })).replace(id, '').replace('w', ''); assert.equal(rest, 'xyz'.replace(id, '')); }
});

test('teks yang ditambah bergantian tidak menumpuk seperti tangga', () => {
  // Sama seperti tombol Tambah teks: ditaruh di ujung daftar, lalu dipindah ke lajur yang kosong.
  const add = (p: Project, o: OpInput & { op: 'overlay.add' }) => { const q = run(p, o), id = o.overlay.id!, lane = roomFor(q.overlays, id); return lane === null ? q : run(p, o, { op: 'overlay.order', id, lane }); };
  const lane = (p: Project, id: string) => overlayLanes(p.overlays).get(id);
  let p = createProject('uji');
  for (let i = 0; i < 12; i++) p = add(p, text(`t${i}`, i * 3, 4) as never);
  assert.equal(Math.max(...overlayLanes(p.overlays).values()), 1);
  // Gambar menutupi yang di bawahnya, jadi teks baru tetap di atasnya.
  const pic = run(createProject('uji'), text('a', 0, 4), { op: 'overlay.add', overlay: { id: 'g', type: 'image', mediaId: 'foto', start: 3, duration: 4, width: 1 } }), over = add(pic, text('b', 5, 4) as never);
  assert.ok(lane(over, 'b')! > lane(over, 'g')!);
  // Teks yang tampil bersamaan tetap di atas yang lama.
  const both = add(run(createProject('uji'), text('a', 0, 4)), text('b', 1, 2) as never);
  assert.deepEqual([lane(both, 'a'), lane(both, 'b')], [0, 1]);
});

test('ekspor sebagian: potongan utuh dipakai ulang, tepinya pas di frame', async () => {
  const { pieces, partOf } = await import('../server/render.ts');
  const p = run(createProject('uji'), clip('a', 0, 50), { ...clip('b', 0, 10, { transition: { type: 'dissolve', duration: 1 } }) }, clip('c', 0, 10, { denoise: 0.5 })), { list, frames } = pieces(p), fps = 30;
  assert.equal(frames, 69 * fps);
  assert.deepEqual(partOf(list, 0, frames), list);
  const kept = (x: { count: number; part?: [number, number] }) => x.part?.[1] ?? x.count;
  for (const [a, b] of [[0, 45], [300, 1500], [599, 601], [1480, 1490], [1475, 1900], [1800, 1801], [1765, 2070]] as const) {
    const cut = partOf(list, a, b);
    assert.equal(cut.reduce((s, x) => s + kept(x), 0), b - a, `${a}-${b}`);
    for (const x of cut) {
      const whole = list.find((y) => y.b.clip.id === x.b.clip.id && !y.a === !x.a && x.from >= y.from && x.from < y.from + y.count)!;
      if (x.a) assert.equal(x.count, whole.count); else assert.equal(x.bFirst - whole.bFirst, x.from - whole.from);
      if (x.from >= a && x.from + x.count <= b) assert.equal(x.part, undefined);
    }
  }
  assert.equal(partOf(list, 300, 1500).filter((x) => list.includes(x)).length, 3); // 20-40, 40-49, dan transisi 49-50 dtk dari hasil render penuh
  assert.deepEqual(partOf(list, 1900, 2000).map((x) => [x.from, x.count, x.part]), [[1888, 112, [12, 100]]]);
});

// ---- papan klip ----
const named = (id: string) => { const m = media(id); return m && { ...m, name: `${id}.mp4` }; };
const pick = (kind: 'clip' | 'overlay' | 'audio' | 'caption' | 'marker', ...ids: string[]) => ids.map((id) => ({ kind, id }));

test('salin tempel: klip masuk ke sambungan terdekat dan teksnya tetap di atas klip yang sama', () => {
  const p = run(createProject('a'), clip('a', 0, 4), clip('b', 10, 14, { transition: { type: 'dissolve', duration: 1 } }), clip('c', 20, 24),
    { op: 'overlay.add', overlay: { id: 't', type: 'text', text: 'Di b', start: 5, duration: 1 } }, { op: 'marker.add', marker: { id: 'm', t: 6, name: 'x' } });
  const parcel = JSON.parse(JSON.stringify(pack(p, [...pick('clip', 'b'), ...pick('overlay', 't'), ...pick('marker', 'm')], named))), b = layoutClips(p.clips)[1]!;
  const out = unpack(p, parcel, { time: projectDuration(p) }, named), q = run(p, ...out.ops), added = layoutClips(q.clips).at(-1)!;
  assert.equal(q.clips.length, 4);
  assert.equal(out.missing.length, 0);
  assert.equal(added.clip.transition.type, 'none');
  assert.ok(!p.clips.some((c) => c.id === added.clip.id));
  near(q.overlays.at(-1)!.start - added.start, 5 - b.start);
  near(q.markers.at(-1)!.t - added.start, 6 - b.start);
  near(out.at, added.start);
});

test('salin tempel tanpa klip: item paling awal mulai di playhead, jarak antaritem tetap', () => {
  const p = run(createProject('a'), clip('a', 0, 20), { op: 'overlay.add', overlay: { id: 't1', type: 'text', text: '1', start: 2, duration: 1 } }, { op: 'overlay.add', overlay: { id: 't2', type: 'text', text: '2', start: 5, duration: 1 } }, { op: 'audio.add', item: { id: 's', kind: 'sfx', mediaId: 'lagu', start: 3, duration: 1 } });
  const q = run(p, ...unpack(p, pack(p, [...pick('overlay', 't1', 't2'), ...pick('audio', 's')], named)!, { time: 10 }, named).ops);
  assert.deepEqual(q.overlays.slice(2).map((o) => o.start), [10, 13]);
  assert.equal(q.audio.at(-1)!.start, 11);
});

test('tempel ke proyek lain: media yang tidak ada dilewati dan namanya disebut', () => {
  const p = run(createProject('a'), clip('a', 0, 4), clip('f', 0, 3, { mediaId: 'foto' }), { op: 'overlay.add', overlay: { id: 't', type: 'text', text: 'x', start: 1, duration: 1, anchor: { clipId: 'a', keys: [{ t: 0, yaw: 0, pitch: 0 }] } } });
  const parcel = pack(p, [...pick('clip', 'a', 'f'), ...pick('overlay', 't')], named)!, there = (id: string) => (id === 'vid' ? undefined : named(id)), out = unpack(createProject('b'), parcel, { time: 0 }, there), q = applyOps(createProject('b'), out.ops, there);
  assert.deepEqual(out.missing, ['vid.mp4']);
  assert.deepEqual(q.clips.map((c) => c.mediaId), ['foto']);
  assert.equal(q.overlays[0]!.anchor, null);
});

test('tempel tampilan: hanya bagian yang dicentang, keyframe disesuaikan dengan panjang klip', () => {
  const p = run(createProject('a'), clip('a', 0, 4, { grade: { exposure: 1.4 }, speed: 2, volume: 0.3, camera: [{ t: 0, yaw: 0, pitch: 0, fov: 90 }, { t: 4, yaw: 0, pitch: 0, fov: 45 }] }), clip('b', 10, 20), clip('f', 0, 3, { mediaId: 'foto' }));
  const parcel = pack(p, pick('clip', 'a'), named)!, to = pick('clip', 'b', 'f'), look = (...parts: LookPart[]) => run(p, ...lookOps(p, parcel, to, new Set(parts), named));
  assert.deepEqual(lookParts(p, parcel, pick('audio', 'zzz')), []);
  const color = look('color');
  assert.equal(color.clips[1]!.grade.exposure, 1.4);
  assert.equal(color.clips[1]!.volume, 1);
  assert.equal(color.clips[1]!.speed, 1);
  assert.deepEqual(look('camera').clips[1]!.camera.map((k) => [k.t, k.fov]), [[10, 90], [20, 45]]);
  const speed = look('speed');
  assert.equal(speed.clips[1]!.speed, 2);
  assert.equal(speed.clips[2]!.speed, 1, 'foto tidak punya kecepatan');
});

test('bagian proyek yang tidak berubah tetap memakai objek yang sama', () => {
  const p = run(createProject('a'), clip('a', 0, 4), clip('b', 4, 8)), q = share(p, run(p, { op: 'clip.update', id: 'b', patch: { volume: 0.5 } }));
  assert.equal(q.clips[0], p.clips[0]);
  assert.notEqual(q.clips[1], p.clips[1]);
  assert.equal(q.clips[1]!.volume, 0.5);
  assert.equal(q.overlays, p.overlays);
  assert.equal(share(p, structuredClone(p)), p);
});

test('pintasan: kedua gaya tidak punya tombol ganda, dan urutan pengubah bebas', async () => {
  Object.assign(globalThis, { innerHeight: 900 });
  Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null, setItem: () => {} }, configurable: true });
  const { COMMANDS, commandFor, comboOf, keymap } = await import('../web/src/lib/keymap.ts'), all = COMMANDS.flatMap((g) => g.items.map((i) => i[0]));
  for (const style of ['wastra', 'premiere'] as const) {
    const map = keymap(style), used = new Map<string, string>();
    for (const id of all) for (const combo of map[id]) { assert.ok(!used.has(combo), `${style}: ${combo} dipakai ${used.get(combo)} dan ${id}`); used.set(combo, id); assert.equal(commandFor(combo, style), id); }
  }
  const press = (key: string, code: string, mods = {}) => comboOf({ key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });
  assert.equal(commandFor(press('K', 'KeyK', { ctrlKey: true, shiftKey: true }), 'wastra'), 'splitAll');
  assert.equal(commandFor(press('√', 'KeyV', { ctrlKey: true, altKey: true }), 'wastra'), 'pasteLook');
  assert.equal(commandFor(press('?', 'Slash', { shiftKey: true }), 'wastra'), 'help');
  assert.equal(commandFor(press('s', 'KeyS'), 'wastra'), 'split');
  assert.equal(commandFor(press('s', 'KeyS'), 'premiere'), 'snap');
});
