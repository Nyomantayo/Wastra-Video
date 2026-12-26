/** Laporan masalah: teks diagnosa yang dilihat dulu oleh pemakai, lalu disalinnya sendiri. Aplikasi tidak mengirim apa pun. */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { join } from 'node:path';
import { on } from '../http.ts';
import { recentErrors, scrub } from '../lib/errorlog.ts';
import { listExtras } from '../lib/extras.ts';
import { listJobs } from '../lib/jobs.ts';
import { DIR, ROOT, STATE_DIR, workspaceReady } from '../lib/paths.ts';
import { pcInfo } from '../lib/pc.ts';
import * as store from '../lib/store.ts';
import { listStyles } from '../lib/styles.ts';
import { listTemplates } from '../lib/templates.ts';
import { listRecordings, scripts } from './rekam.ts';

export const REPO = 'https://github.com/Nyomantayo/Wastra-Video';
/** Ditulis scripts/start.ts saat server berhenti sendiri. */
const CRASH = join(STATE_DIR, 'berhenti.txt'), TWO_WEEKS = 14 * 86_400_000;

function privateNames(): string[] {
  const names = [hostname()];
  try { names.push(userInfo().username); } catch { /* tidak ada akun, mis. di layanan */ }
  if (!workspaceReady()) return names;
  for (const m of store.listMedia()) names.push(m.name, m.path.split(/[\\/]/).at(-1)!);
  for (const p of store.projectSummaries()) names.push(p.name);
  // Satu daftar yang rusak tidak boleh menghalangi laporan; justru saat itulah laporannya dibutuhkan.
  for (const list of [() => readdirSync(DIR.exports), ...[listRecordings, scripts, listTemplates, listStyles].map((all) => () => all().map((x) => x.name))]) try { names.push(...list()); } catch { /* belum ada */ }
  return names;
}
on('GET', '/api/report', async () => {
  const [pc, extras] = await Promise.all([pcInfo(), listExtras()]), clean = (t: string) => scrub(t, ROOT, privateNames()), g = pc.gpu, f = pc.ffmpeg;
  const failed = listJobs().filter((j) => j.status === 'error').slice(0, 5).map((j) => `- ${j.type}: ${clean(j.error ?? '')}`);
  const errors = recentErrors().map((e) => `[${e.at}] ${clean(e.text)}`);
  const crash = existsSync(CRASH) && Date.now() - statSync(CRASH).mtimeMs < TWO_WEEKS ? clean(readFileSync(CRASH, 'utf8')).slice(-2500) : '';
  const text = [
    `Wastra Video ${pc.version} (${pc.packaged ? 'paket siap pakai' : 'dari kode sumber'}), Node ${process.versions.node}`,
    `Windows: ${pc.windows}`,
    `Prosesor: ${pc.cpu}, ${pc.threads} thread. Memori: ${(pc.ramBytes / 2 ** 30).toFixed(1)} GB. Sisa disk: ${Math.round(pc.disk.freeBytes / 1e9)} GB`,
    ...(pc.cards.length ? pc.cards.map((c) => `Kartu grafis: ${c.name}, driver ${c.driver} (${c.date})`) : ['Kartu grafis: tidak terbaca']),
    `OpenCL: ${g.opencl ? `${g.deviceName}${g.onCpu ? ' (prosesor)' : ''}` : 'tidak ada'}. Pembuat video: ${g.name}`,
    `FFmpeg: ${f.version || '-'} (${{ app: 'dari aplikasi', pc: 'dari komputer', env: 'dari FFMPEG_PATH' }[f.source]}), ${f.state}${f.lacks.length ? `, kurang: ${clean(f.lacks.join(' '))}` : ''}`,
    `Fitur terpasang: ${extras.filter((x) => x.ready).map((x) => x.id).join(', ') || '-'}`,
    '', 'Pekerjaan yang gagal:', ...(failed.length ? failed : ['- tidak ada']),
    '', 'Galat terakhir:', ...(errors.length ? errors : ['- tidak ada']),
    ...(crash ? ['', 'Saat aplikasi berhenti sendiri:', crash] : []),
  ].join('\n');
  return { text, issueUrl: `${REPO}/issues/new?template=masalah.yml` };
});
