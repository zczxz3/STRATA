import { spawn } from 'node:child_process';
import { beefwebFetch } from './beefweb-client.mjs';
import {isUtf8} from 'node:buffer';
import { onlineRecord, onlineCover } from './online-runtime.mjs';
import { albumProfile } from './album-profile.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { access,link, mkdir, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';

import { beefwebApi as api } from './bridge-paths.mjs';
import { isMusicProvider,providerName } from './music-providers.mjs';
import {sameCatalogRecording} from './catalog-playback.mjs';
import { decodeLegacy } from './legacy-encoding.mjs';
import { tagEncodings, tagEncodingFor, setTagEncoding } from './tag-encoding-store.mjs';
const catalogColumns = '%path%,%subsong%,%title%,[%artist%],%length_seconds_fp%,[%album%],[%album artist%],[%discnumber%],[%tracknumber%],[%date%],[%genre%],[%codec%]';
const fields = new URLSearchParams({columns:catalogColumns});
const identityFields = new URLSearchParams({columns:'%path%,%subsong%'});
const fileFields = new URLSearchParams({columns:catalogColumns+',[%samplerate%],[%bitrate%],[%channels%],[%bitspersample%],[%publisher%],[%label%],[%catalognumber%],[%album comment%],[%albumdescription%],[%composer%]'});
const albumListPrefix = 'STRATA · Album · ';
const previewList = 'STRATA · Share Preview';
const onlineList = '在线收听';
const staged = list => /^STRATA · Temp · [a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(list.title);
const unfiledPrefix = 'STRATA · Unfiled · ';
const unfiled = list => list.title.startsWith(unfiledPrefix) && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(list.title.slice(unfiledPrefix.length));
const managed = list => list.title===previewList || staged(list) || unfiled(list) || list.title.startsWith(albumListPrefix) && /\[[0-9a-f]{16}\]$/.test(list.title);
export const songId = (path, subsong) => createHash('sha256').update(JSON.stringify([path, subsong])).digest('hex');

const c1=Uint8Array.from({length:32},(_,i)=>0x80+i);
const windowsBytes=new Map(Array.from(new TextDecoder('windows-1252').decode(c1),(char,i)=>[char.charCodeAt(0),c1[i]]));
const manualDecoders=new Map(['utf-8','gb18030','big5','shift_jis','windows-1252'].map(name=>[name,new TextDecoder(name,{fatal:true})]));
const tagDecoders=['gb18030','big5','shift_jis'].map(name=>manualDecoders.get(name));
const gbDecoder=tagDecoders[0];

// Some ID3 readers exposed each original byte as a Latin-1/Windows-1252
// character. Recover bytes only if every character has that representation.
export function displayNativeTag(value,path='',encoding='auto') {
  if (encoding==='original' || typeof value!=='string' || value.length>4096 || !/[^\x00-\x7f]/u.test(value) ||
      (encoding==='auto' && path?.includes(value)) ||
      /^(?:[a-z]:[\\/]|\\\\|[a-z]+:\/\/)/i.test(value)) return value;
  const confirmWithPath=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(path);
  if (encoding==='auto' && !confirmWithPath && !/[^\x00-\x7f]{2}/u.test(value)) return value;
  const bytes=Buffer.alloc(value.length);
  for(let i=0;i<value.length;i++) {
    const code=value.charCodeAt(i),byte=code<=255 ? code : windowsBytes.get(code);
    if (byte===undefined) return value;
    bytes[i]=byte;
  }
  function decodeAs(name) {
    try {
      const text=manualDecoders.get(name).decode(bytes);
      return /[\u0000-\u001f\u007f-\u009f\ufffd]/u.test(text) ? null : {text,encoding:name};
    } catch { return null; }
  }
  if (encoding!=='auto') return decodeAs(encoding)?.text ?? value;
  const utf8Text=isUtf8(bytes) ? bytes.toString('utf8') : null;
  if (utf8Text && path?.includes(utf8Text)) return utf8Text;
  // An independently decoded filename or directory can confirm a reading even
  // when the tag contains punctuation or extended characters.
  let gbText;
  for (const decoder of tagDecoders) {
    if (!confirmWithPath && (utf8Text || decoder!==gbDecoder)) break;
    try {
      const text=decoder.decode(bytes);
      if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) && path?.includes(text)) return text;
      if (decoder===gbDecoder) gbText=text;
    } catch { /* This byte sequence is invalid for this encoding. */ }
  }
  if (utf8Text) return /[\u0000-\u001f\u007f-\u009f\ufffd]/u.test(utf8Text) ? value : utf8Text;
  const raw=bytes.toString('latin1');
  // C1 bytes or dense runs of Western letters mixed with non-letters are
  // characteristic of byte-displayed tags. Score those with the LRC decoder
  // before trying the narrower GB2312 fallback.
  if (/[\x80-\x9f]/u.test(raw) || /[\x80-\xff]{4}/u.test(raw) && /[\xa1-\xbf]/u.test(raw) && /\p{L}/u.test(raw)) {
    const candidate=decodeLegacy(decodeAs);
    if (['big5','shift_jis'].includes(candidate?.encoding) &&
        /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{2}/u.test(candidate.text)) return candidate.text;
  }
  // Without a matching path, require GB2312 Han and normal CJK punctuation.
  // Look for mixed letter/symbol pairs or a run of high bytes that would
  // otherwise spell a word with repeated internal capitals.
  if (!gbText || !/^(?:[\x20-\x7e]|[\xa1\xa3\xb0-\xf7][\xa1-\xfe])+$/u.test(raw) ||
      !/^[\x20-\x7e\u3000-\u303f\uff01-\uff60\p{Script=Han}]+$/u.test(gbText) || !/\p{Script=Han}{2}/u.test(gbText)) return value;
  const pairs=raw.match(/[\xb0-\xf7][\xa1-\xfe]/gu);
  if (pairs?.some(pair=>/\p{L}/u.test(pair) && /[^\p{L}]/u.test(pair))) return gbText;
  for (const [run] of raw.matchAll(/(?:[\xb0-\xd7][\xa1-\xfe]){3,}/gu)) {
    const hanPairs=run.match(/../gu);
    if (new Set(hanPairs).size>=3 && (run.match(/\p{Ll}\p{Lu}/gu)?.length || 0)>=2 &&
        hanPairs.some(pair=>pair[0].toLowerCase()!==pair[1].toLowerCase())) return gbText;
  }
  return value;
}

async function json(path) {
  const reply = await beefwebFetch(api + path, { redirect: 'error', signal: AbortSignal.timeout(4500) });
  if (!reply.ok) throw Error('Playlist unavailable');
  return reply.json();
}
async function items(list, start, count, columns = fields) {
  return (await json('playlists/' + encodeURIComponent(list) + '/items/' + start + ':' + count + '?' + columns)).playlistItems;
}

async function isCurrentSong(id) {
  const {player} = await json('player?' + identityFields);
  const active = player.activeItem;
  return (player.playbackState === 'playing' || player.playbackState === 'paused') &&
    !!active?.columns?.[0] && songId(active.columns[0], active.columns[1]) === id;
}
// Native folders distinguish editions. Imported copies have one hash directory per
// song and streams have no album directory, so both continue to group by tags.
export function releaseFolder(path) {
  if (!/^(?:[A-Z]:[\\/]|\\\\)/i.test(path) || /[\\/]strata-music[\\/][a-f0-9]{64}[\\/]/i.test(path)) return undefined;
  let dir=dirname(path);
  if (/^(cd|disc|disk)[\s._-]*\d+\b/i.test(basename(dir))) dir=dirname(dir);
  return songId(dir.toLowerCase(),'album');
}
function folderOf(path) {
  if (/[\\/]strata-music[\\/][a-f0-9]{64}[\\/]/i.test(path)) return { id: 'imports', title: '已导入音乐', en: 'Imported music' };
  if (/^[a-z]+:\/\//i.test(path)) return { id: 'streams', title: '网络音源', en: 'Streams' };
  const dir = dirname(path);
  return { id: songId(dir.toLowerCase(), ''), title: basename(dir) || dir, en: basename(dirname(dir)) || 'Folder' };
}
function catalogLists(playlists) {
  return [...playlists.filter(list => !managed(list)), ...playlists.filter(list => managed(list) && !staged(list) && list.title !== previewList)];
}
async function catalog() {
  const { playlists } = await json('playlists');
  const result = new Map();
  for (const list of catalogLists(playlists)) {
    let offset = 0, total = list.itemCount;
    while (offset < total) {
      const page = await items(list.id, offset, 256);
      for (const [i, row] of page.items.entries()) {
        const [path, subsong, title, artist, length, album, albumArtist, disc, trackNo] = row.columns;
        if (!path) continue;
        const id = songId(path, subsong);
        const existing = result.get(id);
        const location = { list: list.id, index: offset + i };
        if (existing) {
          if (!managed(list)) existing.locations.push(location);
          continue;
        }
        const encoding=tagEncodingFor(id);
        const song={ id, ...location, bundled:false, folder: folderOf(path), locations: managed(list) ? [] : [location],
          releaseFolder:releaseFolder(path),
          date:row.columns[9] || '', genre:displayNativeTag(row.columns[10],path,encoding), codec:row.columns[11] || '',
          disc: parseInt(disc, 10) || 0, trackNo: parseInt(trackNo, 10) || 0,
          title: displayNativeTag(title,path,encoding), artist: displayNativeTag(artist,path,encoding) || '',
          album:displayNativeTag(album,path,encoding), albumArtist:displayNativeTag(albumArtist,path,encoding), duration: Number(length) || 0 };
        const stream=onlineRecord(path);
        if (stream) {
          const {provider,id:trackId,title,artist,album,duration,albumId,audioId}=stream;
          Object.assign(song,{title,artist,album,duration:duration || song.duration});
          if(isMusicProvider(provider))song.online={provider,id:trackId,title,artist,album,ms:Math.round(duration*1000),albumId,audioId};
        }
        const oldAlbum=stream ? stream.album : album;
        const oldArtist=albumArtist?.trim() || (stream ? stream.artist : artist)?.trim() || '';
        if (oldAlbum!==song.album || oldArtist!==(song.albumArtist?.trim() || song.artist?.trim() || ''))
          song.previousAlbumTags={album:oldAlbum,artist:oldArtist};
        result.set(id,song);
      }
      if (!page.items.length) break;
      offset += page.items.length;
      total = page.totalCount;
    }
  }
  return { songs: result, playlists: playlists.filter(list => !managed(list)).map(({ id, title }) => ({ id, title })) };
}

async function post(path, data, timeout = 5000, cancel) {
  const deadline=AbortSignal.timeout(timeout);
  const reply = await beefwebFetch(api + path, { method: 'POST', redirect: 'error', signal: cancel ? AbortSignal.any([cancel,deadline]) : deadline,
    headers: { 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
  if (!reply.ok) throw Error('Playlist operation rejected');
  return reply;
}

async function matchesSequence(list, ids, start=0) {
  if (list.itemCount !== start+ids.length) return false;
  for (let offset = 0; offset < ids.length; offset += 256) {
    const page = await items(list.id, start+offset, Math.min(256, ids.length - offset), identityFields);
    if (page.totalCount !== list.itemCount || page.items.length !== Math.min(256, ids.length - offset) ||
        !page.items.every((r,i) => songId(r.columns[0],r.columns[1]) === ids[offset+i])) return false;
  }
  return true;
}

async function findAlbumTracks(lists, ids) {
  const missing = new Set(ids), found = new Map();
  for (const list of lists) {
    let total = list.itemCount;
    for (let offset = 0; offset < total;) {
      const page = await items(list.id, offset, 256);
      for (const [i, row] of page.items.entries()) {
        const [path, subsong] = row.columns;
        if (!path) continue;
        const id = songId(path, subsong);
        if (!missing.delete(id)) continue;
        found.set(id, {list:list.id, index:offset + i, row});
        if (!missing.size) return ids.map(id => found.get(id));
      }
      if (!page.items.length) break;
      offset += page.items.length;
      total = page.totalCount;
    }
  }
  return null;
}

// Older builds created an album playlist even when the shelf held just one song.
// Its generated name authenticates the intended track, but does not record its source zone.
export async function singletonAlbumOrigin(playlists, sourceId, trackId) {
  const source=playlists.find(list=>list.id===sourceId);
  const hash=createHash('sha256').update(trackId).digest('hex').slice(0,16);
  if (source?.itemCount!==1 || !source.title.startsWith(albumListPrefix) || !source.title.endsWith(' ['+hash+']')) return null;
  let origin=null;
  for (const list of playlists) {
    if (managed(list) || list.itemCount<=1) continue;
    for (let offset=0; offset<list.itemCount;) {
      const page=await items(list.id,offset,Math.min(256,list.itemCount-offset),identityFields);
      if (page.totalCount!==list.itemCount || !page.items.length) return null;
      for (const [i,row] of page.items.entries()) {
        if (songId(row.columns[0],row.columns[1])!==trackId) continue;
        if (origin) return null;
        origin={list:list.id,index:offset+i};
      }
      offset+=page.items.length;
    }
  }
  return origin;
}

export async function stoppedAlbumOrigin() {
  const {playlists}=await json('playlists');
  const current=playlists.find(list=>list.isCurrent);
  if (current?.itemCount!==1 || !current.title.startsWith(albumListPrefix) || !managed(current)) return null;
  const [page,queue]=await Promise.all([items(current.id,0,1,identityFields),json('playqueue')]);
  if (queue.playQueue.length || page.totalCount!==1 || !page.items[0]?.columns[0]) return null;
  const id=songId(...page.items[0].columns);
  const origin=await singletonAlbumOrigin(playlists,current.id,id);
  if (!origin) return null;
  // Looking up an old source can span several playlists. Native changes made in that
  // interval, including a newly queued song, take precedence over the inferred source.
  const [target,selected,updated,active,pending]=await Promise.all([
    items(origin.list,origin.index,1,identityFields),items(current.id,0,1,identityFields),
    json('playlists'),json('player'),json('playqueue'),
  ]);
  if (pending.playQueue.length || active.player.playbackState!=='stopped' ||
      !updated.playlists.some(list=>list.isCurrent && list.id===current.id && list.title===current.title && list.itemCount===1) ||
      !selected.items[0]?.columns[0] || songId(...selected.items[0].columns)!==id ||
      !target.items[0]?.columns[0] || songId(...target.items[0].columns)!==id) return null;
  return origin;
}

// Use the native playlist as the playback context so advancing works even after the page closes.
// Copy existing playlist handles to retain subsong indexes and files from different playlists.
async function playAlbum(ids, selected, source, start) {
  const chosen = ids.indexOf(selected);
  const hash = createHash('sha256').update(ids.join('')).digest('hex').slice(0,16);
  const suffix = ' [' + hash + ']';
  const lists = catalogLists((await json('playlists')).playlists);
  const sourceList = lists.find(list => list.id === source);
  const others = lists.filter(list => list !== sourceList);
  const candidates = others.filter(list => list.title.startsWith(albumListPrefix) && list.title.endsWith(suffix));
  if (sourceList) candidates.unshift(sourceList);
  for (const list of candidates) {
    if (await matchesSequence(list, ids)) {
      return start ? start(list.id + '/' + chosen) : 204;
    }
  }
  const tracks = await findAlbumTracks(sourceList ? [sourceList, ...others] : others, ids);
  if (!tracks) return 409;
  if (!start) return 204;
  const first = tracks[0].row.columns;
  const album = onlineRecord(first[0])?.album ?? first[5];
  const name = albumListPrefix + (album || '未标注专辑') + suffix;
  // BeefWeb 0.10 can acknowledge creation without returning the new playlist ID.
  const temporaryName = albumListPrefix + randomUUID();
  await post('playlists/add', { title: temporaryName, setCurrent: false });
  const target = (await json('playlists')).playlists.find(list => list.title === temporaryName)?.id;
  if (!target) throw Error('New playlist unavailable');
  try {
    for (let i = 0; i < tracks.length;) {
      const from = tracks[i].list, indexes = [tracks[i++].index];
      while (i < tracks.length && tracks[i].list === from && tracks[i].index > indexes.at(-1))
        indexes.push(tracks[i++].index);
      await post('playlists/' + from + '/' + target + '/items/copy', {items:indexes});
    }
    if (!await matchesSequence({ id: target, itemCount: ids.length }, ids)) throw Error('Source playlist changed');
    await post('playlists/' + target, { title: name });
  } catch (error) {
    // This ID was created by this request. Existing source lists are never cleared.
    await post('playlists/remove/' + target).catch(() => {}); throw error;
  }
  return start(target + '/' + chosen);
}
let albumWrites = Promise.resolve();

let zoneWrites = Promise.resolve();
function writeZone(operation) {
  const job = zoneWrites.then(operation);
  zoneWrites = job.catch(() => {});
  return job;
}

export async function onlineZones() {
  return (await json('playlists')).playlists.filter(list => !managed(list)).map(({id, title}) => ({id, title}));
}

export async function findCatalogRecording(row,signal){
  let match;
  for(const list of await onlineZones()){
    for(let offset=0;;){
      signal.throwIfAborted();
      const page=await items(list.id,offset,256);
      for(const {columns:[path,subsong,title,artist,length,album]} of page.items){
        if(!path || Number(subsong) || path===match?.path)continue;
        const record=onlineRecord(path);
        if(!record && !/^[A-Z]:[\\/]/i.test(path))continue;
        const song=record ? {...record,ms:record.duration*1000} : {title,artist,album,ms:Number(length)*1000};
        if(!sameCatalogRecording(row,song))continue;
        if(!record){try{await access(path);}catch{continue;}}
        if(match)return null;
        match={record,path};
      }
      offset+=page.items.length;
      if(!page.items.length || offset>=page.totalCount)break;
    }
  }
  return match;
}

export async function receivedZoneIdentity(id) {
  const lists=await onlineZones(), zone=lists.find(list=>list.id===id);
  if(!zone)return null;
  const songs=new Set();
  for(let offset=0;;) {
    const page=await items(id,offset,256);
    for(const row of page.items) {
      const track=onlineRecord(row.columns[0]);
      if(track)songs.add(track.provider+':'+track.id);
    }
    offset+=page.items.length;
    if(!page.items.length || offset>=page.totalCount)break;
  }
  return {title:zone.title,songs,otherTitles:new Set(lists.filter(list=>list.id!==id).map(list=>list.title))};
}

async function confirmStream(path, signal) {
  const start=Date.now();
  let previous;
  do {
    if(signal?.aborted)return 409;
    const {player}=await json('player?'+new URLSearchParams({columns:'%path%'}));
    if(signal?.aborted)return 409;
    const item=player.activeItem;
    if(player.playbackState==='playing' && item?.columns?.[0]===path) {
      if(previous!=null && item.position-previous>=0.1)return 204;
      if(previous==null || item.position<previous)previous=item.position;
    } else previous=undefined;
    // Check promptly during startup, then back off while waiting for a slow stream.
    await delay(Date.now()-start<1000 ? 120 : 250);
  } while(Date.now()-start<12000);
  return 504;
}

export function queueStream(url, zone, play, preview=false, signal) {
  return writeZone(async () => {
    if(signal?.aborted)return 409;
    const targetName=preview?previewList:onlineList;
    const getLists=()=>preview?json('playlists').then(data=>data.playlists):onlineZones();
    const zones = await getLists();
    if(signal?.aborted)return 409;
    let target = zone ? zones.find(list => list.id === zone) : zones.find(list => list.title === targetName);
    if (!target && zone) return 409;
    if (!target) {
      await post('playlists/add', { title: targetName, setCurrent: false });
      target = (await getLists()).find(list => list.title === targetName);
    }
    if (!target) throw Error('Playlist unavailable');
    async function indexOfUrl(start = 0) {
      let offset = start;
      do {
        const page = await items(target.id, offset, 256);
        const index = page.items.findIndex(row => row.columns[0] === url);
        if (index >= 0) return offset + index;
        offset += page.items.length;
        if (!page.items.length || offset >= page.totalCount) return -1;
      } while (true);
    }
    let at = await indexOfUrl();
    if(signal?.aborted)return 409;
    if (at < 0) {
      // BeefWeb waits for foobar2000 to probe a new stream and read its tags.
      await post('playlists/' + target.id + '/items/add', {items:[url], async:false, play:false}, 75000);
      if(signal?.aborted)return 409;
      at = await indexOfUrl();
      if (at < 0) throw Error('Track unavailable');
    }
    if(signal?.aborted)return 409;
    if (play) {
      try { await post('player/play/' + target.id + '/' + at, undefined, 5000, signal); }
      catch(error){if(signal?.aborted)return 409;throw error;}
    }
    if(preview) {
      const {totalCount}=await items(target.id,0,1);
      for(let end=totalCount;end>0;) {
        const start=Math.max(0,end-256);
        const stale=Array.from({length:end-start},(_,i)=>start+i).filter(i=>i!==at);
        if(stale.length)await post('playlists/'+target.id+'/items/remove',{items:stale});
        end=start;
      }
    }
    return play?confirmStream(url,signal):204;
  });
}

export function stopSharedPreview(track) {
  return writeZone(async()=>{
    const {activeItem}= (await json('player?'+new URLSearchParams({columns:'%path%'}))).player;
    const record=onlineRecord(activeItem?.columns?.[0]);
    if(record?.id!==track.id || record.provider!==track.provider)return;
    const list=(await json('playlists')).playlists.find(p=>p.id===activeItem.playlistId);
    if(list?.title===previewList)await post('player/stop');
  });
}

export function importStreamList(res,title,urls,destination='',bind) {
  return storeStreamList(res,{title,urls,destination,bind});
}

export function addAlbumStreams(res, urls, destination='') {
  if (!urls.length) return res.writeHead(400).end();
  return storeStreamList(res,{title:onlineList,urls:[...new Set(urls)],destination,albumSelection:true});
}

async function playlistPaths(id) {
  const paths=new Set();
  for(let offset=0;;) {
    const page=await items(id,offset,256);
    for(const row of page.items) paths.add(row.columns[0]);
    offset+=page.items.length;
    if(offset>=page.totalCount)return paths;
    if(!page.items.length)throw Error('Incomplete destination playlist');
  }
}

function storeStreamList(res,{title,urls,destination,bind,albumSelection=false}) {
  return writeZone(async()=>{
    if (!title || title.length>64 || /[\u0000-\u001f\u007f]/.test(title) || managed({title})) return res.writeHead(400).end();
    const respond=(id,count)=>responseJson(res,albumSelection?{count}:{id,count});
    const lists=await onlineZones();
    const named=lists.find(list=>list.title===title);
    if(albumSelection && !destination && named) destination=named.id;
    if(destination && !lists.some(list=>list.id===destination)) return res.writeHead(409).end();
    if(!destination && named) return res.writeHead(409).end();
    if(destination) {
      const existing=await playlistPaths(destination);
      urls=[...new Set(urls)].filter(url=>!existing.has(url));
      if(!urls.length){
        await bind?.(destination,lists.find(list=>list.id===destination).title);
        return respond(destination,0);
      }
    }
    const tmp='STRATA · Temp · '+randomUUID();
    await post('playlists/add',{title:tmp,setCurrent:false});
    const list=(await json('playlists')).playlists.find(list=>list.title===tmp);
    if(!list) throw Error('Cannot create imported playlist');
    let indices=urls.map((_,i)=>i);
    try {
      const unique=[...new Set(urls)], base='playlists/'+list.id+'/items/';
      for(let i=0;i<unique.length;i+=16)
        await post(base+'add',{items:unique.slice(i,i+16),async:false,play:false},240000);
      const positions=new Map(), handles=new Map();
      for(let i=0;i<unique.length;i+=256) {
        const page=await items(list.id,i,Math.min(256,unique.length-i));
        if(page.totalCount!==unique.length || page.items.length!==Math.min(256,unique.length-i)) throw Error('Incomplete native import');
        for(const [j,row] of page.items.entries()) {
          const [path,subsong]=row.columns;
          positions.set(path,i+j);handles.set(path,songId(path,subsong));
        }
      }
      if(unique.some(url=>!positions.has(url))) throw Error('Imported stream unavailable');
      // foobar can sort and deduplicate URLs within a single add. Native handle
      // copies preserve repeated tracks and avoid downloading their metadata twice.
      if(urls.length!==unique.length || urls.some((url,i)=>positions.get(url)!==i)) {
        for(let i=0;i<urls.length;) {
          const indexes=[positions.get(urls[i++])];
          while(i<urls.length && indexes.length<256 && positions.get(urls[i])>indexes.at(-1))
            indexes.push(positions.get(urls[i++]));
          await post(base+'copy',{items:indexes});
        }
        for(let end=unique.length;end>0;) {
          const start=Math.max(0,end-256);
          await post(base+'remove',{items:Array.from({length:end-start},(_,j)=>start+j)});
          end=start;
        }
        if(!await matchesSequence({id:list.id,itemCount:urls.length},urls.map(url=>handles.get(url)))) throw Error('Native import order changed');
      }
      if(albumSelection) {
        // Native users can add songs or create the default list while foobar probes the streams.
        const current=await onlineZones();
        if(destination && !current.some(p=>p.id===destination)) {
          await post('playlists/remove/'+list.id);
          return res.writeHead(409).end();
        }
        destination ||= current.find(p=>p.title===title)?.id;
        if(destination) {
          const existing=await playlistPaths(destination);
          indices=indices.filter(i=>!existing.has(urls[i]));
        }
      }
      const undo=await bind?.(destination || list.id,destination?lists.find(p=>p.id===destination).title:title);
      try {
        if(destination) {
          if(indices.length) await post('playlists/'+list.id+'/'+destination+'/items/copy',{items:indices});
        }
        else await post('playlists/'+list.id,{title});
      } catch(err) { await undo?.(); throw err; }
      if(destination) await post('playlists/remove/'+list.id).catch(()=>{});
    } catch(err) {await post('playlists/remove/'+list.id).catch(()=>{});throw err;}
    return respond(destination || list.id,indices.length);
  });
}

async function createZone(res, title) {
  if (!title || title.length > 64 || /[\u0000-\u001f\u007f]/u.test(title) || managed({ title }))
    return res.writeHead(400).end();
  const before = (await json('playlists')).playlists;
  if (before.some(list => list.title === title)) return res.writeHead(409).end();
  const previous = new Set(before.map(list => list.id));
  await post('playlists/add', { title, setCurrent: false });
  const added = (await json('playlists')).playlists.filter(list => !previous.has(list.id) && list.title === title);
  if (added.length !== 1) throw Error('Created playlist could not be identified');
  return res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ id: added[0].id, title }));
}

async function addZoneTracks(res, target, ids) {
  const { playlists, songs } = await catalog();
  if (!playlists.some(list => list.id === target)) return res.writeHead(404).end();
  const bySource = new Map();
  for (const id of ids) {
    const song = songs.get(id);
    if (!song) return res.writeHead(409).end();
    if (song.locations.some(loc => loc.list === target)) continue;
    if (!bySource.has(song.list)) bySource.set(song.list, []);
    bySource.get(song.list).push(song.index);
  }
  for (const [source, indexes] of bySource)
    await post('playlists/' + source + '/' + target + '/items/copy', { items: indexes.sort((a,b) => a-b) });
  return res.writeHead(204).end();
}

async function playlistTrackIds(list) {
  const result = [];
  for (let offset=0; offset<list.itemCount; offset+=256) {
    const count=Math.min(256,list.itemCount-offset);
    const page=await items(list.id,offset,count,identityFields);
    if (page.totalCount!==list.itemCount || page.items.length!==count) return null;
    for (const row of page.items) result.push(songId(...row.columns));
  }
  return result;
}

async function removeZoneTracks(res, zone, original, selected) {
  const {playlists}=await json('playlists');
  const target=playlists.find(list=>list.id===zone && !managed(list));
  if (!target || target.title!==original) return res.writeHead(409).end();
  const sequence=await playlistTrackIds(target);
  if (!sequence) return res.writeHead(409).end();
  const indexes=[], firstIndex=new Map();
  sequence.forEach((id,index)=>{
    if (!selected.has(id)) return;
    indexes.push(index);
    if (!firstIndex.has(id)) firstIndex.set(id,index);
  });
  if (firstIndex.size!==selected.size) return res.writeHead(409).end();

  // Native playlists are the catalog. Retain a handle for songs losing their last zone.
  const orphans=new Set(selected);
  for (const list of playlists) {
    if (!orphans.size) break;
    if (list.id===zone || (managed(list) && !unfiled(list))) continue;
    const ids=await playlistTrackIds(list);
    if (!ids) return res.writeHead(409).end();
    for (const id of ids) orphans.delete(id);
  }
  if (orphans.size) {
    let store=playlists.find(unfiled);
    if (!store) {
      const title=unfiledPrefix+randomUUID();
      await post('playlists/add',{title,setCurrent:false});
      store=(await json('playlists')).playlists.find(list=>list.title===title);
      if (!store) throw Error('Unfiled playlist unavailable');
    }
    const keep=[...firstIndex.keys()].filter(id=>orphans.has(id));
    if (!await matchesSequence(target,sequence)) return res.writeHead(409).end();
    await post('playlists/'+zone+'/'+store.id+'/items/copy',{items:keep.map(id=>firstIndex.get(id))});
    if (!await matchesSequence({id:store.id,itemCount:store.itemCount+keep.length},keep,store.itemCount))
      return res.writeHead(409).end();
  }
  if (!await matchesSequence(target,sequence)) return res.writeHead(409).end();
  await post('playlists/'+zone+'/items/remove',{items:indexes});
  return res.writeHead(204).end();
}

// Imported bytes belong to the portable profile. foobar2000 keeps its own
// playlist and tag database, just as when the user adds a file in the desktop UI.
let importQueue = Promise.resolve();
function addToPlaylist(path, exe) {
  const add = async () => {
    const id = songId(path, '0');
    const find = async () => (await catalog()).songs.get(id);
    const existing = await find();
    if (existing) return existing;
    const child = spawn(exe, ['/add', path], { cwd: dirname(exe), stdio: 'ignore', windowsHide: true });
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    child.unref();
    for (let attempt = 0; attempt < 15; attempt++) {
      await delay(180);
      const song = await find();
      if (song) return song;
    }
    throw Error('Item not indexed');
  };
  const job = importQueue.then(add);
  importQueue = job.catch(() => {});
  return job;
}
async function importSong(req, url, exe) {
  const name = basename(url.searchParams.get('name') || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  if (!/\.(mp3|m4a|mp4|aac|wav|aiff?|flac|ogg|opus|wv|ape)$/i.test(name) || name.length > 180 || /^(con|aux|nul|prn|com\d|lpt\d)\./i.test(name)) return 400;
  const folder = join(dirname(exe), 'profile', 'strata-music');
  await mkdir(folder, { recursive: true });
  const temp = join(folder, randomUUID() + '.part');
  const hash = createHash('sha256');
  try {
    await pipeline(req, async function* (source) {
      for await (const chunk of source) { hash.update(chunk); yield chunk; }
    }, createWriteStream(temp, { flags: 'wx' }));
    const targetDir = join(folder, hash.digest('hex'));
    const path = join(targetDir, name);
    await mkdir(targetDir, { recursive: true });
    try { await link(temp, path); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    return await addToPlaylist(path, exe);
  } finally { await unlink(temp).catch(() => {}); }
}

async function readSongIds(req, res) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2 * 1024 * 1024) { res.writeHead(413).end(); return; }
    chunks.push(chunk);
  }
  if (!size) return null;
  try {
    const ids = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (Array.isArray(ids) && ids.length && ids.every(id => typeof id === 'string' && /^[0-9a-f]{64}$/.test(id)))
      return ids;
  } catch { /* Malformed selections receive the same validation response. */ }
  res.writeHead(400).end();
}

const responseJson = (res, value) => res.writeHead(200, {'content-type':'application/json; charset=utf-8'}).end(JSON.stringify(value));

async function editPlaylist(res, q) {
  const id=q.get('list'), op=q.get('op');
  const lists=(await json('playlists')).playlists;
  const list=lists.find(row=>row.id===id && !managed(row));
  if (!list || list.title!==q.get('original')) return res.writeHead(409).end();
  const base='playlists/'+id;
  if (op==='rename' || op==='duplicate') {
    const name=q.get('name')?.trim();
    if (!name || name.length>64 || /[\u0000-\u001f\u007f]/u.test(name) || managed({title:name})) return res.writeHead(400).end();
    if (lists.some(other=>other.title===name && (op==='duplicate' || other.id!==id))) return res.writeHead(409).end();
    if (op==='rename') { await post(base,{title:name}); return responseJson(res,{id}); }
    const tmp='STRATA · Temp · '+randomUUID();
    await post('playlists/add',{title:tmp,setCurrent:false});
    const target=(await json('playlists')).playlists.find(row=>row.title===tmp);
    if (!target) throw Error('Playlist creation failed');
    try {
      const expected=[];
      for (let i=0;i<list.itemCount;i+=256) {
        const count=Math.min(256,list.itemCount-i);
        const page=await items(list.id,i,count);
        if(page.totalCount!==list.itemCount || page.items.length!==count) throw Error('Source playlist changed');
        expected.push(...page.items.map(row=>songId(row.columns[0],row.columns[1])));
        await post(base+'/'+target.id+'/items/copy',{items:page.items.map((_,j)=>i+j)});
      }
      if(!await matchesSequence({id:target.id,itemCount:list.itemCount},expected)) throw Error('Native copy changed');
      await post('playlists/'+target.id,{title:name});
    } catch (error) { await post('playlists/remove/'+target.id).catch(()=>{}); throw error; }
    return responseJson(res,{id:target.id});
  }
  if (op==='delete') {
    if (q.get('count')!==String(list.itemCount)) return res.writeHead(409).end();
    await post('playlists/remove/'+id);
  } else if (op==='list-up' || op==='list-down') {
    const visible=lists.filter(row=>!managed(row));
    const target=visible[visible.indexOf(list)+(op==='list-up'?-1:1)];
    if (!target) return res.writeHead(409).end();
    await post('playlists/move/'+id+'/'+lists.indexOf(target));
  } else if (['up','down','remove'].includes(op)) {
    const index=Number(q.get('index'));
    if (!q.has('index') || !Number.isInteger(index) || index<0 || index>=list.itemCount) return res.writeHead(409).end();
    const row=(await items(id,index,1)).items[0];
    if (!row || songId(row.columns[0],row.columns[1])!==q.get('song')) return res.writeHead(409).end();
    if (op==='remove') await post(base+'/items/remove',{items:[index]});
    else {
      const target=index+(op==='up'?-1:1);
      if (target<0 || target>=list.itemCount) return res.writeHead(409).end();
      await post(base+'/items/move',{items:[index],targetIndex:op==='up'?target:target+1});
    }
  } else return res.writeHead(400).end();
  return responseJson(res,{id});
}

const queueFields = new URLSearchParams({columns:'%path%,%subsong%,%title%,[%artist%]'});
function queueTrack(list,index,[path,subsong,title,artist]) {
  const record=path && onlineRecord(path);
  const id=path ? songId(path,subsong) : '', encoding=tagEncodingFor(id);
  return {id,list,index,
    title:record?.title || (title!==path && displayNativeTag(title,path,encoding)) || '未知曲目', artist:record?.artist || displayNativeTag(artist,path,encoding) || ''};
}

async function playbackQueue() {
  const {playQueue} = await json('playqueue?' + queueFields);
  const seen = new Set();
  const tracks = playQueue.map(({playlistId:list,itemIndex:index,columns}) => {
    const track=queueTrack(list,index,columns);
    const location = list+':'+index;
    // BeefWeb removes the first queued occurrence of a given playlist item.
    const removable = !!track.id && /^p\d+$/.test(list) && Number.isInteger(index) && index>=0 && !seen.has(location);
    seen.add(location);
    return {...track,removable};
  });
  const revision = createHash('sha256').update(JSON.stringify(tracks.map(t=>[t.list,t.index,t.id]))).digest('hex');
  return {revision,tracks};
}

async function playingListContext() {
  const [{player},{playlists}]=await Promise.all([json('player?'+identityFields),json('playlists')]);
  const active=player.playbackState==='stopped' ? null : player.activeItem;
  const list=playlists.find(list=>list.id===active?.playlistId) || playlists.find(list=>list.isCurrent);
  return {active,list};
}
export async function readPlayingList(offset=null,expected=null,pageSize=40) {
  const {active,list}=await playingListContext();
  const empty={list:'',title:'',current:-1,offset:0,total:0,pageSize,tracks:[]};
  if (!list || !/^p\d+$/.test(list.id)) return empty;
  const current=active?.playlistId===list.id && Number.isInteger(active.index) ? active.index : -1;
  const requested=offset!==null && (!expected || list.id===expected) ? Number(offset) : Math.max(0,current);
  const start=Math.floor(Math.min(requested,Math.max(0,list.itemCount-1))/pageSize)*pageSize;
  const albumTitle=list.title.startsWith(albumListPrefix) ? list.title.slice(albumListPrefix.length).replace(/ \[[0-9a-f]{16}\]$/,'') : null;
  if (!list.itemCount) return {...empty,list:list.id,title:displayNativeTag(albumTitle) ?? list.title};
  const page=await items(list.id,start,pageSize,queueFields);
  const first=page.items[0]?.columns;
  const title=displayNativeTag(albumTitle,first?.[0],first ? tagEncodingFor(songId(first[0],first[1])) : 'auto') ?? list.title;
  const tracks=page.items.map((row,i)=>queueTrack(list.id,start+i,row.columns));
  const activeRow=tracks.find(track=>track.index===current);
  const matches=!activeRow || (active?.columns?.[0] && activeRow.id===songId(active.columns[0],active.columns[1]));
  return {list:list.id,title,current:matches ? current : -1,offset:start,total:page.totalCount,pageSize,tracks};
}

async function removeQueuedTrack(res, query) {
  const list = query.get('list'), id = query.get('id'), revision = query.get('revision');
  if (!/^p\d+$/.test(list) || !/^\d{1,9}$/.test(query.get('index')) ||
      !/^[a-f0-9]{64}$/.test(id) || !/^[a-f0-9]{64}$/.test(revision)) return res.writeHead(400).end();
  const index = Number(query.get('index'));
  const queue = await playbackQueue();
  if (revision !== queue.revision || !queue.tracks.some(t=>t.removable && t.id===id && t.list===list && t.index===index))
    return res.writeHead(409).end();
  await post('playqueue/remove',{plref:list,itemIndex:index});
  return res.writeHead(204).end();
}

async function fileInfo(res,q,action,runtime) {
  const id=q.get('id'),list=q.get('list'),index=q.get('index');
  if (!/^p\d+$/.test(list) || !/^\d{1,9}$/.test(index)) return res.writeHead(400).end();
  const data=await json('playlists/'+list+'/items/'+index+':1?'+fileFields);
  const c=data.playlistItems.items[0]?.columns;
  if (!c || songId(c[0],c[1])!==id) return res.writeHead(409).end();
  const stream=onlineRecord(c[0]);
  const local=/^(?:[a-z]:[\\/]|\\\\)/i.test(c[0]) && !stream;
  const encoding=tagEncodingFor(id);
  function nativeTags(mode) {
    const display=value=>displayNativeTag(value,c[0],mode);
    return {id,tagEncoding:mode,title:display(c[2]),artist:display(c[3]),album:display(c[5]),albumArtist:display(c[6])};
  }
  if (action==='library-tag-encoding') {
    const chosen=q.get('encoding');
    if (!local || !tagEncodings.includes(chosen)) return res.writeHead(400).end();
    await setTagEncoding(id,chosen);
    return responseJson(res,nativeTags(chosen));
  }
  if (action==='library-album') {
    const note=c[20] || c[19];
    if (note) return responseJson(res,{text:displayNativeTag(note,c[0],encoding),source:'专辑标签'});
    const doc=await albumProfile(runtime,stream,displayNativeTag(c[5],c[0],encoding),displayNativeTag(c[6] || c[3],c[0],encoding));
    return responseJson(res,doc);
  }
  if (action==='library-enqueue') {
    await post('playqueue/add',{plref:list,itemIndex:Number(index)});
    return res.writeHead(204).end();
  }
  const preview=(row,playlist,position)=>{
    const track=queueTrack(playlist,position,row.columns);
    return {id:track.id,title:track.title,list:playlist,index:position};
  };
  const queue=await playbackQueue().catch(()=>({tracks:[]}));
  const queued=queue.tracks.slice(0,4).filter(t=>t.id && /^p\d+$/.test(t.list) && t.index>=0)
    .map(({id,title,list,index})=>({id,title,list,index}));
  const next=queued.length?queued:(await items(list,Number(index)+1,3)).items.map((row,k)=>preview(row,list,Number(index)+k+1));
  const source=stream?providerName(stream.provider):folderOf(c[0]).title;
  return responseJson(res,{...(local && nativeTags(encoding)),date:c[9] || '',genre:displayNativeTag(c[10],c[0],encoding),codec:c[11],rate:c[12],bitrate:c[13],channels:c[14],bits:c[15],label:displayNativeTag(c[16] || c[17],c[0],encoding),catalog:c[18],composer:displayNativeTag(c[21],c[0],encoding),source,next,queued:!!queued.length});
}

export async function libraryRequest(action, req, res, url, exe, _legacyTrack, runtime) {
  if (action==='library-playing-list' && req.method==='GET') {
    const offset=url.searchParams.get('offset'),expected=url.searchParams.get('list');
    if ((offset!==null && !/^\d{1,9}$/.test(offset)) || (expected!==null && !/^p\d+$/.test(expected))) return res.writeHead(400).end();
    return responseJson(res,await readPlayingList(offset,expected));
  }
  if (action==='library-queue' && req.method==='GET') return responseJson(res,await playbackQueue());
  if (action==='library-queue-remove' && req.method==='POST') return writeZone(()=>removeQueuedTrack(res,url.searchParams));
  if (action==='library-list-edit' && req.method==='POST') return writeZone(()=>editPlaylist(res,url.searchParams));
  if ((['library-file','library-album'].includes(action) && req.method==='GET') || (['library-enqueue','library-tag-encoding'].includes(action) && req.method==='POST'))
    return fileInfo(res,url.searchParams,action,runtime);
  if (action==='library-current' && req.method==='GET') {
    const active=(await json('player?'+new URLSearchParams({columns:'%path%,%subsong%'}))).player.activeItem;
    if (!active?.columns?.[0] || active.index<0 || songId(...active.columns)!==url.searchParams.get('id')) return res.writeHead(409).end();
    return responseJson(res,{list:active.playlistId,index:active.index});
  }
  if (req.method === 'POST' && action === 'library-zone')
    return writeZone(() => createZone(res, url.searchParams.get('name')?.trim()));
  if (req.method === 'POST' && (action === 'library-zone-add' || action === 'library-zone-remove')) {
    const zone = url.searchParams.get('zone');
    if (!/^p\d+$/.test(zone)) return res.writeHead(400).end();
    const ids = await readSongIds(req, res);
    if (res.writableEnded) return;
    if (!ids) return res.writeHead(400).end();
    if (action==='library-zone-remove')
      return writeZone(()=>removeZoneTracks(res,zone,url.searchParams.get('original'),new Set(ids)));
    return writeZone(() => addZoneTracks(res, zone, new Set(ids)));
  }
  if (req.method === 'GET' && action === 'library') {
    const { songs, playlists } = await catalog();
    return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ songs: [...songs.values()], playlists }));
  }
  if (req.method === 'POST' && action === 'library-import') {
    const result = await importSong(req, url, exe);
    if (result === 400) return res.writeHead(400).end();
    if (!url.searchParams.has('item')) return res.writeHead(204).end();
    return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
  }
  const art = action === 'library-art' && req.method === 'GET';
  const prepare = action === 'library-prepare' && req.method === 'GET';
  if (!art && !prepare && !(action === 'library-play' && req.method === 'POST')) return res.writeHead(405).end();
  const list = url.searchParams.get('list'), index = url.searchParams.get('index'), id = url.searchParams.get('id');
  if (!/^p\d+$/.test(list) || !/^\d{1,9}$/.test(index) || !/^[0-9a-f]{64}$/.test(id)) return res.writeHead(400).end();
  const keepCurrent = action === 'library-play' && url.searchParams.get('keepCurrent') === '1';
  const [page, alreadyCurrent] = await Promise.all([
    items(list, index, 1, identityFields), keepCurrent && isCurrentSong(id),
  ]);
  const row = page.items[0];
  if (!row || songId(row.columns[0], row.columns[1]) !== id) return res.writeHead(409).end();
  const location = encodeURIComponent(list) + '/' + index;
  if (art) {
    const stream = onlineRecord(row.columns[0]);
    if (stream && await onlineCover(stream, res)) return;
    const reply = await beefwebFetch(api + 'artwork/' + location, { redirect: 'error', signal: AbortSignal.timeout(3500) });
    const mime = reply.headers.get('content-type') || '';
    if (!reply.ok || !/^image\/(jpeg|png|webp|gif|bmp)$/i.test(mime)) { await reply.body?.cancel(); return res.writeHead(204).end(); }
    return res.writeHead(200, { 'content-type': mime }).end(Buffer.from(await reply.arrayBuffer()));
  }
  const ids = prepare ? null : await readSongIds(req, res);
  if (res.writableEnded) return;
  if (ids && (!ids.includes(id) || new Set(ids).size!==ids.length)) return res.writeHead(400).end();
  const result=await playSelection({list,index,id,page,ids,prepare,keepCurrent,alreadyCurrent,runtime});
  if (result.provider) res.setHeader('X-Strata-Playback-Source',result.provider);
  return res.writeHead(result.status).end();
}

export async function playFromPlayingList({list,index,id},runtime) {
  const page=await items(list,index,1,identityFields);
  const row=page.items[0];
  if (!row || songId(...row.columns)!==id) return 409;
  const result=await playSelection({list,index,id,page,runtime,requirePlayingList:true});
  return result.status;
}

async function playSelection({list,index,id,page,ids,prepare,keepCurrent,alreadyCurrent,runtime,requirePlayingList}) {
  const row=page.items[0];
  const album = ids && ids.length > 1;
  // Validate the album selection without creating a playlist or touching playback.
  const preserve = async () => ({status:album ? await playAlbum(ids,id,list) : 204});
  if (alreadyCurrent) return preserve();
  const stream=onlineRecord(row.columns[0]);
  let preparationError;
  if(stream) {
    try { if (!await runtime.playback.prepare(stream)) preparationError=422; }
    catch (error) { preparationError=error.status===428 ? 428 : 502; }
    if (preparationError && !keepCurrent) return {status:preparationError};
  }
  if(prepare)return {status:204};
  if(stream) {
    // The native queue can advance while an online source is resolving.
    const [latestPage, nowCurrent] = await Promise.all([
      items(list,index,1,identityFields), keepCurrent && isCurrentSong(id),
    ]);
    const latest=latestPage.items[0];
    if(!latest || songId(latest.columns[0],latest.columns[1])!==id)return {status:409};
    if (nowCurrent) return preserve();
    if (preparationError) return {status:preparationError};
  }
  let code, preserved=false;
  if (album) {
    const job = albumWrites.then(() => playAlbum(ids, id, list, async target => {
      if (keepCurrent && await isCurrentSong(id)) preserved=true;
      else await post('player/play/' + target);
      return 204;
    }));
    albumWrites = job.catch(() => {});
    code = await job;
  } else {
    let targetList=list,targetIndex=index;
    if (page.totalCount===1) {
      const {playlists}=await json('playlists');
      const origin=await singletonAlbumOrigin(playlists,list,id);
      if (origin) {
        const latest=(await items(origin.list,origin.index,1,identityFields)).items[0];
        if (!latest || songId(latest.columns[0],latest.columns[1])!==id) return {status:409};
        targetList=origin.list; targetIndex=origin.index;
      }
      if (keepCurrent && await isCurrentSong(id)) return {status:204};
    }
    if (requirePlayingList) {
      // The native user can switch lists or reorder rows while an online stream is being prepared.
      const [context,latest]=await Promise.all([playingListContext(),items(targetList,targetIndex,1,identityFields)]);
      if (context.list?.id!==list || !latest.items[0] || songId(...latest.items[0].columns)!==id) return {status:409};
    }
    const target=encodeURIComponent(targetList)+'/'+targetIndex;
    const reply = await beefwebFetch(api + 'player/play/' + target, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(2000) });
    code = reply.ok ? 204 : 409;
  }
  if (stream && code === 204 && !preserved) {
    code = await confirmStream(row.columns[0]);
    if (code === 204) return {status:204,provider:runtime.playback.selected(stream).provider};
  }
  return {status:code};
}
