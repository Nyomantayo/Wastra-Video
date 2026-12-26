/** Mengenali komputer: nama dan driver kartu grafis, prosesor, memori, sisa disk. */
import { execFile } from 'node:child_process';
import { cpus, totalmem, version as osVersion, release } from 'node:os';
import type { Card, PcInfo } from '../../shared/pc.ts';
import { checkFfmpeg } from './ffmpeg-check.ts';
import { gpu } from './gpu.ts';
import { freeBytes, PACKAGED, VERSION, WORKSPACE, workspaceReady } from './paths.ts';

const SCRIPT = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ConvertTo-Json -Compress @(Get-CimInstance Win32_VideoController | ForEach-Object { @{ name=$_.Name; driver=$_.DriverVersion; date=$(if ($_.DriverDate) { $_.DriverDate.ToString("yyyy-MM-dd") } else { "" }) } })';
let cards: Promise<Card[]> | null = null;
const readCards = () => new Promise<Card[]>((res) => {
  if (process.platform !== 'win32') return res([]);
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { windowsHide: true, timeout: 15_000 }, (e, out) => { try { res(e ? [] : (JSON.parse(out) as Card[])); } catch { res([]); } });
});
export async function pcInfo(fresh = false): Promise<PcInfo> {
  if (fresh) cards = null;
  const [list, ffmpeg, g] = await Promise.all([(cards ??= readCards()), checkFfmpeg(), gpu()]), cpu = cpus();
  return {
    version: VERSION, packaged: PACKAGED, windows: `${osVersion()} (${release()})`, cpu: cpu[0]?.model.trim() ?? '', threads: cpu.length, ramBytes: totalmem(), cards: list,
    disk: { path: WORKSPACE, freeBytes: workspaceReady() ? freeBytes() : 0 }, ffmpeg, gpu: g,
  };
}
