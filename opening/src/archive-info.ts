import type {LibrarySong} from './catalog';
import type {ShelfAlbum} from './album-shelf';

export interface AlbumFile extends ShelfAlbum {tracks:LibrarySong[]}
export function boxCode(key:string) {
  let value=2166136261;
  for (const c of new TextEncoder().encode(key)) value=Math.imul(value^c,16777619);
  return 'ST-'+(value>>>0).toString(36).toUpperCase().padStart(7,'0');
}
export function elapsed(seconds:number) {
  const n=Math.floor(seconds || 0);
  return n>0?Math.floor(n/60)+':'+String(n%60).padStart(2,'0'):'—';
}
export function albumFields(songs:LibrarySong[]) {
  const values=(tag:'genre'|'codec'|'date')=>[...new Set(songs.map(s=>s[tag]).filter(Boolean))].join(' / ');
  return {count:songs.length,seconds:songs.reduce((n,s)=>n+s.duration,0),genre:values('genre'),codec:values('codec'),date:values('date')};
}
export function node<K extends keyof HTMLElementTagNameMap>(kind:K,text='',className='') {
  const el=document.createElement(kind); if(text) el.textContent=text; if(className) el.className=className; return el;
}
export function action(label:string,click:()=>void) {
  const el=node('button',label); el.type='button';el.onclick=click;return el;
}
