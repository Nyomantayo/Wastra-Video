/**
 * Alamat program yang sebenarnya. Chocolatey dan Scoop menaruh perantara kecil di PATH: ia menjalankan program aslinya,
 * tetapi tidak meneruskan pipa tambahan (dipakai untuk mengirim judul bergerak ke FFmpeg), dan menghentikannya tidak
 * menghentikan program aslinya, sehingga ekspor yang dibatalkan terus berjalan.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';

const real = (path: string | undefined) => (path && existsSync(path.trim()) ? path.trim() : null);
function search(dir: string, exe: string, depth: number): string | null {
  let list; try { list = readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  if (list.some((x) => x.isFile() && x.name.toLowerCase() === exe)) return join(dir, exe);
  if (depth) for (const x of list) { const hit = x.isDirectory() && search(join(dir, x.name), exe, depth - 1); if (hit) return hit; }
  return null;
}
export function realProgram(name: string, path = process.env.PATH ?? ''): string {
  if (process.platform !== 'win32') return name;
  const file = /[\\/]/.test(name) ? name : path.split(delimiter).filter(Boolean).map((d) => join(d.replaceAll('"', ''), `${name}.exe`)).find((f) => existsSync(f));
  if (!file) return name;
  const note = file.replace(/\.exe$/i, '.shim');
  if (note !== file && existsSync(note)) return real(/^\s*path\s*=\s*"?([^"\r\n]+)/m.exec(readFileSync(note, 'utf8'))?.[1]) ?? file;
  const home = dirname(dirname(file)), exe = `${name.replace(/^.*[\\/]|\.exe$/gi, '')}.exe`.toLowerCase();
  if (!/[\\/]chocolatey[\\/]bin[\\/][^\\/]+$/i.test(file) && !(process.env.ChocolateyInstall && home.toLowerCase() === process.env.ChocolateyInstall.toLowerCase())) return file;
  const said = spawnSync(file, ['--shimgen-noop'], { encoding: 'utf8', windowsHide: true, timeout: 5000 }).stdout ?? '';
  // Paketnya bisa bernama ffmpeg, ffmpeg-full, dan sejenisnya.
  const packs = () => { try { return readdirSync(join(home, 'lib')).filter((x) => x.toLowerCase().startsWith('ffmpeg')); } catch { return []; } };
  return real(/path to executable:\s*(.+?\.exe)/i.exec(said)?.[1]) ?? packs().map((x) => search(join(home, 'lib', x), exe, 5)).find(Boolean) ?? file;
}
