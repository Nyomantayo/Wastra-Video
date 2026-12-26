/** Riwayat proyek: kapan disimpan, bagaimana menjarang, dan mengembalikannya. Memakai folder sementara sendiri. */
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Media } from '../shared/project.ts';

process.env.EDITOR_WORKSPACE = mkdtempSync(join(tmpdir(), 'wastra-versi-'));
const { DIR, makeFolders } = await import('../server/lib/paths.ts');
makeFolders();
const store = await import('../server/lib/store.ts'), v = await import('../server/lib/versions.ts');
store.saveMedia({ id: 'm', name: 'm', path: 'm.mp4', kind: 'video', width: 640, height: 360, fps: 30, duration: 60, size: 1, is360: false, hasMotion: false, hasAudio: true, createdAt: '2026-01-01', status: 'ready' } as unknown as Media, false);
const MIN = 60_000, clip = (id: string, out = 5) => ({ op: 'clip.add' as const, clip: { id, mediaId: 'm', in: 0, out } });
const make = () => { const id = store.addProject('Uji').project.id; store.editProject(id, [clip('a')]); return id; };

test('riwayat menyimpan isi sebelum perubahan, paling sering lima menit sekali', () => {
  const id = make(), now = Date.now();
  assert.equal(v.track(store.getProject(id).project, now), null, 'proyek yang baru dibuat');
  const first = store.getProject(id).project;
  assert.ok(v.track(first, now + 6 * MIN));
  store.editProject(id, [clip('b')]);
  assert.equal(v.track(store.getProject(id).project, now + 8 * MIN), null, 'terlalu dekat');
  assert.ok(v.track(store.getProject(id).project, now + 12 * MIN));
  assert.equal(v.track(store.getProject(id).project, now + 20 * MIN), null, 'isinya sama');
  const list = v.listVersions(id);
  assert.deepEqual(list.map((x) => [x.kind, x.clips, x.duration]), [['auto', 2, 10], ['auto', 1, 5]]);
  assert.deepEqual(list[0]!.shots.map((s) => s.mediaId), ['m', 'm']);
  assert.ok(list[0]!.shots.every((s) => s.at > 0 && s.at < 0.1));
});
test('riwayat menjarang seiring waktu, versi bernama tidak pernah dibuang', () => {
  const now = Date.parse('2026-06-15T12:30:00Z'), at = (min: number, kind: 'auto' | 'named' | 'before' = 'auto', size = 1000) => ({ id: `${kind}${min}`, at: new Date(now - min * MIN).toISOString(), kind, rev: min, duration: 1, clips: 1, size, shots: [] });
  const recent = Array.from({ length: 12 }, (_, i) => at(i * 5)), day = Array.from({ length: 22 * 12 }, (_, i) => at(65 + i * 5)), old = Array.from({ length: 20 }, (_, i) => at((i + 2) * 1440)), ancient = [at(500 * 1440), at(500 * 1440, 'named'), at(3 * 1440 + 1, 'before'), at(9 * 1440 + 1, 'before')];
  const gone = new Set(v.stale([...recent, ...day, ...old, ...ancient], now)), left = (l: { id: string }[]) => l.filter((x) => !gone.has(x.id)).length;
  assert.equal(left(recent), 12);
  assert.ok(left(day) >= 22 && left(day) <= 24, `per jam: ${left(day)}`);
  assert.equal(left(old), 20);
  assert.deepEqual(ancient.map((x) => gone.has(x.id)), [true, false, false, true]);
  assert.equal(v.stale(recent.map((x) => ({ ...x, size: 300 })), now, 1000).length, 9, 'batas ukuran');
});
test('versi bernama dikembalikan sebagai salinan, atau menggantikan isi sekarang yang disimpan dulu', () => {
  const id = make(), saved = v.saveVersion(store.getProject(id).project, 'named', 'Potongan pertama');
  store.editProject(id, [clip('b'), clip('c')]);
  const copy = v.restoreVersion(id, saved.id, 'copy').project;
  assert.ok(copy.id !== id && copy.clips.length === 1 && copy.name === 'Uji (Potongan pertama)');
  assert.equal(store.getProject(id).project.clips.length, 3);
  const back = v.restoreVersion(id, saved.id, 'replace');
  assert.ok(back.project.id === id && back.project.clips.length === 1 && back.project.name === 'Uji' && back.canUndo);
  const safety = v.listVersions(id).find((x) => x.kind === 'before')!;
  assert.equal(safety.clips, 3);
  assert.equal(store.stepHistory(id, 'undo').project.clips.length, 3);
  assert.equal(v.readVersion(id, safety.id).clips.length, 3);
  assert.equal(v.nameVersion(id, safety.id, 'Lengkap').find((x) => x.id === safety.id)!.kind, 'named');
  assert.equal(v.dropVersion(id, saved.id).length, 1);
  assert.deepEqual(readdirSync(join(DIR.versions, id)).sort(), ['daftar.json', `${safety.id}.json.gz`].sort());
  assert.throws(() => v.readVersion(id, saved.id), /sudah tidak ada/);
  const other = make(), kept = v.saveVersion(store.getProject(other).project, 'named', 'Milik proyek lain');
  v.dropVersion(id, `../${other}/${kept.id}`);
  assert.equal(v.readVersion(other, kept.id).clips.length, 1, 'nama yang tidak ada di daftar tidak menghapus file lain');
  assert.deepEqual(v.listVersions('../media'), [], 'id yang bukan proyek tidak membaca folder lain');
});
test('daftar versi yang rusak dibangun lagi dari filenya, bukan dianggap kosong', () => {
  const id = store.addProject('Rusak').project.id;
  store.editProject(id, [{ op: 'overlay.add', overlay: { id: 't', type: 'text', text: 'halo', start: 0, duration: 2 } }]);
  const named = v.saveVersion(store.getProject(id).project, 'named', 'Sebelum dikirim'), list = join(DIR.versions, id, 'daftar.json');
  // Listrik padam saat menulis: isinya tinggal nol.
  writeFileSync(list, Buffer.alloc(200));
  v.saveVersion(store.getProject(id).project, 'auto');
  const back = v.listVersions(id).map((x) => x.id);
  assert.ok(back.includes(named.id), 'versi bernama hilang dari daftar');
  assert.deepEqual([back.length, new Set(back).size], [2, 2], 'tiap versi tercatat sekali');
  assert.equal(v.readVersion(id, named.id).overlays.length, 1);
});
