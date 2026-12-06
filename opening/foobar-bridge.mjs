import { spawn } from 'node:child_process';
import { beefwebFetch } from './beefweb-client.mjs';
import { tagEncodingFor } from './tag-encoding-store.mjs';
import { displayNativeTag, libraryRequest, songId, releaseFolder, stoppedAlbumOrigin } from './foobar-library.mjs';
import { onlineRuntime, onlineRecord, onlineCover } from './online-runtime.mjs';
import { onlineSources } from './online-sources.mjs';
import { createReadStream } from 'node:fs';
import { access, open, stat } from 'node:fs/promises';
import { lyricTags, lyricEncodings, findCaptions, importCaptions, searchCaptions, previewCaptions,
  validCaptionCandidate, saveCaptionChoice, clearCaptionChoice } from './foobar-lyrics.mjs';
import { dirname, extname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { apiPrefix, streamPrefix, beefwebApi } from './bridge-paths.mjs';
import { providerName, isMusicProvider } from './music-providers.mjs';
import { playDesktopNarration } from './desktop-narration.mjs';
import { createDesktopLyrics } from './desktop-lyrics.mjs';
import { createDesktopPlayerActions, fadeFrame, playbackOrders } from './desktop-player-actions.mjs';
import { createCrossfade, prepareCrossfadePreset } from './foobar-crossfade.mjs';
import { ensureCrossfadeComponent } from './foobar-crossfade-setup.mjs';
import { createPlaybackMeter } from './playback-meter.mjs';

const root = beefwebApi + 'player';
const methods = {
  health:'GET', state:'GET', connect:'POST', control:'POST', audio:'GET', artwork:'GET', 'opening-voice':'POST',
  crossfade:'GET', 'crossfade-set':'POST', 'playback-meter':'GET',
  lyrics:'GET', captions:'GET', 'captions-import':'POST',
  'captions-search':'GET', 'captions-preview':'GET', 'captions-select':'POST', 'captions-reset':'POST',
  'desktop-lyrics':'GET', 'desktop-lyrics-set':'POST', 'desktop-lyrics-watch':'GET',
  library:'GET', 'library-file':'GET', 'library-album':'GET',
  'library-current':'GET', 'library-art':'GET', 'library-prepare':'GET', 'library-enqueue':'POST', 'library-tag-encoding':'POST', 'library-list-edit':'POST',
  'library-queue':'GET', 'library-queue-remove':'POST', 'library-playing-list':'GET',
  'library-zone':'POST', 'library-zone-add':'POST', 'library-zone-remove':'POST', 'library-import':'POST', 'library-play':'POST',
};
const executable = process.env.STRATA_PLAYER_EXE || fileURLToPath(new URL('../../foobar2000/foobar2000.exe', import.meta.url));
const crossfade = createCrossfade(executable);
const columns = ['%title%', '[%artist%]', '[%album%]', '%path%', '%codec%', '%samplerate%', '%channels%', '%subsong%', '[%album artist%]'];
const audioTypes = { '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg' };
const maxAnalysisBytes = 96 * 1024 * 1024;

async function player(requestedColumns = columns, signal) {
  const timeout = AbortSignal.timeout(1800);
  const response = await beefwebFetch(root + '?' + new URLSearchParams({ columns: requestedColumns.join(',') }), { signal: signal ? AbortSignal.any([signal,timeout]) : timeout, redirect: 'error' });
  if (!response.ok) throw Error('Player unavailable');
  const { player } = await response.json();
  if (player?.info?.name !== 'foobar2000') throw Error('Unexpected player');
  return player;
}

let starting;
async function connect() {
  try { return await player(); }
  catch (error) {
    if (error.cause?.code !== 'ECONNREFUSED') throw error;
  }
  if (!starting) starting = (async () => {
    await access(executable);
    // Run Main caches the menu on first use. Put STRATA's preset in place before startup.
    try { await prepareCrossfadePreset(executable); } catch { /* Playback also works without the optional DSP control. */ }
    // A readable leftover marker means foobar2000 needs a visible recovery dialog.
    // During normal playback foobar2000 holds this file exclusively.
    const leftover = process.env.STRATA_PLAYER_MARKER &&
      await open(join(dirname(executable), 'profile', 'running'), 'r').catch(() => null);
    if (leftover) await leftover.close();
    const child = spawn(executable, [], { cwd: dirname(executable), detached: true, windowsHide: !leftover, stdio: 'ignore' });
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    child.unref();
    for (let attempt = 0; attempt < 32; attempt++) {
      await delay(250);
      try { return await player(); } catch { /* Component is still loading. */ }
    }
    throw Error('Player did not start');
  })().finally(() => { starting = undefined; });
  return starting;
}

function channelCount(label) {
  const value=String(label || '').trim().toLowerCase();
  if(value==='mono')return 1;
  if(value==='stereo')return 2;
  const layout=/^(\d+(?:\.\d+){0,2})(?:\s*(?:ch(?:annels?)?|surround))?$/.exec(value);
  if(!layout)return undefined;
  const count=layout[1].split('.').reduce((sum,part)=>sum+Number(part),0);
  return count>0 && count<=32 ? count : undefined;
}
function trackOf(p,playback) {
  const [title, artist, album, path = '', codec, sampleRate, channels, subsong, albumArtist] = p.activeItem.columns;
  if (p.activeItem.index < 0 || !path) return null;
  const stream = onlineRecord(path);
  const source=stream && (playback?.selected(stream) || stream);
  const duration = p.activeItem.duration > 0 ? p.activeItem.duration : stream?.duration;
  const localAudio = /^[A-Z]:[\\/]/i.test(path) && !!audioTypes[extname(path).toLowerCase()];
  const id=songId(path,subsong), encoding=tagEncodingFor(id);
  return {
    id, releaseFolder:releaseFolder(path),
    bundled:false, title: stream?.title || displayNativeTag(title,path,encoding),
    artist: stream?.artist || displayNativeTag(artist,path,encoding),
    album: stream?.album || displayNativeTag(album,path,encoding), albumArtist:displayNativeTag(albumArtist,path,encoding),
    online:isMusicProvider(source?.provider) ? {provider:source.provider,id:source.id} : undefined, local:localAudio,
    channelCount:channelCount(channels),
    format: [providerName(source?.provider),codec, +sampleRate > 0 ? (+sampleRate / 1000) + ' kHz' : '', channels].filter(Boolean).join(' / '),
    analysable: Boolean(stream || localAudio) && !Number(subsong) && duration > 0 && duration <= 1800,
  };
}

function playbackState(p,playback) {
  const order = p.options?.find(o => o.id === 'playbackOrder');
  const orders = playbackOrders(order);
  const vol=p.volume;
  const level=Number.isFinite(vol?.value) && Number.isFinite(vol.max) && vol.value>(vol.min ?? -Infinity)
    ? Math.min(100,Math.round(100*10**((vol.value-vol.max)/20))) : 0;
  return { track: trackOf(p,playback), position: p.activeItem.position, duration: p.activeItem.duration, playback: p.playbackState,
    order: order?.value ?? 0, repeatIndex: orders.repeatTrack, orders, volume:level, muted:vol?.isMuted===true };
}

// Serve only the audio that foobar2000 itself currently identifies. No filesystem
// path, executable argument or upstream URL comes from the browser.
async function sendMedia(req, res, p, id, artwork, runtime, buffered = false) {
  const track = trackOf(p);
  if (!track || track.id !== id) return res.writeHead(404).end();
  if (artwork) {
    const stream = onlineRecord(p.activeItem.columns[3]);
    if (stream && await onlineCover(stream, res)) return;
    const { playlistId, index } = p.activeItem;
    const reply = await beefwebFetch(beefwebApi + 'artwork/' + encodeURIComponent(playlistId) + '/' + index, { signal: AbortSignal.timeout(3500), redirect: 'error' });
    const mime = reply.headers.get('content-type') || '';
    if (!reply.ok || !/^image\/(jpeg|png|webp|gif|bmp)$/i.test(mime)) { await reply.body?.cancel(); return res.writeHead(204).end(); }
    return res.writeHead(200, { 'content-type': mime }).end(Buffer.from(await reply.arrayBuffer()));
  }
  if (!track.analysable) return res.writeHead(415).end();
  const path = p.activeItem.columns[3];
  const record = onlineRecord(path);
  if (record && buffered) {
    const audio=runtime.bufferedAudio(record);
    if (!audio) return res.writeHead(204).end();
    return res.writeHead(200, {'Content-Type':audio.type, 'Content-Length':audio.bytes.length}).end(audio.bytes);
  }
  if (record) return runtime.media(req, res, {record, maxBytes:maxAnalysisBytes});
  const details = await stat(path);
  if (!details.isFile() || details.size > maxAnalysisBytes) return res.writeHead(413).end();
  res.writeHead(200, { 'content-length': details.size, 'content-type': audioTypes[extname(path).toLowerCase()] });
  const stream = createReadStream(path);
  res.on('close', () => stream.destroy());
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

async function lyricsRequest(req, res, url, action, runtime, desktop) {
  const importing = action === 'captions-import';
  const reading = action==='lyrics' || action==='captions';
  const encoding=url.searchParams.get('encoding') || 'auto';
  if (!lyricEncodings.includes(encoding)) return res.writeHead(400).end();
  const p = await player(reading ? [...columns,...lyricTags] : columns);
  const track = trackOf(p);
  if (!track || track.id !== url.searchParams.get('id')) return res.writeHead(404).end();
  if (importing) {
    await importCaptions(req, res, track.id, encoding);
    if (res.statusCode === 204) desktop.lyricsChanged();
    return;
  }
  if (!reading) {
    if(action==='captions-reset') {
      await clearCaptionChoice(track.id);
    } else {
      const provider=url.searchParams.get('provider');
      if(provider!=='lrclib' && !isMusicProvider(provider))return res.writeHead(400).end();
      if(action==='captions-search') {
        const query=url.searchParams.get('q')?.trim();
        if(!query || query.length>256)return res.writeHead(400).end();
        const rows=await searchCaptions(runtime,provider,query);
        return res.writeHead(200,{'content-type':'application/json; charset=utf-8'}).end(JSON.stringify(rows));
      }
      const candidate=url.searchParams.get('candidate');
      if(!validCaptionCandidate(provider,candidate))return res.writeHead(400).end();
      const doc=await previewCaptions(runtime,provider,candidate);
      if(action==='captions-preview')return res.writeHead(200,{'content-type':'application/json; charset=utf-8'}).end(JSON.stringify(doc));
      if(doc.kind==='missing')return res.writeHead(422).end();
      if(trackOf(await player())?.id!==track.id)return res.writeHead(409).end();
      await saveCaptionChoice(track.id,doc);
    }
    desktop.lyricsChanged();
    return res.writeHead(204).end();
  }
  const mode = url.searchParams.get('source') || 'auto';
  if (!['auto','local','lrclib','netease'].includes(mode)) return res.writeHead(400).end();
  const doc = await findCaptions(runtime, track, p, columns.length, mode, encoding);
  if (action === 'lyrics') {
    if (doc.kind !== 'synced') return res.writeHead(204).end();
    return res.writeHead(200, {'content-type':'text/plain; charset=utf-8'}).end(doc.text);
  }
  res.writeHead(200, {'content-type':'application/json; charset=utf-8'}).end(JSON.stringify(doc));
}

async function command(p, action, raw) {
  const args = {};
  let path = '';
  const value = raw === null || raw === '' ? NaN : Number(raw);
  switch (action) {
    case 'play': {
      const origin=p.playbackState==='stopped' ? await stoppedAlbumOrigin().catch(()=>null) : null;
      path=origin ? '/play/'+encodeURIComponent(origin.list)+'/'+origin.index : '/play';
      break;
    }
    case 'pause': path='/pause'; break;
    case 'previous': path='/previous'; break;
    case 'next': path='/next'; break;
    case 'seek':
      if (!Number.isFinite(value) || p.activeItem.duration <= 0) return false;
      args.position = Math.max(0, Math.min(p.activeItem.duration, value)); break;
    case 'volume':
      if (!Number.isFinite(value) || value < 0 || value > 100 || !Number.isFinite(p.volume?.min) || !Number.isFinite(p.volume?.max)) return false;
      args.volume = Math.max(p.volume.min, p.volume.max + 20 * Math.log10(value / 100));
      args.isMuted = false; break;
    case 'mute':
      if (value !== 0 && value !== 1) return false;
      args.isMuted = Boolean(value); break;
    case 'order': {
      const order = p.options.find(o => o.id === 'playbackOrder');
      if (!Number.isInteger(value) || !order?.enumNames?.[value]) return false;
      args.options = [{ id: order.id, value }]; break;
    }
    default: return false;
  }
  const response = await beefwebFetch(root + path, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(2000),
    headers: { 'Content-Type': 'application/json' }, body: path ? undefined : JSON.stringify(args) });
  if (!response.ok) throw Error('Command rejected');
  return true;
}

async function fadeSettings(enabled) {
  await player([]);
  const current=await crossfade.get();
  if (enabled===undefined) return current;
  if (current.enabled!==enabled) {
    let installed;
    try { installed=await ensureCrossfadeComponent(executable); }
    catch (error) { throw Object.assign(Error('无法安装过渡组件。',{cause:error}),{status:502}); }
    if (installed) {
      await prepareCrossfadePreset(executable);
      throw Object.assign(Error('请重启 foobar2000 以加载过渡组件。'),{status:424});
    }
  }
  return crossfade.set(enabled);
}

export function desktopPlayerActions(runtime) {
  return createDesktopPlayerActions({player,command,trackId:p=>trackOf(p)?.id,fadeSettings,runtime});
}

async function handle(req, res, next, runtime, sources, desktop, meter) {
  const media = req.url?.startsWith(streamPrefix);
  if (!media && !req.url?.startsWith(apiPrefix)) return next();
  const host = req.headers.host || '';
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) ||
      !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(host) || (!media && req.headers['x-strata-bridge'] !== '1') ||
      (req.headers.origin && req.headers.origin !== 'http://' + host)) return res.writeHead(403).end();
  res.setHeader('Cache-Control', 'no-store');
  const url = new URL(req.url, 'http://localhost');
  const action = url.pathname.slice(apiPrefix.length);
  try {
    if (media) return await runtime.media(req, res);
    if (action.startsWith('online/')) return await sources(req, res, url, action);
    if (!Object.hasOwn(methods,action)) return res.writeHead(404).end();
    if (req.method!==methods[action]) return res.writeHead(405,{Allow:methods[action]}).end();
    if (action==='playback-meter') return meter.subscribe(res);
    if (action.startsWith('desktop-lyrics')) return await desktop.request(action,req,res,url);
    if (action==='opening-voice') return playDesktopNarration(res, url.searchParams.get('offset'));
    if (action==='health') return res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({service:'strata-foobar'}));
    if (action==='crossfade' || action==='crossfade-set') {
      const enabled=url.searchParams.get('enabled');
      if (action==='crossfade-set' && enabled!=='0' && enabled!=='1') return res.writeHead(400).end();
      const fade=await fadeSettings(action==='crossfade-set' ? enabled==='1' : undefined);
      if (action==='crossfade-set') desktop.fadeChanged(fadeFrame(fade));
      return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(fade));
    }
    let p,control,readStartedAt;
    if (action==='library' || action.startsWith('library-'))
      return await libraryRequest(action, req, res, url, executable, undefined, runtime);
    if (req.method === 'GET' && action === 'state') p = await player();
    else if (action==='lyrics' || action==='captions' || action.startsWith('captions-')) return await lyricsRequest(req, res, url, action, runtime, desktop);
    else if (req.method === 'GET' && ['audio', 'artwork'].includes(action))
      return await sendMedia(req, res, await player(), url.searchParams.get('id'), action === 'artwork', runtime, url.searchParams.get('buffered')==='1');
    else if (req.method === 'POST' && action === 'connect') p = await connect();
    else if (req.method === 'POST' && action === 'control') {
      control=url.searchParams.get('action');
      if (!await command(await player(), control, url.searchParams.get('value'))) return res.writeHead(400).end();
      readStartedAt=performance.now();
      p = await player();
    } else return res.writeHead(404).end();
    const snapshot=playbackState(p,runtime.playback);
    if (control) desktop.playbackChanged(control,snapshot,readStartedAt);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(snapshot));
  } catch (error) {
    if (res.destroyed) return;
    if (res.headersSent) return res.destroy();
    if (action==='crossfade-set' && [424,502].includes(error.status)) return res.writeHead(error.status).end();
    if (error.status===428) return res.writeHead(428).end();
    res.writeHead(action.startsWith('online/') ? 502 : 503).end();
  }
}

function configure(server) {
  const meter = createPlaybackMeter(executable);
  const runtime = onlineRuntime();
  const sources = onlineSources(runtime);
  const desktop = createDesktopLyrics({
    playerActions:desktopPlayerActions(runtime),
    async readState(signal) {
      const p = await player(columns,signal);
      return playbackState(p,runtime.playback);
    },
    async readLyrics(track, preferences, signal) {
      const p = await player([...columns,...lyricTags],signal);
      const current = trackOf(p,runtime.playback);
      if (current?.id !== track.id) return {kind:'missing', source:'', text:''};
      return findCaptions(runtime,current,p,columns.length,preferences.source,preferences.encodings[current.id] || 'auto');
    },
  });
  server.httpServer?.once('close', () => { meter.dispose(); desktop.dispose(); runtime.close(); });
  server.middlewares.use((req, res, next) => handle(req, res, next, runtime, sources, desktop, meter));
}
export const foobarBridge = {
  name: 'local-foobar2000',
  configureServer: configure,
  configurePreviewServer: configure,
};
