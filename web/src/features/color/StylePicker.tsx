/** Pilihan gaya warna bergambar: contohnya dibuat dari gambar yang sedang tampil. */
import { Download, MoreHorizontal, Plus, Trash2, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LOOK_GROUPS, type LookGroup } from '../../../../shared/project.ts';
import { usePlayback } from '../../engine/player.ts';
import { toast, toastError } from '../../state/ui.ts';
import { pickFiles } from '../../state/uploads.ts';
import { Button, cx, IconButton, Slider } from '../../ui/kit.tsx';
import { openMenu } from '../../ui/Menu.tsx';
import { findLook, loadStyles, LOOK_LIST, PLAIN, removeStyle, saveStyle, styleCube, useStyles, wear, type Look, type NamedLook } from './styles.ts';

type Item = { ctx: CanvasRenderingContext2D } & Look;
export type Draw = (items: Item[]) => void | boolean | Promise<unknown>;
type Group = LookGroup | 'milikku';
const TABS: [Group, string][] = [...(Object.entries(LOOK_GROUPS) as [LookGroup, string][]), ['milikku', 'Gaya saya']];

function download(text: string, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const parts = (l: Look) => ({ grade: l.grade, color: { ...l.color, white: null } });

/**
 * `amount` diisi bila kekuatannya disimpan sendiri (warna seluruh video dan grup); tanpa itu, penggeser kekuatan mengencerkan pengaturannya.
 * `fresh` = hal yang mengubah gambar contohnya.
 */
export function StylePicker({ now, onPick, draw, fresh, amount, onAmount }: { now: Look; onPick: (look: Look, name: string, final: boolean) => void; draw: Draw; fresh: string; amount?: number; onAmount?: (v: number, final: boolean) => void }) {
  const mine = useStyles((s) => s.list), all = useMemo(() => [...LOOK_LIST, ...(mine ?? [])], [mine]), used = useMemo(() => findLook(now, all), [now, all]);
  const [group, setGroup] = useState<Group>(used && used.look.id !== 'asli' ? used.look.group : 'dasar'), [naming, setNaming] = useState(false), root = useRef<HTMLDivElement>(null), latest = useRef(draw);
  const time = usePlayback((s) => s.time), playing = usePlayback((s) => s.playing);
  latest.current = draw;
  // "Asli" selalu ada di urutan pertama, jadi kembali ke warna semula tidak perlu dicari.
  const list = useMemo(() => [...(group === 'dasar' ? [] : [LOOK_LIST[0]!]), ...all.filter((l) => l.group === group)], [all, group]);
  useEffect(() => { void loadStyles().catch(() => useStyles.setState({ list: [] })); }, []);
  useEffect(() => {
    if (playing) return;
    const timer = setTimeout(() => {
      const items = [...(root.current?.querySelectorAll('canvas') ?? [])].flatMap((c, i) => (list[i] ? [{ ctx: c.getContext('2d')!, ...wear(list[i]!, 1, now) }] : []));
      if (items.length) void latest.current(items);
    }, 220);
    return () => clearTimeout(timer);
  }, [fresh, list, time, playing, now.color.lut, now.color.white]);

  const menu = (e: React.MouseEvent<HTMLButtonElement>, l: NamedLook) => openMenu(e, [
    { label: 'Simpan sebagai file gaya', icon: Download, run: () => download(JSON.stringify({ name: l.label, grade: l.grade, color: l.color }, null, 1), `${l.label}.json`) },
    { label: 'Simpan untuk aplikasi lain (.cube)', icon: Download, run: () => void styleCube(l).then((t) => download(t, `${l.label}.cube`)).catch(toastError) },
    'line',
    { label: 'Hapus gaya', icon: Trash2, danger: true, run: () => void removeStyle(l.label).then(() => toast(`Gaya “${l.label}” dihapus. Klip yang sudah memakainya tidak berubah.`)).catch(toastError) },
  ]);
  const load = async () => {
    for (const f of await pickFiles('.json')) try { const name = await saveStyle(JSON.parse(await f.text())); setGroup('milikku'); toast(`Gaya “${name}” ditambahkan`, { tone: 'success' }); } catch (e) { toastError(e instanceof SyntaxError ? new Error(`${f.name} bukan file gaya warna.`) : e); }
  };
  const save = async (name: string) => { if (!name.trim()) return; try { const got = await saveStyle({ name, ...parts(now) }); setNaming(false); setGroup('milikku'); toast(`Gaya “${got}” disimpan. Bisa dipakai di semua proyek.`, { tone: 'success' }); } catch (e) { toastError(e); } };
  const strength = amount ?? used?.k ?? 1, touched = JSON.stringify(parts(now)) !== JSON.stringify(parts(PLAIN));
  return (
    <div className="stack styles">
      <div className="style-tabs" role="group" aria-label="Kelompok gaya">{TABS.map(([id, label]) => <button key={id} type="button" aria-pressed={group === id} onClick={() => setGroup(id)}>{label}</button>)}</div>
      <div className="looks" ref={root} role="group" aria-label="Gaya warna">
        {list.map((l) => (
          <div key={l.id} className="look">
            <button type="button" aria-pressed={l === used?.look} data-tip={l.label.length > 13 ? l.label : undefined} onClick={() => onPick(wear(l, 1, now), l.id === 'asli' ? '' : l.label, true)}><canvas width={160} height={90} /><span className={cx('ellipsis')}>{l.label}</span></button>
            {l.group === 'milikku' && <IconButton icon={MoreHorizontal} size={14} tip={`Pilihan gaya ${l.label}`} onClick={(e) => menu(e, l)} />}
          </div>
        ))}
      </div>
      {group === 'milikku' && !mine?.length && <p className="hint">Belum ada gaya simpanan. Atur warnanya, lalu simpan di sini untuk dipakai lagi di klip dan proyek lain.</p>}
      {(onAmount ? touched : used && used.look.id !== 'asli') && <Slider label="Kekuatan gaya" value={strength} min={onAmount ? 0 : 0.05} max={1} mul={100} unit="%" onChange={(v, f) => (onAmount ? onAmount(v, f) : used && onPick(wear(used.look, v, now), used.look.label, f))} />}
      {naming
        ? <form className="row" onSubmit={(e) => { e.preventDefault(); void save(new FormData(e.currentTarget).get('name') as string); }}><input name="name" className="field grow" aria-label="Nama gaya" placeholder="Nama gaya, misalnya Kopi pagi" maxLength={80} autoFocus onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setNaming(false); } }} /><Button size="small" tone="primary" type="submit">Simpan</Button></form>
        : <div className="row">{touched && <Button size="small" tone="ghost" icon={Plus} onClick={() => setNaming(true)}>Simpan sebagai gaya</Button>}{group === 'milikku' && <Button size="small" tone="ghost" icon={Upload} onClick={() => void load()}>Ambil dari file</Button>}</div>}
    </div>
  );
}
