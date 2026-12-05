import {createHash} from 'node:crypto';
import {recording} from './playback-source.mjs';
import {validId} from './music-providers.mjs';
import {publicAudioId} from './catalog-audio.mjs';

const clean=s=>String(s || '').normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
const artists=s=>String(s || '').split(/\s+\/\s+|\s*[;；、]\s*/).map(clean).filter(Boolean).sort().join('\n');

export function catalogKey(source,row){
  return createHash('sha256').update(JSON.stringify([source,row.url,row.title,row.artist,row.audioId,row.album,row.ms])).digest('hex');
}

export function matchingSong(source,row,candidates){
  const byId=new Map();
  for(const song of candidates){
    const id=String(song.id);
    if(!validId(source,id) || !sameCatalogRecording(row,{...song,artist:song.artists?.join(' / ')}))continue;
    byId.set(id,{...song,id});
  }
  return byId.size===1 ? byId.values().next().value : null;
}

export function sameCatalogRecording(row,song){
  return !!row.artist && clean(row.title)===clean(song.title) && artists(row.artist)===artists(song.artist) &&
    (!row.album || clean(row.album)===clean(song.album)) && (!row.ms || (song.ms>0 && Math.abs(row.ms-song.ms)<=2500));
}

// Keep the catalog selection separate from the provider that supplies the actual recording.
export async function catalogRecording(runtime,source,row,signal,lookupLibrary){
  let failure;
  async function available(provider,song){
    signal.throwIfAborted();
    const result=await runtime.playback.prepare(recording(provider,song),signal);
    signal.throwIfAborted();
    if(!result)return null;
    if(!song.ms && result.duration>0)song={...song,ms:Math.round(result.duration*1000)};
    return {provider,song};
  }
  if(publicAudioId(source,row.audioId) || (source==='kgs' && validId('kg',row.audioId))){
    try{
      const provider=source==='kgs'?'kg':source;
      const song={...row,id:row.audioId,artists:[row.artist].filter(Boolean)};
      // The standard edition's track hash is distinct from the numeric KuGou audioId.
      delete song.audioId;
      const candidate=await available(provider,song);
      if(candidate)return candidate;
    }catch(error){signal.throwIfAborted();failure=error;}
  }
  if(row.artist){
    const library=await lookupLibrary(row,signal);
    if(library){
      if(!library.record)return {localPath:library.path};
      try{
        const {provider,duration,...song}=library.record;
        const result=await available(provider,{...song,ms:duration*1000});
        if(result)return result;
      }catch(error){signal.throwIfAborted();failure=error;}
    }
    const query=(row.title+' '+row.artist.split(' / ')[0]).slice(0,120);
    for(const provider of ['ne','qq','kg']){
      signal.throwIfAborted();
      try{
        const songs=await runtime.json('/'+provider+'/search',{q:query,type:'song'},signal);
        const match=matchingSong(provider,row,songs);
        if(!match)continue;
        const candidate=await available(provider,match);
        if(candidate)return candidate;
      }catch(error){
        signal.throwIfAborted();
        if(!failure || error.status===428)failure=error;
      }
    }
  }
  if(failure)throw failure;
  return null;
}
