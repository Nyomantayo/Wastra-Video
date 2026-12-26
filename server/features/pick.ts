/** Jendela "Buka file" bawaan Windows, supaya rekaman besar dipakai langsung dari tempatnya tanpa disalin lewat unggahan. */
import { on } from '../http.ts';
import { windowsDialog } from '../lib/dialog.ts';
import { plainError } from '../lib/errors.ts';
import { importFile, SUPPORTED } from '../media.ts';

on('POST', '/api/media/pick', async () => {
  const paths = await windowsDialog('OpenFileDialog', {
    Title: 'Pilih video, foto, atau musik', Multiselect: true,
    Filter: `Semua yang didukung|${SUPPORTED.map((e) => `*${e}`).join(';')}|Video 360 Insta360|*.insv`,
  }, '$d.FileNames | ForEach-Object { [Console]::WriteLine($_) }');
  const media = [], failed: { path: string; error: string }[] = [];
  for (const path of paths) try { media.push(await importFile(path)); } catch (e) { failed.push({ path, error: plainError(e) }); }
  return { media, failed };
});
