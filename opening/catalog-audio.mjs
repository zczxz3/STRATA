import {Readable} from 'node:stream';
import {elementaryAudio} from './streetvoice-audio.mjs';

export function publicAudioId(source,id){
  if(typeof id!=='string')return false;
  if(source==='audius')return /^[A-Za-z0-9]{1,30}$/.test(id);
  return ['streetvoice','ccmixter','commons'].includes(source) && /^\d{1,20}$/.test(id);
}
const trustedHosts={
  streetvoice:['streetvoice.com'],ccmixter:['ccmixter.org'],audius:['audius.co'],commons:['upload.wikimedia.org'],
};
function mediaUrl(source,value,base){
  const url=new URL(value,base);
  if(url.protocol!=='https:' || url.port || url.username || url.password ||
    !trustedHosts[source].some(host=>url.hostname===host || url.hostname.endsWith('.'+host)))throw Error('Unexpected audio host');
  return url.href;
}
async function getJson(url,signal,method='GET'){
  const res=await fetch(url,{method,signal,redirect:'error'});
  if(!res.ok){await res.body?.cancel();return null;}
  return res.json();
}
async function part(url,signal){
  const r=await fetch(url,{signal,redirect:'error',headers:{Range:'bytes=0-0'}});
  try{
    const size=Number(r.status===206 ? /^bytes 0-0\/(\d+)$/i.exec(r.headers.get('content-range'))?.[1] : r.status===200 && r.headers.get('content-length'));
    const type=r.headers.get('content-type')?.split(';')[0];
    if(!Number.isSafeInteger(size) || size<=0 || !/^audio\/|^application\/(?:ogg|octet-stream)$/.test(type))return null;
    return {url,size,type};
  }finally{await r.body?.cancel();}
}
async function readSegment(url,signal){
  const r=await fetch(url,{signal,redirect:'error'});
  if(!r.ok){await r.body?.cancel();throw Error('Segment unavailable');}
  const chunks=[];let size=0;
  for await(const chunk of r.body){
    size+=chunk.length;
    if(size>3*1024*1024)throw Error('Segment too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,size);
}
async function streetManifest(id,signal){
    const provider='streetvoice';
    const data=await getJson('https://streetvoice.com/api/v5/song/'+id+'/hls/file/',signal,'POST');
    if(!data?.file)return null;
    const url=mediaUrl(provider,data.file);
    const r=await fetch(url,{signal,redirect:'error'});
    if(!r.ok){await r.body?.cancel();return null;}
    const manifest=await r.text();
    // The public VOD is a sequence of MPEG transport-stream segments. Present it as one seekable file to foobar2000.
    if(!manifest.startsWith('#EXTM3U') || !manifest.includes('#EXT-X-ENDLIST') || /#EXT-X-(?:KEY|MAP|BYTERANGE|STREAM-INF)/.test(manifest))return null;
    const urls=manifest.split(/\r?\n/).map(s=>s.trim()).filter(s=>s && !s.startsWith('#')).map(s=>mediaUrl(provider,s,url));
    if(!urls.length || urls.length>1024 || urls.some(u=>!new URL(u).pathname.endsWith('.ts')))return null;
    const duration=[...manifest.matchAll(/^#EXTINF:([\d.]+)/gm)].reduce((sum,m)=>sum+Number(m[1]),0);
    return {urls,duration};
}

async function fullStreetManifest(id,signal){
  const [manifest,info]=await Promise.all([
    streetManifest(id,signal),getJson('https://streetvoice.com/api/v5/song/'+id+'/',signal),
  ]);
  return manifest && info?.public===true && info.enable && !info.is_blocked && info.length>0 &&
    Math.abs(manifest.duration-info.length)<=2 ? manifest : null;
}
async function describe(track,signal){
  const {provider,id}=track;
  if(provider==='streetvoice'){
    const manifest=await (track.guest?fullStreetManifest:streetManifest)(id,signal);
    if(!manifest)return null;
    const {urls,duration}=manifest;
    const parts=[],state={};let total=0;
    for(let i=0;i<urls.length;i+=4){
      const segments=await Promise.all(urls.slice(i,i+4).map(u=>readSegment(u,signal)));
      for(const packet of segments){
        const bytes=elementaryAudio(packet,state);
        total+=bytes.length;
        if(total>48*1024*1024)throw Error('Recording exceeds playback buffer');
        if(bytes.length)parts.push({bytes,size:bytes.length});
      }
    }
    const frame=parts[0]?.bytes;
    if(!frame || frame[0]!==255 || (frame[1]&224)!==224)return null;
    return {parts,duration,type:(frame[1]&6)?'audio/mpeg':'audio/aac'};
  }
  let url;
  if(provider==='ccmixter'){
    const data=await getJson('https://ccmixter.org/api/query?f=json&ids='+id,signal);
    const files=data?.find(row=>String(row.upload_id)===id)?.files?.filter(f=>/\.mp3(?:$|\?)/i.test(f.download_url));
    if(files?.length===1)url=files[0].download_url;
  }else if(provider==='commons'){
    const data=await getJson('https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url%7Cmime&pageids='+id,signal);
    const file=data?.query?.pages?.[id]?.imageinfo?.[0];
    if(file?.mime?.startsWith('audio/'))url=file.url;
  }else if(provider==='audius'){
    const r=await fetch('https://api.audius.co/v1/tracks/'+id+'/stream?app_name=STRATA',{signal,redirect:'manual'});
    await r.body?.cancel();
    if([301,302,303,307,308].includes(r.status))url=r.headers.get('location');
  }
  if(!url)return null;
  const file=await part(mediaUrl(provider,url),signal);
  return file ? {parts:[file],type:file.type} : null;
}

export function createCatalogAudio(){
  const cache=new Map();
  let bufferedKey,expiry;
  async function description(track,signal){
    const key=(track.guest?'guest:':'')+track.provider+':'+track.id, previous=cache.get(key);
    if(previous && previous.until>Date.now())return previous.data;
    const deadline=AbortSignal.timeout(track.provider==='streetvoice'?45000:12000);
    const data=await describe(track,signal?AbortSignal.any([signal,deadline]):deadline);
    if(data){
      if(track.provider==='streetvoice'){
        cache.delete(bufferedKey);clearTimeout(expiry);bufferedKey=key;
        expiry=setTimeout(()=>cache.delete(key),90000);expiry.unref();
      }
      cache.delete(key);cache.set(key,{data,until:Date.now()+90000});
      if(cache.size>24)cache.delete(cache.keys().next().value);
    }
    return data;
  }
  return {
    close(){clearTimeout(expiry);cache.clear();},
    async checkPublic(track,signal){
      if(track.provider!=='streetvoice')return !!await description(track,signal);
      // Search reads a manifest and the first transport packet, never the whole song.
      const deadline=AbortSignal.timeout(8500);
      const check=signal ? AbortSignal.any([deadline,signal]) : deadline;
      const manifest=await fullStreetManifest(track.id,check);
      if(!manifest)return false;
      const res=await fetch(manifest.urls[0],{signal:check,redirect:'error',headers:{Range:'bytes=0-187'}});
      try{
        if(!res.ok || !res.body)return false;
        const reader=res.body.getReader();
        try{return (await reader.read()).value?.[0]===0x47;}finally{reader.releaseLock();}
      }finally{await res.body?.cancel();}
    },
    async prepare(track,signal){
      const data=await description(track,signal);
      return data ? {...track,duration:data.duration || track.duration} : null;
    },
    async open(track,{method,range,signal}){
      const data=await description(track,signal);
      if(!data)return new Response(null,{status:404});
      const size=data.parts.reduce((n,p)=>n+p.size,0);
      const m=range && /^bytes=(\d*)-(\d*)$/i.exec(range);
      let start=0,end=size-1;
      if(m){
        if(m[1]){start=Number(m[1]);if(m[2])end=Math.min(end,Number(m[2]));}
        else start=m[2]?Math.max(0,size-Number(m[2])):size;
      }
      if((range && !m) || start>end)return new Response(null,{status:416,headers:{'content-range':'bytes */'+size}});
      const headers={'content-type':data.type,'content-length':String(end-start+1),'accept-ranges':'bytes'};
      if(m)headers['content-range']='bytes '+start+'-'+end+'/'+size;
      async function* bytes(){
        let offset=0;
        for(const file of data.parts){
          const first=Math.max(0,start-offset),last=Math.min(file.size-1,end-offset);
          offset+=file.size;
          if(first>last)continue;
          if(file.bytes){
            yield file.bytes.subarray(first,last+1);
            if(offset>end)break;
            continue;
          }
          const partial=first!==0 || last!==file.size-1;
          const res=await fetch(file.url,{signal,redirect:'error',headers:partial?{Range:'bytes='+first+'-'+last}:{}});
          if(!res.ok || (partial && res.headers.get('content-range')!=='bytes '+first+'-'+last+'/'+file.size)){
            await res.body?.cancel();throw Error('Audio range unavailable');
          }
          yield* res.body;
          if(offset>end)break;
        }
      }
      return new Response(method==='HEAD'?null:Readable.toWeb(Readable.from(bytes())),{status:m?206:200,headers});
    },
  };
}
