export type SourceMode='auto'|'local'|'lrclib'|'netease';
export const sourceKey='strata.lyrics.source';
export const translationKey='strata.lyrics.translation';
export const preferencesChanged='strata-lyric-preferences-changed';
const encodingPrefix='strata.lyrics.lrcEncoding.';
export const encodingKey=(id:string)=>encodingPrefix+id;
export const encodings=['auto','utf-8','utf-16le','utf-16be','gb18030','big5','shift_jis','windows-1252'];
const memory=new Map<string,string>();

export function setting(key:string) {
  if (memory.has(key)) return memory.get(key)!;
  try {return localStorage.getItem(key);} catch {return null;}
}
export function saveSetting(key:string,value:string) {
  const notify=(key===sourceKey || key===translationKey || key.startsWith(encodingPrefix)) && setting(key)!==value;
  try {localStorage.setItem(key,value); memory.delete(key);} catch {memory.set(key,value);}
  if (notify) window.dispatchEvent(new Event(preferencesChanged));
}
export function sourceMode():SourceMode {
  const value=setting(sourceKey);
  return value==='local' || value==='lrclib' || value==='netease' ? value : 'auto';
}
export function storedEncoding(id:string) {
  const value=setting(encodingKey(id));
  return value && encodings.includes(value) ? value : 'auto';
}

export function lyricPreferences() {
  const byTrack:Record<string,string>={};
  function collect(key:string,value:string|null) {
    if (!key.startsWith(encodingPrefix)) return;
    const id=key.slice(encodingPrefix.length).toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(id)) return;
    if (value && value!=='auto' && encodings.includes(value)) byTrack[id]=value;
    else delete byTrack[id];
  }
  try {
    for (let i=0;i<localStorage.length;i++) {
      const key=localStorage.key(i);
      if (key?.startsWith(encodingPrefix)) collect(key,localStorage.getItem(key));
    }
  } catch { /* Fall back to choices made in this page. */ }
  for (const [key,value] of memory) collect(key,value);
  return {source:sourceMode(),translate:setting(translationKey)!=='off',encodings:byTrack};
}
