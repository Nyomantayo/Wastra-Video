/** Jendela pilih file/folder bawaan Windows. Baris yang ditulis skripnya menjadi hasil. */
import { spawn } from 'node:child_process';
import { UserError } from './errors.ts';

let open = false;
/** `dialog` = nama kelas Windows Forms, `props` = pengaturannya, `result` = kode PowerShell yang menulis pilihan pengguna. */
export async function windowsDialog(dialog: string, props: Record<string, string | true>, result: string): Promise<string[]> {
  if (process.platform !== 'win32') throw new UserError('Jendela pilih file hanya ada di Windows.');
  if (open) throw new UserError('Jendela pilih file sudah terbuka. Cek di belakang jendela lain.', 409);
  open = true;
  const script = `
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$top = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0; StartPosition = 'CenterScreen' }
$d = New-Object System.Windows.Forms.${dialog}
${Object.entries(props).map(([k, v]) => `$d.${k} = ${v === true ? '$true' : `'${v.replaceAll("'", "''")}'`}`).join('\n')}
$top.Show()
if ($d.ShowDialog($top) -eq 'OK') { ${result} }
$top.Close()
`;
  try {
    const p = spawn('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true });
    let out = '';
    p.stdout.setEncoding('utf8').on('data', (b) => (out += b));
    await new Promise((res, rej) => { p.on('close', res); p.on('error', rej); });
    return out.split(/\r?\n/).filter(Boolean);
  } finally { open = false; }
}
