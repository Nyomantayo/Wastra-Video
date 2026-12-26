import assert from 'node:assert/strict';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { screenToAngles } from '../shared/camera.ts';
import type { Project } from '../shared/project.ts';
import { ThumbDesign } from '../shared/thumb.ts';
import { layoutClips, projectDuration } from '../shared/timeline.ts';
import { cameraKeys, captionCues, fitClip, unwrapYaw } from '../server/mcp/scenario.ts';
import { anglesToScreen, plan } from '../server/mcp/sheet.ts';
import { FakeEditor } from './fake-editor.ts';

let fake: FakeEditor, client: Client;
before(async () => {
  fake = await new FakeEditor().start();
  client = new Client({ name: 'tes', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${fake.url}/mcp`)) as Parameters<Client['connect']>[0]);
});
after(async () => { await client.close(); fake.stop(); });

type Result = { isError?: boolean; content: { type: string; text?: string; data?: string; mimeType?: string }[]; structuredContent?: unknown; _meta?: any };
async function call(name: string, args: Record<string, unknown> = {}): Promise<{ text: string; data: any; images: Buffer[]; error: boolean }> {
  const r = (await client.callTool({ name, arguments: args })) as unknown as Result;
  assert.equal(r.structuredContent, undefined, 'Claude Code membuang teksnya bila ada structuredContent');
  return { text: r.content.map((c) => c.text ?? '').join('\n'), data: r._meta?.['wastra-video/data'], images: r.content.filter((c) => c.type === 'image').map((c) => Buffer.from(c.data!, 'base64')), error: !!r.isError };
}
async function ok(name: string, args: Record<string, unknown> = {}) { const r = await call(name, args); assert.equal(r.error, false, `${name}: ${r.text}`); return r; }
const project = (id: string): Project => fake.projects.get(id)!.project;
async function fresh(scenes: object[], extra: object = {}, preset?: string) {
  const id = (await ok('create_project', { name: 'Tes', ...(preset ? { preset } : {}) })).data.project_id as string;
  const r = await ok('build_scenario', { project_id: id, scenes, ...extra });
  return { id, r, p: () => project(id) };
}
const near = (a: number, b: number, eps = 0.02) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('daftar alat, instruksi, prompt, dan resource', async () => {
  const { tools } = await client.listTools();
  assert.ok(tools.length >= 30 && tools.length <= 45, `${tools.length} alat`);
  for (const t of tools) {
    assert.ok(t.description!.length > 40 && t.annotations?.title, t.name);
    assert.equal(t.inputSchema.additionalProperties, false, t.name);
  }
  assert.equal(tools.find((t) => t.name === 'check_frames')!.annotations!.readOnlyHint, true);
  assert.equal(tools.find((t) => t.name === 'remove_items')!.annotations!.destructiveHint, true);
  assert.match(client.getInstructions()!, /SOURCE time/);
  const g = await client.readResource({ uri: 'editor360://guide' });
  assert.match((g.contents[0] as { text: string }).text, /camera\.set/);
  const pr = await client.getPrompt({ name: 'edit_skenario', arguments: { skenario: 'Tur rumah' } });
  assert.match(JSON.stringify(pr.messages), /Tur rumah/);
});

test('ringkasan editor dan impor', async () => {
  const o = await ok('get_overview');
  assert.match(o.text, /med_360.*360 video/);
  assert.match(o.text, /baru\.insv/);
  const m = await ok('import_media', { path: 'C:\\video\\baru.insv', wait_seconds: 5 });
  assert.equal(m.data.status, 'ready');
});

test('melihat rekaman: panorama berlabel, video biasa, audio', async () => {
  const a = await ok('look_at_media', { media_id: 'med_360', count: 4 });
  assert.equal(a.images.length, 1);
  assert.equal(a.data, undefined);
  const asked = fake.log.filter((l) => l.url.includes('/med_360/frame'));
  assert.equal(asked.length, 4);
  assert.ok(asked.every((l) => l.url.includes('projection=equirect') && l.url.includes('stab=lock')));
  assert.equal((await ok('look_at_media', { media_id: 'med_vid', times: [1, 2, 3] })).images.length, 1);
  assert.equal((await ok('look_at_media', { media_id: 'med_lagu' })).images.length, 1);
  assert.match((await call('look_at_media', { media_id: 'med_vid', times: [99] })).text, /past the end/);
  assert.equal((await ok('look_through_camera', { media_id: 'med_360', t: 3, views: [{ yaw: 40, fov: 80 }, { view: 'tiny-planet' }], aspect: '9:16' })).images.length, 1);
  assert.match((await call('look_through_camera', { media_id: 'med_vid', t: 0, views: [{ yaw: 0 }] })).text, /not 360/);
});

test('garis bantu cocok dengan proyeksi kamera', () => {
  for (const cam of [{ yaw: 40, pitch: -20, roll: 10, fov: 90, lens: 0 }, { yaw: -170, pitch: 30, roll: 0, fov: 200, lens: 1 }]) {
    for (const [nx, ny] of [[0, 0], [0.6, -0.3], [-0.8, 0.4]] as const) {
      const a = screenToAngles(nx, ny, cam), s = anglesToScreen(a.yaw, a.pitch, cam)!;
      near(s.nx, nx, 1e-6); near(s.ny, ny, 1e-6);
    }
  }
  assert.equal(anglesToScreen(180, 0, { yaw: 0, pitch: 0, roll: 0, fov: 90, lens: 0 }), null);
  for (const [n, a] of [[1, 2], [6, 16 / 9], [5, 9 / 16], [12, 1]] as const) { const g = plan(n, a); assert.ok(g.cols * g.w <= 1600 && Math.ceil(n / g.cols) * g.h <= 1600); }
});

test('gerakan kamera', () => {
  assert.deepEqual(unwrapYaw([{ yaw: 170 }, { yaw: -170 }, { yaw: -150 }, { yaw: 175 }]).map((k) => k.yaw), [170, 190, 210, 175]);
  assert.deepEqual(unwrapYaw([{ yaw: 0 }, { yaw: 360 }]).map((k) => k.yaw), [0, 360]);
  assert.deepEqual(cameraKeys(undefined, 2, 6).map((k) => [k.t, k.yaw, k.fov]), [[2, 0, 100]]);
  assert.deepEqual(cameraKeys({ move: 'pan', look: { yaw: -30, fov: 80 }, to: { yaw: 40 } }, 2, 6).map((k) => [k.t, k.yaw, k.fov]), [[2, -30, 80], [6, 40, 80]]);
  assert.equal(cameraKeys({ move: 'spin', look: { yaw: 10 }, turns: -1 }, 0, 5)[1]!.yaw, -350);
  const planet = cameraKeys({ move: 'planet_in', look: { yaw: 55, fov: 90 } }, 1, 9);
  assert.equal(planet[0]!.pitch, -90);
  assert.deepEqual([planet.at(-1)!.yaw, planet.at(-1)!.pitch, planet.at(-1)!.fov, planet.at(-1)!.lens], [55, 0, 90, 0]);
  assert.throws(() => cameraKeys({ move: 'pan', look: { yaw: 1 } }, 0, 1), /needs `to`/);
  assert.throws(() => cameraKeys({ keyframes: [{ t: 1, yaw: 3 }] }, 0, 1), /move/);
});

test('penyesuaian panjang scene dengan narasi', () => {
  const c = { in: 5, out: 7, speed: 1 };
  near(fitClip(c, 25, 4, 0, 0, 'extend').out, 9.6);
  assert.equal(fitClip({ ...c, out: 20 }, 25, 4, 0, 0, 'extend').out, 20);
  near(fitClip({ ...c, out: 20 }, 25, 4, 0, 0, 'match').out, 9.6);
  const late = fitClip({ in: 22, out: 25, speed: 1 }, 25, 5, 0, 0, 'extend');
  near(late.in, 19.4); assert.match(late.note!, /earlier/);
  assert.match(fitClip(c, 25, 40, 0, 0, 'extend').note!, /longer than all/);
});

test('takarir mengikuti durasi narasi', () => {
  const cues = captionCues('Halo semuanya. Hari ini kita akan pergi ke pantai yang sangat indah di Bali, lalu makan siang bersama!', 2, 8, 40);
  assert.ok(cues.length >= 3 && cues.every((c) => c.text.length <= 40));
  assert.equal(cues[0]!.start, 2);
  near(cues.at(-1)!.start + cues.at(-1)!.duration, 10, 0.05);
  assert.ok(cues.every((c, i) => !i || c.start >= cues[i - 1]!.start + cues[i - 1]!.duration - 0.02));
});

test('membangun skenario lengkap dalam satu langkah undo', async () => {
  const text = 'Selamat datang di rumah kami, mari kita lihat isinya bersama-sama hari ini.';
  const { id, p, r } = await fresh([
    { media_id: 'med_360', name: 'Pembuka', in: 2, out: 4, camera: { move: 'planet_in', look: { yaw: 30 } }, narration: text, texts: [{ text: 'RUMAH', style: 'title' }] },
    { media_id: 'med_vid', name: 'Dapur', in: 1, out: 6, transition: { type: 'dissolve', duration: 1 }, narration: 'Ini dapur.' },
    { media_id: 'med_foto', name: 'Foto', transition: { type: 'fadeblack' } },
  ], { captions: true, music: { media_id: 'med_lagu' } });
  const pr = p(), l = layoutClips(pr.clips), voice = pr.audio.filter((a) => a.kind === 'voice'), music = pr.audio.find((a) => a.kind === 'music')!;
  assert.equal(pr.clips.length, 3);
  // scene 1 diperpanjang: jeda awal + narasi + jeda akhir + transisi scene berikutnya
  near(l[0]!.duration, 0.25 + text.length / 14 + 0.35 + 1);
  near(voice[0]!.start, 0.25);
  near(voice[1]!.start, l[1]!.start + 1 + 0.25);
  assert.ok(voice[0]!.start + voice[0]!.duration <= l[1]!.start + 0.01);
  assert.equal(l[1]!.duration, 5);
  near(pr.clips[0]!.camera[0]!.t, 2);
  assert.ok(pr.clips[0]!.camera.at(-1)!.t < pr.clips[0]!.out);
  assert.equal(pr.clips[1]!.camera.length, 0);
  near(music.duration, projectDuration(pr)); assert.equal(music.loop, true);
  const cap = pr.captions.items;
  near(cap[0]!.start, voice[0]!.start); near(cap.at(-1)!.end, voice[1]!.start + voice[1]!.duration, 0.05);
  assert.ok(cap.map((c) => c.text).join(' ') === `${text} Ini dapur.`);
  assert.ok(pr.overlays.every((o) => o.type === 'text' && o.text === 'RUMAH'));
  assert.deepEqual(r.data.warnings, []);
  assert.equal(fake.projects.get(id)!.undo.length, 1);
  assert.equal(fake.origins.at(-1), 'ai-agent');
  assert.match((await ok('undo_redo', { project_id: id, action: 'undo' })).text, /empty/);
  await ok('undo_redo', { project_id: id, action: 'redo' });
  const f = await ok('check_frames', { project_id: id });
  assert.equal(f.images.length, 1); assert.match(f.text, /camera yaw/);
  // ganti semuanya, musik tetap
  await ok('build_scenario', { project_id: id, mode: 'replace', scenes: [{ media_id: 'med_vid', in: 0, out: 3 }] });
  assert.equal(p().clips.length, 1); assert.equal(p().overlays.length, 0); assert.equal(p().captions.items.length, 0); assert.deepEqual(p().audio.map((a) => a.kind), ['music']);
});

test('kesalahan skenario dilaporkan sebelum ada suara yang dibuat', async () => {
  const id = (await ok('create_project', { name: 'Galat' })).data.project_id, speech = () => fake.log.filter((l) => l.url === 'POST /api/tts').length, n = speech();
  const bad = async (scene: object, re: RegExp) => { const r = await call('build_scenario', { project_id: id, scenes: [{ media_id: 'med_360', in: 0, out: 3, narration: 'Halo semua' }, scene] }); assert.ok(r.error); assert.match(r.text, re); };
  await bad({ media_id: 'med_x' }, /Scene 2.*does not exist.*med_360/s);
  await bad({ media_id: 'med_vid', in: 50 }, /past the end/);
  await bad({ media_id: 'med_lagu' }, /audio file/);
  await bad({ media_id: 'med_vid', camera: { look: { yaw: 3 } } }, /not 360/);
  await bad({ media_id: 'med_360', camera: { move: 'pan', look: { yaw: 3 } } }, /needs `to`/);
  await bad({ media_id: 'med_360', kamera: 1 }, /kamera/);
  assert.equal(speech(), n);
  fake.ttsReady = false;
  const r = await call('build_scenario', { project_id: id, scenes: [{ media_id: 'med_360', narration: 'Halo' }] });
  fake.ttsReady = true;
  assert.match(r.text, /setup-tts/);
  assert.equal(project(id).clips.length, 0);
});

test('teks dan suara ikut scene saat waktu bergeser', async () => {
  const { id, p } = await fresh(['A', 'B', 'C'].map((name, i) => ({ media_id: 'med_360', name, in: i * 5, out: i * 5 + 4, texts: [{ text: name, offset: 1, duration: 2 }] })));
  const start = (t: string) => p().overlays.find((o) => o.type === 'text' && o.text === t)?.start, [a, b] = p().clips.map((c) => c.id);
  await ok('add_image', { project_id: id, media_id: 'med_foto', start: 0 });
  assert.deepEqual([start('A'), start('B'), start('C')], [1, 5, 9]);
  await ok('update_scene', { project_id: id, scene_id: a, out: 2.5 });
  assert.deepEqual([start('A'), start('B'), start('C')], [1, 3.5, 7.5]);
  await ok('arrange_scene', { project_id: id, action: 'move', scene_id: '3', position: 1 });
  assert.deepEqual([start('C'), start('A'), start('B')], [1, 5, 7.5]);
  assert.equal(p().overlays.find((o) => o.type === 'image')!.start, 0);
  await ok('arrange_scene', { project_id: id, action: 'split', scene_id: a!, at: 5 });
  assert.equal(p().clips.length, 4); assert.deepEqual([start('A'), start('B')], [5, 7.5]);
  await ok('arrange_scene', { project_id: id, action: 'remove', scene_id: b! });
  assert.equal(start('B'), undefined); assert.equal(start('C'), 1);
  assert.match((await call('arrange_scene', { project_id: id, action: 'split', scene_id: '1' })).text, /timeline time between/);
  assert.match((await call('update_scene', { project_id: id, scene_id: '9', out: 3 })).text, /Scenes: 1=/);
});

test('transisi: teks tetap di scene-nya, musik tetap sampai akhir, gerakan kamera ikut panjang', async () => {
  const { id, p } = await fresh([
    { media_id: 'med_360', in: 0, out: 4, camera: { move: 'pan', look: { yaw: 0 }, to: { yaw: 50 } }, texts: [{ text: 'akhir A', offset: 3.5, duration: 0.5 }] },
    { media_id: 'med_360', in: 5, out: 9.03, transition: { type: 'dissolve', duration: 0.6 }, texts: [{ text: 'awal B' }] },
  ], { music: { media_id: 'med_lagu' } });
  await ok('update_scene', { project_id: id, scene_id: 1, out: 7 });
  const l = layoutClips(p().clips), at = (t: string) => p().overlays.find((o) => o.type === 'text' && o.text === t)!.start;
  near(at('awal B'), l[1]!.start + 0.3); near(at('akhir A'), 3.5);
  near(p().audio[0]!.duration, projectDuration(p()));
  assert.deepEqual(p().clips[0]!.camera.map((k) => k.t), [0, 7]);
  assert.deepEqual((await ok('get_project', { project_id: id })).data.warnings, []);
});

test('voice over pada scene, ganti naskah, dan item', async () => {
  const { id, p } = await fresh([{ media_id: 'med_360', name: 'A', in: 0, out: 2 }, { media_id: 'med_360', name: 'B', in: 3, out: 8, texts: [{ text: 'B', offset: 1, duration: 2 }] }]);
  await ok('add_voice_over', { project_id: id, scene_id: '1', text: 'Kalimat narasi yang cukup panjang untuk scene pertama.', captions: true });
  const first = p().audio[0]!, end = layoutClips(p().clips)[0]!.end;
  assert.ok(end > 2 && first.start + first.duration < end);
  near(p().overlays.find((o) => o.type === 'text' && o.text === 'B')!.start, end + 1);
  await ok('add_voice_over', { project_id: id, scene_id: '1', text: 'Pendek saja.', replace_existing: true, fit_scene: 'match', captions: true });
  assert.equal(p().audio.length, 1); assert.notEqual(p().audio[0]!.id, first.id);
  assert.equal(p().captions.items.map((c) => c.text).join(' '), 'Pendek saja.');
  assert.ok(layoutClips(p().clips)[0]!.duration < 2);
  const v = p().audio[0]!, cap = p().captions.items[0]!;
  await ok('update_item', { project_id: id, item_id: v.id, changes: { start: v.start + 1, volume: 1.5 } });
  near(p().captions.items[0]!.start, cap.start + 1); near(p().captions.items[0]!.end, cap.end + 1);
  assert.match((await call('update_item', { project_id: id, item_id: v.id, changes: { color: '#ffffff' } })).text, /cannot be set.*volume/);
  await ok('remove_items', { project_id: id, item_ids: [v.id] });
  assert.equal(p().audio.length, 0); assert.equal(p().captions.items.length, 0);
});

test('kamera, musik, pengaturan, operasi mentah', async () => {
  const { id, p } = await fresh([{ media_id: 'med_360', in: 2, out: 8 }], {}, 'portrait-1080');
  const c = await ok('set_camera', { project_id: id, scene_id: '1', camera: { move: 'keyframes', keyframes: [{ t: 3, yaw: 170 }, { t: 5, yaw: -170 }] } });
  assert.equal(c.images.length, 1); assert.deepEqual(p().clips[0]!.camera.map((k) => k.yaw), [170, 190]);
  await ok('set_camera', { project_id: id, scene_id: '1', merge: true, preview: false, camera: { move: 'keyframes', keyframes: [{ t: 7, yaw: 200 }] } });
  assert.equal(p().clips[0]!.camera.length, 3);
  const far = await ok('set_camera', { project_id: id, scene_id: '1', preview: false, camera: { move: 'keyframes', keyframes: [{ t: 20, yaw: 1 }, { t: 21, yaw: 9 }] } });
  assert.match(far.text, /SOURCE time/);
  await ok('add_audio', { project_id: id, media_id: 'med_lagu' });
  assert.equal(p().audio[0]!.duration, 6); assert.equal(p().audio[0]!.loop, false);
  await ok('add_text', { project_id: id, text: 'Kiri bawah', style: 'lower_third', scene_id: '1' });
  const t = p().overlays[0]!; assert.ok(t.x < 0.5 && t.y > 0.7 && t.y < 0.8);
  const before = p().overlays.length;
  await ok('add_text', { project_id: id, design: 'nama-garis', text: 'Ayu Lestari', more_texts: ['Pembuat keramik'], color: '#aa0000', scene_id: '1' });
  const parts = p().overlays.slice(before), group = parts[0]!.group;
  assert.ok(group && parts.length >= 3 && parts.every((o) => o.group === group));
  assert.deepEqual(parts.flatMap((o) => (o.type === 'text' ? [o.text] : [])), ['Ayu Lestari', 'Pembuat keramik']);
  assert.ok(JSON.stringify(parts).includes('#aa0000'));
  assert.match((await call('add_text', { project_id: id, design: 'tidak-ada', text: 'x', start: 0 })).text, /no design "tidak-ada".*nama-garis/s);
  assert.match((await call('add_text', { project_id: id, design: 'nama-garis', text: 'a', more_texts: ['b', 'c', 'd'], start: 0 })).text, /has 2 texts/);
  await ok('apply_operations', { project_id: id, operations: [{ op: 'overlays.remove', group }] });
  assert.equal(p().overlays.length, before);
  await ok('update_project', { project_id: id, preset: 'square-1080', background: { type: 'blur' }, ducking: { amount: 0.4 } });
  const w = p().overlays[0]!; assert.ok(w.x < 0.5 && w.x > 0.1);
  assert.equal(p().canvas.width, 1080); assert.equal(p().ducking.enabled, true); assert.equal(p().ducking.amount, 0.4);
  await ok('apply_operations', { project_id: id, operations: [{ op: 'clip.update', id: p().clips[0]!.id, patch: { grade: { exposure: 1.3 } } }] });
  assert.equal(p().clips[0]!.grade.exposure, 1.3);
  assert.ok((await call('apply_operations', { project_id: id, operations: [{ op: 'clip.hapus' }] })).error);
});

test('trek, lapisan, dan ekspor sebagian', async () => {
  const { id, p } = await fresh([{ media_id: 'med_360', in: 0, out: 6, texts: [{ text: 'A', offset: 1, duration: 3 }, { text: 'B', offset: 1, duration: 3 }] }]);
  const [a, b] = p().overlays.map((o) => o.id);
  await ok('update_item', { project_id: id, item_id: a!, changes: { layer: 'front' } });
  assert.deepEqual(p().overlays.map((o) => o.id), [b, a]);
  assert.match((await call('update_item', { project_id: id, item_id: a!, changes: { loop: true } })).text, /cannot be set on a text/);
  const r = await ok('update_project', { project_id: id, tracks: { overlay: { locked: true }, video: { muted: true } }, marked_range: { from: 1, to: 3 } });
  assert.match(r.text, /TRACKS: overlay locked, video muted/); assert.match(r.text, /MARKED PART.*0:01\.00-0:03\.00/);
  assert.match((await call('update_item', { project_id: id, item_id: a!, changes: { x: 0.2 } })).text, /terkunci/);
  await ok('export_project', { project_id: id, part: 'marked', wait_seconds: 0 });
  assert.equal(fake.log.findLast((x) => x.url.endsWith('/export'))!.body.range, 'marked');
  await ok('export_project', { project_id: id, part: { from: 0, to: 2 }, wait_seconds: 0 });
  assert.deepEqual(fake.log.findLast((x) => x.url.endsWith('/export'))!.body.range, { from: 0, to: 2 });
  await ok('update_project', { project_id: id, marked_range: null });
  assert.equal(p().range, null);
});

test('ekspor: format lain, batas ukuran, per bab, hasil pemeriksaan, dan antrean', async () => {
  const { id } = await fresh([{ media_id: 'med_360', in: 2, out: 4 }]), sent = () => fake.log.findLast((x) => x.url.endsWith('/export'))!.body;
  await ok('export_project', { project_id: id, max_mb: 16, size: 720, wait_seconds: 0 });
  assert.deepEqual(sent(), { quality: 'high', scale: 1, size: 720, targetBytes: 16e6 });
  await ok('export_project', { project_id: id, format: 'mp3', split: 'chapters', wait_seconds: 0 });
  assert.deepEqual(sent(), { quality: 'high', scale: 1, format: 'mp3', split: 'chapters' });
  await ok('export_project', { project_id: id, format: 'png', still_at: 0, wait_seconds: 0 });
  assert.equal(sent().t, 0);
  assert.match((await call('export_project', { project_id: id, still_at: 1 })).text, /png or jpg/);
  assert.match((await call('export_project', { project_id: id, format: 'gif', max_mb: 5 })).text, /only works with format mp4/);
  const file = (n: string) => ({ file: n, path: `C:\\hasil\\${n}`, url: `/api/exports/${n}`, size: 5e6 });
  fake.jobs.unshift({ id: 'job_bab', type: 'export', title: 'Per bab', status: 'done', progress: 1, message: '', createdAt: '', output: file('1.mp4'), outputs: [file('1.mp4'), file('2.mp4')], result: { loudness: { lufs: -14 }, checks: [{ ok: true, text: 'Durasi sesuai' }, { ok: false, text: 'Gambar hitam 3 detik' }] } } as never);
  const r = await ok('check_jobs', { id: 'job_bab' });
  assert.match(r.text, /1\.mp4.*2\.mp4.*-14 LUFS\n! Gambar hitam 3 detik/); assert.equal(r.data.output_paths.length, 2); assert.equal(r.data.checks.length, 2);
  assert.equal((await ok('cancel_job', { action: 'pause_queue' })).data.queue_paused, true);
  assert.match((await ok('check_jobs')).text, /queue is PAUSED/);
  assert.equal((await ok('cancel_job', { action: 'resume_queue' })).data.queue_paused, false);
  assert.match((await ok('cancel_job', { action: 'do_first', job_id: 'job_x' })).text, /job_x/);
  assert.match((await call('cancel_job', {})).text, /needs "job_id"/);
});

test('versi: menyimpan, melihat, dan membuka kembali', async () => {
  const { id } = await fresh([{ media_id: 'med_360', in: 2, out: 4 }]);
  assert.match((await call('undo_redo', { project_id: id, action: 'save_version' })).text, /needs "name"/);
  assert.match((await ok('undo_redo', { project_id: id, action: 'save_version', name: 'sebelum dipotong' })).text, /v1 .*"sebelum dipotong"/);
  assert.equal((await ok('undo_redo', { project_id: id, action: 'list_versions' })).data.versions.length, 1);
  const copy = await ok('undo_redo', { project_id: id, action: 'restore_version', version_id: 'v1' });
  assert.match(copy.text, /new project/); assert.notEqual(copy.data.project_id, id);
  assert.equal((await ok('undo_redo', { project_id: id, action: 'restore_version', version_id: 'v1', restore_as: 'replace' })).data.project_id, id);
});

test('ekspor, konversi, dan status pekerjaan', async () => {
  const { id } = await fresh([{ media_id: 'med_360', in: 2, out: 4 }]);
  const quick = await ok('export_project', { project_id: id, wait_seconds: 0 });
  assert.equal(quick.data.status, 'running'); assert.match(quick.text, /check_jobs/);
  const done = await ok('check_jobs', { id: quick.data.job_id, wait_seconds: 10 });
  assert.equal(done.data.output_path, 'C:\\hasil\\a.mp4');
  assert.equal((await ok('convert_media', { media_id: 'med_360', format: 'mp4-360-4k', wait_seconds: 10 })).data.status, 'done');
  assert.match((await ok('check_jobs')).text, /EXPORTED FILES\n- C:\\hasil\\a\.mp4/);
  const j = await ok('export_project', { project_id: id, wait_seconds: 0 });
  assert.equal((await ok('cancel_job', { job_id: j.data.job_id })).data.status, 'cancelled');
});

test('gerakan halus: goyangan, lensa, kurva siap pakai, mundur, dan gerak lambat', async () => {
  const { id, p } = await fresh([{ media_id: 'med_vid', in: 2, out: 8, steady: { mode: 'smooth' } }, { media_id: 'med_360', in: 0, out: 4 }]);
  assert.deepEqual(p().clips[0]!.steady, { mode: 'smooth', amount: 0.5, crop: null });
  const r = await ok('update_scene', { project_id: id, scene_id: 1, steady: { mode: 'still' }, optics: { barrel: 0.4 }, speedPreset: 'bullet' });
  assert.match(r.text, /steady still, optics barrel 0\.4/);
  assert.deepEqual([p().clips[0]!.steady.amount, p().clips[0]!.speedCurve.length, p().clips[0]!.speedCurve[0]!.t], [0.5, 6, 2]);
  assert.match((await call('update_scene', { project_id: id, scene_id: 2, steady: { mode: 'smooth' } })).text, /360 footage/);
  assert.match((await call('update_scene', { project_id: id, scene_id: 1, speedPreset: 'hero', speed: 2 })).text, /not several/);
  await ok('retime_scene', { project_id: id, scene_id: 1, play: 'smooth' });
  assert.deepEqual([p().clips[0]!.mediaId, p().clips[0]!.in, p().clips[0]!.out], ['med_smooth', 0, 6]);
  assert.match((await call('retime_scene', { project_id: id, scene_id: 1, play: 'reverse' })).text, /play "original" first/);
  await ok('retime_scene', { project_id: id, scene_id: 1, play: 'original' });
  await ok('update_scene', { project_id: id, scene_id: 1, speed: 1 });
  assert.match((await call('retime_scene', { project_id: id, scene_id: 1, play: 'smooth' })).text, /Slow it down first/);
  assert.match((await call('retime_scene', { project_id: id, scene_id: 2, play: 'smooth' })).text, /not available for 360/);
  await ok('retime_scene', { project_id: id, scene_id: 1, play: 'reverse' });
  assert.deepEqual([p().clips[0]!.mediaId, p().clips[0]!.in, p().clips[0]!.out], ['med_reverse', 0, 6]);
});

test('kurva kecepatan, filter, dan gerakan siap pakai', async () => {
  const { id, p } = await fresh([{ media_id: 'med_360', in: 2, out: 8, filter: 'sinematik', grade: { exposure: 1.2 }, camera: { move: 'drift', look: { yaw: 40 } } }, { media_id: 'med_vid', in: 0, out: 4, texts: [{ text: 'B', offset: 1, duration: 2 }] }]);
  const c = p().clips[0]!;
  assert.deepEqual(c.camera.map((k) => [k.t, k.yaw]), [[2, 22], [8, 58]]);
  assert.equal(c.grade.exposure, 1.2); assert.equal(c.grade.vignette, 0.3);
  const speedCurve = [{ t: 3, speed: 1 }, { t: 4, speed: 0.5 }, { t: 6, speed: 0.5 }, { t: 7, speed: 2 }], r = await ok('update_scene', { project_id: id, scene_id: 1, speedCurve, filter: 'auto' });
  assert.match(r.text, /speed ramp 3s:1x 4s:0\.5x/);
  assert.equal(p().clips[0]!.grade.exposure, 1.4); assert.equal(p().clips[0]!.grade.vignette, 0);
  const l = layoutClips(p().clips); assert.ok(l[0]!.duration > 7);
  near(p().overlays[0]!.start, l[1]!.start + 1);
  // Narasi pada klip berkurva: panjangnya dihitung lewat kurva.
  await ok('add_voice_over', { project_id: id, scene_id: 1, fit_scene: 'match', text: 'Narasi ini lumayan panjang supaya scene pertama harus menyesuaikan diri dengan pas, tidak lebih dan tidak kurang.' });
  const v = p().audio[0]!; near(layoutClips(p().clips)[0]!.end, v.start + v.duration + 0.35, 0.03);
  await ok('update_scene', { project_id: id, scene_id: 1, speed: 2 });
  assert.deepEqual([p().clips[0]!.speed, p().clips[0]!.speedCurve.length], [2, 0]);
  for (const move of ['look_back', 'barrel_roll']) assert.ok(cameraKeys({ move: move as 'drift', look: { yaw: 0 } }, 0, 6).length >= 4);
  near(fitClip({ in: 0, out: 1, speed: 1, speedCurve: [{ t: 0, speed: 2 }, { t: 1, speed: 2 }] }, 25, 4.4, 0, 0, 'extend').out, 10, 0.01);
});

test('mengikuti objek: kamera, sensor, dan tempelan', async () => {
  const { id, p } = await fresh([{ media_id: 'med_360', in: 2, out: 12, texts: [{ text: 'Budi' }] }, { media_id: 'med_vid', in: 0, out: 4 }]);
  const found = await ok('find_people', { media_id: 'med_360', t: 5 });
  assert.equal(found.images.length, 1); assert.match(found.text, /#1 person.*\n#2 face: yaw 30, pitch -4, size 6 deg, certainty 93%/);
  const cam = await ok('follow_object', { project_id: id, scene_id: 1, t: 5, yaw: 160, pitch: -5, size: 8, use: 'camera', fov: 70 });
  const keys = p().clips[0]!.camera;
  assert.ok(cam.images.length === 1 && keys.length > 1 && keys.length < 15); assert.equal(keys[0]!.fov, 70);
  // melewati arah belakang tanpa berputar balik
  assert.ok(keys.at(-1)!.yaw > 180 && keys.every((k, i) => !i || Math.abs(k.yaw - keys[i - 1]!.yaw) < 60));
  fake.lost = [4, 6];
  assert.match((await ok('follow_object', { project_id: id, scene_id: 1, t: 5, yaw: 160, pitch: -5, size: 8, use: 'censor' })).text, /out of sight during 4-6 s/);
  fake.lost = null;
  near(p().clips[0]!.censors[0]!.size, 9.6); assert.equal(p().clips[0]!.censors[0]!.from, null);
  const o = p().overlays[0]!;
  await ok('follow_object', { project_id: id, scene_id: 1, t: 5, yaw: 160, pitch: -5, size: 8, use: 'item', item_id: o.id });
  assert.equal(p().overlays[0]!.anchor!.clipId, p().clips[0]!.id); assert.equal(p().overlays[0]!.duration, 10);
  fake.slow = true;
  const later = await ok('follow_object', { project_id: id, scene_id: 1, t: 5, yaw: 160, pitch: -5, size: 8, use: 'none', wait_seconds: 0 });
  fake.slow = false;
  assert.match(later.text, /"job_id":"job_/);
  assert.match((await ok('follow_object', { project_id: id, scene_id: 1, t: 5, yaw: 160, pitch: -5, size: 8, use: 'none', job_id: later.data.job_id })).text, /Followed from source 2 to 12/);
  const bad = async (a: object, re: RegExp) => assert.match((await call('follow_object', { project_id: id, scene_id: 1, t: 5, yaw: 0, pitch: 0, size: 8, use: 'camera', ...a })).text, re);
  await bad({ t: 14 }, /inside scene 1: 2-12/); await bad({ use: 'item' }, /needs item_id/);
  // video biasa: bagian yang terlihat bergeser mengikuti objek, dengan ruang untuk bergeser
  await ok('follow_object', { project_id: id, scene_id: 2, t: 1, yaw: 10, pitch: 0, size: 8, use: 'camera' });
  assert.ok(p().clips[1]!.camera.length > 0 && p().clips[1]!.camera.every((k) => k.fov <= 72));
  // sensor wajah otomatis, manual, dan lepas
  assert.match((await ok('censor', { project_id: id, scene_id: 1, action: 'faces' })).text, /1 more face\(s\) did NOT fit/);
  await ok('censor', { project_id: id, scene_id: 1, action: 'add', yaw: 10, pitch: 0, size: 12, shape: 'box' });
  assert.equal(p().clips[0]!.censors.length, 4);
  await ok('censor', { project_id: id, scene_id: 1, action: 'remove', censor_ids: [p().clips[0]!.censors[0]!.id] }); assert.equal(p().clips[0]!.censors.length, 3);
  await ok('censor', { project_id: id, scene_id: 1, action: 'remove' }); assert.equal(p().clips[0]!.censors.length, 0);
  // latar dihapus hanya pada video biasa, dan bisa dikembalikan
  assert.match((await call('remove_background', { project_id: id, scene_id: 1 })).text, /360 footage; only normal video/);
  await ok('remove_background', { project_id: id, scene_id: 2, method: 'precise', background: { type: 'color', color: '#112233' } });
  assert.deepEqual([p().clips[1]!.matte?.model, p().clips[1]!.matte?.background, p().clips[1]!.matte?.edge], ['teliti', { type: 'color', color: '#112233' }, 0.15]);
  await ok('remove_background', { project_id: id, scene_id: 2, action: 'restore' }); assert.equal(p().clips[1]!.matte, null);
});

test('warna sebagian, menyamakan klip, dan warna seluruh video', async () => {
  const { id, p } = await fresh([{ media_id: 'med_360', in: 2, out: 12 }, { media_id: 'med_vid', in: 0, out: 4 }]), at = (i: number) => p().clips[i]!;
  const sky = await ok('color_area', { project_id: id, scene_id: 1, action: 'add', shape: 'line', pitch: 8, height: 20, only_color: '#6fa8dc', color_range: 30, grade: { exposure: 0.85, saturation: 1.2 } });
  assert.equal(sky.images.length, 1); const m = at(0).masks[0]!;
  assert.deepEqual([m.shape, m.keys[0]!.pitch, m.height, m.pick!.range, m.grade.exposure, m.grade.contrast], ['line', 8, 20, 30, 0.85, 1]); near(m.pick!.hue, 209, 2);
  await ok('color_area', { project_id: id, scene_id: 1, action: 'update', area_id: m.id, pitch: 12, only_color: null, grade: { temperature: -0.2 } });
  assert.deepEqual([at(0).masks[0]!.keys[0]!.pitch, at(0).masks[0]!.pick, at(0).masks[0]!.grade.exposure, at(0).masks[0]!.grade.temperature], [12, null, 0.85, -0.2]);
  await ok('color_area', { project_id: id, scene_id: 1, action: 'add', shape: 'ellipse', yaw: 160, pitch: -5, width: 10, height: 10, grade: { exposure: 1.3 }, follow: true, t: 5 });
  assert.ok(at(0).masks[1]!.keys.length > 1); assert.match((await ok('get_project', { project_id: id })).text, /colour areas area_\S+ line; area_\S+ ellipse following/);
  assert.match((await call('color_area', { project_id: id, scene_id: 1, action: 'update', area_id: 'x' })).text, /has no colour area "x"/); assert.match((await call('color_area', { project_id: id, scene_id: 1, action: 'add', shape: 'box' })).text, /needs grade or hue/);
  await ok('color_area', { project_id: id, scene_id: 1, action: 'remove', area_id: m.id }); assert.equal(at(0).masks.length, 1);
  await ok('match_colors', { project_id: id, like_scene: at(0).id, strength: 0.5 }); near(at(1).grade.saturation, 0.9, 0.001); near(at(1).color.wheels.mids.amount, 0.1, 0.001); assert.equal(at(0).grade.saturation, 1);
  await ok('update_scene', { project_id: id, scene_id: 1, grade: { contrast: 1.2 } }); await ok('match_colors', { project_id: id, like_scene: at(0).id, copy: true }); assert.equal(at(1).grade.contrast, 1.2);
  assert.match((await call('match_colors', { project_id: id })).text, /either like_scene or like_media/);
  const look = await ok('update_project', { project_id: id, look: { filter: 'hangat', strength: 0.6 } }); assert.match(look.text, /WHOLE-VIDEO COLOUR: Hangat at 60%/);
  assert.deepEqual([p().master.amount, p().master.small, at(1).grade.contrast], [0.6, true, 1.2]);
  await ok('update_project', { project_id: id, look: { filter: 'asli' } }); assert.equal(p().master.grade.temperature, 0);
  assert.match((await ok('update_scene', { project_id: id, scene_id: 2, footage: 'slog3' })).text, /S-Log3/); assert.equal(fake.media.get('med_vid')!.log, 'slog3'); await ok('update_scene', { project_id: id, scene_id: 2, footage: 'normal' }); assert.equal(fake.media.get('med_vid')!.log, undefined);
  fake.log.length = 0; await ok('export_project', { project_id: id, ten_bit: true, wait_seconds: 0 }); assert.equal((fake.log.find((x) => x.url.endsWith('/export'))!.body as { depth: number }).depth, 10);
});

test('warna lanjutan, efek, zoom, gerakan, dan layar hijau', async () => {
  const { id, p } = await fresh([
    { media_id: 'med_360', in: 0, out: 6, filter: 'tealorange', color: { hues: { blue: { saturation: 0.5 } } }, fx: { grain: 0.3 }, texts: [{ text: 'Subscribe', motion: 'pulse' }] },
    { media_id: 'med_foto', out: 4, zoom: { move: 'in', x: 10, zoom: 2 }, transition: { type: 'whipleft' } },
  ]), [a, b] = p().clips, text = () => p().overlays[0]!;
  assert.equal(a!.color.hues.biru!.saturation, 0.5); assert.ok(a!.color.hues.hijau, 'warna bawaan filter ikut'); assert.equal(a!.fx.grain, 0.3); assert.equal(b!.transition.type, 'whipleft');
  assert.deepEqual(b!.camera.map((k) => [k.t, k.fov]), [[0, 100], [4, 50]]);
  assert.ok(text().keys.length > 4);
  const list = (await ok('get_project', { project_id: id })).text;
  assert.match(list, /grain 0.3/); assert.match(list, /zoom \(source time\): t0 zoom 1x/); assert.match(list, /moving \(/);
  // LUT hanya dari daftar; filter berikutnya tidak membuang LUT
  assert.match((await call('update_scene', { project_id: id, scene_id: 1, color: { lut: { name: 'Lain' } } })).text, /Available: I-Log/);
  await ok('update_scene', { project_id: id, scene_id: 1, color: { lut: { name: 'I-Log' } } });
  await ok('update_scene', { project_id: id, scene_id: 1, filter: 'asli' });
  assert.equal(p().clips[0]!.color.lut?.name, 'I-Log'); assert.deepEqual(p().clips[0]!.color.hues, {});
  // zoom untuk video biasa, kamera untuk 360
  assert.match((await call('update_scene', { project_id: id, scene_id: 1, zoom: { zoom: 2 } })).text, /use set_camera/);
  assert.match((await call('update_scene', { project_id: id, scene_id: 2, zoom: { move: 'in', to: { zoom: 2 } } })).text, /either/);
  await ok('update_scene', { project_id: id, scene_id: 2, zoom: { zoom: 4, to: { x: 20 } } });
  assert.deepEqual(p().clips[1]!.camera.map((k) => [k.yaw, k.fov]), [[0, 25], [20, 25]]);
  // titik sendiri: yang tidak disebut mengikuti titik sebelumnya; memindahkan teks menggeser seluruh gerakannya
  await ok('update_item', { project_id: id, item_id: text().id, changes: { keys: [{ t: 1, x: 0.8 }, { t: 0, x: 0.2, y: 0.4, scale: 2 }] } });
  assert.deepEqual(text().keys.map((k) => [k.t, k.x, k.y, k.scale]), [[0, 0.2, 0.4, 2], [1, 0.8, 0.4, 2]]);
  await ok('update_item', { project_id: id, item_id: text().id, changes: { y: 0.6 } });
  assert.deepEqual(text().keys.map((k) => Math.round(k.y * 100)), [60, 60]);
  await ok('update_item', { project_id: id, item_id: text().id, changes: { motion: 'none' } }); assert.equal(text().keys.length, 0);
  assert.match((await call('update_item', { project_id: id, item_id: text().id, changes: { green_screen: { color: '#00ff00' } } })).text, /cannot be set on a text/);
  await ok('add_small_video', { project_id: id, media_id: 'med_vid', scene_id: 1, green_screen: { color: '#00ff00' } });
  const small = p().overlays.find((o) => o.type === 'video')!; assert.ok(small.type === 'video' && small.chroma?.color === '#00ff00' && small.border === null);
});

test('teks yang menempel di dunia 360 dan video kecil', async () => {
  const { id, p } = await fresh([{ media_id: 'med_360', in: 2, out: 8, camera: { look: { yaw: 50, fov: 80 } } }, { media_id: 'med_vid', in: 0, out: 4 }]);
  await ok('add_text', { project_id: id, scene_id: 1, text: 'Pintu', pin: { yaw: 55, pitch: 3 } });
  assert.deepEqual(p().overlays[0]!.anchor, { clipId: p().clips[0]!.id, keys: [{ t: 2, yaw: 55, pitch: 3 }] }); assert.equal(p().overlays[0]!.x, 0.5);
  assert.deepEqual((await ok('get_project', { project_id: id })).data.warnings, []);
  assert.match((await ok('update_item', { project_id: id, item_id: p().overlays[0]!.id, changes: { pin: { yaw: -120, pitch: 0 }, rotation: 5 } })).text, /camera never shows/);
  await ok('update_item', { project_id: id, item_id: p().overlays[0]!.id, changes: { pin: null } }); assert.equal(p().overlays[0]!.anchor, null);
  assert.match((await call('add_text', { project_id: id, scene_id: 2, text: 'x', pin: { yaw: 0, pitch: 0 } })).text, /not 360/);
  await ok('add_small_video', { project_id: id, scene_id: 1, media_id: 'med_360', in: 2, camera: { look: { yaw: -100 } }, shape: 'circle' });
  const v = p().overlays.find((o) => o.type === 'video')!; assert.ok(v.type === 'video' && v.radius === 0.5 && v.x > 0.7 && v.y < 0.35 && v.camera[0]!.yaw === -100); assert.equal(v.duration, 6);
  await ok('update_item', { project_id: id, item_id: v.id, changes: { volume: 0.5, camera: { move: 'pan', look: { yaw: 0 }, to: { yaw: 30 } } } });
  assert.match((await call('update_item', { project_id: id, item_id: v.id, changes: { text: 'x' } })).text, /small video.*camera/);
});

test('edit lewat teks: baca, pratinjau, potong, dan urungkan', async () => {
  const { id, p } = await fresh([{ media_id: 'med_foto', in: 0, out: 2 }, { media_id: 'med_vid', in: 0, out: 8 }]);
  await ok('set_markers', { project_id: id, kind: 'note', items: [{ name: 'pasar', t: 8 }] });
  const read = await ok('cut_speech', { project_id: id });
  assert.match(read.text, /\[1\]Halo \[2\]semua, \[3\]eee,\* \[4\]kita \[5\]jalan \(pause 2\.3 s\) \[6\]ke \[7\]anu\*/); assert.equal(read.data.fillers, 2);
  assert.ok(fake.log.some((x) => x.url.startsWith('POST') && x.url.endsWith('/speech')));
  const before = projectDuration(p()), look = await ok('cut_speech', { project_id: id, action: 'cut', fillers: true, keep: [7], pauses: 0.7, preview: true });
  assert.match(look.text, /Preview, nothing changed/); assert.equal(projectDuration(p()), before); assert.equal(look.data.words, 1);
  const cut = await ok('cut_speech', { project_id: id, action: 'cut', fillers: true, keep: [7], pauses: 0.7 });
  near(before - projectDuration(p()), look.data.saved); assert.match(cut.text, /Words: eee,\./);
  // Catatan di detik 8 ada di kata "ke" (sumber 6).
  const L = layoutClips(p().clips), at = L.find((x) => x.clip.in <= 6 && x.clip.out > 6 && x.clip.mediaId === 'med_vid')!; near(p().markers[0]!.t, at.start + 6 - at.clip.in);
  await ok('undo_redo', { project_id: id, action: 'undo' }); assert.equal(projectDuration(p()), before);
  await ok('cut_speech', { project_id: id, action: 'cut', remove: [{ from: 1, to: 2 }] }); assert.ok(p().clips.every((c) => c.mediaId !== 'med_vid' || c.out <= 1 || c.in >= 1.9));
  assert.match((await call('cut_speech', { project_id: id, action: 'cut', remove: [{ from: 40 }] })).text, /do not exist/);
  assert.match((await call('cut_speech', { project_id: id, action: 'cut' })).text, /needs at least one/);
  assert.match((await ok('cut_speech', { project_id: id, scene_id: 1 })).text, /Nobody speaks/);
});

test('teks otomatis, bab, dan ketukan ikut saat scene bergeser', async () => {
  const { id, p } = await fresh([{ media_id: 'med_360', in: 0, out: 5 }, { media_id: 'med_vid', in: 0, out: 5 }], { music: { media_id: 'med_lagu' } });
  const auto = await ok('set_captions', { project_id: id, action: 'auto', style: 'sorot', y: 0.72 });
  assert.match(auto.text, /2 captions made.*cap_\w+ 0:00\.50-0:01\.50 "Halo semua"/s); assert.equal(p().captions.style, 'sorot');
  await ok('set_captions', { project_id: id, action: 'edit', edits: [{ id: p().captions.items[0]!.id, text: 'Halo semuanya' }, { id: p().captions.items[1]!.id, remove: true }] });
  assert.deepEqual(p().captions.items.map((c) => c.text), ['Halo semuanya']);
  assert.ok((await call('set_captions', { project_id: id })).error);
  await ok('set_captions', { project_id: id, action: 'srt', srt: '1\n00:00:01,000 --> 00:00:02,000\nSatu\n\n2\n00:00:06,000 --> 00:00:07,500\nDua\n' });
  assert.match((await ok('set_captions', { project_id: id, action: 'translate', show: 'both' })).text, /2 captions translated \(en\).*"Satu" = "EN Satu"/s); assert.equal(p().captions.show, 'both');
  await ok('set_captions', { project_id: id, action: 'edit', edits: [{ id: p().captions.items[0]!.id, translation: 'One' }] }); assert.deepEqual(p().captions.items.map((c) => [c.start, c.text, c.translation]), [[1, 'Satu', 'One'], [6, 'Dua', 'EN Dua']]);
  assert.match((await ok('set_markers', { project_id: id, items: [{ name: 'Awal', scene_id: 1 }, { name: 'Dapur', scene_id: 2 }] })).text, /at least 3/);
  await ok('update_scene', { project_id: id, scene_id: 1, out: 4 });
  assert.deepEqual(p().captions.items.map((c) => [c.start, c.end]), [[1, 2], [5, 6.5]]);
  assert.deepEqual(p().markers.map((m) => m.t), [0, 4]);
  await ok('arrange_scene', { project_id: id, scene_id: 1, action: 'remove' });
  assert.deepEqual(p().captions.items.map((c) => [c.text, c.start]), [['Dua', 1]]); assert.deepEqual(p().markers.map((m) => m.name), ['Dapur']);
  await ok('build_scenario', { project_id: id, mode: 'replace', scenes: [{ media_id: 'med_360', in: 0, out: 3.6 }, { media_id: 'med_vid', in: 0, out: 5 }] });
  assert.match((await ok('match_beats', { project_id: id, snap_cuts: true })).text, /1 cut\(s\) moved, at most 0\.4 s/);
  assert.equal(p().clips[0]!.out, 4); assert.deepEqual(p().markers.map((m) => m.t).slice(0, 4), [0, 2, 4, 6]);
  await ok('set_captions', { project_id: id, action: 'clear' });
});

test('video 360, sampul, paket YouTube, foto, efek, dan edit otomatis', async () => {
  const id = (await ok('create_project', { name: 'Uji' })).data.project_id;
  assert.match((await ok('auto_edit', { project_id: id, media_ids: ['med_360'], duration: 10 })).text, /clip_auto: paling jelas/);
  assert.equal((await ok('update_project', { project_id: id, output: '360' })).data.output, '360');
  await ok('export_project', { project_id: id, width: 5760, wait_seconds: 0 });
  assert.deepEqual(fake.log.findLast((l) => l.url.endsWith('/export'))!.body, { quality: 'high', scale: 1, width: 5760 });
  assert.equal((await ok('make_thumbnail', { project_id: id, t: 2, title: 'PARKIRAN' })).images.length, 1);
  assert.equal((await ok('make_thumbnail', { project_id: id })).images.length, 2, 'tanpa t: pilihan gambar terbaik');
  await ok('make_thumbnail', { project_id: id, t: 2, title: 'BALI', style: 'raksasa', yaw: 30, cut_out: { background: '#102030', over_text: true }, marks: [{ kind: 'arrow', x: 0.4, y: 0.5 }] });
  const cover = ThumbDesign.parse(fake.log.findLast((l) => l.url.endsWith('/thumbnail'))!.body.design);
  assert.deepEqual([cover.preset, cover.view, cover.subject!.front, cover.back, cover.backColor, cover.extras[0]!.kind], ['raksasa', { yaw: 30 }, true, 'warna', '#102030', 'panah']);
  assert.match((await ok('youtube_package', { project_id: id, title: 'Tur' })).text, /TITLE\nTur.*!! Cek musik.*a\.id\.srt.*a\.en\.srt/s);
  assert.match((await ok('save_photo', { media_id: 'med_360', t: 3, view: { yaw: 20 }, aspect: '9:16' })).text, /foto\.jpg/);
  const shot = fake.log.findLast((l) => l.url.endsWith('/photo'))!.body; assert.deepEqual([shot.w, shot.h, shot.yaw], [2160, 3840, 20]);
  assert.equal((await ok('save_photo', { media_id: 'med_360', t: 3, as: 'scene_photo' })).data.is_360, true);
  assert.match((await ok('save_photo', { media_id: 'med_360', t: 3, as: 'street_view', project_id: id, view: { yaw: 40 }, place: '-8.4, 115.3' })).text, /sv\.jpg.*ok Ukuran.*!! Arah.*Nothing is uploaded/s);
  const sv = fake.log.findLast((l) => l.url.endsWith('/streetview/photo'))!.body; assert.deepEqual([sv.yaw, sv.place, 'heading' in sv], [40, '-8.4, 115.3', false], 'arah yang tidak diketahui tidak ditebak');
  assert.match((await call('save_photo', { media_id: 'med_360', t: 3, as: 'street_view' })).text, /needs project_id/);
  assert.match((await ok('convert_media', { media_id: 'med_360', format: 'street-view', project_id: id, from: 1, to: 20, wait_seconds: 5 })).text, /!! Panjangnya 25 detik.*\.gpx/s);
  await ok('add_audio', { project_id: id, sfx: 'whoosh', scene_id: 1, offset: 1 });
  const a = project(id).audio[0]!; assert.deepEqual([a.kind, a.start, a.duration, a.volume], ['sfx', 1, 0.6, 1]);
  assert.match((await call('add_audio', { project_id: id })).text, /either media_id/);
  assert.match((await ok('get_overview')).text, /whoosh \(Whoosh/);
});

test('halaman web asing ditolak', async () => {
  const post = (h: Record<string, string>) => fetch(`${fake.url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...h }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
  assert.equal((await post({ origin: 'https://jahat.example' })).status, 403);
  assert.equal((await post({})).status, 200);
  assert.equal((await fetch(`${fake.url}/mcp`)).status, 405);
});

test('stdio: jalan dengan editor hidup, dan pesan jelas saat editor mati', async () => {
  const run = async (url: string) => {
    const c = new Client({ name: 'tes-stdio', version: '1' });
    await c.connect(new StdioClientTransport({ command: process.execPath, args: [path.resolve(import.meta.dirname, '../server/mcp-stdio.ts')], env: { ...process.env as Record<string, string>, EDITOR_URL: url }, stderr: 'ignore' }));
    try { return (await c.callTool({ name: 'get_overview', arguments: {} })) as unknown as Result; } finally { await c.close(); }
  };
  assert.match((await run(fake.url)).content[0]!.text!, /Editor ready/);
  const dead = await run('http://127.0.0.1:9');
  assert.ok(dead.isError); assert.match(dead.content[0]!.text!, /start\.bat/);
});

test('suara: preset, titik volume, J-cut, dan memisahkan suara', async () => {
  const { id, p } = await fresh([{ media_id: 'med_vid', in: 1, out: 6, sound_preset: 'podcast' }, { media_id: 'med_vid', in: 8, out: 14 }]);
  assert.ok(p().clips[0]!.audioFx.compress > 0);
  await ok('update_scene', { project_id: id, scene_id: 2, audioCut: -0.8, volumeKeys: [{ t: 8, v: 1 }, { t: 12, v: 0.2 }], sound_preset: 'telepon' });
  const c = p().clips[1]!;
  assert.deepEqual([c.audioCut, c.volumeKeys.length, c.audioFx.highCut > 0], [-0.8, 2, true]);
  await ok('update_scene', { project_id: id, scene_id: 2, sound_preset: 'asli' });
  assert.equal(p().clips[1]!.audioFx.highCut, 0);
  await ok('fix_sound', { project_id: id, action: 'detach', scene_id: 2 });
  assert.equal(p().audio.find((a) => a.kind === 'clip')!.clipId, c.id);
  assert.match((await ok('get_project', { project_id: id })).text, /detached sound of/);
  await ok('fix_sound', { project_id: id, action: 'attach', scene_id: 2 });
  assert.deepEqual([p().audio.length, p().clips[1]!.volume], [0, 1]);
  assert.match((await call('fix_sound', { project_id: id, action: 'use_microphone', scene_id: 1 })).text, /needs media_id/);
});

test('rekaman: daftar, masuk ke proyek, dan naskah; agent tidak bisa mulai merekam', async () => {
  const l = await ok('recordings');
  assert.match(l.text, /rec_uji "Rekaman uji" .*ready.*screen med_vid.*marked at 3 s/);
  const r = await ok('recordings', { action: 'add', recording_id: 'rec_uji' });
  assert.match(r.text, /placed at 0 s[\s\S]*shadow 0\.7/);
  assert.match((await ok('recordings', { action: 'save_script', name: 'Pembuka', text: 'Halo semua' })).text, /Pembuka/);
  assert.match((await client.listTools()).tools.find((t) => t.name === 'recordings')!.description!, /cannot start a recording/);
});

test('contoh proyek: bagian kosong terlihat beserta petunjuknya, lalu diisi dengan update_scene', async () => {
  const made = await ok('create_project', { name: 'Desa', example: 'desa-wisata', preset: 'portrait-1080', fields: { nama: 'Desa Sukamaju' } }), id = made.data.project_id as string;
  assert.equal(project(id).canvas.height, 1920);
  assert.ok(made.data.scenes.every((s: { empty?: boolean; hint?: string }) => s.empty && s.hint));
  assert.match(made.text, /EMPTY PART, waiting for footage \(Pemandangan terbaik desa/); assert.match(made.text, /9 part\(s\) are still empty/); assert.match(made.text, /Desa Sukamaju/);
  const first = project(id).clips[0]!;
  const r = await ok('update_scene', { project_id: id, scene_id: 1, media_id: 'med_vid' });
  assert.match(r.text, /8 part\(s\) are still empty/); assert.equal(r.data.scenes[0].empty, undefined);
  assert.deepEqual([project(id).clips[0]!.mediaId, project(id).clips[0]!.in, project(id).clips[0]!.out - project(id).clips[0]!.in], ['med_vid', 1, first.out]);
  await ok('update_scene', { project_id: id, scene_id: 2, media_id: 'med_360', in: 3, out: 7 });
  assert.deepEqual([project(id).clips[1]!.in, project(id).clips[1]!.out], [3, 7]);
  assert.match((await call('update_scene', { project_id: id, scene_id: 2, media_id: 'med_vid', volume: 0 })).text, /volume/);
  assert.equal((await call('update_scene', { project_id: id, scene_id: 2, media_id: 'med_lagu' })).error, true);
  const o = await ok('get_overview');
  assert.ok(!o.data.media.some((m: { id: string }) => m.id === 'med_kosong')); assert.match(o.text, /kit_toko "Punya toko"/);
});

test('peta rute dari GPX: yang tidak tercatat dilewati dan dijelaskan', async () => {
  const { id, p } = await fresh([{ media_id: 'med_vid', in: 0, out: 10 }]);
  const r = await ok('add_image', { project_id: id, route: { path: 'C:/jejak/desa.gpx', show: ['map', 'kecepatan', 'jarak'], places: [{ name: 'Curug', km: 0.6 }] } });
  assert.match(r.text, /added map, jarak .*Left out, not recorded in this track: kecepatan.*no clock to match/);
  assert.deepEqual(p().overlays.map((o) => [o.type, 'route' in o && o.route?.id, o.start, o.duration]), [['shape', 'rute_uji', 0, 10], ['text', 'rute_uji', 0, 10]]);
  assert.match((await ok('get_project', { project_id: id })).text, /GPS ROUTES[\s\S]*rute_uji "Keliling desa" 1\.1 km, no time recorded, places: Curug \(0\.6 km\)/);
  await ok('add_image', { project_id: id, route: { route_id: 'rute_uji', by: 'even', show: ['map'] }, start: 2 }); assert.deepEqual([p().overlays.at(-1)!.start, p().overlays.at(-1)!.duration], [2, 8]);
  assert.match((await call('add_image', { project_id: id, route: { show: ['map'] } })).text, /one of path, route_id or media_id/);
});

test('kode QR: isi, ukuran aman, dan peringatannya', async () => {
  const { id, p } = await fresh([{ media_id: 'med_vid', in: 0, out: 10 }]);
  const r = await ok('add_image', { project_id: id, qr: { kind: 'wa', main: '0812 3456 7890', extra: 'Halo, saya mau pesan kamar untuk dua orang' }, scene_id: 1, width: 0.1, x: 0.8, y: 0.7 }), o = p().overlays[0]!;
  assert.ok(o.type === 'shape' && o.shape === 'qr' && o.code.startsWith('https://wa.me/6281234567890?text=Halo') && o.width === o.height && o.width > 0.2);
  assert.doesNotMatch(r.text, /Terlalu kecil/);
  await ok('update_item', { project_id: id, item_id: o.id, changes: { width: 0.1, height: 0.1 } });
  assert.match((await ok('get_project', { project_id: id })).text, /Terlalu kecil untuk dipindai/);
  assert.equal((await call('add_image', { project_id: id })).error, true);
});
