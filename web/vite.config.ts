import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { tourPlugin } from './tur.build.ts';

const target = process.env.API_TARGET ?? 'http://127.0.0.1:3600';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  cacheDir: fileURLToPath(new URL('../node_modules/.vite', import.meta.url)),
  plugins: [react(), tourPlugin()],
  build: { outDir: 'dist', target: 'es2023', chunkSizeWarningLimit: 900 },
  server: {
    host: '127.0.0.1',
    port: 5173,
    fs: { allow: ['..'] },
    proxy: { '/api': target, '/mcp': target, '/fonts': target },
  },
});
