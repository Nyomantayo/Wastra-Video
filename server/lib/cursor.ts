/**
 * Mencatat letak kursor dan klik mouse selama merekam layar, untuk zoom otomatis. Browser tidak boleh membaca klik di
 * jendela lain, tetapi server ini berjalan di komputer yang sama. Hanya menyala bila pemakai menyalakannya, hanya selama
 * merekam, dan hanya mouse: tidak ada tombol keyboard yang dibaca. Skripnya dikirim apa adanya lewat stdin, tanpa disandikan
 * dan tanpa melonggarkan aturan PowerShell, supaya jelas bagi siapa pun yang memeriksanya, termasuk antivirus. Bila tetap
 * diblokir, rekaman jalan terus tanpa catatan klik.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import type { Click } from '../../shared/zoom.ts';

/** label = nama trek dari Chrome: "screen:<nomor>:0" atau "window:<nomor jendela>:0". */
export interface CursorTarget { label: string; width: number; height: number }

/** Tiap baris: waktu (ms sejak 1970), kursor x y, tombol ditekan 0/1, lalu bingkai layar atau jendela yang direkam (kiri atas lebar tinggi). */
const script = (kind: 'screen' | 'window', id: number) => `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Kursor {
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rt, B; }
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out P p);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int k);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out R r, int s);
  public static void Catat(long jendela, int x, int y, int w, int h) {
    var awal = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc); string lama = ""; var sejak = System.Diagnostics.Stopwatch.StartNew(); double mulai = (DateTime.UtcNow - awal).TotalMilliseconds;
    var h0 = new IntPtr(jendela); bool sudah = false;
    while (true) {
      P p; GetCursorPos(out p);
      if (jendela != 0) { R r; if (!IsWindow(h0)) return; if (DwmGetWindowAttribute(h0, 9, out r, 16) != 0) GetWindowRect(h0, out r); x = r.L; y = r.T; w = r.Rt - r.L; h = r.B - r.T; }
      short k = GetAsyncKeyState(1);
      // Bit terendah: ditekan sejak pemeriksaan sebelumnya, jadi klik yang sangat singkat pun terbaca.
      bool tekan = (k & 0x8000) != 0 || (sudah && (k & 1) != 0); sudah = true;
      string isi = p.X + " " + p.Y + " " + (tekan ? 1 : 0) + " " + x + " " + y + " " + w + " " + h;
      if (isi != lama) { Console.Out.WriteLine(((long)(mulai + sejak.Elapsed.TotalMilliseconds)) + " " + isi); Console.Out.Flush(); lama = isi; }
      System.Threading.Thread.Sleep(12);
    }
  }
}
'@
# Tanpa ini letak kursor di layar yang diperbesar (125%, 150%) dilaporkan dalam satuan yang berbeda.
[void][Kursor]::SetProcessDpiAwarenessContext([IntPtr](-4))
${kind === 'window' ? `[Kursor]::Catat(${id}, 0, 0, 0, 0)` : `
$nama = '\\\\.\\DISPLAY' + ${id + 1}
$layar = [System.Windows.Forms.Screen]::AllScreens | Where-Object { $_.DeviceName -eq $nama } | Select-Object -First 1
if (-not $layar) { $layar = [System.Windows.Forms.Screen]::PrimaryScreen }
$b = $layar.Bounds
[Kursor]::Catat(0, $b.X, $b.Y, $b.Width, $b.Height)`}
`;

/** null = yang direkam bukan layar atau jendela (mis. tab), jadi letak kursor di dalamnya tidak bisa diketahui. */
export function parseTarget(label: string): { kind: 'screen' | 'window'; id: number } | null {
  const m = /^(screen|window):(\d+):/.exec(label);
  return m ? { kind: m[1] as 'screen' | 'window', id: Number(m[2]) } : null;
}
/** Mengembalikan cara menghentikannya, yang menunggu sampai berkasnya benar-benar ditutup. */
export function watchCursor(target: CursorTarget, file: string): (() => Promise<void>) | null {
  const t = process.platform === 'win32' ? parseTarget(target.label) : null;
  if (!t) return null;
  const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '-'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  // Baris kosong di akhir menandai selesainya blok terakhir.
  p.stdin!.on('error', () => {});
  p.stdin!.end(`${script(t.kind, t.id)}\n\n`);
  // Server yang dimatikan paksa tidak sempat menghentikannya, tetapi pipa yang putus akan menghentikan skripnya.
  const stop = () => p.kill(), out = createWriteStream(file, { flags: 'a' });
  const closed = new Promise<void>((r) => { out.on('close', () => r()); });
  out.on('error', () => p.kill());
  p.on('error', () => out.end());
  p.on('close', () => process.off('exit', stop));
  process.once('exit', stop);
  p.stdout!.pipe(out);
  return () => { p.kill(); return closed; };
}

/** Catatan kursor menjadi letak pada gambar (0..1). `toRec` = ms sejak 1970 -> detik rekaman, null bila sedang dijeda. `ignore` = klik pada kendali perekam. */
export async function readCursor(file: string, toRec: (ms: number) => number | null, ignore: readonly number[] = []): Promise<Click[]> {
  const clicks: Click[] = [];
  if (!existsSync(file)) return clicks;
  let down = false;
  for await (const line of createInterface({ input: createReadStream(file) })) {
    const [ms, px, py, pressed, x, y, w, h] = line.split(' ').map(Number);
    if (h === undefined || !(w! > 0) || !(h > 0)) continue;
    const t = toRec(ms!), spot = { x: (px! - x!) / w!, y: (py! - y!) / h }, inside = spot.x >= 0 && spot.x <= 1 && spot.y >= 0 && spot.y <= 1;
    if (pressed && !down && t !== null && inside && !ignore.some((x) => Math.abs(x - ms!) < 250)) clicks.push({ t: Math.round(t * 1000) / 1000, x: Math.round(spot.x * 1e4) / 1e4, y: Math.round(spot.y * 1e4) / 1e4 });
    down = !!pressed;
  }
  return clicks;
}
