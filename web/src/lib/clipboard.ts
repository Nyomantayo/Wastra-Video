/** Papan klip editor. Disimpan di browser, jadi bisa ditempel di proyek lain dan di tab lain. */
import { player } from '../engine/player.ts';
import { getMedia } from '../state/app.ts';
import { commit, selectMany, useEditor } from '../state/editor.ts';
import { setUi, toast } from '../state/ui.ts';
import { isParcel, lookParts, pack, unpack, type Parcel } from './parcel.ts';

const KEY = 'editor360.clipboard';
/** Cadangan bila penyimpanan browser penuh atau dimatikan. */
let memory: Parcel | null = null;

export function clipboard(): Parcel | null {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (isParcel(v)) return v; } catch { /* rusak atau tidak boleh dibaca */ }
  return memory;
}
const counted = (p: Parcel) => { const n = p.clips.length + p.overlays.length + p.audio.length + p.captions.length + p.markers.length; return `${n} item`; };

export function copySelection(quiet = false): Parcel | null {
  const { project, picked } = useEditor.getState(), parcel = project && pack(project, picked, getMedia);
  if (!parcel) { if (!quiet) toast('Pilih klip, teks, gambar, atau suara dulu, lalu salin.', { key: 'clipboard' }); return null; }
  memory = parcel;
  try { localStorage.setItem(KEY, JSON.stringify(parcel)); } catch { try { localStorage.removeItem(KEY); } catch { /* penyimpanan dimatikan */ } }
  if (!quiet) toast(`${counted(parcel)} disalin`, { key: 'clipboard', ms: 2500 });
  return parcel;
}

/** Tempel isi parcel; index = nomor urut klip, bila tidak diisi klipnya masuk ke sambungan terdekat dari playhead. */
export function placeParcel(parcel: Parcel, to: { time: number; index?: number }): boolean {
  const { project } = useEditor.getState();
  if (!project) return false;
  const { ops, picked, missing, at } = unpack(project, parcel, to, getMedia), lost = missing.length ? `${missing.length > 1 ? `${missing.length} media` : `"${missing[0]}"`} tidak ada di daftar media, jadi tidak ikut ditempel. Tambahkan lagi filenya lewat panel Media, lalu tempel ulang.` : '';
  if (!ops.length) { toast(lost || 'Tidak ada yang bisa ditempel.', { tone: 'error', key: 'clipboard' }); return false; }
  if (!commit(ops)) return false;
  selectMany(picked, picked[0]);
  if (parcel.clips.length && !player.playing) player.seek(at + 0.001);
  if (lost) toast(lost, { tone: 'error', key: 'clipboard', ms: 9000 });
  return true;
}
export function paste() {
  const parcel = clipboard();
  if (!parcel) { toast('Papan klip kosong. Pilih sesuatu di timeline lalu salin dulu.', { key: 'clipboard' }); return; }
  placeParcel(parcel, { time: player.time });
}
/** Buka pilihan bagian tampilan mana yang ditempel ke item terpilih. */
export function openPasteLook() {
  const parcel = clipboard(), { project, picked } = useEditor.getState();
  if (!parcel || !project) { toast('Salin dulu klip atau teks yang tampilannya mau ditiru.', { key: 'clipboard' }); return; }
  if (!picked.length) { toast('Pilih dulu klip atau teks yang mau diubah tampilannya.', { key: 'clipboard' }); return; }
  if (!lookParts(project, parcel, picked).length) { toast('Yang disalin dan yang dipilih berbeda jenis, jadi tidak ada tampilan yang bisa ditiru.', { key: 'clipboard' }); return; }
  setUi({ dialog: 'pastelook' });
}
