import { randomUUID } from 'node:crypto';
import { open, mkdir, writeFile, rename, unlink } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { homedir } from 'node:os';
import { onlineRecord } from './online-runtime.mjs';
import { tagEncodingFor } from './tag-encoding-store.mjs';
import { displayNativeTag } from './foobar-library.mjs';
import { decodeLegacy, legacyEncodings } from './legacy-encoding.mjs';
import { providerName } from './music-providers.mjs';

const dir = join(process.env.STRATA_DATA_DIR || join(process.env.LOCALAPPDATA || homedir(), 'STRATA'), 'lyrics');
const limit = 512 * 1024;
const stamp = /^\s*\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/m;
const cache = new Map(), pending = new Map();
const missing = () => ({kind:'missing',source:'',text:''});
export const lyricTags = ['syncedlyrics','synced lyrics','lyrics','unsyncedlyrics','unsynced lyrics'].map(tag => '[$meta('+tag+')]');

function documentOf(value, source, translation = '') {
  if (typeof value !== 'string' || value.length > limit) return null;
  const text = value.trim();
  if (!text || !text.replace(/^\s*\[[a-z][\w ]*:[^\]\n]*\]\s*$/gim,'').replace(/\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/g,'').trim()) return null;
  return {kind:stamp.test(text) ? 'synced' : 'plain', source, text, translation:typeof translation==='string' && translation.length<=limit ? translation : ''};
}
export const lyricEncodings=['auto','utf-8','utf-16le','utf-16be',...legacyEncodings,'windows-1252'];

function decode(bytes, preferred) {
  function tryEncoding(encoding) {
    let text;
    try { text=new TextDecoder(encoding,{fatal:true}).decode(bytes); }
    catch { return null; }
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(text)) return null;
    return {text,encoding};
  }
  if(bytes[0]===0xff && bytes[1]===0xfe)return tryEncoding('utf-16le');
  if(bytes[0]===0xfe && bytes[1]===0xff)return tryEncoding('utf-16be');
  if(bytes[0]===0xef && bytes[1]===0xbb && bytes[2]===0xbf)return tryEncoding('utf-8');
  if(preferred!=='auto')return tryEncoding(preferred);
  // ASCII timestamp or metadata brackets establish UTF-16 byte order even without a BOM.
  if(bytes.includes(0)) {
    for(const encoding of ['utf-16le','utf-16be']) {
      const candidate=tryEncoding(encoding);
      if(candidate && (stamp.test(candidate.text) || /^\s*\[[a-z][\w ]*:/im.test(candidate.text)))return candidate;
    }
    return null;
  }
  const utf8=tryEncoding('utf-8');
  if(utf8)return utf8;
  return decodeLegacy(tryEncoding);
}
async function localFile(path,source,preferred) {
  const file = await open(path,'r').catch(()=>null);
  if (!file) return null;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || !stat.size || stat.size > limit) return null;
    const bytes=Buffer.alloc(stat.size);
    const {bytesRead}=await file.read(bytes,0,bytes.length,0);
    const decoded=decode(bytes.subarray(0,bytesRead),preferred);
    if(!decoded)return {...missing(),source,localEncoding:'unknown'};
    if(decoded.encoding==='ambiguous')return {...missing(),source,localEncoding:'ambiguous'};
    const doc=documentOf(decoded.text,source);
    return doc ? {...doc,localEncoding:decoded.encoding} : null;
  } finally { await file.close(); }
}
export async function importCaptions(req, res, id, preferred='auto') {
  let size=0;
  const chunks=[];
  for await (const chunk of req) {
    size+=chunk.length;
    if (size>limit) return res.writeHead(413).end();
    chunks.push(chunk);
  }
  const bytes=Buffer.concat(chunks), decoded=decode(bytes,preferred);
  if (!decoded || !documentOf(decoded.text,'导入 LRC') || !stamp.test(decoded.text)) return res.writeHead(422).end();
  await mkdir(dir,{recursive:true});
  const tmp=join(dir,randomUUID()+'.tmp');
  try {
    await writeFile(tmp,bytes,{flag:'wx'});
    await rename(tmp,join(dir,id+'.lrc'));
  } finally { await unlink(tmp).catch(()=>{}); }
  res.writeHead(204).end();
}

async function lrclib(track, duration) {
  if (!track.artist || !track.title || !(duration>0)) return missing();
  const query = new URLSearchParams({track_name:track.title,artist_name:track.artist,duration:String(Math.round(duration))});
  if (track.album) query.set('album_name',track.album);
  const response=await fetch('https://lrclib.net/api/get?'+query, {headers:{'User-Agent':'STRATA/0.1 (local foobar2000 music player)'},signal:AbortSignal.timeout(8000)});
  if (response.status===404) return missing();
  if (!response.ok) throw Error('LRCLIB unavailable');
  const result=await response.json();
  if (result.instrumental) return {kind:'instrumental', source:'LRCLIB', text:''};
  return documentOf(result.syncedLyrics,'LRCLIB') || documentOf(result.plainLyrics,'LRCLIB') || missing();
}
async function platformLyrics(runtime, provider, id) {
  const data=await runtime.json('/'+provider+'/captions/'+id);
  return documentOf(data.text,providerName(provider),data.translation);
}
async function netease(runtime, stream, track, duration) {
  if (stream?.provider==='ne') return await platformLyrics(runtime,'ne',stream.id) || missing();
  if (!track.artist || !track.title || !(duration>0)) return missing();
  const norm=value=>String(value || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu,'');
  const artists=track.artist.split(/\s+\/\s+|[;；]/).map(norm).filter(Boolean);
  const list=await runtime.json('/ne/search',{q:track.title+' '+track.artist,type:'song'});
  const same=list.filter(song=>norm(song.title)===norm(track.title) && song.artists.some(a=>artists.includes(norm(a))) && Math.abs(song.ms/1000-duration)<=3);
  const exact=same.filter(song=>track.album && norm(song.album)===norm(track.album));
  const candidates=exact.length ? exact : same;
  if (candidates.length!==1) return missing();
  return await platformLyrics(runtime,'ne',candidates[0].id) || missing();
}
async function remote(runtime, stream, track, duration, mode) {
  if (mode==='netease') return netease(runtime,stream,track,duration);
  if (mode==='lrclib' || !stream) return lrclib(track,duration);
  let error;
  try {
    const doc=await platformLyrics(runtime,stream.provider,stream.id);
    if (doc) return doc;
  } catch (failure) { error=failure; }
  const other=await lrclib(track,duration);
  if (error && other.kind==='missing') throw error;
  return other;
}

async function localCaptions(id, columns, fieldCount, preferred, localOnly) {
  const path=columns[3];
  const localPath=/^(?:[a-z]:[\\/]|\\\\)/i.test(path);
  const attached=await localFile(join(dir,id+'.lrc'),'导入 LRC',preferred);
  if (attached && (localOnly || attached.localEncoding!=='unknown')) return attached;
  let plain, unreadable=attached;
  if (localPath && !Number(columns[7]) && extname(path)) {
    const file=await localFile(path.slice(0,-extname(path).length)+'.lrc','同名 LRC',preferred);
    if (file?.kind==='synced') return file;
    if (file?.localEncoding==='unknown') {
      if (localOnly) return file;
      unreadable ||= file;
    } else plain=file;
  }
  for (const tag of columns.slice(fieldCount)) {
    const doc=documentOf(tag,'歌曲标签');
    if (localPath && doc && /[^\x00-\x7f]/u.test(doc.text)) {
      const encoding=tagEncodingFor(id);
      doc.text=doc.text.replace(/[^\r\n]+/g,line=>displayNativeTag(line,path,encoding));
    }
    if (doc?.kind==='synced') return doc;
    plain ||= doc;
  }
  return plain || unreadable;
}

export async function findCaptions(runtime, track, player, fieldCount, mode, preferred='auto') {
  const id=track.id, columns=player.activeItem.columns, path=columns[3];
  let unreadable;
  if (mode==='local' || mode==='auto') {
    const local=await localCaptions(id,columns,fieldCount,preferred,mode==='local');
    if (mode==='local' || (local && local.localEncoding!=='unknown')) return local || missing();
    unreadable=local;
  }
  const duration=player.activeItem.duration;
  const key=JSON.stringify([id,mode,track.title,track.artist,track.album,Math.round(duration)]);
  const hit=cache.get(key);
  if (hit && hit.expires>Date.now()) return hit.doc.kind==='missing' && unreadable ? unreadable : hit.doc;
  if (!pending.has(key)) pending.set(key,remote(runtime, onlineRecord(path),track,duration,mode).then(doc=>{
    if (cache.size>=256) cache.delete(cache.keys().next().value);
    cache.set(key,{doc,expires:Date.now()+(doc.kind==='missing'?600000:86400000)});
    return doc;
  }).finally(()=>pending.delete(key)));
  try {
    const doc=await pending.get(key);
    return doc.kind==='missing' && unreadable ? unreadable : doc;
  } catch (error) {
    if (unreadable) return unreadable;
    throw error;
  }
}
