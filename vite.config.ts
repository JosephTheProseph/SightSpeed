import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths, so that the build can be served from any folder.
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2023', assetsInlineLimit: 0, chunkSizeWarningLimit: 9000 },
});
