import {bridgeFetch} from './foobar';
import {catalogSites, catalogPage} from '../catalog-sites.mjs';
import type {Provider} from '../share-format.mjs';

export type CatalogView='catalog'|'kgs'|'kuwo';
export type CatalogTrack={title:string;artist:string;url:string;playKey?:string;freeSource?:string;native?:NativeTrack};
type CatalogPlay=(track:CatalogTrack,row:HTMLElement)=>void;
export type NativeTrack={id:string;title:string;artists:string[];album:string;ms:number;vip:boolean;albumId?:string;audioId?:string};
export const siteIds=Object.keys(catalogSites) as (keyof typeof catalogSites)[];
const native=(id:string): id is Provider => ['ne','qq','kg'].includes(id);
export function siteName(id:string){ return id==='kgs'?'酷狗音乐标准版':catalogSites[id as keyof typeof catalogSites][0]; }
export function freeLabel(row:CatalogTrack,source:string){
  if(!row.freeSource)return '';
  return row.freeSource===source?'免登录完整播放':'免费完整版来自'+siteName(row.freeSource);
}
export function catalogRow(row:CatalogTrack,id:string,onKuwo:(id:string)=>void,onPlay:CatalogPlay){
  const item=document.createElement('div'), body=document.createElement('div'), title=document.createElement('strong'),meta=document.createElement('span');
  item.className='online-song catalog-song';title.textContent=row.title;meta.textContent=[row.artist,siteName(id),freeLabel(row,id)].filter(Boolean).join(' · ');
  const access=document.createElement('span');access.className='online-access';
  body.append(title,meta,access);item.append(body);
  let actions:HTMLElement=item;
  if(row.playKey){
    const play=document.createElement('button');
    play.type='button';play.textContent='播放';play.setAttribute('aria-label','播放 '+row.title);
    play.onclick=()=>onPlay(row,item);
    const more=document.createElement('details'),summary=document.createElement('summary');
    more.className='song-actions';summary.textContent='更多';summary.setAttribute('aria-label',row.title+' 的更多操作');
    more.append(summary);item.append(play,more);actions=more;
  }
  const url=new URL(row.url);
  const kw=id==='kuwo' && url.origin==='https://www.kuwo.cn' && /^\/play_detail\/(\d+)$/.exec(url.pathname);
  if(kw){
    const open=document.createElement('button');open.type='button';open.textContent='在酷我打开';open.onclick=()=>onKuwo(kw[1]);actions.append(open);
  }else if(url.protocol==='https:'){
    const open=document.createElement('a');open.textContent=id==='kgs'?'在酷狗查找 ↗':'打开原页 ↗';open.href=url.href;open.target='_blank';open.rel='noopener noreferrer';actions.append(open);
  }
  return item;
}

export async function searchGuest(view:CatalogView,filter:string,query:string,signal:AbortSignal,ui:{
  results:HTMLElement;status:HTMLElement;freeOnly:boolean;showZone:()=>void;nativeRow:(t:NativeTrack,s:Provider,free?:CatalogTrack)=>HTMLElement;openKuwo:(id:string)=>void;playCatalog:CatalogPlay;
}){
  const {results,status}=ui;
  const ids=view==='catalog'?(filter==='all'?siteIds:[filter]):[view];
  const blocks=ids.map(()=>document.createElement('section'));
  const order=ids.map((_,i)=>i);
  if(ui.freeOnly && ids.length>1){
    const publicIndex=ids.indexOf('streetvoice');
    if(publicIndex>=0)order.unshift(...order.splice(publicIndex,1));
  }
  results.replaceChildren(...blocks);
  const details=document.createElement('details'), summary=document.createElement('summary');
  details.className='catalog-sites';details.append(summary);details.hidden=true;results.append(details);
  let index=0,done=0,hits=0,links=0,failed=0;
  const progress=document.createTextNode('');
  status.replaceChildren(progress);
  function report(){
    if(ui.freeOnly){
      const count=hits+' 条免登录可完整播放';
      progress.data=done<ids.length?'正在核实免费音源 '+done+' / '+ids.length+' · '+count
        :(hits?count:'暂未确认有可免登录完整播放的版本。')+(failed?' · '+failed+' 个来源暂未响应':'');
      return;
    }
    progress.data=(done<ids.length?'正在搜索 '+done+' / '+ids.length+' 个来源':'搜索完成')+' · '+hits+' 条结果';
  }
  function website(id:string,unavailable:boolean){
    const p=document.createElement('p'),a=document.createElement('a');
    a.href=catalogPage(id==='kgs'?'kg':id,query);a.target='_blank';a.rel='noopener noreferrer';
    a.textContent=siteName(id)+(id==='bodian'?'官网 ↗':'官网搜索 ↗');
    p.append(a,unavailable?' · 暂未取得结果':' · 前往平台查看');
    details.append(p);details.hidden=false;summary.textContent='官网入口 · '+(++links);if(ids.length===1)details.open=true;
  }
  async function worker(){
    while(index<ids.length && !signal.aborted){
      const slot=order[index++],id=ids[slot],block=blocks[slot];
      const limit=ids.length===1?30:5;
      try{
        const params=new URLSearchParams({q:query});
        let rows:HTMLElement[];
        const requestSignal=AbortSignal.any([signal,AbortSignal.timeout(ui.freeOnly?90000:12500)]);
        if(ui.freeOnly){
          params.set('source',id);params.set('limit',String(limit));
          const response=await bridgeFetch('online/catalog/free?'+params,{signal:requestSignal});
          const data=await response.json() as {rows:CatalogTrack[]};
          if(signal.aborted)return;
          rows=data.rows.filter(song=>song.playKey && song.freeSource).map(song=>
            native(id) && song.native ? ui.nativeRow(song.native,id,song) : catalogRow(song,id,ui.openKuwo,ui.playCatalog));
          if(rows.length)ui.showZone();
        }else if(native(id)){
          const response=await bridgeFetch('online/'+id+'/search?'+params,{signal:requestSignal});
          const tracks=await response.json() as NativeTrack[];
          rows=tracks.slice(0,limit).map(track=>ui.nativeRow(track,id));
          if(rows.length && !signal.aborted)ui.showZone();
        }else{
          params.set('source',id);
          const response=await bridgeFetch((id==='kgs'?'online/kgs/search?':'online/catalog/search?')+params,{signal:requestSignal});
          const data=await response.json();if(signal.aborted)return;
          if(data.mode==='website'){website(id,false);continue;}
          const songs:CatalogTrack[]=id==='kgs'?data:data.rows;
          const displayed=songs.slice(0,limit);
          rows=displayed.map(song=>catalogRow(song,id,ui.openKuwo,ui.playCatalog));
          if(displayed.some(song=>song.playKey))ui.showZone();
        }
        if(signal.aborted)return;
        if(rows.length){
          hits+=rows.length;
          if(ids.length>1){const h=document.createElement('h3');h.textContent=siteName(id);block.append(h);}
          block.append(...rows);
        }
      }catch{if(!signal.aborted){if(ui.freeOnly)failed++;else website(id,true);}}
      finally{if(!signal.aborted){done++;report();}}
    }
  }
  report();
  await Promise.all(Array.from({length:Math.min(5,ids.length)},worker));
}
