import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createMusicHelper } from '../opening/music-helper.mjs';

const idle = 120;
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function exited(pid) {
  for (let n = 0; n < 120 && alive(pid); n++) await delay(25);
  assert.equal(alive(pid), false, 'idle worker should exit');
}

test('active stream, idle seek, independent guest, QR and external login window', async t => {
  const root = await mkdtemp(join(tmpdir(), 'strata-helper-test-'));
  t.after(() => rm(root, {recursive:true, force:true, maxRetries:5, retryDelay:80}));
  const worker = join(root, 'online-runtime');
  await mkdir(worker);
  const original = new URL('../opening/', import.meta.url);
  for (const file of ['music-providers.mjs','catalog-sites.mjs','online-comments.mjs','online-runtime/bridge.js','online-runtime/cdn-body.js'])
    await copyFile(new URL(file, original), join(root,file));

  const audio = Buffer.from('fLaC0123456789abcdef');
  const cdn = createServer(async (req, res) => {
    const [,a,b] = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range);
    const bytes = audio.subarray(+a,+b+1);
    res.writeHead(206, {'Content-Range':`bytes ${a}-${b}/${audio.length}`, 'Content-Length':bytes.length});
    res.write(bytes.subarray(0,1));
    await delay(idle * 3);
    res.end(bytes.subarray(1));
  });
  await new Promise(resolve => cdn.listen(0,'127.0.0.1',resolve));
  t.after(() => { cdn.closeAllConnections(); cdn.close(); });
  await writeFile(join(worker,'qq.js'), 'module.exports = () => ({status:()=>({})})');
  // Replace only external provider adapters. Both IPC endpoints and the Range relay are production code.
  await writeFile(join(worker,'kugou.js'), `
    module.exports = () => ({
      status:()=>({pid:process.pid}),
      stream:()=>({url:'http://127.0.0.1:${cdn.address().port}',size:${audio.length},kind:'flac'}),
      routes:{
        '/kg/qr':()=>({key:'test-key'}),
        '/kg/qr/check':q=>({state:q.get('id')==='test-key'?'wait':'error'}),
        '/kg/search':()=>{ const now = Date.now(); Date.now = () => now + 360000; return [] }
      }
    })
  `);
  await writeFile(join(worker,'kuwo-account.js'), `
    module.exports = () => { let window = false; return {
      status:()=>({window}), open:()=>({window:window=true}), logout:()=>({window:window=false})
    } }
  `);
  const account = createMusicHelper(join(root,'account'),worker,() => {},idle);
  const guest = createMusicHelper(join(root,'guest'),worker,() => {},idle);
  t.after(() => { account.close(); guest.close(); });
  const pid = async helper => (await helper.json('/status')).kugou.pid;
  const [first, again, guestPid] = await Promise.all([pid(account),pid(account),pid(guest)]);
  assert.equal(first,again);
  assert.notEqual(first,guestPid);
  const read = (range) => account.using(async url => {
    const reply = await fetch(url('/kg/play/'+'a'.repeat(32)), {headers:{Range:range}});
    assert.equal(reply.status,206);
    return Buffer.from(await reply.arrayBuffer());
  });
  assert.deepEqual(await read('bytes=0-19'),audio);
  await exited(guestPid);
  await exited(first);
  const next = await pid(account);
  assert.notEqual(next,first);
  assert.deepEqual(await read('bytes=7-12'), audio.subarray(7,13));
  const code = await account.json('/kg/qr');
  await delay(idle * 3);
  assert.equal(alive(next),true);
  assert.equal((await account.json('/kg/qr/check',{id:code.key})).state,'wait');
  await account.json('/kg/search'); // fast-forward just this fixture worker's QR lifetime
  await account.json('/kuwo/open');
  await delay(idle * 3);
  assert.equal(alive(next),true);
  await account.json('/kuwo/logout');
  await exited(next);
});
