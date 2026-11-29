import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import test from 'node:test';
import { beefwebFetch } from '../opening/beefweb-client.mjs';

const marker = 'bc'.repeat(32);
const probe = '/api/__strata-identity';
const identityRejected = error => error.cause?.code === 'ERR_STRATA_PLAYER_IDENTITY';

function setEnv(t, key, value) {
  const previous = process.env[key];
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

function proof(res, overrides = {}) {
  res.writeHead(404, { 'X-Strata-Player': marker, 'Content-Length': 2, ...overrides }).end('{}');
}

async function fixture(t, handle) {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({ socket: req.socket, url: req.url, method: req.method });
    handle(req, res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = String(server.address().port);
  setEnv(t, 'STRATA_BEEFWEB_PORT', port);
  setEnv(t, 'STRATA_PLAYER_MARKER', marker);
  t.after(() => {
    server.closeAllConnections();
    return server.listening ? new Promise(resolve => server.close(resolve)) : undefined;
  });
  return { server, requests, url: 'http://127.0.0.1:' + port + '/api/' };
}

test('a split proof completes before the first API request; later reads and writes reuse that socket', async t => {
  const { requests, url } = await fixture(t, (req, res) => {
    if (req.url === probe) {
      assert.equal(req.headers['x-strata-player'], undefined);
      res.writeHead(404, { 'X-Strata-Player': marker, 'Content-Length': 2 });
      res.write('{');
      setTimeout(() => res.end('}'), 20);
    } else if (req.method === 'POST') {
      req.setEncoding('utf8');
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => res.end(body));
    } else res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"playing":true}');
  });
  const first = await beefwebFetch(url + 'player');
  assert.equal(first.headers.get('content-type'), 'application/json');
  assert.deepEqual(await first.json(), { playing: true });
  const next = await beefwebFetch(url + 'player', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"volume":0}' });
  assert.deepEqual(await next.json(), { volume: 0 });
  assert.deepEqual(requests.map(x => [x.method, x.url]), [['GET', probe], ['GET', '/api/player'], ['POST', '/api/player']]);
  assert.equal(new Set(requests.map(x => x.socket)).size, 1);
});

test('each concurrent connection proves its own identity', async t => {
  const { requests, url } = await fixture(t, (req, res) => {
    if (req.url === probe) proof(res);
    else setTimeout(() => res.writeHead(204).end(), 10);
  });
  await Promise.all(Array.from({ length: 12 }, async () => assert.equal((await beefwebFetch(url + 'player')).status, 204)));
  const sockets = new Set(requests.map(item => item.socket));
  assert.ok(sockets.size > 1 && sockets.size <= 8);
  for (const socket of sockets) {
    const paths = requests.filter(item => item.socket === socket).map(x => x.url);
    assert.equal(paths[0], probe);
    assert.ok(paths.slice(1).every(path => path === '/api/player'));
  }
});

test('a closed connection is verified again before a write', async t => {
  let proofs = 0;
  const { requests, url } = await fixture(t, (req, res) => {
    if (req.url === probe) proof(res, { 'X-Strata-Player': ++proofs === 1 ? marker : 'f'.repeat(64) });
    else res.writeHead(204, { Connection: 'close' }).end();
  });
  assert.equal((await beefwebFetch(url + 'player')).status, 204);
  await assert.rejects(beefwebFetch(url + 'player/next', { method: 'POST' }), identityRejected);
  assert.deepEqual(requests.map(x => x.url), [probe, '/api/player', probe]);
});

test('a missing marker, wrong marker, ambiguous length, wrong status or closing proof blocks all writes', async t => {
  const handlers = [
    res => res.writeHead(404, { 'Content-Length': 0 }).end(),
    res => proof(res, { 'X-Strata-Player': 'd'.repeat(64) }),
    res => res.writeHead(404, { 'X-Strata-Player': marker, 'Transfer-Encoding': 'chunked' }).end('{}'),
    res => res.writeHead(200, { 'X-Strata-Player': marker, 'Content-Length': 0 }).end(),
    res => proof(res, { Connection: 'close' }),
    res => proof(res, { 'X-Long-Header': 'x'.repeat(9000) }),
    res => res.writeHead(404, { 'X-Strata-Player': marker, 'Content-Length': 1025 }).end('x'.repeat(1025)),
    res => { res.writeHead(404, { 'X-Strata-Player': marker, 'Content-Length': 37 }); res.write('x'); setImmediate(() => res.destroy()); },
  ];
  let current;
  const { requests, url } = await fixture(t, (_req, res) => current(res));
  for (current of handlers) {
    await assert.rejects(beefwebFetch(url + 'playlists/remove/sentinel', { method: 'POST' }), identityRejected);
  }
  assert.deepEqual(requests.map(x => x.url), handlers.map(() => probe));
});

test('abort during a pending proof closes that connection without dispatching the action', async t => {
  let reached, closed;
  const pending = new Promise(resolve => { reached = resolve; });
  const { requests, url } = await fixture(t, (req, _res) => { closed = once(req.socket, 'close'); reached(); });
  const controller = new AbortController();
  const result = beefwebFetch(url + 'player/play', { method: 'POST', signal: controller.signal });
  await pending;
  controller.abort();
  await assert.rejects(result, { name: 'AbortError' });
  await closed;
  assert.deepEqual(requests.map(x => x.url), [probe]);
});

test('a falsy abort reason also discards the unverified connection', async t => {
  let reached, closed;
  const pending = new Promise(resolve => { reached = resolve; });
  const { requests, url } = await fixture(t, (req, res) => {
    if (closed) return proof(res, { 'X-Strata-Player': '0'.repeat(64) });
    closed = once(req.socket, 'close');
    reached();
  });
  const controller = new AbortController();
  const result = beefwebFetch(url + 'player/next', { method: 'POST', signal: controller.signal });
  await pending;
  controller.abort(null);
  await result.then(() => assert.fail('the write was accepted'), reason => assert.equal(reason, null));
  await closed;
  await assert.rejects(beefwebFetch(url + 'playlists'), identityRejected);
  assert.deepEqual(requests.map(x => x.url), [probe, probe]);
});

test('the proof has its own deadline and ECONNREFUSED remains recognizable by connect()', async t => {
  const { server, requests, url } = await fixture(t, () => {});
  await assert.rejects(beefwebFetch(url + 'player'), identityRejected);
  assert.deepEqual(requests.map(x => x.url), [probe]);
  await new Promise(resolve => server.close(resolve));
  await assert.rejects(beefwebFetch(url + 'player'), error => error.cause?.code === 'ECONNREFUSED');
});

test('aborting after headers interrupts the body, and artwork can be cancelled directly', async t => {
  let ended;
  const { requests, url } = await fixture(t, (req, res) => {
    if (req.url === probe) return proof(res);
    ended = once(req.socket, 'close');
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': 500 });
    res.write('image prefix');
  });
  const controller = new AbortController();
  const artwork = await beefwebFetch(url + 'artwork/1', { signal: controller.signal });
  const body = artwork.arrayBuffer();
  controller.abort();
  await assert.rejects(body, { name: 'AbortError' });
  await ended;
  const other = await beefwebFetch(url + 'artwork/2');
  await other.body.cancel();
  await ended;
  assert.deepEqual(requests.map(item => item.url), [probe, '/api/artwork/1', probe, '/api/artwork/2']);
});

test('a redirected API response never follows its Location', async t => {
  const { requests, url } = await fixture(t, (req, res) => {
    if (req.url === probe) return proof(res);
    res.writeHead(307, { Location: '/outside' }).end();
  });
  await assert.rejects(beefwebFetch(url + 'player', { method: 'POST', redirect: 'error' }), TypeError);
  assert.deepEqual(requests.map(item => item.url), [probe, '/api/player']);
});

test('cancelling a queued write never consumes a socket or issues an action', async t => {
  let reached;
  const full = new Promise(resolve => { reached = resolve; });
  const held = [];
  const { requests, url } = await fixture(t, (req, res) => {
    if (req.url === probe) return proof(res);
    held.push(res);
    if (held.length === 8) reached();
  });
  const reads = Promise.all(Array.from({ length: 8 }, () => beefwebFetch(url + 'player')));
  await full;
  const controller = new AbortController();
  const queued = beefwebFetch(url + 'player/next', { method: 'POST', signal: controller.signal });
  controller.abort();
  await assert.rejects(queued, { name: 'AbortError' });
  for (const response of held) response.writeHead(204).end();
  await reads;
  assert.equal(requests.filter(item => item.url === probe).length, 8);
  assert.ok(requests.every(item => item.method === 'GET'));
});

test('idle sockets expire while active imports can wait longer than five seconds', { timeout: 11000 }, async t => {
  let idleClosed;
  const { server, requests, url } = await fixture(t, (req, res) => {
    if (req.url === probe) return proof(res);
    if (req.method === 'POST') return setTimeout(() => res.writeHead(204).end(), 5700);
    idleClosed = once(req.socket, 'close');
    res.writeHead(204).end();
  });
  server.keepAliveTimeout = 20000;
  const importing = beefwebFetch(url + 'playlists/add', { method: 'POST', signal: AbortSignal.timeout(9000) });
  await beefwebFetch(url + 'player');
  await idleClosed;
  assert.equal((await importing).status, 204);
  assert.equal(requests.length, 4);
});

test('invalid configuration and unrelated destinations are rejected before connecting', async t => {
  const { requests, url } = await fixture(t, (_req, res) => proof(res));
  const expected = identityRejected;
  for (const input of [url.replace('127.0.0.1', 'localhost'), url.replace('http:', 'https:'), url.replace('/api/', '/unrelated')]) {
    await assert.rejects(beefwebFetch(input), expected);
  }
  process.env.STRATA_PLAYER_MARKER = '';
  await assert.rejects(beefwebFetch(url + 'player'), expected);
  assert.equal(requests.length, 0);
});

test('without a marker the development client uses the existing global fetch and its options', async t => {
  setEnv(t, 'STRATA_PLAYER_MARKER', undefined);
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response('development'));
  const options = { redirect: 'error', signal: AbortSignal.timeout(1000) };
  assert.equal(await (await beefwebFetch('http://unused.invalid/api/player', options)).text(), 'development');
  assert.deepEqual(mock.mock.calls[0].arguments, ['http://unused.invalid/api/player', options]);
});
