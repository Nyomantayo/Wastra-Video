import { Combine, Plus, Scissors, Trash2 } from 'lucide-react';
import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { CaptionItem, Captions } from '../../../../shared/project.ts';
import { captionWords } from '../../../../shared/layers.ts';
import { newId } from '../../../../shared/ops.ts';
import { LANG_NAME } from '../../../../shared/language.ts';
import { player, usePlayback } from '../../engine/player.ts';
import { clock } from '../../lib/format.ts';
import { commit, useEditor } from '../../state/editor.ts';
import { toast } from '../../state/ui.ts';
import { Button, cx, IconButton } from '../../ui/kit.tsx';
import { jumpTo } from './actions.ts';
import { gapAt, mergeOps, MIN_CAPTION, parseTime, splitOps, splitWord } from './edit.ts';

/** Teks yang harus difokuskan setelah daftar digambar ulang, beserta letak kursornya. */
let wanted: { id: string; caret: number | 'end' | 'all' } | null = null;
const focusRow = (id: string, caret: number | 'end' | 'all' = 'end') => {
  wanted = { id, caret };
  requestAnimationFrame(() => document.getElementById(`cap-${id}`)?.focus());
};
const items = () => useEditor.getState().project?.captions.items ?? [];

export function CaptionList() {
  const list = useEditor((s) => s.project!.captions.items), second = useEditor((s) => s.project!.captions.second), playing = usePlayback((s) => s.playing), time = usePlayback((s) => s.time);
  const now = list.findLast((c) => time >= c.start && time < c.end)?.id ?? null, box = useRef<HTMLOListElement>(null);
  const [open, setOpen] = useState<string | null>(null);
  // Daftar ikut bergulir selama video diputar.
  useEffect(() => { if (playing && now) document.getElementById(`row-${now}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [now, playing]);
  const add = () => {
    const t = player.time, gap = gapAt(list, t, player.duration);
    player.pause();
    if (!gap) {
      const here = list.findLast((c) => t >= c.start - 0.001 && t < c.end);
      toast(here ? 'Sudah ada teks di posisi ini. Geser playhead ke bagian yang kosong.' : 'Celah di sini terlalu sempit untuk teks baru.');
      if (here) focusRow(here.id);
      return;
    }
    const id = newId('cap');
    if (commit([{ op: 'caption.add', item: { id, ...gap, text: 'Teks baru' } }])) { setOpen(id); focusRow(id, 'all'); }
  };
  return (
    <>
      <Button block icon={Plus} onClick={add}>Tambah teks di playhead</Button>
      <ol className="caption-list" ref={box}>
        {list.map((c, i) => <Row key={c.id} c={c} now={c.id === now} open={c.id === open} last={i === list.length - 1} second={second} onOpen={setOpen} />)}
      </ol>
      {list.length > 1 && <p className="hint">Enter memisah teks di kursor. Backspace di awal teks menggabungkannya dengan teks sebelumnya.</p>}
    </>
  );
}

const Row = memo(function Row({ c, now, open, last, second, onOpen }: { c: CaptionItem; now: boolean; open: boolean; last: boolean; second: Captions['second']; onOpen: (id: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null), [text, setText] = useState<string | null>(null), timer = useRef(0), pending = useRef<string | null>(null);
  const save = () => {
    clearTimeout(timer.current);
    const v = pending.current?.trim();
    pending.current = null;
    if (v && v !== items().find((x) => x.id === c.id)?.text) commit([{ op: 'caption.update', id: c.id, patch: { text: v } }]);
  };
  useEffect(() => save, []);
  /** Isi terbaru setelah ketikan yang belum tersimpan dikirim. */
  const fresh = () => { save(); return items().find((x) => x.id === c.id); };
  const split = (caret?: number) => {
    const cur = fresh(), cut = cur && splitOps(cur, splitWord(cur, { caret, time: player.time }));
    if (!cut) { toast('Teks ini hanya satu kata, jadi tidak bisa dipisah.'); return; }
    if (commit(cut.ops)) { setText(null); onOpen(cut.id); focusRow(cut.id, 0); }
  };
  const merge = (dir: -1 | 1) => {
    const cur = fresh(), all = items(), i = all.findIndex((x) => x.id === c.id), other = all[i + dir];
    if (!cur || !other) return;
    const [a, b] = dir > 0 ? [cur, other] : [other, cur];
    if (commit(mergeOps(a, b))) { setText(null); onOpen(a.id); focusRow(a.id, a.text.length); }
  };
  const remove = () => {
    const all = items(), i = all.findIndex((x) => x.id === c.id), next = all[i + 1] ?? all[i - 1];
    pending.current = null;
    if (commit([{ op: 'caption.remove', id: c.id }]) && next) onOpen(next.id);
  };
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget, all = items(), i = all.findIndex((x) => x.id === c.id);
    if (e.key === 'Enter') {
      e.preventDefault();
      // Di ujung teks, Enter berarti lanjut ke teks berikutnya.
      if (!el.value.slice(el.selectionStart).trim()) { save(); if (all[i + 1]) focusRow(all[i + 1]!.id); else el.blur(); }
      else if (el.value.slice(0, el.selectionStart).trim()) split(el.selectionStart);
    }
    else if (e.key === 'Backspace' && !el.selectionStart && !el.selectionEnd && i > 0) { e.preventDefault(); merge(-1); }
    else if (e.key === 'Escape') el.blur();
    else if (e.key === 'ArrowDown' && el.selectionStart === el.value.length && all[i + 1]) { e.preventDefault(); focusRow(all[i + 1]!.id); }
    else if (e.key === 'ArrowUp' && el.selectionEnd === 0 && all[i - 1]) { e.preventDefault(); focusRow(all[i - 1]!.id); }
  };
  const time = (which: 'start' | 'end', value: number) => {
    const all = items(), i = all.findIndex((x) => x.id === c.id);
    // Teks tidak boleh saling menimpa: dibatasi tetangganya.
    const lo = which === 'start' ? all[i - 1]?.end ?? 0 : c.start + MIN_CAPTION, hi = which === 'start' ? c.end - MIN_CAPTION : all[i + 1]?.start ?? Math.max(player.duration, c.end);
    const v = Math.round(Math.min(Math.max(value, lo), hi) * 1000) / 1000;
    if (v !== c[which]) commit([{ op: 'caption.update', id: c.id, patch: { [which]: v, wordStarts: [] } }]);
  };
  return (
    <li id={`row-${c.id}`} className={cx('caption-row', now && 'now', open && 'open')}>
      <button type="button" className="at num" data-tip="Lompat ke sini" onClick={() => { jumpTo(c.start); onOpen(c.id); }}>{clock(c.start)}</button>
      <textarea
        ref={ref} id={`cap-${c.id}`} rows={1} maxLength={500} spellCheck={false} aria-label={`Teks pada ${clock(c.start)}`} value={text ?? c.text}
        onPointerDown={() => { if (document.activeElement !== ref.current) jumpTo(c.start + 0.01); }}
        onFocus={() => {
          setText(c.text);
          onOpen(c.id);
          if (wanted?.id !== c.id) return;
          const el = ref.current!, { caret } = wanted, n = caret === 'end' ? el.value.length : caret === 'all' ? 0 : caret;
          wanted = null;
          el.setSelectionRange(n, caret === 'all' ? el.value.length : n);
          if (player.time < c.start || player.time >= c.end) jumpTo(c.start + 0.01);
        }}
        onChange={(e) => { const v = e.target.value.replace(/\n+/g, ' '); setText(v); pending.current = v; clearTimeout(timer.current); timer.current = window.setTimeout(save, 700); }}
        onBlur={() => { save(); setText(null); }} onKeyDown={keys}
      />
      {second && (open || c.translation) && <Translated key={c.translation ?? ''} c={c} lang={second} onOpen={onOpen} />}
      {open && (
        <div className="caption-tools">
          <TimeField label="Mulai" value={c.start} onChange={(v) => time('start', v)} />
          <span className="faint">–</span>
          <TimeField label="Selesai" value={c.end} onChange={(v) => time('end', v)} />
          <span className="grow" />
          <IconButton icon={Scissors} size={14} tip="Pisah jadi dua" disabled={captionWords(c.text).length < 2} onMouseDown={(e) => e.preventDefault()} onClick={() => split(document.activeElement === ref.current ? ref.current!.selectionStart : undefined)} />
          <IconButton icon={Combine} size={14} tip="Gabung dengan teks berikutnya" disabled={last} onClick={() => merge(1)} />
          <IconButton icon={Trash2} size={14} tip="Hapus teks ini" onClick={remove} />
        </div>
      )}
    </li>
  );
});

function Translated({ c, lang, onOpen }: { c: CaptionItem; lang: NonNullable<Captions['second']>; onOpen: (id: string) => void }) {
  const [text, setText] = useState(c.translation ?? '');
  return (
    <textarea className="translated" rows={1} maxLength={500} spellCheck={false} lang={lang} placeholder="Belum diterjemahkan" aria-label={`Terjemahan ${LANG_NAME[lang]} pada ${clock(c.start)}`} value={text}
      onFocus={() => onOpen(c.id)} onChange={(e) => setText(e.target.value.replace(/\n+/g, ' '))} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.currentTarget.blur(); } }}
      onBlur={() => { if (text.trim() !== (c.translation ?? '')) commit([{ op: 'caption.update', id: c.id, patch: { translation: text.trim() } }]); }} />
  );
}

function TimeField({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState<string | null>(null);
  const apply = () => { const v = text === null ? null : parseTime(text); setText(null); if (v !== null) onChange(v); };
  return (
    <input className="field num" aria-label={`${label} (menit:detik)`} data-tip={`${label}. Panah atas dan bawah menggeser 0,1 detik.`} value={text ?? clock(value, 2)}
      onFocus={() => setText(clock(value, 2))} onChange={(e) => setText(e.target.value)} onBlur={apply}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); setText(null); onChange(value + (e.key === 'ArrowUp' ? 0.1 : -0.1)); }
      }} />
  );
}
