import assert from 'node:assert/strict';
import {cp, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {setupPlayer} from '../release/setup-player.mjs';

const legacyPort = 8891;
const header = 'X-Strata-Player';
const config = 'foobar2000/profile/beefweb/config.json';
const playlist = 'foobar2000/profile/playlists-v2/test.fpl';

async function fixture(t) {
  const temp = await mkdtemp(join(tmpdir(), 'strata-directory-test-'));
  const keys = ['STRATA_BEEFWEB_PORT', 'STRATA_PLAYER_MARKER', 'STRATA_PLAYER_EXE', 'BEEFWEB_CONFIG_FILE'];
  const original = new Map(keys.map(key => [key, process.env[key]]));
  t.after(async () => {
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(temp, {recursive: true, force: true});
  });
  const a = join(temp, '旧目录');
  for (const directory of ['beefweb', 'playlists-v2', 'user-components-x64/foo_beefweb'])
    await mkdir(join(a, 'foobar2000/profile', directory), {recursive: true});
  for (const file of ['portable_mode_enabled', 'foobar2000.exe', 'profile/user-components-x64/foo_beefweb/foo_beefweb.dll'])
    await writeFile(join(a, 'foobar2000', file), '');
  const initial = {allowRemote: false, port: legacyPort, musicDirs: ['saved setting'], responseHeaders: {'X-Custom': 'retained'}};
  await writeFile(join(a, config), JSON.stringify(initial));
  await writeFile(join(a, playlist), '甲\n乙');
  return {a, b: join(temp, '新目录'), initial};
}

test('moving an initialized copy preserves its playlist but gives it a different player identity', async t => {
  const {a, b, initial} = await fixture(t);
  await setupPlayer(a, legacyPort);
  const configA = await readFile(join(a, config), 'utf8');
  const first = JSON.parse(configA);
  assert.match(first.responseHeaders[header], /^[0-9a-f]{64}$/);
  assert.deepEqual(first.musicDirs, initial.musicDirs);
  assert.equal(first.responseHeaders['X-Custom'], 'retained');
  assert.notEqual(first.port, legacyPort);
  await cp(a, b, {recursive: true});
  await setupPlayer(b, legacyPort);
  const configB = await readFile(join(b, config), 'utf8');
  const second = JSON.parse(configB);
  assert.notEqual(second.responseHeaders[header], first.responseHeaders[header]);
  assert.equal(process.env.STRATA_PLAYER_MARKER, second.responseHeaders[header]);
  assert.equal(process.env.STRATA_BEEFWEB_PORT, String(second.port));
  assert.equal(process.env.BEEFWEB_CONFIG_FILE, join(b, config));
  assert.equal(await readFile(join(a, config), 'utf8'), configA);
  assert.equal(await readFile(join(b, playlist), 'utf8'), '甲\n乙');
  await setupPlayer(b, legacyPort);
  assert.equal(await readFile(join(b, config), 'utf8'), configB);
});

test('an occupied saved port is replaced without sending a library or playback command', async t => {
  const {a} = await fixture(t);
  await setupPlayer(a, legacyPort);
  const saved = JSON.parse(await readFile(join(a, config), 'utf8'));
  const seen = [];
  const other = createServer((req, res) => {
    seen.push([req.method, req.url]);
    res.writeHead(404, {[header]: 'foreign'}).end('different player');
  });
  await new Promise((resolve, reject) => other.once('error', reject).listen(saved.port, '127.0.0.1', resolve));
  t.after(() => { other.closeAllConnections(); return new Promise(resolve => other.close(resolve)); });
  await setupPlayer(a, legacyPort);
  assert.notEqual(Number(process.env.STRATA_BEEFWEB_PORT), saved.port);
  assert.equal(process.env.STRATA_PLAYER_MARKER, saved.responseHeaders[header]);
  assert.deepEqual(seen, [['GET', '/api/__strata-identity']]);
  assert.equal(await readFile(join(a, playlist), 'utf8'), '甲\n乙');
});

test('unrecognized player settings are preserved', async t => {
  const {a, initial} = await fixture(t);
  const custom = JSON.stringify({...initial, allowRemote: true});
  await writeFile(join(a, config), custom);
  await assert.rejects(setupPlayer(a, legacyPort), /existing foobar2000 folder/);
  assert.equal(await readFile(join(a, config), 'utf8'), custom);
});
