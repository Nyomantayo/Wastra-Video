/** Jendela "Buka file" bawaan Windows, supaya rekaman besar dipakai langsung dari tempatnya tanpa disalin lewat unggahan. */
import { spawn } from 'node:child_process';
import { on } from '../http.ts';
import { UserError } from '../lib/errors.ts';
import { importFile, SUPPORTED } from '../media.ts';

const SCRIPT = `
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$top = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0; StartPosition = 'CenterScreen' }
$d = New-Object System.Windows.Forms.OpenFileDialog
$d.Title = 'Pilih video, foto, atau musik'
$d.Multiselect = $true
$d.Filter = 'Semua yang didukung|${SUPPORTED.map((e) => `*${e}`).join(';')}|Video 360 Insta360|*.insv'
$top.Show()
if ($d.ShowDialog($top) -eq 'OK') { $d.FileNames | ForEach-Object { [Console]::WriteLine($_) } }
$top.Close()
`;
let open = false;

on('POST', '/api/media/pick', async () => {
  if (process.platform !== 'win32') throw new UserError('Pemilih file hanya ada di Windows. Pakai tombol unggah.');
  if (open) throw new UserError('Jendela pilih file sudah terbuka. Cek di belakang jendela lain.', 409);
  open = true;
  try {
    const p = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')], { windowsHide: true });
    let out = '';
    p.stdout.on('data', (b) => (out += b));
    await new Promise((res, rej) => { p.on('close', res); p.on('error', rej); });
    const media = [], failed: { path: string; error: string }[] = [];
    for (const path of out.split(/\r?\n/).filter(Boolean)) try { media.push(await importFile(path)); } catch (e) { failed.push({ path, error: (e as Error).message }); }
    return { media, failed };
  } finally { open = false; }
});
