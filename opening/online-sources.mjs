import { randomUUID } from 'node:crypto';
import { onlineZones, queueStream, importStreamList, addAlbumStreams, stopSharedPreview, receivedZoneIdentity } from './foobar-library.mjs';
import { refreshSavedTrack, savedKuGouAudioId, trackLink } from './online-runtime.mjs';
import { isMusicProvider, musicProviders, validId } from './music-providers.mjs';
import { shareLimit, shareTrack, shareGroup, readShare } from './share-format.mjs';
import { archiveOrigins, bindReceivedArchive, loadReceivedArchive } from './received-archives.mjs';
import { recording } from './playback-source.mjs';
import { readCommentQuery, validKuGouAudioId } from './online-comments.mjs';

const send = (res, value) => res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(value));
const onlineMethods = {
  search:'GET', album:'GET', 'album-add':'POST', comments:'GET', daily:'GET', lists:'GET', list:'GET', import:'POST', qr:'POST', check:'POST', logout:'POST', play:'POST', add:'POST',
};

async function readAlbumSelection(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > shareLimit) throw Object.assign(Error('Selection too large'), {status:413});
    chunks.push(chunk);
  }
  const ids = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.ids;
  if (!Array.isArray(ids) || !ids.length || !ids.every(id => validId('ne', id))) throw Error('Invalid album selection');
  return new Set(ids);
}

export function onlineSources(runtime) {
  const playback=runtime.playback;
  const attempts = new Map(), tracks = new Map();
  const albums = new Map();
  const authWrites = new Map();
  function changeAccount(provider, task) {
    const next = (authWrites.get(provider) || Promise.resolve()).then(task);
    authWrites.set(provider, next.catch(() => {}));
    return next;
  }
  async function remember(provider, rows, {refreshSaved=true, members}={}) {
    const songs = [];
    for (const raw of rows) {
      const id = String(raw.id);
      if (!validId(provider, id)) continue;
      const song = { id, title:String(raw.title || id), artists:(raw.artists || []).map(String), album:String(raw.album || ''), ms:Number(raw.ms) || 0, cover:String(raw.cover || ''), vip:!!raw.vip };
      if (provider === 'kg') { song.albumId = raw.albumId; song.audioId = raw.audioId; }
      // A local library write failure must not take an otherwise successful search offline.
      if (refreshSaved) {
        try { await refreshSavedTrack(provider,song); }
        catch (error) { console.warn('Could not refresh saved track metadata:',error.code || error.name); }
      }
      const key = provider + ':' + id;
      tracks.delete(key);
      tracks.set(key, song);
      members?.set(id, song);
      if (tracks.size > 60000) tracks.delete(tracks.keys().next().value);
      songs.push({id, title:song.title, artists:song.artists, album:song.album, ms:song.ms, vip:song.vip,albumId:song.albumId,audioId:song.audioId});
    }
    return songs;
  }
  return async function handle(req, res, url, action) {
    const q = url.searchParams;
    if (action==='online/share/archive' || action==='online/share/origins') {
      if (req.method!=='GET') return res.writeHead(405,{Allow:'GET'}).end();
      if (action.endsWith('/archive')) {
        const archive=await loadReceivedArchive(q.get('id') || '');
        return archive ? send(res,archive) : res.writeHead(404).end();
      }
      const zone=q.get('zone'), song=q.get('song');
      if ((!zone && !song) || (zone && !/^p\d+$/.test(zone))) return res.writeHead(400).end();
      return send(res,await archiveOrigins(zone,song,receivedZoneIdentity));
    }
    if (action === 'online/status' || action === 'online/zones') {
      if (req.method !== 'GET') return res.writeHead(405,{Allow:'GET'}).end();
      if (action === 'online/zones') return send(res, await onlineZones());
      const status = await runtime.json('/status');
      return send(res,Object.fromEntries(Object.entries(musicProviders).map(([id,{account}])=>{
        const value=status[account];
        return [id,{login:!!value?.login,name:value?.user?.name || ''}];
      })));
    }
    if (['online/share/play','online/share/stop','online/share/save'].includes(action)) {
      if (req.method!=='POST') return res.writeHead(405,{Allow:'POST'}).end();
      const playing=action.endsWith('/play'), chunks=[];
      let size=0;
      for await (const chunk of req) {
        size+=chunk.length;
        if(size>shareLimit+(action.endsWith('/save')?65536:0))return res.writeHead(413).end();
        chunks.push(chunk);
      }
      let group, bind;
      try {
        const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if(action.endsWith('/save') && value.archive) {
          const archive=readShare(value.archive), g=archive.groups[value.group];
          if (!Number.isInteger(value.group) || !g || !Array.isArray(value.items) ||
              !value.items.length || value.items.some((n,i)=>!Number.isInteger(n) || n<0 || n>=g.tracks.length || (i && n<=value.items[i-1]))) throw Error('Invalid selection');
          group=shareGroup({name:value.name, tracks:value.items.map(i=>g.tracks[i])});
          bind=bindReceivedArchive(archive,group.tracks);
        } else group=action.endsWith('/save')?shareGroup(value):{tracks:[shareTrack(value)]};
      } catch {return res.writeHead(400).end();}
      if(action.endsWith('/stop')){await stopSharedPreview(group.tracks[0]);return res.writeHead(204).end();}
      const destination=q.get('zone') || '';
      if(destination && !/^p\d+$/.test(destination))return res.writeHead(400).end();
      const links=[];
      for(const track of group.tracks) {
        if(playing) {
          const saved=await refreshSavedTrack(track.provider,track,{fromShare:true});
          const resolved=await playback.prepare(saved || recording(track.provider,track));
          if(!resolved)return res.writeHead(422).end();
        }
        links.push(await trackLink(track.provider,track,req.socket.localPort,{fromShare:true}));
      }
      if(playing) {
        const code = await queueStream(links[0],'',true,true);
        if (code === 204) res.setHeader('X-Strata-Playback-Source', playback.selected(group.tracks[0]).provider);
        return res.writeHead(code).end();
      }
      return importStreamList(res,group.name,links,destination,bind);
    }
    const parts=action.split('/');
    const [, provider, op]=parts;
    if (parts.length!==3 || !isMusicProvider(provider) || !Object.hasOwn(onlineMethods,op)) return res.writeHead(404).end();
    if ((op==='album' || op==='album-add') && provider!=='ne') return res.writeHead(404).end();
    if (req.method!==onlineMethods[op]) return res.writeHead(405,{Allow:onlineMethods[op]}).end();
    const {account:accountKey}=musicProviders[provider], path = '/' + provider + '/';
    const id = q.get('id');
    if (op === 'comments') {
      if (!musicProviders[provider].comments) return res.writeHead(404).end();
      const request = readCommentQuery(provider, q);
      if (!request) return res.writeHead(400).end();
      const {sort, cursor} = request;
      const params = {id, sort, cursor};
      if (provider === 'kg') {
        const savedAudioId = savedKuGouAudioId(id);
        params.audioId = validKuGouAudioId(savedAudioId) ? savedAudioId : tracks.get(provider + ':' + id)?.audioId;
        if (!validKuGouAudioId(params.audioId)) return res.writeHead(404).end();
      }
      return send(res, await runtime.json(path+'comments', params));
    }
    if (op === 'search') {
      const query = q.get('q')?.trim();
      if (!query || query.length > 120) return res.writeHead(400).end();
      const params = {q:query, type:'song'};
      if (provider === 'ne') {
        params.type = q.get('type') ?? 'song';
        if (!['song','album'].includes(params.type)) return res.writeHead(400).end();
        if (q.has('offset')) {
          const offset = q.get('offset');
          if (!/^\d+$/.test(offset) || !Number.isSafeInteger(Number(offset))) return res.writeHead(400).end();
          params.offset = String(Number(offset));
        }
      }
      const rows = await runtime.json(path+'search', params);
      if (params.type === 'album') {
        const summaries = rows.filter(row => validId('ne', row?.id) && typeof row.title === 'string')
          .map(({id,title,artists,count,cover}) => ({
            id, title, artists:Array.isArray(artists) ? artists.filter(name => typeof name === 'string') : [],
            count:Number.isSafeInteger(count) && count >= 0 ? count : 0, cover:typeof cover === 'string' ? cover : '',
          }));
        return send(res, summaries);
      }
      return send(res, await remember(provider, rows));
    }
    if (op === 'album') {
      if (!validId(provider, id)) return res.writeHead(400).end();
      let album;
      try { album = await runtime.json(path+'album/'+id); }
      catch (error) {
        if (error.status === 404) return res.writeHead(404).end();
        throw error;
      }
      if (String(album?.id) !== id) return res.writeHead(404).end();
      if (!Array.isArray(album.tracks)) return res.writeHead(502).end();
      // Keep membership and source order from this album, independently of later searches.
      const members = new Map();
      const songs = await remember(provider, album.tracks, {refreshSaved:false, members});
      albums.delete(id);
      albums.set(id, members);
      if (albums.size > 128) albums.delete(albums.keys().next().value);
      return send(res, {id, title:album.title, artists:album.artists, tracks:songs});
    }
    if (op === 'album-add') {
      const zone = q.get('zone') || '';
      if (!validId(provider, id) || (zone && !/^p\d+$/.test(zone))) return res.writeHead(400).end();
      let selected;
      try { selected = await readAlbumSelection(req); }
      catch (error) { return res.writeHead(error.status === 413 ? 413 : 400).end(); }
      const members = albums.get(id);
      if (!members) return res.writeHead(410).end();
      for (const trackId of selected) {
        if (!members.has(trackId)) return res.writeHead(400).end();
      }
      const links = [];
      for (const [trackId, song] of members) {
        if (selected.has(trackId)) links.push(await trackLink(provider, song, req.socket.localPort));
      }
      return addAlbumStreams(res, links, zone);
    }
    if (op === 'daily') {
      if (!musicProviders[provider].daily) return res.writeHead(404).end();
      const accountWrite = authWrites.get(provider);
      await accountWrite;
      const status = await runtime.json('/status');
      if (!status[accountKey]?.login) return res.writeHead(401).end();
      if (authWrites.get(provider) !== accountWrite) return res.writeHead(409).end();
      try {
        const rows = await runtime.json(path+'daily');
        if (authWrites.get(provider) !== accountWrite) return res.writeHead(409).end();
        return send(res, await remember(provider, rows, {refreshSaved:false}));
      } catch (error) {
        if (error.status===401) return res.writeHead(401).end();
        throw error;
      }
    }
    if (['lists','list'].includes(op)) {
      const status = await runtime.json('/status');
      if (!status[accountKey]?.login) return res.writeHead(401).end();
      if (op === 'lists') {
        const lists = await runtime.json(path+'playlists');
        return send(res, lists.map(list => ({id:list.id, title:list.title, count:list.count})));
      }
      if (!/^\d{1,24}$/.test(id || '')) return res.writeHead(400).end();
      const list = await runtime.json(path+'playlist/'+id, {nomark:'1'});
      return send(res, await remember(provider, list.tracks));
    }
    if (op === 'import') {
      const name=q.get('name')?.trim();
      if (!/^\d{1,24}$/.test(id || '') || !name || name.length>64) return res.writeHead(400).end();
      const state=await runtime.json('/status');
      if (!state[accountKey]?.login) return res.writeHead(401).end();
      const list=await runtime.json(path+'playlist/'+id,{nomark:'1'});
      if(String(list.id)!==id || !Array.isArray(list.tracks)) return res.writeHead(404).end();
      if(list.complete===false) return res.writeHead(422).end();
      const links=[];
      for (const raw of list.tracks) {
        if (!validId(provider,String(raw.id))) return res.writeHead(422).end();
        links.push(await trackLink(provider,raw,req.socket.localPort));
      }
      return importStreamList(res,name,links);
    }
    if (op === 'qr') {
      const channel = q.get('channel') || 'qqmusic';
      if (provider === 'qq' && !['qqmusic','qq','wechat'].includes(channel)) return res.writeHead(400).end();
      const token = randomUUID(), attempt = { token, expires:Date.now()+5*60*1000 };
      attempts.set(provider, attempt);
      const qr = await runtime.json(path+'qr', provider === 'qq' ? {channel} : {});
      if (attempts.get(provider) !== attempt) return res.writeHead(409).end();
      if (!qr.key || !/^data:image\/(?:png|jpeg);base64,[a-zA-Z0-9+/=]+$/.test(qr.image)) throw Error('Invalid QR response');
      attempt.key = qr.key;
      return send(res, {token, image:qr.image});
    }
    if (op === 'check') {
      const attempt = attempts.get(provider);
      if (!attempt?.key || attempt.token !== q.get('token') || Date.now() >= attempt.expires) return send(res, {state:'expired'});
      const result = await changeAccount(provider, () =>
        attempts.get(provider) === attempt ? runtime.json(path+'qr/check', {id:attempt.key}) : {state:'expired'});
      let state = result.state;
      if (state === 'ok') {
        playback.clear();
        const s = await runtime.json('/status');
        const account = s[accountKey];
        if (!account?.login) state = 'error';
      }
      if (attempts.get(provider) === attempt && !['scanned','wait'].includes(state)) attempts.delete(provider);
      return send(res, {state});
    }
    if (op === 'logout') {
      attempts.delete(provider);
      await changeAccount(provider, () => runtime.json(path+'logout'));
      playback.clear();
      for (const key of tracks.keys()) if (key.startsWith(provider+':')) tracks.delete(key);
      if (provider==='ne') albums.clear();
      return res.writeHead(204).end();
    }
    if (!['play','add'].includes(op)) return res.writeHead(404).end();
    const zone = q.get('zone') || '';
    if (!validId(provider, id) || (zone && !/^p\d+$/.test(zone))) return res.writeHead(400).end();
    const track = tracks.get(provider+':'+id);
    if (!track) return res.writeHead(410).end();
    if (op === 'play') {
      const saved=await refreshSavedTrack(provider,track);
      const resolved=await playback.prepare(saved || recording(provider,track));
      if(!resolved)return res.writeHead(422).end();
    }
    const link = await trackLink(provider, track, req.socket.localPort);
    let code;
    try { code = await queueStream(link, zone, op === 'play'); }
    catch { code = 503; }
    if (op === 'play' && code === 204) res.setHeader('X-Strata-Playback-Source', playback.selected(recording(provider,track)).provider);
    res.writeHead(code).end();
  };
}
