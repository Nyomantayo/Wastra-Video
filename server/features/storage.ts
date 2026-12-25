/** Tempat penyimpanan: melihat, memeriksa folder, memindahkan data, dan menghapus salinan lama. */
import { body, on } from '../http.ts';
import { refreshMotion } from '../media.ts';
import { windowsDialog } from '../lib/dialog.ts';
import { cancelMove, inspect, removeOld, startMove, storageStatus, useExisting } from '../lib/storage.ts';

on('GET', '/api/storage', storageStatus);
/** Membuka jendela pilih folder Windows; path null bila dibatalkan. */
on('POST', '/api/storage/pick', async () => ({ path: (await windowsDialog('FolderBrowserDialog', { Description: 'Pilih folder untuk menyimpan proyek dan video Wastra Video' }, '[Console]::WriteLine($d.SelectedPath)'))[0] ?? null }));
on('POST', '/api/storage/check', async ({ req }) => inspect((await body(req)).path));
on('POST', '/api/storage/move', async ({ req }) => { await startMove((await body(req)).path); return storageStatus(); });
on('POST', '/api/storage/use', async ({ req }) => { await useExisting((await body(req)).path); await refreshMotion(); return storageStatus(); });
on('POST', '/api/storage/cancel', () => { cancelMove(); return { ok: true }; });
on('POST', '/api/storage/remove-old', async ({ req }) => removeOld((await body(req)).path));
