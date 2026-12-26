/** Contoh proyek buatan pemakai dan gambar pengganti untuk bagian yang masih kosong. */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { contohOps, findContoh, type OwnBrief, type OwnContoh } from '../../shared/contoh.ts';
import { newId } from '../../shared/ops.ts';
import { CANVAS_PRESETS, mediaOf, type CanvasPreset, type Media, type Project } from '../../shared/project.ts';
import { emptied, isEmptySlot, SLOT_MEDIA } from '../../shared/slot.ts';
import { clipDuration, projectDuration } from '../../shared/timeline.ts';
import { UserError } from './errors.ts';
import { DIR } from './paths.ts';
import { addProject, adoptProject, editProject, findMedia, getProject, readProject, saveMedia, type ProjectView } from './store.ts';
import { mediaDir, mediaFile } from './mediadata.ts';

/** Garis miring samar tanpa tulisan: petunjuknya ditulis antarmuka di atasnya, jadi bahasanya bisa diganti dan tidak pernah ikut terekspor. */
function slotPicture(w: number, h: number): Buffer {
  const c = createCanvas(w, h), x = c.getContext('2d'), step = Math.round(w / 20);
  x.fillStyle = '#1f2829'; x.fillRect(0, 0, w, h);
  x.fillStyle = '#243031';
  for (let i = -Math.ceil(h / step); i * step < w; i += 2) { x.beginPath(); x.moveTo(i * step, h); x.lineTo(i * step + h, 0); x.lineTo((i + 1) * step + h, 0); x.lineTo((i + 1) * step, h); x.closePath(); x.fill(); }
  return c.toBuffer('image/png');
}
/** Gambar pengganti dicatat sebagai media biasa supaya timeline, preview, dan mesin render tidak perlu pengecualian apa pun. */
export function ensureSlotMedia(): Media {
  const old = findMedia(SLOT_MEDIA), path = mediaFile(SLOT_MEDIA, 'kosong.png');
  if (old?.status === 'ready' && existsSync(old.path) && existsSync(mediaFile(SLOT_MEDIA, 'proxy.png'))) return old;
  mkdirSync(mediaDir(SLOT_MEDIA), { recursive: true });
  const picture = slotPicture(1920, 1080);
  writeFileSync(path, picture);
  writeFileSync(mediaFile(SLOT_MEDIA, 'proxy.png'), picture);
  const c = createCanvas(192, 108);
  c.getContext('2d').fillStyle = '#243031'; c.getContext('2d').fillRect(0, 0, 192, 108);
  writeFileSync(mediaFile(SLOT_MEDIA, 'thumbs.jpg'), c.toBuffer('image/jpeg'));
  writeFileSync(mediaFile(SLOT_MEDIA, 'thumbs.json'), JSON.stringify({ count: 1, cols: 1, tileW: 192, tileH: 108, interval: 1 }));
  writeFileSync(mediaFile(SLOT_MEDIA, 'tech.json'), JSON.stringify({ fullRange: false, colorFix: '', depth: 8, density: 1920 / (2 * Math.PI) }));
  return saveMedia({
    id: SLOT_MEDIA, name: 'Bagian kosong', kind: 'image', is360: false, path, size: picture.length, duration: 0, width: 1920, height: 1080, fps: 0, frames: 0, hasAudio: false, hasMotion: false,
    camera: '', createdAt: old?.createdAt ?? new Date(0).toISOString(), status: 'ready', progress: 1, hidden: true,
  });
}

/** Isian dan bentuk video saat sebuah contoh dipakai. */
export interface StartOptions { name?: string; goal?: string; values?: Record<string, string> }
export function startFrom(id: string, o: StartOptions = {}): ProjectView {
  const t = findContoh(id), own = t ? null : readOwn(id);
  if (!t && !own) throw new UserError(`Contoh "${id}" tidak ditemukan`, 404);
  const goal = o.goal || (t ? t.goal : undefined);
  if (goal && goal !== '360' && !(goal in CANVAS_PRESETS)) throw new UserError(`goal tidak dikenal. Pilihan: 360, ${Object.keys(CANVAS_PRESETS).join(', ')}`);
  ensureSlotMedia();
  if (own) return adoptProject({ ...own.project, name: (o.name || own.name).slice(0, 200) });
  const values = Object.fromEntries(Object.entries(o.values ?? {}).map(([k, v]) => [k, String(v).slice(0, 120)]));
  const preset = goal === '360' ? 'landscape-1080' : (goal as CanvasPreset), { project } = addProject((o.name || values[t!.fields[0]!.id]?.trim() || t!.name).slice(0, 200), preset);
  return editProject(project.id, [{ op: 'project.update', output: goal === '360' ? '360' : 'flat' }, ...contohOps(t!, project.canvas, values)], 'contoh');
}

// ---------- buatan pemakai ----------
const file = (id: string) => { if (!/^[\w-]{1,64}$/.test(id)) throw new UserError('Id contoh tidak valid'); return join(DIR.kits, `${id}.json`); };
function readOwn(id: string): OwnContoh | null {
  if (!existsSync(file(id))) return null;
  const raw = JSON.parse(readFileSync(file(id), 'utf8')) as OwnContoh;
  return { ...raw, project: readProject(raw.project).project };
}
/** Berkas yang rusak dilewati, supaya satu berkas tidak menghilangkan seluruh daftar. */
export function listOwn(): OwnBrief[] {
  if (!existsSync(DIR.kits)) return [];
  return readdirSync(DIR.kits).filter((f) => f.endsWith('.json')).flatMap((f): OwnBrief[] => {
    try {
      const { id, name, createdAt, project: p } = readOwn(f.slice(0, -5))!;
      return [{ id, name, createdAt, sections: p.clips.map((c) => ({ name: c.name, seconds: clipDuration(c) })), duration: projectDuration(p), width: p.canvas.width, height: p.canvas.height, output: p.output }];
    } catch (e) { console.warn(`Contoh ${f} dilewati: ${e instanceof Error ? e.message.slice(0, 200) : e}`); return []; }
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
/** Rekaman dikosongkan; judul, logo, musik, transisi, dan warnanya tetap. Suara yang direkam untuk video itu tidak ikut. */
export function asContoh(p: Project, name: string, media: (id: string) => Media | undefined = findMedia): OwnContoh {
  const clips = p.clips.map((c, i) => { const m = media(c.mediaId), e = isEmptySlot(c) ? { ...c, slot: c.slot ?? { hint: '', seconds: Math.min(600, Math.max(0.5, clipDuration(c))) } } : emptied(c, c.slot?.hint || c.note.slice(0, 300) || (m ? `Seperti “${m.name.replace(/\.[^.]+$/, '').slice(0, 80)}”` : '')); return { ...e, name: c.name || `Bagian ${i + 1}` }; });
  const overlays = p.overlays.filter((o) => o.type !== 'video' && (!mediaOf(o) || media(mediaOf(o)!))).map((o) => ({ ...o, anchor: null }));
  return {
    id: newId('kit'), name, createdAt: new Date().toISOString(),
    project: { ...p, name, clips, overlays, audio: p.audio.filter((a) => a.kind === 'music' && media(a.mediaId)), captions: { ...p.captions, items: [] }, markers: p.markers.filter((m) => m.kind === 'chapter'), range: null, tracks: {} },
  };
}
export function saveOwn(projectId: string, name: string): OwnBrief {
  const { project } = getProject(projectId);
  if (!name.trim()) throw new UserError('Beri nama contohnya dulu');
  if (!project.clips.length) throw new UserError('Proyek ini masih kosong. Tambahkan klip dulu, lalu simpan sebagai contoh.');
  const own = asContoh(structuredClone(project), name.trim().slice(0, 100)), to = file(own.id);
  writeFileSync(`${to}.tmp`, JSON.stringify(own, null, 1));
  renameSync(`${to}.tmp`, to);
  return listOwn().find((x) => x.id === own.id)!;
}
/** Dipindah ke tempat sampah workspace, tidak dihapus dari disk. */
export function removeOwn(id: string): void {
  if (!existsSync(file(id))) throw new UserError('Contoh itu sudah tidak ada', 404);
  renameSync(file(id), join(DIR.trash, `contoh-${id}-${Date.now()}.json`));
}
