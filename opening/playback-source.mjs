import {mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import { musicProviders, validId } from './music-providers.mjs';
const normalize = value => String(value || '').normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');
const key = track => track.provider+':'+track.id;

export function recording(provider,track) {
  return {provider,id:track.id,title:track.title,artist:track.artist ?? track.artists?.join(' / ') ?? '',
    album:track.album,duration:track.duration ?? track.ms/1000,albumId:track.albumId,audioId:track.audioId};
}

export function streamParams(source) {
  if (source.provider !== 'kg') return {};
  return {albumId:source.albumId || '0', audioId:source.audioId || '0', ms:Math.round(source.duration*1000)};
}

function sameRelease(a,b) {
  return a.duration>0 && b.duration>0 && Math.abs(a.duration-b.duration)<=2 &&
    ['title','artist','album'].every(field=>normalize(a[field]) && normalize(a[field])===normalize(b[field]));
}

// A response that definitively denies a full stream can go straight to the
// next provider. A transport failure gets one more attempt on the same source.
const temporaryStatus = status => status === 408 || status >= 500;

async function retryConnection(operation, signal) {
  signal.throwIfAborted();
  try {
    return await operation();
  } catch (error) {
    signal.throwIfAborted();
    if (error.status && !temporaryStatus(error.status)) throw error;
    return operation();
  }
}

function remember(cache, id, source) {
  cache.delete(id);
  cache.set(id, source);
  if (cache.size > 512) cache.delete(cache.keys().next().value);
}

function representationLength(response) {
  const total = response.headers.get('content-range')?.match(/\/(\d+)$/)?.[1];
  return total || (response.status === 200 ? response.headers.get('content-length') : null);
}

export function createPlaybackSources(read, directory) {
  const preferred = new Map();
  const opened = new Map();
  const pending = new Map();
  const opening = new Map();
  let session = new AbortController();

  function savedPath(track) {
    return directory && validId(track.provider,track.id) && join(directory,track.provider+'-'+track.id+'.json');
  }

  function lastOpened(track) {
    const id = key(track);
    if (opened.has(id)) return opened.get(id);
    const path = savedPath(track);
    let entry = null;
    if (path) {
      try {
        const saved = JSON.parse(readFileSync(path,'utf8'));
        const source = saved.source;
        if (validId(source.provider,source.id) && (key(source) === id || sameRelease(track,source))) entry = saved;
      } catch { /* No readable record yet, including libraries from earlier versions. */ }
    }
    remember(opened,id,entry);
    return entry;
  }

  function pin(track, source, response) {
    const previous = lastOpened(track);
    const length = representationLength(response);
    // Only catalog identifiers and the representation length survive restarts.
    // Never persist stream URLs, access tickets, or credentials here.
    const entry = {source:recording(source.provider,source), length};
    if (previous?.length === length && JSON.stringify(previous.source) === JSON.stringify(entry.source)) return;
    const path = savedPath(track);
    if (path) {
      const tmp = path+'.'+randomUUID()+'.tmp';
      try {
        mkdirSync(directory,{recursive:true});
        writeFileSync(tmp, JSON.stringify(entry),{flag:'wx'});
        renameSync(tmp,path);
      } catch {
        try { unlinkSync(tmp); } catch { /* No temporary file to remove. */ }
      }
    }
    remember(opened,key(track),entry);
  }

  function clear() {
    session.abort();
    session = new AbortController();
    preferred.clear();
    pending.clear();
    // A later byte offset still belongs to the previously opened encoding.
    // This stores only its identity. Each read still uses current credentials.
  }

  async function exactMatch(provider, track, signal) {
    const query = {q:(track.title+' '+track.artist).slice(0,120), type:'song'};
    const rows = await retryConnection(() => read('/'+provider+'/search', query, signal), signal);
    const exact = new Map();
    for (const row of rows) {
      const candidate = recording(provider,row);
      if (validId(provider,candidate.id) && sameRelease(track,candidate)) exact.set(candidate.id,candidate);
    }
    return exact.size === 1 ? exact.values().next().value : null;
  }

  async function resolve(track, first, attempt, signal) {
    const tried = new Set();
    let failure;
    let verification;
    async function trySource(source) {
      if (!source || tried.has(key(source))) return null;
      tried.add(key(source));
      try {
        const value = await retryConnection(() => attempt(source, signal), signal);
        if (value) return {source, value};
      } catch (error) {
        signal.throwIfAborted();
        if (error.status===428) verification=error;
        failure = error;
      }
      return null;
    }

    // A cold match is an identity hint. Check the active login again.
    let accounts;
    if (first && key(first)!==key(track) && !sameRelease(track,first)) first = null;
    if (!first) {
      const saved = lastOpened(track)?.source;
      if (saved && saved.provider !== track.provider && sameRelease(track,saved)) {
        try {
          accounts = await retryConnection(() => read('/status', {}, signal), signal);
          if (accounts[musicProviders[saved.provider].account]?.login) first = saved;
        } catch (error) { signal.throwIfAborted(); failure = error; }
      }
    }
    // Prefer the current catalog metadata when the cached choice is this same recording.
    if (first && key(first)===key(track)) first=null;
    let result = await trySource(first) || await trySource(track);
    if (!result && track.title && track.artist && track.album && track.duration > 0) {
      try { accounts ??= await retryConnection(() => read('/status', {}, signal), signal); }
      catch (error) { signal.throwIfAborted(); throw verification || error; }
      for (const [provider, {account}] of Object.entries(musicProviders)) {
        if (provider === track.provider || !accounts[account]?.login) continue;
        try {
          result = await trySource(await exactMatch(provider, track, signal));
          if (result) break;
        } catch (error) {
          signal.throwIfAborted();
          failure = error;
        }
      }
    }
    if (!result && verification) throw verification;
    if (!result && failure) throw failure;
    return result;
  }

  async function available(source, signal) {
    const access = await read('/'+source.provider+'/available/'+encodeURIComponent(source.id), streamParams(source), signal);
    return access === 'full' || access === true;
  }

  function prepare(track) {
    const id = key(track);
    const signature = JSON.stringify(recording(track.provider,track));
    const previous = pending.get(id);
    if (previous?.signature === signature) return previous.job;
    const {signal} = session;
    const job = resolve(track, preferred.get(id), available, signal).then(result => {
      signal.throwIfAborted();
      if (!result) return null;
      if (pending.get(id)?.job === job) remember(preferred, id, result.source);
      return result.source;
    }).finally(() => { if (pending.get(id)?.job === job) pending.delete(id); });
    pending.set(id,{signature,job});
    return job;
  }

  async function openRequest(track, openStream, seeking, analysis, signal) {
    signal.throwIfAborted();
    const id = key(track);
    async function attempt(source) {
      const response = await openStream(source, signal);
      if (response.status===428 || temporaryStatus(response.status)) {
        await response.body?.cancel();
        throw Object.assign(Error('Audio source refused request'), {status:response.status});
      }
      if (!seeking && [401,403,404,410].includes(response.status)) {
        await response.body?.cancel();
        return null;
      }
      return response;
    }
    try {
      if (seeking) {
        const pinned = lastOpened(track);
        const source = pinned?.source || preferred.get(id) || track;
        if (source.provider !== track.provider && preferred.get(id)?.provider !== source.provider) {
          const accounts = await retryConnection(() => read('/status', {}, signal), signal);
          if (!accounts[musicProviders[source.provider].account]?.login) return new Response(null,{status:404});
        }
        const response = await retryConnection(() => attempt(source), signal);
        const length = representationLength(response);
        if (response.ok && pinned?.length && length && length !== pinned.length) {
          await response.body?.cancel();
          return new Response(null,{status:416});
        }
        return response;
      }
      const first = preferred.get(id);
      const result = await resolve(track, first, attempt, signal);
      if (!result) return new Response(null, {status:404});
      if (signal.aborted) {
        await result.value.body?.cancel();
        signal.throwIfAborted();
      }
      if (!analysis && (result.value.ok || result.value.status === 302)) {
        pin(track,result.source,result.value);
        remember(preferred, id, result.source);
      }
      return result.value;
    } catch (error) {
      signal.throwIfAborted();
      return new Response(null, {status:error.status===428 ? 428 : 502});
    }
  }

  function open(track, openStream, {range, analysis = false, signal:requestSignal} = {}) {
    const signal = requestSignal ? AbortSignal.any([requestSignal, session.signal]) : session.signal;
    const seeking = range && !/^bytes=0-/i.test(range);
    const run = () => openRequest(track,openStream,seeking,analysis,signal);
    if (analysis) return run();
    // Serialize the choice of representation, never the transfer of its body.
    const id = key(track), previous = opening.get(id);
    const job = previous ? previous.then(run,run) : run();
    if (!seeking) {
      opening.set(id,job);
      const done = () => { if (opening.get(id) === job) opening.delete(id); };
      job.then(done,done);
    }
    return job;
  }

  return {clear, prepare, open, selected:track => lastOpened(track)?.source || preferred.get(key(track)) || track};
}
