import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { nativeExecutable } from './native-helper.mjs';

const source = fileURLToPath(new URL('./native/PlaybackMeter.cs', import.meta.url));
const bundled = fileURLToPath(new URL('../dist/native', import.meta.url));

export function createPlaybackMeter(player) {
  const clients = new Set();
  let child, starting;

  function broadcast(line) {
    for (const res of clients) {
      if (!res.writableNeedDrain) res.write(line + '\n');
    }
  }

  function unavailable() {
    broadcast('-1');
    for (const res of clients) res.end();
    clients.clear();
  }

  async function start() {
    if (process.platform !== 'win32') return unavailable();
    const data = process.env.STRATA_DATA_DIR || join(process.env.LOCALAPPDATA || homedir(), 'STRATA');
    const helper = await nativeExecutable(join(data, 'cache', 'playback-meter'), source, ['/target:exe'], bundled);
    if (!clients.size) return;
    const worker = spawn(helper, [player], {windowsHide:true, stdio:['pipe','pipe','ignore']});
    child = worker;
    const output = createInterface({input:worker.stdout});
    output.on('line', line => {
      if (child === worker && /^(?:-1|\d{1,7})$/.test(line)) broadcast(line);
    });
    function stopped() {
      if (child !== worker) return;
      child = undefined;
      unavailable();
    }
    worker.once('error', stopped);
    worker.once('close', stopped);
  }

  function stop() {
    const worker = child;
    child = undefined;
    worker?.kill();
  }

  return {
    subscribe(res) {
      res.writeHead(200, {'Content-Type':'text/plain; charset=utf-8', 'Cache-Control':'no-store, no-transform'});
      res.flushHeaders();
      clients.add(res);
      res.once('close', () => {
        clients.delete(res);
        if (!clients.size) stop();
      });
      if (!child && !starting) starting = start().catch(unavailable).finally(() => { starting = undefined; });
    },
    dispose() {
      stop();
      for (const res of clients) res.end();
      clients.clear();
    },
  };
}
