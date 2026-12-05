import {catalogPage} from './catalog-sites.mjs';
import {sameCatalogRecording} from './catalog-playback.mjs';
import {publicAudioId} from './catalog-audio.mjs';
import {isMusicProvider,validId} from './music-providers.mjs';
import {recording} from './playback-source.mjs';

const audioSources=['ne','qq','kg','streetvoice','audius','ccmixter','commons'];

// Multiple result sections compare the same search and recording. Share anonymous
// lookups for a short time, including concurrent requests from those sections.
function cached(limit,ttl,read,retain=()=>true){
  const entries=new Map();
  return (key,...args)=>{
    const entry=entries.get(key);
    if(entry && entry.until>Date.now())return entry.promise;
    const promise=read(...args).then(result=>{
      if(!retain(result) && entries.get(key)?.promise===promise)entries.delete(key);
      return result;
    }).catch(error=>{
      if(entries.get(key)?.promise===promise)entries.delete(key);
      throw error;
    });
    entries.delete(key);
    entries.set(key,{until:Date.now()+ttl,promise});
    if(entries.size>limit)entries.delete(entries.keys().next().value);
    return promise;
  };
}

export function freeCatalog(guest,publicSearch){
  const search=cached(160,90000,async(source,term)=>{
    if(isMusicProvider(source)){
      const songs=await guest.json('/'+source+'/search',{q:term,type:'song'},AbortSignal.timeout(10000));
      return songs.filter(song=>validId(source,String(song.id))).map(song=>{
        const artist=song.artists?.join(' / ') || '';
        const row={title:song.title,artist,album:song.album,ms:song.ms,url:catalogPage(source,song.title+' '+artist)};
        return {row,native:song,route:{provider:source,song}};
      });
    }
    const data=await publicSearch(source,term,AbortSignal.timeout(9500));
    return data.rows.map(row=>({
      row,route:publicAudioId(source,row.audioId) ? {provider:source,song:{...row,id:row.audioId}} : null,
    }));
  });
  const results=(source,term)=>search(JSON.stringify([source,term]),source,term);
  const check=cached(1024,60000,async track=>!!await guest.available(track,AbortSignal.timeout(9500)),Boolean);

  return async function find(source,term,limit,signal){
    const sourceRows=await results(source,term);
    let alternatives;
    const unavailable=new Set();
    async function verified(route){
      if(!route)return false;
      const track={...recording(route.provider,route.song),guest:true};
      const key=JSON.stringify([track.provider,track.id,track.albumId,track.audioId]);
      if(unavailable.has(key))return false;
      try {
        if(await check(key,track))return true;
      } catch { /* Another source may still have this recording. */ }
      unavailable.add(key);
      return false;
    }
    async function choose(entry){
      signal.throwIfAborted();
      if(await verified(entry.route))return {...entry,free:entry.route};
      if(!entry.row.artist)return null;
      signal.throwIfAborted();
      // Only recordings present in the anonymous catalogs for this query are candidates.
      // An unavailable catalog does not prevent another one from supplying the song.
      alternatives??=Promise.all(audioSources.filter(id=>id!==source).map(id=>results(id,term).catch(()=>[])));
      for(const rows of await alternatives){
        signal.throwIfAborted();
        const unique=new Map();
        for(const candidate of rows){
          if(candidate.route && sameCatalogRecording(entry.row,candidate.row))unique.set(candidate.route.song.id,candidate.route);
        }
        if(unique.size!==1)continue;
        const route=unique.values().next().value;
        if(await verified(route))return {...entry,free:route};
      }
      return null;
    }
    const hits=[];
    for(let offset=0;offset<sourceRows.length && hits.length<limit;offset+=3){
      signal.throwIfAborted();
      const batch=await Promise.all(sourceRows.slice(offset,offset+3).map(choose));
      hits.push(...batch.filter(Boolean));
    }
    return hits.slice(0,limit);
  };
}
