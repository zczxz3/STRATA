import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import opening from './opening/vite.config.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
export default defineConfig({
  ...opening,
  root: here('opening'),
  build: { ...opening.build, outDir: here('dist'), emptyOutDir: true },
});
