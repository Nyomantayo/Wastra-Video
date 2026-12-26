/** Tiruan kecil REST editor (docs/API.md) di memori, supaya tes MCP tidak butuh server asli, GPU, atau TTS. */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createCanvas } from '@napi-rs/canvas';
import { applyOps, createProject, newId, type OpInput } from '../shared/ops.ts';
import { blendLook } from '../shared/color.ts';
import { contohOps, findContoh } from '../shared/contoh.ts';
import { SLOT_MEDIA } from '../shared/slot.ts';
import { CANVAS_PRESETS, ColorPlus, Grade, type CanvasPreset, type Job, type Media, type Project } from '../shared/project.ts';
import type { MediaSpeech, SpokenWord } from '../shared/speech.ts';
import { projectDuration } from '../shared/timeline.ts';
import { parseSrt } from '../server/lib/captions.ts';
import { handleMcpRequest } from '../server/mcp.ts';

const media = (m: Partial<Media> & Pick<Media, 'id' | 'kind'>): Media => ({
  name: `${m.id}.file`, is360: m.kind === 'insv', path: `C:\\video\\${m.id}`, size: 1e6, duration: 25, width: 1920, height: 1080, fps: 30, frames: 750, hasAudio: true, hasMotion: m.kind === 'insv', camera: '', createdAt: '2026-01-01', status: 'ready', progress: 1, ...m,
});

export class FakeEditor {
  media = new Map<string, Media>([
    media({ id: 'med_360', kind: 'insv', camera: 'Insta360 X5', width: 3840, height: 3840 }), media({ id: 'med_vid', kind: 'video', duration: 12 }), media({ id: 'med_foto', kind: 'image', duration: 0, hasAudio: false }), media({ id: 'med_lagu', kind: 'audio', duration: 8 }),
  ].map((m) => [m.id, m]));
  projects = new Map<string, { project: Project; undo: Project[]; redo: Project[] }>();
  jobs: Job[] = [];
  queue: { paused: boolean; order: string[] } = { paused: false, order: [] };
  versions: Record<string, unknown>[] = [];
  ttsReady = true;
  /** orang yang "terlihat" berjalan dari yaw 160 melewati belakang ke -170 */
  lost: [number, number] | null = null;
  /** ucapan di med_vid; `heard` = sudah pernah didengarkan */
  heard = false;
  speech: MediaSpeech = { exact: true, sounds: [], words: [['Halo', 1, 1.4], ['semua,', 1.4, 2], ['eee,', 2.2, 2.6], ['kita', 2.8, 3.2], ['jalan', 3.2, 3.7], ['ke', 6, 6.2], ['anu', 6.3, 6.6], ['lama.', 6.8, 7.4]].map(([text, start, end]) => ({ text, start, end }) as SpokenWord) };
  /** analisis tidak pernah selesai */
  slow = false;
  /** semua permintaan "METHOD path?query" dan body-nya */
  log: { url: string; body: any }[] = [];
  origins: unknown[] = [];
  server!: Server;
  url = '';

  async start() {
    this.server = createServer(async (req, res) => {
      if (req.url === '/mcp') return handleMcpRequest(req, res, this.url);
      try {
        const out = await this.route(req);
        if (Buffer.isBuffer(out)) res.writeHead(200, { 'content-type': 'image/jpeg' }).end(out);
        else res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
      } catch (e) { res.writeHead((e as { status?: number }).status ?? 400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: (e as Error).message })); }
    });
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }
  stop() { this.server.closeAllConnections(); this.server.close(); }

  private view(id: string) {
    const e = this.projects.get(id);
    if (!e) throw Object.assign(new Error(`Proyek "${id}" tidak ditemukan`), { status: 404 });
    return { e, out: () => ({ project: e.project, canUndo: e.undo.length > 0, canRedo: e.redo.length > 0 }) };
  }
  private image(q: URLSearchParams) {
    const w = Number(q.get('w') ?? 960), c = createCanvas(w, Number(q.get('h') ?? w / 2)), x = c.getContext('2d');
    x.fillStyle = '#446'; x.fillRect(0, 0, w, c.height);
    return c.toBuffer('image/jpeg', 60);
  }
  private async route(req: IncomingMessage): Promise<unknown> {
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {}, url = new URL(req.url!, this.url), p = url.pathname.split('/').slice(2), key = `${req.method} ${p[0]}${p.length > 1 ? '/' : ''}${p.slice(2).join('/')}`;
    this.log.push({ url: `${req.method} ${req.url}`, body });
    if ('origin' in body) this.origins.push(body.origin);
    const job = (type: Job['type'], title: string): Job => { const j: Job = { id: newId('job'), type, title, status: 'running', progress: 0.3, message: 'Merender', createdAt: '' }; this.jobs.unshift(j); return j; };
    const edit = (ops: OpInput[]) => { const { e, out } = this.view(p[1]!), next = applyOps(e.project, ops, (id) => this.media.get(id)); e.undo.push(e.project); e.redo = []; e.project = { ...next, rev: e.project.rev + 1 }; return out(); };
    const analyzed = (result: unknown): Job => Object.assign(job('analyze', 'Analisis'), { result });
    switch (key) {
      case 'GET health': return { ok: true, gpu: { opencl: true, name: 'Fake' }, disk: { freeBytes: 5e10 } };
      case 'GET templates': return { mine: [] };
      case 'GET examples': return { builtin: [], mine: [{ id: 'kit_toko', name: 'Punya toko', createdAt: '', sections: [{ name: 'a', seconds: 4 }], duration: 4, width: 1080, height: 1920, output: 'flat' }] };
      case 'GET library': return [{ path: 'C:\\video\\baru.insv', name: 'baru.insv', size: 1e8, kind: 'insv', mediaId: null }];
      case 'GET media': return [...this.media.values()];
      case 'POST media/': { const m = media({ id: 'med_baru', kind: 'insv', name: 'baru.insv', path: body.path, status: 'processing', progress: 0.5 }); this.media.set(m.id, m); setTimeout(() => Object.assign(m, { status: 'ready', progress: 1 }), 300); return m; }
      case 'GET media/frame': return this.image(url.searchParams);
      // Lagu dibuat sepanjang rekaman satu jam lebih: jumlah sebanyak ini dulu menggagalkan look_at_media
      case 'GET media/peaks': return { rate: 20, peaks: Array.from({ length: p[1] === 'med_lagu' ? 250_000 : 500 }, (_, i) => Math.abs(Math.sin(i / 9))) };
      case 'GET rekam': return { recordings: [{ id: 'rec_uji', name: 'Rekaman uji', createdAt: '2026-01-01', status: 'siap', seconds: 12, bytes: 1, progress: 1, parts: [], marks: [{ t: 3 }], projectId: null, segments: [], media: { layar: 'med_vid' }, clicks: [], look: { frame: true, camera: 'bulat', zoom: false } }], freeBytes: 5e10, reserve: 5e9 };
      case 'POST rekam/pasang': { const id = body.projectId ?? (createProject('x').id); if (!this.projects.has(id)) { const project = createProject('Rekaman uji'); this.projects.set(id, { project: { ...project, id }, undo: [], redo: [] }); } const { e } = this.view(id); e.project = applyOps(e.project, [{ op: 'clip.add', clip: { id: 'clip_rek', mediaId: 'med_vid', in: 0, out: 12, scale: 0.9, shadow: 0.7 } }], (m) => this.media.get(m)); return { projectId: id, clipId: 'clip_rek', start: 0 }; }
      case 'POST naskah': return { id: 'naskah_1', name: body.name };
      case 'GET projects': return [...this.projects.values()].map(({ project: x }) => ({ id: x.id, name: x.name, updatedAt: x.updatedAt, duration: projectDuration(x), clips: x.clips.length, width: x.canvas.width, height: x.canvas.height }));
      case 'POST projects': { const size = CANVAS_PRESETS[(body.preset ?? 'landscape-1080') as CanvasPreset], project = createProject(body.name, { width: size.width, height: size.height }); this.projects.set(project.id, { project, undo: [], redo: [] }); return this.view(project.id).out(); }
      case 'POST projects/duplicate': { const project = { ...structuredClone(this.view(p[1]!).e.project), id: newId('prj') }; this.projects.set(project.id, { project, undo: [], redo: [] }); return this.view(project.id).out(); }
      case 'GET projects/': return this.view(p[1]!).out();
      case 'POST examples/start': {
        const t = findContoh(p[1]!)!, size = CANVAS_PRESETS[(body.goal ?? t.goal) as CanvasPreset], canvas = { width: size.width, height: size.height };
        this.media.set(SLOT_MEDIA, { ...media({ id: SLOT_MEDIA, kind: 'image', name: 'Bagian kosong', duration: 0 }), is360: false, hidden: true });
        const project = applyOps(createProject(body.name, canvas), contohOps(t, canvas, body.values), (id) => this.media.get(id));
        this.projects.set(project.id, { project, undo: [], redo: [] });
        return this.view(project.id).out();
      }
      case 'POST projects/route': edit([{ op: 'route.add', route: { id: 'rute_uji', name: 'Keliling desa', start: null, points: [[0, -7.2, 109.9, null, 0, 0, 0], [0, -7.2, 109.91, null, 0, 1.1, 0]], places: [{ name: 'Balai desa', km: 0 }] } }]); return { id: 'rute_uji' };
      case 'GET projects/frame': return this.image(url.searchParams);
      case 'POST projects/ops': return edit(body.ops as OpInput[]);
      case 'POST projects/captions/auto': edit([{ op: 'captions.set', items: [{ start: 0.5, end: 1.5, text: 'Halo semua' }, { start: 1.6, end: 2.4, text: 'ini rumahku' }] }]); return analyzed({ count: 2, language: 'id' });
      case 'GET projects/speech': return { language: 'id', media: { med_vid: this.speech }, missing: this.heard ? 0 : 30, exact: true };
      case 'POST projects/speech': this.heard = true; return analyzed({ language: 'id', words: this.speech.words.length, missing: 0 });
      case 'POST projects/captions/import': return edit([{ op: 'captions.set', items: parseSrt(body.srt) }]);
      case 'POST projects/captions/translate': { const { items } = this.view(p[1]!).e.project.captions; edit([{ op: 'captions.set', items: items.map((c) => ({ ...c, translation: `EN ${c.text}` })) }, { op: 'captions.update', patch: { second: 'en' } }]); return analyzed({ count: items.length, language: 'en' }); }
      case 'POST projects/thumbnail': return { file: 'a_sampul.jpg', path: 'C:\\hasil\\a_sampul.jpg', url: '/api/media/med_vid/frame', size: 1e5, createdAt: '' };
      case 'GET thumb/': return this.image(url.searchParams);
      case 'POST projects/streetview/photo': return { file: 'sv.jpg', path: 'C:\\hasil\\sv.jpg', url: '/x', size: 7e6, checks: [{ ok: true, text: 'Ukuran' }, { ok: body.heading !== undefined, text: 'Arah' }] };
      case 'POST projects/streetview/video': return analyzed({ checks: [{ ok: false, text: 'Panjangnya 25 detik' }], fps: 5 });
      case 'GET projects/thumbnail/picks': return { picks: [{ t: 1.5, score: 0.8, file: 'sampul-a.jpg' }, { t: 4, score: 0.7, file: 'sampul-b.jpg' }] };
      case 'POST projects/youtube': return { title: body.title ?? 'Judul', description: 'Isi', tags: ['a', 'b'], chapters: [], checks: [{ ok: false, text: 'Cek musik' }], srt: { file: 'a.id.srt', url: '/x', language: 'id' }, srt2: { file: 'a.en.srt', url: '/y', language: 'en' } };
      case 'POST projects/auto-edit': edit([{ op: 'clip.add', clip: { id: 'clip_auto', mediaId: body.mediaIds[0], in: 0, out: body.duration } as never }]); return analyzed({ summary: 'Satu scene', scenes: [{ clipId: 'clip_auto', reason: 'paling jelas' }] });
      case 'POST media/track': return analyzed({ keys: Array.from({ length: 51 }, (_, i) => ({ t: body.from + ((body.to - body.from) * i) / 50, yaw: ((160 + i * 0.6 + 180) % 360) - 180, pitch: -5, size: 8, score: 0.9 })), lost: this.lost });
      case 'POST media/detect': return { items: [{ kind: 'face', yaw: 30, pitch: -4, size: 6, score: 0.93 }, { kind: 'person', yaw: 31, pitch: -20, size: 18, score: 0.8 }] };
      case 'POST media/auto-censor': return analyzed({ censors: Array.from({ length: 2 }, (_, i) => ({ id: newId('sen'), name: `Wajah ${i + 1}`, shape: 'circle', size: 9, from: null, to: null, keys: [{ t: 0, yaw: i * 40, pitch: 0 }] })), found: 3 });
      case 'POST media/matte': return analyzed({ matte: { file: 'orang1x0x300', model: body.model, from: Math.max(0, body.start - 1), to: body.end + 1 } });
      case 'POST media/auto-grade': return { grade: { exposure: 1.4, contrast: 1, saturation: 1, temperature: 0, tint: 0, highlights: 0, shadows: 0.3, fade: 0, vignette: 0, sharpness: 0 } };
      case 'POST projects/match-color': return { clips: body.clipIds.map((id: string) => ({ id, ...blendLook(Grade.parse({ saturation: 0.8 }), ColorPlus.parse({ wheels: { mids: { hue: 200, amount: 0.2 } } }), body.strength) })) };
      case 'PATCH media/': return Object.assign(this.media.get(p[1]!)!, 'log' in body ? { log: body.log ?? undefined } : { name: body.name });
      case 'POST media/beats': return { bpm: 120, beats: Array.from({ length: 16 }, (_, i) => i / 2), strong: [0, 2, 4, 6] };
      case 'POST media/photo': return { file: 'foto.jpg', path: 'C:\\hasil\\foto.jpg', url: '/x', size: 2e6, createdAt: '' };
      case 'POST media/freeze': { const from = this.media.get(p[1]!)!, m = media({ id: 'med_beku', kind: 'image', is360: from.is360, duration: 0, hasAudio: false }); this.media.set(m.id, m); return m; }
      case 'GET luts': return { luts: ['I-Log'] };
      case 'GET sfx': return [{ id: 'whoosh', name: 'Whoosh', category: 'transisi', duration: 0.6 }];
      case 'POST sfx/use': { const m = media({ id: `med_${p[1]}`, kind: 'audio', name: 'Whoosh', duration: 0.6 }); this.media.set(m.id, m); return m; }
      case 'POST projects/undo': case 'POST projects/redo': { const { e, out } = this.view(p[1]!), dir = p[2] as 'undo' | 'redo', to = e[dir].pop(); if (!to) throw Object.assign(new Error(`Tidak ada yang bisa di-${dir}`), { status: 409 }); e[dir === 'undo' ? 'redo' : 'undo'].push(e.project); e.project = to; return out(); }
      case 'POST media/derive': { const from = this.media.get(p[1]!)!, m = media({ id: `med_${body.kind}`, kind: 'video', is360: from.is360, duration: (body.end - body.start) * (body.factor ?? 1), derived: { from: from.id, kind: body.kind, start: body.start, end: body.end, factor: body.factor ?? 1 } }); this.media.set(m.id, m); return analyzed({ mediaId: m.id }); }
      case 'POST projects/export': return job('export', 'Ekspor');
      case 'GET queue': return this.queue;
      case 'POST queue': return Object.assign(this.queue, body);
      case 'POST projects/versions': this.versions.unshift({ id: `v${this.versions.length + 1}`, at: '2026-01-02T03:04:05Z', kind: 'named', name: body.name, rev: 1, duration: 3, clips: 1, size: 100, shots: [] }); return this.versions;
      case 'GET projects/versions': return this.versions;
      case 'POST projects/versions/v1/restore': { if (body.as !== 'copy') return this.view(p[1]!).out(); const project = { ...structuredClone(this.view(p[1]!).e.project), id: newId('prj') }; this.projects.set(project.id, { project, undo: [], redo: [] }); return this.view(project.id).out(); }
      case 'POST convert': return job('convert', body.format);
      case 'GET jobs': for (const j of this.jobs) if (j.status === 'running') { j.progress += j.type === 'analyze' ? (this.slow ? 0 : 1) : 0.35; if (j.progress >= 1) Object.assign(j, { status: 'done', progress: 1, output: j.type === 'analyze' ? undefined : { file: 'a.mp4', path: 'C:\\hasil\\a.mp4', url: '/api/exports/a.mp4', size: 5e6 } }); } return this.jobs;
      case 'POST jobs/cancel': { const j = this.jobs.find((x) => x.id === p[1])!; j.status = 'cancelled'; return j; }
      case 'GET exports': return [{ file: 'a.mp4', path: 'C:\\hasil\\a.mp4', url: '/api/exports/a.mp4', size: 5e6, createdAt: '2026-01-02' }];
      case 'GET tts/': return this.ttsReady ? { ready: true, hint: '', voices: [{ id: 'id_ID-x', label: 'Indonesia', lang: 'id-ID' }, { id: 'en_US-x', label: 'English', lang: 'en-US' }] } : { ready: false, hint: 'Jalankan node scripts/setup-tts.ts.', voices: [] };
      case 'POST tts': { const m = media({ id: newId('med'), kind: 'audio', name: `VO: ${body.text}`, transcript: body.text, duration: body.text.length / 14 / (body.speed ?? 1) }); this.media.set(m.id, m); return m; }
    }
    throw Object.assign(new Error(`Alamat ${req.method} ${url.pathname} tidak ada`), { status: 404 });
  }
}
