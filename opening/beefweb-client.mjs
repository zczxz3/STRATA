import http from 'node:http';
import net from 'node:net';
import { Readable } from 'node:stream';

const probePath = '/api/__strata-identity';
const maxHeaderBytes = 8192;
const maxBodyBytes = 1024;
let pool;

function identityError() {
  return Object.assign(Error('无法确认此连接属于当前 STRATA 播放器。'), { code: 'ERR_STRATA_PLAYER_IDENTITY' });
}

// BeefWeb 0.10 returns a short, fixed-length 404 for this read-only probe.
// Consume it in full before Node's HTTP parser takes ownership of the same socket.
function identify(socket, port, marker, signal, callback) {
  let bytes = Buffer.alloc(0);
  let expectedBytes;
  let finished = false;
  const timer = setTimeout(() => finish(identityError()), 1500);
  const closed = () => finish(identityError());
  const aborted = () => finish(signal.reason instanceof Error ? signal.reason : identityError());
  function finish(error) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', aborted);
    socket.off('connect', connected).off('data', receive).off('error', finish).off('end', closed).off('close', closed);
    if (error) socket.destroy();
    callback(error, error ? undefined : socket);
  }
  function connected() {
    socket.setNoDelay(true);
    socket.write('GET ' + probePath + ' HTTP/1.1\r\nHost: 127.0.0.1:' + port + '\r\nConnection: keep-alive\r\n\r\n');
  }
  function receive(chunk) {
    if (bytes.length + chunk.length > maxHeaderBytes + maxBodyBytes) return closed();
    bytes = Buffer.concat([bytes, chunk]);
    if (expectedBytes === undefined) {
      const end = bytes.indexOf('\r\n\r\n');
      if (end < 0) {
        if (bytes.length >= maxHeaderBytes) closed();
        return;
      }
      if (end + 4 > maxHeaderBytes) return closed();
      const [status, ...lines] = bytes.toString('latin1', 0, end).split('\r\n');
      const headers = new Map();
      if (!/^HTTP\/1\.1 404(?: [^\r\n]*)?$/.test(status)) return closed();
      for (const line of lines) {
        const match = /^([!#$%&'*+.^_`|~0-9a-z-]+):[ \t]*([^\x00-\x08\x0a-\x1f\x7f]*)$/i.exec(line);
        if (!match) return closed();
        const name = match[1].toLowerCase();
        const value = match[2].trim();
        headers.set(name, headers.has(name) ? headers.get(name) + ',' + value : value);
      }
      const length = headers.get('content-length') ?? '';
      if (headers.get('x-strata-player') !== marker || !/^\d+$/.test(length) ||
          Number(length) > maxBodyBytes || headers.has('transfer-encoding') ||
          /(?:^|,)\s*close\s*(?:,|$)/i.test(headers.get('connection') || '')) return closed();
      expectedBytes = end + 4 + Number(length);
    }
    if (bytes.length > expectedBytes) return closed();
    if (bytes.length === expectedBytes) finish(null);
  }
  socket.once('connect', connected).on('data', receive).once('error', finish).once('end', closed).once('close', closed);
  if (signal?.aborted) return aborted();
  signal?.addEventListener('abort', aborted, { once: true });
}

function poolFor(port, marker) {
  if (pool?.port === port && pool.marker === marker) return pool;
  pool?.agent.destroy();
  const agent = new http.Agent({ keepAlive: true, maxSockets: 8, maxFreeSockets: 2, timeout: 5000 });
  agent.createConnection = (options, callback) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    identify(socket, port, marker, options.identitySignal, callback);
    // Returning a socket here would let the agent use it before the callback.
  };
  // http.Agent only counts sockets after an asynchronous createConnection finishes.
  // Count requests through close so a burst during the first proof also stays bounded.
  let active = 0;
  const waiting = new Set();
  function acquire(signal) {
    if (active < agent.maxSockets) { active++; return; }
    return new Promise((resolve, reject) => {
      function abort() { waiting.delete(start); reject(signal.reason); }
      function start() { waiting.delete(start); signal?.removeEventListener('abort', abort); resolve(); }
      waiting.add(start);
      signal?.addEventListener('abort', abort, { once: true });
    });
  }
  function release() {
    const next = waiting.values().next();
    if (next.done) active--;
    else next.value();
  }
  pool = { port, marker, agent, acquire, release };
  return pool;
}

function fetchError(error) {
  return new TypeError('fetch failed', { cause: error });
}

function webResponse(incoming, signal) {
  const status = incoming.statusCode;
  if (incoming.headers.location && [301, 302, 303, 307, 308].includes(status)) {
    throw fetchError(Error('播放器返回了重定向。'));
  }
  const empty = [204, 205, 304].includes(status);
  if (empty) incoming.resume();
  else if (signal) {
    const abortBody = () => incoming.destroy(signal.reason);
    signal.addEventListener('abort', abortBody, { once: true });
    incoming.once('close', () => signal.removeEventListener('abort', abortBody));
    if (signal.aborted) abortBody();
  }
  const headers = [];
  for (let i = 0; i < incoming.rawHeaders.length; i += 2) {
    headers.push([incoming.rawHeaders[i], incoming.rawHeaders[i + 1]]);
  }
  return new Response(empty ? null : Readable.toWeb(incoming), { status, headers });
}

export async function beefwebFetch(input, options = {}) {
  const marker = process.env.STRATA_PLAYER_MARKER;
  if (marker === undefined) return globalThis.fetch(input, options);
  const url = new URL(input);
  const port = process.env.STRATA_BEEFWEB_PORT;
  if (!/^[0-9a-f]{64}$/.test(marker) || !/^\d+$/.test(port || '') || Number(port) < 1 ||
      Number(port) > 65535 || url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || (url.port || '80') !== port ||
      url.username || url.password || !url.pathname.startsWith('/api/')) throw fetchError(identityError());
  const { signal, method = 'GET', body } = options;
  if (method !== 'GET' && method !== 'POST') throw new TypeError('不支持的播放器请求。');
  signal?.throwIfAborted();
  const headers = Object.fromEntries(new Headers(options.headers));
  const { agent, acquire, release } = poolFor(port, marker);
  await acquire(signal);
  let request;
  try {
    return await new Promise((resolve, reject) => {
      request = http.request(url, { agent, method, headers, signal, identitySignal: signal }, incoming => {
        try { resolve(webResponse(incoming, signal)); }
        catch (error) { incoming.destroy(); reject(error); }
      });
      request.once('upgrade', (_incoming, socket) => { socket.destroy(); reject(fetchError(identityError())); });
      request.once('close', release);
      request.on('error', error => reject(signal?.aborted ? signal.reason : fetchError(error)));
      request.end(body);
    });
  } catch (error) {
    if (request) request.destroy();
    else release();
    throw error;
  }
}
