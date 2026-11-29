const cache = new Map();
const normalize = value => String(value || '').normalize('NFKC').trim().toLowerCase();
export async function albumProfile(runtime, stream, album, artist) {
  const name=stream?.album || album, performer=stream?.artist || artist;
  if (!name) return {};
  const key=JSON.stringify([stream?.provider,stream?.id,stream?.albumId,name,performer]);
  const cached=cache.get(key);
  if (cached && cached.until>Date.now()) return cached.value;
  let value;
  if (stream) value=await runtime.json('/'+stream.provider+'/record/'+stream.id,stream.provider==='kg'?{albumId:stream.albumId}:undefined);
  if (!value?.text && !value?.date && performer) {
    const results=await runtime.json('/ne/search',{q:name+' '+performer,type:'album'});
    const matches=results.filter(r=>normalize(r.title)===normalize(name) && r.artists.some(a=>normalize(a)===normalize(performer)));
    if (matches.length===1 && /^\d+$/.test(matches[0].id)) value=await runtime.json('/ne/release/'+matches[0].id);
  }
  value ||= {};
  if (cache.size>=256) cache.delete(cache.keys().next().value);
  cache.set(key,{value,until:Date.now()+(value.text?86400000:600000)});
  return value;
}
