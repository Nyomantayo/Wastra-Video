/** Contoh tiap suara AI, supaya pemakai bisa memilih dengan telinga. Dibuat sekali lalu disimpan. */
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { on, sendFile } from '../http.ts';
import { UserError } from '../lib/errors.ts';
import { ROOT } from '../lib/paths.ts';

on('GET', '/api/tts/voices/:id/sample', async ({ req, res, p }) => {
  const { synthesize, ttsStatus } = await import('../lib/tts.ts'), v = (await ttsStatus()).voices.find((x) => x.id === p[0]);
  if (!v) throw new UserError('Suara ini tidak terpasang', 404);
  const dir = join(ROOT, '.cache', 'contoh-suara'), file = join(dir, `${v.id}.wav`);
  if (!existsSync(file)) {
    mkdirSync(dir, { recursive: true });
    const part = join(dir, `${v.id}.${Date.now()}.part.wav`);
    await synthesize(v.lang.startsWith('id') ? 'Halo! Ini contoh suaraku. Semoga cocok untuk videomu, ya.' : 'Hello! This is how I sound. I hope it fits your video.', { voice: v.id, outFile: part });
    renameSync(part, file);
  }
  sendFile(req, res, file);
});
