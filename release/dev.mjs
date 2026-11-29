import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupPlayer } from './setup-player.mjs';

const development = fileURLToPath(new URL('../.strata-dev/', import.meta.url));
if (!existsSync(join(development, 'tools'))) {
  console.error('请把 Windows 便携版中的 tools 文件夹复制到源码目录下的 .strata-dev，再启动开发服务。');
  process.exit(1);
}
process.env.STRATA_DATA_DIR = join(development, 'data');
await setupPlayer(development, 8892);
const vite = await import('vite');
const options = { host: '127.0.0.1', port: 5274, strictPort: true };
const preview = process.argv.includes('--preview');
const server = preview
  ? await vite.preview({ preview: options })
  : await vite.createServer({ server: options });
if (!preview) await server.listen();
server.printUrls();
