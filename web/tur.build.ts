/** Membundel penampil tur virtual menjadi satu skrip biasa (tur.js), terpisah dari tampilan aplikasi. */
import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'vite';

export async function buildTour(outDir: string): Promise<void> {
  await build({
    configFile: false, logLevel: 'error', root: fileURLToPath(new URL('.', import.meta.url)), publicDir: false,
    build: { outDir, emptyOutDir: false, target: 'es2020', lib: { entry: fileURLToPath(new URL('./src/tur/page.ts', import.meta.url)), formats: ['iife'], name: 'WastraTur', fileName: () => 'tur.js' } },
  });
}
export const tourPlugin = (): Plugin => { let to = 'dist'; return { name: 'wastra-tur', apply: 'build', configResolved(c) { to = fileURLToPath(new URL(`./${c.build.outDir}`, import.meta.url)); }, async closeBundle() { await buildTour(to); } }; };
