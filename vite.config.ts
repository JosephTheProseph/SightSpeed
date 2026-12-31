import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const excerpts = JSON.parse(readFileSync(new URL('src/excerpts/index.json', import.meta.url), 'utf8')) as { id: string; level: number }[];
const levels = new Map(excerpts.map((e) => [e.id, e.level]));

export default defineConfig({
  // Relative paths, so that the build can be served from any folder.
  base: './',
  worker: { format: 'es' },
  build: {
    target: 'es2023',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 10000,
    // The excerpts of a level travel together, so the next piece is there at once. So do the phrases of all levels.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: (module) => {
                if (/\/src\/phrases\//.test(module)) return 'phrases';
                const level = levels.get(/\/src\/excerpts\/(.+)\.json$/.exec(module)?.[1] ?? '');
                return level ? `level-${level}` : null;
              },
            },
          ],
        },
      },
    },
  },
});
