/** Ribuan urutan edit acak lintas fitur. Yang diperiksa bukan satu hasil, melainkan hal yang harus selalu benar. */
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cameraAt } from '../shared/camera.ts';
import { applyOps, createProject, OpError, type OpInput } from '../shared/ops.ts';
import { Project, type Clip, type Media } from '../shared/project.ts';
import { levelAt, soundsOf } from '../shared/sound.ts';
import { clipsAt, layoutClips, projectDuration, toSourceTime } from '../shared/timeline.ts';
process.env.EDITOR_WORKSPACE = mkdtempSync(join(tmpdir(), 'wastra-acak-'));
const { readProject } = await import('../server/lib/store.ts');

const kinds: Record<string, Pick<Media, 'kind' | 'duration' | 'is360' | 'status' | 'hasAudio'>> = {
  biasa: { kind: 'video', duration: 60, is360: false, status: 'ready', hasAudio: true }, pendek: { kind: 'video', duration: 20, is360: false, status: 'ready', hasAudio: true },
  bola: { kind: 'video', duration: 40, is360: true, status: 'ready', hasAudio: true }, bisu: { kind: 'video', duration: 30, is360: false, status: 'ready', hasAudio: false },
  foto: { kind: 'image', duration: 0, is360: false, status: 'ready', hasAudio: false }, lagu: { kind: 'audio', duration: 25, is360: false, status: 'ready', hasAudio: true },
};
const media = (id: string) => kinds[id];
let seed = 7, made = 0;
const roll = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }, between = (a: number, b: number) => Math.round((a + (b - a) * roll()) * 1000) / 1000, pick = <T>(list: readonly T[]) => list[Math.floor(roll() * list.length)]!, id = (p: string) => `${p}${++made}`;
const times = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
const curve = (a: number, b: number) => (roll() < 0.7 ? [] : times(3, (i) => ({ t: a + ((b - a) * i) / 2, speed: between(0.3, 4) })));
const clip = () => {
  const mediaId = pick(['biasa', 'pendek', 'bola', 'bisu', 'foto']), room = kinds[mediaId]!.duration || 10, a = between(0, room - 3), b = Math.min(room, a + between(1, 9)), key = (t: number) => ({ t, yaw: between(-90, 90), pitch: between(-20, 20), fov: between(60, 110), ease: pick(['smooth', 'smooth', 'ease', 'linear', 'hold'] as const) });
  return { id: id('k'), mediaId, in: a, out: b, speed: roll() < 0.6 ? 1 : between(0.3, 4), speedCurve: mediaId === 'foto' ? [] : curve(a, b), volume: pick([1, 1, 0, 0.5]), volumeKeys: roll() < 0.5 ? [] : [{ t: between(a, b), v: between(0, 2) }, { t: between(a, b), v: 1 }], audioCut: roll() < 0.7 ? 0 : between(-2, 2), transition: roll() < 0.7 ? undefined : { type: 'dissolve' as const, duration: between(0.2, 2) }, camera: roll() < 0.4 ? [] : times(2 + Math.floor(roll() * 4), () => key(between(a, b))) };
};
const sound = () => { const a = between(0, 10); return { id: id('s'), kind: pick(['music', 'voice', 'sfx'] as const), mediaId: pick(['lagu', 'lagu', 'biasa']), start: between(0, 20), in: a, duration: between(1, 12), fadeIn: pick([0, 0, 1]), fadeOut: pick([0, 0, 1]), loop: roll() < 0.2, volumeKeys: roll() < 0.6 ? [] : [{ t: a + 1, v: 0.2 }, { t: a + 3, v: 1.4 }] }; };
const picture = (p: Project, t: number) => { const { from, to, mix } = clipsAt(layoutClips(p.clips), t); return [from, to].flatMap((x) => { if (!x) return []; const s = toSourceTime(x, t), c = cameraAt(x.clip.camera, s); return [x.clip.mediaId, s, c.yaw, c.pitch, c.fov]; }).concat(mix); };
const loudness = (p: Project, t: number) => soundsOf(p, media as never).sounds.reduce((sum, s) => sum + levelAt(s, t), 0);
const change = (p: Project, c: Clip): OpInput | null => {
  const ripple = roll() < 0.6 || undefined;
  switch (pick(['split', 'split', 'detach', 'attach', 'copy', 'move', 'remove', 'trim', 'speed', 'transition', 'add', 'shift'])) {
    case 'split': { const x = layoutClips(p.clips).find((y) => y.clip === c)!; return { op: 'clip.split', id: c.id, at: x.start + x.duration * roll(), ripple }; }
    case 'detach': return { op: 'clip.detachAudio', id: c.id };
    case 'attach': return { op: 'clip.attachAudio', id: c.id };
    case 'copy': return { op: 'clip.duplicate', id: c.id, ripple };
    case 'move': return { op: 'clip.move', id: c.id, index: Math.floor(roll() * p.clips.length), ripple };
    case 'remove': return p.clips.length > 1 ? { op: 'clip.remove', id: c.id, ripple } : null;
    case 'trim': { const a = between(Math.max(0, c.in - 1), c.in + 0.4); return { op: 'clip.update', id: c.id, patch: { in: a, out: Math.max(a + 0.2, between(c.out - 1, c.out + 1)) }, ripple }; }
    case 'speed': return { op: 'clip.update', id: c.id, patch: { speed: between(0.3, 5), speedCurve: c.mediaId === 'foto' ? [] : curve(c.in, c.out) }, ripple };
    case 'transition': return { op: 'clip.update', id: c.id, patch: { transition: { type: pick(['dissolve', 'none'] as const), duration: between(0.2, 2) } }, ripple };
    case 'add': return { op: 'clip.add', clip: clip(), index: Math.floor(roll() * (p.clips.length + 1)), ripple };
    default: { const ids = [...p.audio, ...p.overlays].filter(() => roll() < 0.5).map((x) => x.id); return ids.length ? { op: 'items.move', ids, by: between(0, 3) } : null; }
  }
};

test('edit acak: proyek selalu bisa disimpan, dan membelah klip tidak mengubah gambar maupun suara', () => {
  let splits = 0;
  for (let round = 0; round < 250; round++) {
    let p = createProject('acak');
    p = applyOps(p, times(1 + Math.floor(roll() * 5), () => ({ op: 'clip.add' as const, clip: clip() })), media);
    const end = projectDuration(p);
    p = applyOps(p, [...times(Math.floor(roll() * 4), () => ({ op: 'audio.add' as const, item: sound() })), ...times(Math.floor(roll() * 4), () => ({ op: 'overlay.add' as const, overlay: { id: id('t'), type: 'text' as const, text: 'halo', start: between(0, end), duration: between(0.5, 4) } }))], media);
    for (let step = 0; step < 14; step++) {
      const c = pick(p.clips), o = change(p, c), was = JSON.stringify(p), where = `putaran ${round} langkah ${step}: ${JSON.stringify(o)}`;
      if (!o) continue;
      let q: Project;
      try { q = applyOps(p, [o], media); } catch (e) { assert.ok(e instanceof OpError, `${where}\n${(e as Error).message}`); continue; }
      assert.equal(JSON.stringify(p), was, `proyek lama ikut berubah. ${where}`);
      const read = Project.safeParse(q);
      assert.ok(read.success, `${where}\n${read.error?.message}`);
      const ids = [...q.clips, ...q.audio, ...q.overlays].map((x) => x.id);
      assert.equal(new Set(ids).size, ids.length, `id ganda. ${where}`);
      assert.ok(q.audio.every((a) => !a.clipId || q.clips.some((x) => x.id === a.clipId)), `suara menunjuk klip yang tidak ada. ${where}`);
      const long = projectDuration(p);
      // Membelah di dekat transisi memendekkan transisinya, jadi panjang videonya memang berubah.
      if (o.op === 'clip.split' && Math.abs(projectDuration(q) - long) < 1e-6) {
        splits++;
        const x = layoutClips(p.clips).find((y) => y.clip === c)!, next = layoutClips(p.clips)[x.index + 1], calm = o.at > x.start + Math.abs(c.audioCut) + 0.1 && (!next || o.at < x.end - Math.abs(next.clip.audioCut) - 0.1), joints = layoutClips(p.clips).flatMap((y) => [y.start, y.end]);
        for (let i = 0; i < 20; i++) {
          const t = (long * (i + 0.5)) / 20;
          if ([o.at, ...joints].some((j) => Math.abs(j - t) < 0.05)) continue;
          const a = picture(p, t), b = picture(q, t);
          assert.ok(a.length === b.length && a.every((v, k) => (typeof v === 'number' ? Math.abs(v - (b[k] as number)) < 1e-3 : v === b[k])), `gambar berubah pada ${t}: ${a} -> ${b}. ${where}`);
          if (calm && !p.audio.some((y) => y.kind === 'clip')) assert.ok(Math.abs(loudness(p, t) - loudness(q, t)) < 0.02, `suara berubah pada ${t}. ${where}`);
        }
      }
      p = q;
    }
  }
  assert.ok(splits > 300, `hanya ${splits} belahan yang terperiksa`);
});

test('kamera tidak berhenti di titik potong', () => {
  const key = (t: number, yaw: number) => ({ t, yaw, pitch: 0 }), speed = (c: Clip, t: number) => (cameraAt(c.camera, t + 0.01).yaw - cameraAt(c.camera, t).yaw) / 0.01;
  const p = applyOps(createProject('x'), [{ op: 'clip.add', clip: { id: 'a', mediaId: 'bola', in: 0, out: 12, camera: [key(0, 0), key(4, 40), key(8, 120), key(12, 160)] } }], media), whole = p.clips[0]!;
  const [left, right] = applyOps(p, [{ op: 'clip.split', id: 'a', at: 6 }], media).clips as [Clip, Clip];
  assert.ok(speed(whole, 6) > 15);
  for (const t of [4.5, 5.5, 5.98]) { assert.ok(Math.abs(speed(left, t) - speed(whole, t)) < 1e-6); }
  for (const t of [6, 6.5, 7.9, 9, 11]) { assert.ok(Math.abs(speed(right, t) - speed(whole, t)) < 1e-6); }
  // Di luar gerakannya kamera diam, jadi potongannya cukup satu pandangan yang mudah diarahkan ulang.
  const still = applyOps(applyOps(p, [{ op: 'clip.update', id: 'a', patch: { camera: [key(0, 0), key(3, 40)] } }], media), [{ op: 'clip.split', id: 'a', at: 6 }], media).clips[1]!;
  assert.equal(still.camera.length, 1); assert.equal(still.camera[0]!.yaw, 40);
});

test('proyek dengan satu bagian rusak tetap terbuka tanpa bagian itu', () => {
  const p = applyOps(createProject('Liburan'), [{ op: 'clip.add', clip: { id: 'a', mediaId: 'biasa', in: 0, out: 5 } }, { op: 'audio.add', item: { id: 's', mediaId: 'lagu', start: 0, duration: 4 } }, { op: 'audio.add', item: { id: 'r', mediaId: 'lagu', start: 0, duration: 4 } }, { op: 'captions.set', items: [{ id: 'c', start: 0, end: 1, text: 'halo' }] }], media);
  const raw = JSON.parse(JSON.stringify(p)); raw.audio[1].duration = 0.01; raw.captions.items[0].text = '';
  const { project, lost } = readProject(raw);
  assert.deepEqual([project.clips.length, project.audio.map((a) => a.id), project.captions.items.length, lost.length], [1, ['s'], 0, 2]);
  assert.throws(() => readProject({ ...raw, canvas: null }));
});
