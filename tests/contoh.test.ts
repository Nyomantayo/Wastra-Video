/** Contoh proyek, bagian kosong, dan mengganti rekaman. Memakai folder sementara sendiri. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CONTOH, contohOps, contohSeconds } from '../shared/contoh.ts';
import { applyOps, createProject, type OpInput } from '../shared/ops.ts';
import { CANVAS_PRESETS, LOOKS, Project, type Media } from '../shared/project.ts';
import { emptySlots, fillSlots, SLOT_MEDIA, withoutEmpty } from '../shared/slot.ts';
import { builtinTemplates } from '../shared/templates.ts';
import { layoutClips, projectDuration } from '../shared/timeline.ts';


process.env.EDITOR_WORKSPACE = mkdtempSync(join(tmpdir(), 'wastra-contoh-'));
const { youtubeChapters } = await import('../server/features/youtube.ts'), youtubeChaptersFor = (m: Parameters<typeof youtubeChapters>[0], s: number) => youtubeChapters(m, s, 'Pembuka');
const lib = await import('../server/lib/contoh.ts'), store = await import('../server/lib/store.ts');

const base = { is360: false, status: 'ready', width: 1920, height: 1080, fps: 30, hasAudio: true, path: '', name: 'r' };
const MEDIA: Record<string, Media> = Object.fromEntries([[SLOT_MEDIA, 'image', 0], ['panjang', 'video', 40], ['pendek', 'video', 2], ['foto', 'image', 0], ['bola', 'insv', 60], ['lagu', 'audio', 90]].map(([id, kind, duration]) => [id, { ...base, id, kind, duration, is360: id === 'bola' } as Media]));
const media = (id: string) => MEDIA[id], run = (p: Project, ...ops: OpInput[]) => applyOps(p, ops, media);
const make = (id: string, values = {}, canvas = { width: 1920, height: 1080 }) => { const t = CONTOH.find((x) => x.id === id)!; return { t, p: run(createProject('x', canvas), ...contohOps(t, canvas, values)) }; };

test('semua contoh sah untuk setiap bentuk video, judulnya di dalam bagiannya, dan isiannya terpasang', () => {
  const known = new Set(builtinTemplates().map((t) => t.id));
  for (const t of CONTOH) {
    assert.ok(!t.look || LOOKS[t.look], `${t.id}: gaya warna`);
    for (const s of t.sections) { assert.ok(s.hint.length > 15 && s.seconds >= 3, `${t.id}/${s.name}`); for (const x of s.titles ?? []) assert.ok(known.has(x.use), x.use); }
    for (const c of Object.values(CANVAS_PRESETS)) {
      const canvas = { width: c.width, height: c.height }, { p } = make(t.id, { [t.fields[0]!.id]: 'Nama Sangat Panjang Sekali Untuk Diuji' }, canvas);
      assert.ok(Project.safeParse(p).success);
      assert.ok(Math.abs(projectDuration(p) - contohSeconds(t)) < 1e-6);
      assert.equal(emptySlots(p).length, t.sections.length);
      for (const o of p.overlays) assert.ok(o.start >= 0 && o.start + o.duration <= projectDuration(p) + 1e-3, `${t.id}: ${o.groupName} melewati akhir video`);
      assert.ok(p.overlays.some((o) => o.type === 'text' && o.text.includes('Nama Sangat Panjang')), t.id);
      assert.ok(!p.overlays.some((o) => o.type === 'text' && /\{(?!n\})\w+\^?\}/.test(o.text)), `${t.id}: isian tertinggal`);
    }
  }
});

test('bab contoh memenuhi aturan YouTube bila contohnya memakai bab', () => {
  for (const t of CONTOH) { const { p } = make(t.id), marks = p.markers.filter((m) => m.kind === 'chapter'); if (marks.length) { const { chapters, problem } = youtubeChaptersFor(marks, projectDuration(p)); assert.equal(problem, null, `${t.id}: ${problem}`); assert.ok(chapters.length >= 3); } }
});

test('mengisi bagian mempertahankan panjang, transisi, dan judul; rekaman pendek menarik isi sesudahnya', () => {
  const { p } = make('desa-wisata'), [a, b] = p.clips, before = layoutClips(p.clips);
  const full = run(p, { op: 'clip.replace', id: a!.id, mediaId: 'panjang', ripple: true });
  assert.deepEqual([full.clips[0]!.mediaId, full.clips[0]!.in, full.clips[0]!.out], ['panjang', 1, 1 + a!.out]);
  assert.deepEqual(full.overlays.map((o) => [o.start, o.duration]), p.overlays.map((o) => [o.start, o.duration]), 'judul tidak bergeser');
  assert.equal(full.clips[0]!.slot!.hint, a!.slot!.hint);
  const short = run(p, { op: 'clip.replace', id: b!.id, mediaId: 'pendek', ripple: true }), now = layoutClips(short.clips), gone = before[2]!.start - now[2]!.start;
  assert.ok(gone > 3.5);
  const title = (x: Project) => x.overlays.find((o) => o.type === 'text' && o.text === 'Nama pengelola')!.start;
  assert.ok(Math.abs(title(p) - title(short) - gone) < 2e-3, 'judul bagian ketiga ikut maju');
  assert.throws(() => run(p, { op: 'clip.replace', id: a!.id, mediaId: 'lagu' }), /audio/i);
  assert.throws(() => run(p, { op: 'clip.replace', id: a!.id, mediaId: 'pendek', in: 5 }), /melewati durasi/);
});

test('mengganti rekaman klip biasa: kurva kecepatan ikut pindah, sensor dan arah kamera lama dibuang', () => {
  let p = run(createProject('x'), { op: 'clip.add', clip: { id: 'k', mediaId: 'panjang', in: 10, out: 16, speedCurve: [{ t: 10, speed: 1 }, { t: 16, speed: 3 }], grade: { exposure: 1.4 }, censors: [{ id: 's', keys: [{ t: 11, yaw: 0, pitch: 0 }] }], camera: [{ t: 10, yaw: 0, pitch: 0, fov: 100 }, { t: 16, yaw: 0, pitch: 0, fov: 80 }] } }, { op: 'clip.add', clip: { id: 'l', mediaId: 'panjang', in: 0, out: 4 } }, { op: 'overlay.add', overlay: { id: 'o', type: 'text', text: 'a', start: 2, duration: 1 } });
  const long = projectDuration(p), start = p.overlays[0]!.start;
  p = run(p, { op: 'clip.replace', id: 'k', mediaId: 'panjang', in: 25, ripple: true });
  const c = p.clips[0]!;
  assert.deepEqual([c.in, c.out, c.speedCurve.map((k) => k.t), c.camera.map((k) => k.t), c.censors.length, c.grade.exposure], [25, 31, [25, 31], [25, 31], 0, 1.4]);
  assert.ok(Math.abs(projectDuration(p) - long) < 1e-9 && p.overlays[0]!.start === start);
  assert.deepEqual(run(p, { op: 'clip.replace', id: 'k', mediaId: 'bola' }).clips[0]!.camera, []);
  // Topeng orang dihitung dari gambar rekaman lama, jadi tidak boleh ikut ke rekaman baru.
  const cut = run(p, { op: 'clip.update', id: 'l', patch: { matte: { file: 'abcdefgh12', from: 0, to: 4 } } });
  assert.ok(cut.clips[1]!.matte);
  assert.equal(run(cut, { op: 'clip.replace', id: 'l', mediaId: 'panjang' }).clips[1]!.matte, null);
  assert.deepEqual(run(p, { op: 'clip.replace', id: 'k', mediaId: 'foto' }).clips[0]!.speedCurve, []);
  assert.ok(Math.abs(layoutClips(run(p, { op: 'clip.replace', id: 'l', mediaId: 'panjang', seconds: 8 }).clips)[1]!.duration - 8) < 1e-6);
});

test('ekspor melewati bagian kosong beserta judulnya, dan waktu di dalamnya dipetakan', () => {
  const { p } = make('vlog');
  assert.deepEqual(withoutEmpty(p, media).project.clips, []);
  const { ops, extra } = fillSlots(p, [MEDIA.panjang!, MEDIA.lagu!, MEDIA.foto!, MEDIA.bola!], p.clips[2]!.id);
  assert.equal(extra.length, 0);
  const some = run(p, ...ops, { op: 'track.update', track: 'video', patch: { locked: true } }), { project: out, skipped, at } = withoutEmpty(some, media);
  assert.deepEqual(out.clips.map((c) => c.name), p.clips.slice(2, 5).map((c) => c.name));
  assert.equal(skipped.length, p.clips.length - 3);
  assert.ok(!out.clips.some((c) => c.mediaId === SLOT_MEDIA) && out.tracks.video?.locked);
  assert.deepEqual([...new Set(out.overlays.map((o) => o.groupName))], ['Pin jatuh']);
  const from = layoutClips(some.clips), to = layoutClips(out.clips);
  assert.ok(Math.abs(at(from[3]!.start + 2) - (to[1]!.start + 2)) < 1e-6);
  assert.equal(at(0), 0); assert.equal(at(projectDuration(some)), projectDuration(out));
  const same = run(createProject('x'), { op: 'clip.add', clip: { mediaId: 'panjang', in: 0, out: 5 } });
  assert.equal(withoutEmpty(same, media).project, same);
});

test('proyek sendiri disimpan sebagai contoh tanpa rekamannya, lalu dipakai lagi', () => {
  const p = run(createProject('Asli'), { op: 'clip.add', clip: { id: 'k', mediaId: 'panjang', name: 'Pembuka', in: 3, out: 11, speed: 2, grade: { exposure: 1.3 } } }, { op: 'overlay.add', overlay: { type: 'text', text: 'Judul', start: 0.5, duration: 2 } }, { op: 'overlay.add', overlay: { type: 'video', mediaId: 'panjang', start: 0, duration: 2 } }, { op: 'audio.add', item: { kind: 'music', mediaId: 'lagu', start: 0, duration: 4 } }, { op: 'audio.add', item: { kind: 'voice', mediaId: 'lagu', start: 0, duration: 4 } });
  const { project: t } = lib.asContoh(p, 'Punyaku', media);
  assert.deepEqual([t.clips[0]!.mediaId, t.clips[0]!.out, t.clips[0]!.speed, t.clips[0]!.grade.exposure, t.clips[0]!.slot!.seconds], [SLOT_MEDIA, 4, 1, 1.3, 4]);
  assert.deepEqual([t.overlays.map((o) => o.type), t.audio.map((a) => a.kind)], [['text'], ['music']]);
  assert.ok(Math.abs(projectDuration(t) - projectDuration(p)) < 1e-6);

  const v = lib.startFrom('umkm', { values: { nama: 'Tape Bu Ani' }, goal: 'portrait-1080' }), brief = lib.saveOwn(v.project.id, 'Contoh toko');
  assert.equal(v.project.name, 'Tape Bu Ani'); assert.equal(v.project.canvas.height, 1920); assert.ok(store.findMedia(SLOT_MEDIA)?.hidden);
  assert.equal(brief.sections.length, 6); assert.equal(lib.listOwn().length, 1);
  const again = lib.startFrom(brief.id);
  assert.notEqual(again.project.id, v.project.id); assert.equal(again.project.name, 'Contoh toko'); assert.equal(again.project.overlays.length, v.project.overlays.length);
  assert.equal(store.projectSummaries().find((x) => x.id === again.project.id)!.empty, 6);
  lib.removeOwn(brief.id); assert.equal(lib.listOwn().length, 0);
  assert.throws(() => lib.startFrom('tidak-ada'), /tidak ditemukan/);
});
