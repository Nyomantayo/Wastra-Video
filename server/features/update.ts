/**
 * Pemberitahuan versi baru. Paling banyak sekali sehari aplikasi membaca daftar rilis di GitHub; yang terkirim hanya permintaan biasa
 * tanpa data pemakai. Bisa dimatikan, dan diam saja saat tidak ada internet.
 */
import { newer } from '../../scripts/versions.ts';
import { body, on } from '../http.ts';
import { publish } from '../lib/events.ts';
import { LOCKED, readPrefs, VERSION, writePrefs } from '../lib/paths.ts';
import { REPO } from './report.ts';

const DAY = 86_400_000;
/** WASTRA_UPDATE_URL hanya dipakai tes. Tanpa itu, server tes tidak pernah menghubungi internet. */
const TEST_URL = process.env.WASTRA_UPDATE_URL, API = TEST_URL ?? 'https://api.github.com/repos/Nyomantayo/Wastra-Video/releases/latest';
const allowed = () => (!LOCKED || !!TEST_URL) && readPrefs().updates !== false;

let failedAt = 0;
async function check(): Promise<void> {
  try {
    const res = await fetch(API, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'wastra-video' }, signal: AbortSignal.timeout(8000) });
    // 404 = belum pernah ada rilis.
    if (!res.ok && res.status !== 404) throw new Error(String(res.status));
    const r = res.ok ? await res.json() as { tag_name?: unknown; html_url?: unknown } : {}, version = String(r.tag_name ?? '').replace(/^v/, '');
    writePrefs({ checkedAt: Date.now(), latest: /^\d+\.\d+\.\d+/.test(version) ? { version, url: String(r.html_url).startsWith(`${REPO}/`) ? String(r.html_url) : `${REPO}/releases/latest` } : null });
  } catch { failedAt = Date.now(); }
}
const status = () => {
  const p = readPrefs(), on = p.updates !== false;
  return { current: VERSION, enabled: on, latest: on && p.latest && newer(p.latest.version, VERSION) ? p.latest : null };
};
on('GET', '/api/update', () => {
  // Dijawab dari catatan terakhir; pemeriksaannya berjalan di belakang supaya halaman tidak menunggu internet.
  if (allowed() && Date.now() - (readPrefs().checkedAt ?? 0) > DAY && Date.now() - failedAt > DAY / 4) {
    failedAt = Date.now();
    void check().then(() => publish('update', status()));
  }
  return status();
});
on('POST', '/api/update', async ({ req }) => {
  const b = await body(req);
  if (typeof b.enabled === 'boolean') writePrefs({ updates: b.enabled });
  if (b.check === true && allowed()) await check();
  return status();
});
