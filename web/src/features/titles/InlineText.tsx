import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fontFace } from '../../../../shared/fonts.ts';
import type { TextOverlay } from '../../../../shared/project.ts';
import { player } from '../../engine/player.ts';
import { poseNow } from '../../lib/overlay-keys.ts';
import { commit, setDraft, useEditor } from '../../state/editor.ts';
import { setUi, useUi } from '../../state/ui.ts';

/** Mengetik langsung di atas preview setelah klik dua kali pada teks. Hasilnya terlihat sambil mengetik. */
export function InlineText() {
  const id = useUi((s) => s.typing), o = useEditor((s) => (id ? s.project!.overlays.find((x) => x.id === id) : undefined)), chosen = useEditor((s) => s.selection?.id);
  useEffect(() => { if (id && chosen !== id) setUi({ typing: null }); }, [id, chosen]);
  return o?.type === 'text' ? <Editor key={o.id} o={o} /> : null;
}
function Editor({ o }: { o: TextOverlay }) {
  const ref = useRef<HTMLTextAreaElement>(null), first = useRef(o.text), done = useRef(false), [text, setText] = useState(o.text), [at, setAt] = useState({ x: 50, y: 50, size: 20, width: 200 });
  useLayoutEffect(() => {
    const place = () => {
      const b = player.boxes.get(o.id), c = player.size, r = ref.current?.parentElement?.getBoundingClientRect();
      if (!b || !r) return;
      const size = Math.min(44, Math.max(13, o.size * poseNow(o).scale * Math.min(r.width, r.height))), next = { x: ((b.x + b.width / 2) / c.width) * 100, y: ((b.y + b.height / 2) / c.height) * 100, size, width: Math.min(r.width * 0.9, Math.max(180, (b.width / c.width) * r.width + 24)) };
      setAt((v) => (Math.abs(v.x - next.x) + Math.abs(v.y - next.y) + Math.abs(v.size - next.size) + Math.abs(v.width - next.width) < 0.2 ? v : next));
    };
    place();
    return player.onFrame(place);
  }, [o]);
  useEffect(() => { player.pause(); ref.current?.focus(); ref.current?.select(); }, []);
  const close = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    if (keep && text.trim() && text !== first.current) commit([{ op: 'overlay.update', id: o.id, patch: { text } }]); else setDraft(null);
    setUi({ typing: null });
  };
  return (
    <textarea ref={ref} className="inline-text" aria-label="Isi teks" value={text} maxLength={2000} rows={Math.min(6, text.split('\n').length)} spellCheck={false}
      style={{ left: `${Math.min(80, Math.max(20, at.x))}%`, top: `${Math.min(92, Math.max(8, at.y))}%`, width: at.width, height: Math.min(6, text.split('\n').length + Math.floor(text.length / Math.max(8, at.width / (at.size * 0.5)))) * at.size * 1.25 + 16, fontSize: at.size, fontFamily: `"${fontFace(o)}"`, textAlign: o.align }}
      onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onBlur={() => close(true)}
      onChange={(e) => { setText(e.target.value); if (e.target.value.trim()) setDraft([{ op: 'overlay.update', id: o.id, patch: { text: e.target.value } }]); }}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); close(false); } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); close(true); } }} />
  );
}
