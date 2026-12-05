import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import opening from './opening/vite.config.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
export default defineConfig({
  ...opening,
  // The public edition ships the WAV narration in opening/public/instrument.
  define: { 'import.meta.env.VITE_STRATA_BUNDLED_DEMO': JSON.stringify('0') },
  root: here('opening'),
  build: { ...opening.build, outDir: here('dist'), emptyOutDir: true },
});
