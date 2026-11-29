import { spawn } from 'node:child_process';
import { createReadStream, mkdirSync, openSync, closeSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { setupPlayer } from './setup-player.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const data = join(root, 'data');
const assets = join(root, 'app', 'dist');
const port = 5273;
const legacyEnginePort = 8891;
const origin = 'http://127.0.0.1:' + port;
const entry = origin + '/interactive.html?desktop=1';
const healthPath = '/__strata-portable';
// A launcher updated in place must not reopen a server running the legacy bridge.
const releaseId = createHash('sha256').update('isolated-player-v1\0' + root.toLowerCase()).digest('hex');
const mime = {
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.woff':'font/woff', '.woff2':'font/woff2', '.jpg':'image/jpeg', '.png':'image/png', '.webp':'image/webp',
  '.svg':'image/svg+xml', '.wav':'audio/wav', '.flac':'audio/flac', '.txt':'text/plain; charset=utf-8', '.gz':'application/gzip',
};

function serveFile(req, res) {
  if (!['GET','HEAD'].includes(req.method)) return res.writeHead(405).end();
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, origin).pathname); }
  catch { return res.writeHead(400).end(); }
  const path = resolve(assets, '.' + (pathname === '/' ? '/index.html' : pathname));
  const type = mime[extname(path)];
  if (!path.startsWith(assets + sep) || !type) return res.writeHead(404).end();
  let info;
  try { info = statSync(path, {throwIfNoEntry:false}); }
  catch { return res.writeHead(404).end(); }
  if (!info?.isFile()) return res.writeHead(404).end();
  res.writeHead(200, {'Content-Type':type, 'Content-Length':info.size, 'X-Content-Type-Options':'nosniff'});
  if (req.method === 'HEAD') return res.end();
  const stream = createReadStream(path);
  res.on('close', () => stream.destroy());
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

async function serve() {
  // The desktop voice and encrypted account storage use Windows PowerShell.
  const powershell = join(process.env.SystemRoot || 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0');
  process.env.Path = powershell + ';' + (process.env.Path || '');
  process.env.STRATA_DATA_DIR = data;
  process.env.STRATA_NO_DEMO = '1';
  let handle;
  const server = createServer((req, res) => {
    if (req.headers.host !== '127.0.0.1:' + port) return res.writeHead(403).end();
    if (req.url === healthPath && req.method === 'GET') {
      return res.writeHead(handle ? 200 : 503, {'Cache-Control':'no-store'}).end(releaseId);
    }
    if (!handle) return res.writeHead(503).end();
    handle(req, res, () => serveFile(req, res));
  });
  await new Promise((ready, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', ready);
  });
  try {
    await setupPlayer(root, legacyEnginePort);
    const { foobarBridge } = await import('./opening/foobar-bridge.mjs');
    foobarBridge.configurePreviewServer({httpServer:server, middlewares:{use(middleware) { handle = middleware; }}});
  } catch (error) {
    server.close();
    throw error;
  }
}

async function health() {
  try {
    const reply = await fetch(origin + healthPath, {signal:AbortSignal.timeout(800),redirect:'error'});
    if (await reply.text() !== releaseId) return 'other';
    return reply.ok ? 'ready' : 'starting';
  } catch { return 'offline'; }
}

async function launch() {
  const status = await health();
  if (status === 'other') throw Error('本机端口 5273 已被占用。请先退出占用该端口的旧版 STRATA 网页服务或其他程序，再重新启动。');
  if (status !== 'ready') {
    const log = join(data, 'startup.log');
    let child;
    if (status === 'offline') {
      mkdirSync(data, {recursive:true});
      const out = openSync(log, 'a');
      try {
        child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--serve'], {
          cwd:root, windowsHide:true, detached:true, stdio:['ignore', out, out],
        });
        child.once('error', error => console.error(error.message));
        child.unref();
      } finally { closeSync(out); }
    }
    const deadline = Date.now() + 45000;
    let ready = false;
    while (Date.now() < deadline) {
      await delay(250);
      const current = await health();
      if (current === 'ready') { ready = true; break; }
      if (current === 'other' || child?.exitCode && current === 'offline') break;
    }
    if (!ready) throw Error('Could not start STRATA. See ' + log);
  }
  console.log(entry);
  if (process.argv.includes('--no-browser')) return;
  const browser = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', entry], {
    windowsHide:true, detached:true, stdio:'ignore',
  });
  browser.once('error', error => { console.error(error.message); process.exitCode = 1; });
  browser.unref();
}

try {
  if (process.argv.includes('--serve')) await serve();
  else await launch();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
