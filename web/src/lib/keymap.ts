/** Daftar perintah editor dan tombolnya. Dua gaya: "Wastra" (bawaan) dan "Premiere/CapCut" untuk yang sudah terbiasa. */
import { useUi, type KeyStyle } from '../state/ui.ts';

export const COMMANDS = [
  { group: 'Putar', items: [
    ['play', 'Putar atau jeda'], ['back', 'Putar mundur (tekan lagi: 2x, 4x)'], ['stop', 'Berhenti'], ['forward', 'Putar maju (tekan lagi: 2x, 4x)'],
    ['frameBack', 'Mundur 1 frame'], ['frameNext', 'Maju 1 frame'], ['secondBack', 'Mundur 1 detik'], ['secondNext', 'Maju 1 detik'],
    ['prevEdit', 'Ke sambungan sebelumnya'], ['nextEdit', 'Ke sambungan berikutnya'], ['home', 'Ke awal video'], ['end', 'Ke akhir video'],
  ] },
  { group: 'Memotong', items: [
    ['split', 'Potong di playhead'], ['splitAll', 'Potong semua trek di playhead'], ['trimStart', 'Buang bagian sebelum playhead'], ['trimEnd', 'Buang bagian setelah playhead'],
    ['remove', 'Hapus yang dipilih'], ['removeKeep', 'Hapus klip, teks dan suaranya tetap'], ['ripple', 'Nyala/matikan ikut bergeser'], ['snap', 'Nyala/matikan magnet'],
  ] },
  { group: 'Memilih dan menyalin', items: [
    ['selectAll', 'Pilih semua'], ['copy', 'Salin'], ['cut', 'Pindahkan ke papan klip'], ['paste', 'Tempel di playhead'], ['pasteLook', 'Tempel tampilan'], ['duplicate', 'Duplikat'], ['deselect', 'Lepas pilihan'], ['menu', 'Buka menu untuk yang dipilih'],
  ] },
  { group: 'Menandai', items: [
    ['markIn', 'Tandai titik masuk'], ['markOut', 'Tandai titik keluar'], ['markClip', 'Tandai seluruh klip'], ['clearRange', 'Hapus titik masuk dan keluar'], ['marker', 'Beri penanda'],
    ['key', 'Pasang atau hapus keyframe'], ['prevKey', 'Ke keyframe sebelumnya'], ['nextKey', 'Ke keyframe berikutnya'],
  ] },
  { group: 'Lainnya', items: [
    ['group', 'Satukan jadi grup'], ['ungroup', 'Lepas grup'], ['layerUp', 'Naikkan lapisan'], ['layerDown', 'Turunkan lapisan'], ['zoomIn', 'Perbesar timeline'], ['zoomOut', 'Perkecil timeline'], ['fit', 'Tampilkan seluruh video'], ['compare', 'Tahan: lihat warna aslinya'], ['undo', 'Urungkan'], ['redo', 'Ulangi'], ['help', 'Buka daftar ini'],
  ] },
] as const;
export type CommandId = (typeof COMMANDS)[number]['items'][number][0];

const WASTRA: Record<CommandId, string[]> = {
  play: [' '], back: ['j'], stop: ['k'], forward: ['l'], frameBack: ['arrowleft'], frameNext: ['arrowright'], secondBack: ['shift+arrowleft'], secondNext: ['shift+arrowright'], prevEdit: ['arrowup'], nextEdit: ['arrowdown'], home: ['home'], end: ['end'],
  split: ['s'], splitAll: ['ctrl+shift+k'], trimStart: ['q'], trimEnd: ['w'], remove: ['delete', 'backspace'], removeKeep: ['shift+delete'], ripple: ['r'], snap: ['n'],
  selectAll: ['ctrl+a'], copy: ['ctrl+c'], cut: ['ctrl+x'], paste: ['ctrl+v'], pasteLook: ['ctrl+alt+v'], duplicate: ['ctrl+d'], deselect: ['escape'], menu: ['shift+f10', 'contextmenu'],
  markIn: ['i'], markOut: ['o'], markClip: ['shift+x'], clearRange: ['x'], marker: ['m'], key: ['p'], prevKey: ['['], nextKey: [']'],
  group: ['ctrl+g'], ungroup: ['ctrl+shift+g'], layerUp: ['alt+arrowup'], layerDown: ['alt+arrowdown'], zoomIn: ['=', '+'], zoomOut: ['-'], fit: ['shift+z'], compare: ['b'], undo: ['ctrl+z'], redo: ['ctrl+shift+z', 'ctrl+y'], help: ['?'],
};
const PREMIERE: Partial<Record<CommandId, string[]>> = {
  split: ['ctrl+k', 'ctrl+b'], snap: ['s', 'n'], markClip: ['x'], clearRange: ['ctrl+shift+x'], fit: ['\\', 'shift+z'], prevKey: ['shift+[', '['], nextKey: ['shift+]', ']'],
};
export const KEY_STYLES: { value: KeyStyle; label: string }[] = [{ value: 'wastra', label: 'Wastra' }, { value: 'premiere', label: 'Premiere / CapCut' }];
export const keymap = (style: KeyStyle): Record<CommandId, string[]> => (style === 'premiere' ? { ...WASTRA, ...PREMIERE } : WASTRA);

const NAMES: Record<string, string> = { ' ': 'Spasi', arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓', escape: 'Esc', delete: 'Delete', home: 'Home', end: 'End', contextmenu: 'Menu', ctrl: 'Ctrl', shift: 'Shift', alt: 'Alt', '=': '+', f10: 'F10' };
const show = (combo: string) => combo.split('+').filter(Boolean).map((k) => NAMES[k] ?? k.toUpperCase()).join(' ');
/** Tulisan tombol sebuah perintah, mis. "Ctrl Shift K"; dipisah spasi supaya tiap tombol bisa diberi kotak sendiri. */
export const keyText = (id: CommandId, style: KeyStyle = useUi.getState().keys) => show(keymap(style)[id][0]!);
/** Untuk komponen: ikut berganti saat gaya pintasan diganti. */
export function useKeyText() { const style = useUi((s) => s.keys); return (id: CommandId) => keyText(id, style); }

/** Tombol yang ditekan, dengan bentuk yang sama seperti di daftar. */
export function comboOf(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): string {
  let key = e.key.toLowerCase();
  // Alt dan AltGr mengubah huruf di beberapa papan ketik; letak tombolnya tetap.
  if ((e.altKey || !/^[\x20-\x7e]$/.test(key)) && /^Key[A-Z]$/.test(e.code)) key = e.code.slice(3).toLowerCase();
  if (e.shiftKey && (e.code === 'BracketLeft' || e.code === 'BracketRight')) key = e.code === 'BracketLeft' ? '[' : ']';
  const letter = /^[a-z[\]]$/.test(key) || key.length > 1;
  return `${e.ctrlKey || e.metaKey ? 'ctrl+' : ''}${e.altKey ? 'alt+' : ''}${e.shiftKey && letter ? 'shift+' : ''}${key}`;
}
export function commandFor(combo: string, style: KeyStyle): CommandId | null {
  // Urutan pengubah di daftar bebas, mis. ctrl+shift+k.
  const norm = (c: string) => { const parts = c.split('+'); const key = c.endsWith('++') || c === '+' ? '+' : parts.pop()!; return [parts.includes('ctrl') && 'ctrl', parts.includes('alt') && 'alt', parts.includes('shift') && 'shift', key].filter(Boolean).join('+'); };
  const want = norm(combo), map = keymap(style);
  for (const id of Object.keys(map) as CommandId[]) if (map[id].some((c) => norm(c) === want)) return id;
  return null;
}
