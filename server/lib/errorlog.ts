/** Catatan galat terakhir untuk laporan masalah. Hanya di memori; tidak pernah dikirim ke mana pun oleh aplikasi. */
import { homedir } from 'node:os';
import { inspect } from 'node:util';

const KEEP = 15;
const list: { at: string; text: string }[] = [];
export const recentErrors = () => list.slice();
/** Dipasang sekali saat server menyala: semua yang ditulis lewat console.error ikut dicatat. */
export function watchErrors(): void {
  const print = console.error;
  console.error = (...args: unknown[]) => {
    list.push({ at: new Date().toISOString().slice(0, 19), text: args.map((a) => (typeof a === 'string' ? a : inspect(a, { depth: 1 }))).join(' ').slice(0, 1500) });
    if (list.length > KEEP) list.shift();
    print(...args);
  };
}

const EXT = 'mp4|mov|insv|insp|lrv|mkv|avi|webm|m4v|m4a|wav|mp3|aac|flac|ogg|opus|jpe?g|png|webp|gif|bmp|svg|srt|vtt|ass|cube|ttf|otf|woff2?|json|txt|part|bin|zip';
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * Membuang yang bersifat pribadi: nama proyek, media, dan file, isi kutipan, alamat folder, nama pemakai, email. Lebih baik kebanyakan
 * membuang daripada kelewatan; alamat di dalam kode aplikasi sendiri dipertahankan karena itulah yang membantu mencari penyebabnya.
 * @param app folder kode aplikasi  @param names nama proyek, media, pemakai, dan komputer  @param home folder pemakai, menjadi ~
 */
export function scrub(text: string, app: string, names: readonly string[], home = homedir()): string {
  const forms = (s: string) => [s, s.replaceAll('\\', '/'), s.replaceAll('/', '\\'), encodeURI(s.replaceAll('\\', '/'))], replaceAll = (t: string, list: readonly string[], by: string) => {
    const all = [...new Set(list)].filter((n) => n.trim().length > 2).sort((a, b) => b.length - a.length).map(escape);
    return all.length ? t.replace(new RegExp(all.join('|'), 'gi'), by) : t;
  };
  let s = text.replace(/\u001b\[[0-9;]*m/g, '');
  // Folder jaringan (\\NAS\...) dibuang sebelum garis miring ganda hasil inspect() dirapikan.
  s = s.replace(/(?<![\w:.)\]~>-])\\\\+[^\s\\/:*?"<>|]+\\+[^:*?"<>|\r\n]*/g, '//…').replace(/\\\\/g, '\\');
  s = replaceAll(replaceAll(s, forms(app), '<aplikasi>'), forms(home), '~');
  // Isi kiriman di alamat bisa memuat nama file: /api/media/upload?name=...
  s = s.replace(/(\/api\/[^\s?"']*)\?\S*/g, '$1');
  // Alamat berhenti di tanda yang tidak boleh ada di nama file; sisa kalimat sesudahnya ikut terbuang, dan itu disengaja.
  s = s.replace(/(?:file:\/{2,3})?\b([a-z])\\*:[\\/][^:*?"<>|\r\n]*/gi, '$1:/…').replace(/(?:file:\/{2,3})?~[\\/][^:*?"<>|\r\n]*/g, '~/…');
  s = replaceAll(s, names.flatMap((n) => [n, n.replace(/\.[a-z0-9]{2,5}$/i, ''), encodeURIComponent(n)]), '<nama>');
  s = s.replace(/“[^”]*”/g, '“…”').replace(/"[^"\r\n]{3,}"/g, '"…"');
  s = s.replace(new RegExp(`(?<![<\\w/\\\\.-])[^\\s"'\`<>()\\[\\]|:=/\\\\]+\\.(?:${EXT})\\b`, 'gi'), '<file>');
  return s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '<email>').replace(/\b(med|prj|proj|p|job)_[0-9a-z]{6,}\b/gi, '$1_…');
}
