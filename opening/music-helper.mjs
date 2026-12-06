import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

// Only the public STRATA port is stored in playlists. A private helper may
// restart on another port after its last operation has completed.
export function createMusicHelper(profile, directory, ensureDependencies, idleMs = 60_000) {
  let pending, child, stopping, timer, closed = false, users = 0, revision = 0;

  function schedule() {
    clearTimeout(timer);
    if (closed || users || !child) return;
    const proc = child, ticket = revision;
    timer = setTimeout(() => {
      if (proc.connected) proc.send({checkIdle:ticket}, () => {});
    }, idleMs).unref();
  }

  async function ready() {
    if (closed) throw Error('Server closed');
    if (!pending) pending = (async () => {
      await stopping;
      await ensureDependencies();
      if (closed) throw Error('Server closed');
      const key = randomBytes(32).toString('hex');
      const proc = fork(join(directory, 'bridge.js'), ['--data', profile, '--port', '0'], {
        cwd:directory, execArgv:['--dns-result-order=ipv4first'], env:{...process.env, STRATA_CHILD_KEY:key},
        stdio:['ignore','ignore','ignore','ipc'], windowsHide:true,
      });
      child = proc;
      return await new Promise((resolve, reject) => {
        const deadline = setTimeout(() => proc.kill(), 20000);
        proc.on('message', msg => {
          if (child !== proc) return;
          if (Number.isInteger(msg?.port)) {
            clearTimeout(deadline);
            resolve({port:msg.port, key});
          } else if (msg?.idleTicket === revision && !users && !closed) {
            if (!msg.canExit) return schedule();
            stopping = new Promise(done => proc.once('close', done));
            child = pending = undefined;
            proc.kill();
          }
        });
        proc.once('error', reject);
        proc.once('close', () => {
          clearTimeout(deadline);
          if (child === proc) child = pending = undefined;
          reject(Error('Online helper exited'));
        });
      });
    })().catch(error => { pending = undefined; throw error; });
    return pending;
  }

  // Keep the same worker for the entire operation, including streamed bodies.
  async function using(run) {
    clearTimeout(timer);
    users++;
    revision++;
    try {
      const {port, key} = await ready();
      function url(path, params = {}) {
        if (typeof path!=='string' || !path.startsWith('/') || path.startsWith('//') || /[?#\\]/.test(path))
          throw Error('Expected an online bridge path.');
        const endpoint = new URL('http://127.0.0.1:' + port);
        endpoint.pathname = path;
        endpoint.search = new URLSearchParams({ ...params, k:key });
        return endpoint;
      }
      return await run(url);
    } finally { users--; schedule(); }
  }

  function json(path, params, lookupSignal) {
    const signal = lookupSignal ? AbortSignal.any([lookupSignal, AbortSignal.timeout(6500)]) : AbortSignal.timeout(90000);
    return using(async url => {
      const response = await fetch(url(path, params), {redirect:'error', signal});
      if (!response.ok) {
        await response.body?.cancel();
        throw Object.assign(Error('Music service unavailable'), {status:response.status});
      }
      return response.json();
    });
  }
  return {using, json, close() { closed = true; clearTimeout(timer); child?.kill(); }};
}
