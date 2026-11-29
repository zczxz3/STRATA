import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { foobarBridge } from './foobar-bridge.mjs';
import { desktopPort } from './bridge-paths.mjs';

const aliases = new Map([
  ['interactive.html','index.html'], ['library.html','music.html'], ['zones.html','overview.html'],
]);
export default defineConfig({
  base: './',
  appType: 'mpa',
  preview: { port: desktopPort, strictPort: true },
  server: { port: desktopPort, strictPort: true, fs: { allow: [
    fileURLToPath(new URL('.', import.meta.url)),
    fileURLToPath(new URL('../node_modules/@fontsource/barlow/files', import.meta.url)),
    fileURLToPath(new URL('../node_modules/@fontsource/barlow-condensed/files', import.meta.url)),
  ] } },
  build: { rolldownOptions: { input: ['index.html', 'music.html', 'overview.html'].map(name => fileURLToPath(new URL(name, import.meta.url))) } },
  plugins: [foobarBridge, {
    name: 'opening-entry-output',
    // Vite recreates entry script tags during build. Keep the module render-blocking
    // so the incoming view-transition snapshot includes its routed screen.
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        return ctx.bundle ? html.replace(/<script type="module" crossorigin/g, '<script type="module" blocking="render" crossorigin') : html;
      },
    },
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const path = req.url?.split('?')[0];
        const target = path?.startsWith('/') && aliases.get(path.slice(1));
        if (target && req.url && path) req.url = '/' + target + req.url.slice(path.length);
        next();
      });
    },
    writeBundle({ dir }) {
      if (dir) {
        for (const [alias,target] of aliases) copyFileSync(join(dir,target),join(dir,alias));
      }
    },
  }],
});
