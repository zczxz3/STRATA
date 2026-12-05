import { fork, spawn } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import lockfile from 'proper-lockfile';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createPlaybackSources, streamParams } from './playback-source.mjs';
import { createPlaybackBuffer } from './playback-buffer.mjs';
import { validId } from './music-providers.mjs';
import { streamPrefix } from './bridge-paths.mjs';
import {createCatalogAudio,publicAudioId} from './catalog-audio.mjs';
export { validId };

const directory = fileURLToPath(new URL('./online-runtime/', import.meta.url));
const data = join(process.env.STRATA_DATA_DIR || join(process.env.LOCALAPPDATA || homedir(), 'STRATA'), 'online');
const tracks = join(data, 'tracks');
const cache = new Map();
const recordPath = (provider, id) => join(tracks, provider + '-' + id + '.json');

function readRecord(provider, id, forWrite = false) {
  const key = provider + ':' + id;
  const path = recordPath(provider,id);
  let stat, record;
  try {
    stat = statSync(path,{bigint:true,throwIfNoEntry:false});
    if (!stat) return null;
    const cached = cache.get(key);
    if (cached && cached.ino===stat.ino && cached.mtime===stat.mtimeNs && cached.size===stat.size) return cached.record;
    record = JSON.parse(readFileSync(path,'utf8'));
  } catch (error) {
    if (error instanceof SyntaxError || error.code==='ENOENT' || (!forWrite && error.code)) return null;
    throw error;
  }
  if (record?.provider!==provider || record.id!==id || typeof record.ticket!=='string' ||
      !/^[a-f0-9]{32}$/.test(record.ticket) ||
      ['title','artist','album','cover'].some(field=>record[field]!=null && typeof record[field]!=='string')) return null;
  if (cache.size >= 2000) cache.delete(cache.keys().next().value);
  cache.set(key,{ino:stat.ino,mtime:stat.mtimeNs,size:stat.size,record});
  return record;
}

function streamTicket(record,guest) {
  return guest ? createHmac('sha256',record.ticket).update('STRATA guest playback').digest('hex').slice(0,32) : record.ticket;
}
function recordAtPath(path) {
  if (!path.startsWith(streamPrefix)) return null;
  const parts = path.slice(streamPrefix.length).split('/');
  const guest=parts[0]==='guest';
  if(guest)parts.shift();
  const [provider, id, ticket] = parts;
  if (parts.length !== 3 || !(validId(provider,id) || publicAudioId(provider,id)) || !/^[a-f0-9]{32}$/.test(ticket)) return null;
  const record = readRecord(provider,id);
  if(!record || streamTicket(record,guest)!==ticket)return null;
  return guest ? {...record,guest:true} : record;
}

export function onlineRecord(url) {
  const local = /^http:\/\/127\.0\.0\.1:\d+(\/.*)$/.exec(url);
  return local ? recordAtPath(local[1]) : null;
}

export function savedKuGouAudioId(id) {
  const record = validId('kg',id) && readRecord('kg',id);
  return record?.provider==='kg' && record.id===id ? record.audioId : undefined;
}

function mergeMetadata(record,track,fromShare) {
  const values = {
    title:track.title === record.id ? '' : track.title,
    artist:track.artist ?? track.artists?.filter(Boolean).join(' / '),
    album:track.album, cover:track.cover,
    duration:Number.isFinite(track.ms) && track.ms>0 ? track.ms/1000 : 0,
  };
  if (record.provider==='kg') {
    for (const field of ['albumId','audioId']) {
      if (/^[1-9]\d{0,23}$/.test(String(track[field]))) values[field]=String(track[field]);
    }
  }
  let updated=record;
  for (const [field,value] of Object.entries(values)) {
    const previous=record[field];
    if (!value || previous===value) continue;
    const placeholder=(field==='title' && previous===record.id) ||
      (['albumId','audioId'].includes(field) && previous==='0');
    if (fromShare && previous && !placeholder) continue;
    if (updated===record) updated={...record};
    updated[field]=value;
  }
  return updated;
}

async function saveRecord(provider, track, create, fromShare) {
  const id = String(track.id);
  if (!(validId(provider,id) || publicAudioId(provider,id))) throw Error('Invalid track id');
  const known=readRecord(provider,id,true);
  if (known ? mergeMetadata(known,track,fromShare)===known : !create) return known;
  if (!known) await mkdir(tracks,{recursive:true});
  const path=recordPath(provider,id);
  const release=await lockfile.lock(path,{realpath:false,retries:{retries:12,minTimeout:15,maxTimeout:250,randomize:true}});
  try {
    // A search, an archive import or a second local bridge can update the same ticket.
    const current=readRecord(provider,id,true);
    if (!create && !current) return null;
    const updated=mergeMetadata(current || {provider,id,ticket:randomBytes(16).toString('hex'),
      title:id,artist:'',album:'',duration:0,cover:''},track,fromShare);
    if (updated!==current) {
      const tmp=join(tracks,randomUUID()+'.tmp');
      try {
        await writeFile(tmp,JSON.stringify(updated),{flag:'wx'});
        await rename(tmp,path);
      } finally { await rm(tmp,{force:true}); }
    }
    return updated;
  } finally {
    await release();
  }
}

export function refreshSavedTrack(provider,track,{fromShare=false}={}) {
  return saveRecord(provider,track,false,fromShare);
}

export async function trackLink(provider, track, port, {fromShare=false,guest=false}={}) {
  const record=await saveRecord(provider,track,true,fromShare);
  return 'http://127.0.0.1:' + port + streamPrefix + (guest?'guest/':'') + provider + '/' + record.id + '/' + streamTicket(record,guest);
}

export async function onlineCover(record, res) {
  try {
    const image = new URL(record.cover);
    if (!['https:', 'http:'].includes(image.protocol) || !/^(?:[a-z0-9-]+\.)+(?:126\.net|gtimg\.cn|kugou\.com)$/.test(image.hostname)) return false;
    image.protocol = 'https:';
    const response = await fetch(image, { redirect:'error', signal:AbortSignal.timeout(5000) });
    const mime = (response.headers.get('content-type') || '').split(';')[0].replace(/^image\/jpg$/i, 'image/jpeg');
    if (!response.ok || !/^image\/(jpeg|png|webp)$/.test(mime)) { await response.body?.cancel(); return false; }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 5 * 1024 * 1024) return false;
      chunks.push(chunk);
    }
    res.writeHead(200, {'content-type':mime}).end(Buffer.concat(chunks));
    return true;
  } catch { return false; }
}

async function installIfNeeded() {
  const modules = join(directory, 'node_modules');
  const {dependencies} = JSON.parse(readFileSync(join(directory,'package.json'),'utf8'));
  if (Object.keys(dependencies).every(name => existsSync(join(modules, name, 'package.json')))) return;
  await new Promise((resolve, reject) => {
    const child = spawn('cmd.exe', ['/d', '/c', 'npm.cmd ci --omit=dev --ignore-scripts --no-fund --no-audit'], { cwd: directory, stdio: 'ignore', windowsHide: true });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(Error('Online dependencies unavailable')));
  });
}
let installation;
export function ensureOnlineDependencies(){
  installation ??= installIfNeeded().catch(error=>{installation=undefined;throw error;});
  return installation;
}

// Each Vite server owns its helper. Native playlists store only one per-track capability
// on the stable STRATA address. The private port and its administrative key may rotate.
function musicHelper(profile) {
  let pending, child, closed = false;
  function ready() {
    if (closed) throw Error('Server closed');
    if (!pending) pending = (async () => {
      await ensureOnlineDependencies();
      if (closed) throw Error('Server closed');
      const key = randomBytes(32).toString('hex');
      // Prefer the working IPv4 route for dual-stack music hosts. IPv6-only
      // hosts are still reachable and the desktop process keeps its DNS order.
      const proc = fork(join(directory, 'bridge.js'), ['--data', profile, '--port', '0'], {
        cwd:directory, execArgv:['--dns-result-order=ipv4first'], env:{...process.env, STRATA_CHILD_KEY:key},
        stdio:['ignore','ignore','ignore','ipc'], windowsHide:true
      });
      child = proc;
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => proc.kill(), 20000);
        proc.once('message', message => { clearTimeout(timer); resolve({ port: message.port, key }); });
        proc.once('error', reject);
        proc.once('exit', () => { clearTimeout(timer); if (child === proc) { child = undefined; pending = undefined; } reject(Error('Online helper exited')); });
      });
    })().catch(error => { pending = undefined; throw error; });
    return pending;
  }
  async function url(path, params = {}) {
    if (typeof path!=='string' || !path.startsWith('/') || path.startsWith('//') || /[?#\\]/.test(path))
      throw Error('Expected an online bridge path. Pass query parameters separately.');
    const {port, key} = await ready();
    // The helper owns the origin; an adapter supplies only the path and query.
    const endpoint = new URL('http://127.0.0.1:' + port);
    endpoint.pathname = path;
    endpoint.search = new URLSearchParams({ ...params, k: key });
    return endpoint;
  }
  async function json(path, params, lookupSignal) {
    const signal = lookupSignal
      ? AbortSignal.any([lookupSignal, AbortSignal.timeout(6500)])
      : AbortSignal.timeout(90000);
    const response = await fetch(await url(path, params), { redirect: 'error', signal });
    if (!response.ok) {
      await response.body?.cancel();
      throw Object.assign(Error('Music service unavailable'), {status:response.status});
    }
    return response.json();
  }
  return {url,json,close(){closed=true;child?.kill();}};
}

export function onlineRuntime() {
  const account=musicHelper(data);
  // Only search and audio requests can reach this profile. QR sessions live in the account helper.
  const anonymous=musicHelper(join(data,'anonymous-playback'));
  const sources=createPlaybackSources(account.json, join(data,'opened-streams'));
  const catalogAudio=createCatalogAudio();
  const buffered=createPlaybackBuffer();
  const bufferKey=record=>JSON.stringify([!!record.guest,record.provider,record.id,record.ticket,record.albumId,record.audioId,
    record.title,record.artist,record.album]);
  let generation=0;
  async function guestAvailable(track,signal){
    if(publicAudioId(track.provider,track.id))return catalogAudio.checkPublic(track,signal);
    if(!validId(track.provider,track.id))return false;
    const endpoint=await anonymous.url('/'+track.provider+'/play/'+track.id,streamParams(track));
    const deadline=AbortSignal.timeout(6500);
    const head=await fetch(endpoint,{method:'HEAD',redirect:'manual',signal:signal?AbortSignal.any([deadline,signal]):deadline});
    return head.status===200 && /^audio\//.test(head.headers.get('content-type')) && Number(head.headers.get('content-length'))>0;
  }
  const playback={...sources,
    async prepare(track,signal){
      if(publicAudioId(track.provider,track.id))return catalogAudio.prepare(track,signal);
      if(track.guest)return await guestAvailable(track,signal) ? track : null;
      return sources.prepare(track);
    },
    selected(track){return track.guest || publicAudioId(track.provider,track.id) ? track : sources.selected(track);},
    clear() {generation++;buffered.clear();sources.clear();}
  };
  return {
    close() { playback.clear(); catalogAudio.close(); account.close(); anonymous.close(); },
    json:account.json, playback, guest:{json:anonymous.json,available:guestAvailable},
    bufferedAudio(record) {return buffered.read(bufferKey(record));},
    async media(req, res, analysis) {
      if (!['HEAD','GET'].includes(req.method)) return res.writeHead(405).end();
      const record = analysis?.record || recordAtPath(req.url.split('?')[0]);
      if (!record) return res.writeHead(404).end();
      const atOpen=generation;
      const key=bufferKey(record);
      let fromBuffer=false;
      const abort = new AbortController();
      const cancel = () => abort.abort();
      res.once('close', cancel);
      const timer = setTimeout(cancel, 60000);
      async function openStream(source, signal) {
        const params = {title:source.title,artist:source.artist,album:source.album,...streamParams(source)};
        const helper=record.guest ? anonymous : account;
        const endpoint = await helper.url('/' + source.provider + '/play/' + source.id, params);
        if (analysis) endpoint.searchParams.set('analysis','1');
        // Bound the wait for headers separately from the lifetime of the song.
        const connecting = new AbortController();
        const stopConnecting = () => connecting.abort(signal.reason);
        signal.throwIfAborted();
        signal.addEventListener('abort',stopConnecting,{once:true});
        const deadline = setTimeout(() => connecting.abort(), 6500);
        try {
          const options={headers: !analysis && req.headers.range ? {range:req.headers.range} : {},
            redirect:'manual', signal:AbortSignal.any([abort.signal,connecting.signal])};
          const reuse=!analysis && req.method==='GET' && atOpen===generation && buffered.nativeRead(key,req.headers.range);
          if (reuse) {
            const head=await fetch(endpoint,{...options,method:'HEAD'});
            const response=reuse(head);
            if (response) {fromBuffer=true;return response;}
            if ([401,403,404,410,428].includes(head.status)) return head;
          }
          fromBuffer=false;
          return await fetch(endpoint,{...options,method:req.method});
        } finally {
          clearTimeout(deadline);
          signal.removeEventListener('abort',stopConnecting);
        }
      }
      try {
        const options={range:analysis ? undefined : req.headers.range, analysis:!!analysis, signal:abort.signal,method:req.method};
        const upstream = publicAudioId(record.provider,record.id)
          ? await catalogAudio.open(record,options)
          : record.guest ? await openStream(record,abort.signal) : await playback.open(record,openStream,options);
        if (analysis) {
          if (!upstream.ok || !upstream.body) { await upstream.body?.cancel(); return res.writeHead(upstream.status===428 ? 428 : 502).end(); }
          const length = upstream.headers.get('content-length');
          if (Number(length) > analysis.maxBytes) { await upstream.body.cancel(); return res.writeHead(413).end(); }
          res.writeHead(200, { 'content-type': 'application/octet-stream', ...(length ? {'content-length':length} : {}) });
          await pipeline(Readable.fromWeb(upstream.body), async function* (chunks) {
            let received = 0;
            for await (const chunk of chunks) {
              received += chunk.length;
              if (received > analysis.maxBytes) throw Error('Audio exceeds analysis limit');
              yield chunk;
            }
          }, res, {signal:abort.signal});
          return;
        }
        clearTimeout(timer);
        const headers = {};
        for (const key of ['content-type','accept-ranges','content-length','content-range','location'])
          if (upstream.headers.has(key)) headers[key] = upstream.headers.get(key);
        res.writeHead(upstream.status, headers);
        if (atOpen===generation && [302,401,403,404,410,428].includes(upstream.status)) buffered.forget(key);
        const collect=!fromBuffer && atOpen===generation && upstream.ok ? buffered.capture(key,upstream) : null;
        if (collect) {
          const tap=new Transform({transform(chunk,_encoding,done){collect(chunk);done(null,chunk);}});
          await pipeline(Readable.fromWeb(upstream.body),tap,res);
        }
        else if (upstream.body) await pipeline(Readable.fromWeb(upstream.body), res);
        else res.end();
      } finally { clearTimeout(timer); res.off('close', cancel); }
    },
  };
}
