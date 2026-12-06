import type { ShelfColumn, ShelfAlbum } from './album-shelf';
import { loadShelfArt } from './shelf-art';
import { action, elapsed, node } from './archive-info';
import './flat-shelf.css';

import { galleryLayout } from './ui-preferences';
type Sleeve = { column:number; row:number; album:ShelfAlbum };

export function mountFlatShelf(root:HTMLElement, select:(c:number,r?:number)=>void, open:()=>void) {
  const filters=document.querySelector<HTMLSelectElement>('#gallery-filter')!;
  const modes=document.querySelector<HTMLSelectElement>('#gallery-layout')!;
  const filterField=document.getElementById('gallery-filter-field')!;
  const layoutField=document.getElementById('gallery-layout-field')!;
  const stage=node('div','','gallery-stage'), wall=node('div','','gallery-sleeves');
  const footer=node('div','','gallery-footer'), title=node('h2'), artist=node('p');
  const summary=node('div','','gallery-summary'), counter=node('output');
  counter.setAttribute('aria-label','专辑位置');
  const browse=node('div','','gallery-browse');
  const previous=action('←',()=>step('ArrowLeft')), next=action('→',()=>step('ArrowRight'));
  previous.setAttribute('aria-label','上张专辑'); next.setAttribute('aria-label','下张专辑');
  const inspect=action('抽出封套',open); inspect.className='gallery-inspect';
  const list=node('ul','','track-list gallery-tracks'), preview=node('section','','gallery-preview');
  const notes=action('专辑介绍与盒签',()=>document.getElementById('album-document')?.click());
  notes.className='file-link'; preview.setAttribute('aria-label','专辑曲目'); preview.hidden=true;
  preview.append(list,notes); summary.append(title,artist); browse.append(previous,next);
  footer.append(summary,counter,inspect); stage.append(wall,preview,browse);
  root.append(stage,footer);
  let layout=galleryLayout.read();
  for(const [key,name] of Object.entries(galleryLayout.choices)) modes.add(new Option(name,key));
  modes.value=layout;
  modes.onchange=()=>galleryLayout.set(modes.value);
  galleryLayout.listen(()=>{
    layout=modes.value=galleryLayout.read();
    paint();
  });
  let catalog:ShelfColumn[]|undefined, filter:string|null=null, items:Sleeve[]=[];
  let active=0, reading=false;
  const tiles=new Map<number,{button:HTMLButtonElement;load:AbortController}>();
  function clearTiles() {
    for(const {button,load} of tiles.values()){load.abort();button.remove();}
    tiles.clear();
  }
  function rebuildItems() {
    items=[];
    for(const [column,group] of (catalog || []).entries()) {
      if(filter!==null && filter!==group.key)continue;
      group.albums.forEach((album,row)=>items.push({column,row,album}));
    }
    clearTiles();
  }
  function buildFilters() {
    filters.replaceChildren(new Option('全部分区',''));
    for(const group of catalog || []) filters.add(new Option(group.title,group.key));
  }
  filters.onchange=()=>{
    if(reading)return;
    const selected=items[active];
    filter=filters.value || null;
    rebuildItems();
    active=Math.max(0,items.findIndex(item=>item.column===selected?.column && item.row===selected?.row));
    const item=items[active];
    if(item)select(item.column,item.row);
    paint();
  };
  function makeTile(index:number) {
    const {album,column,row}=items[index], button=node('button','','flat-case');
    button.type='button'; button.dataset.column=String(column);button.dataset.row=String(row);button.dataset.album=album.key;
    button.setAttribute('aria-label','抽出封套 · '+[album.title,album.artist].filter(Boolean).join(' · '));
    const plane=node('span','','gallery-plane'), cover=node('span','','flat-cover');
    const mark=node('span',album.title,'cover-imprint');
    cover.append(mark); plane.append(cover,node('span',album.title,'gallery-caption')); button.append(plane);
    const load=new AbortController();
    void loadShelfArt(album.art,album.bundled,load.signal).then(image=>{
      if(image && !load.signal.aborted){image.alt='';image.draggable=false;cover.replaceChildren(image);}
    });
    button.onclick=()=>{
      if(reading || suppressClick)return;
      select(column,row); open();
    };
    wall.append(button);const tile={button,load};tiles.set(index,tile);return tile;
  }
  function paint() {
    const item=items[active];if(!item)return;
    root.dataset.layout=layout;root.classList.toggle('gallery-reading',reading);
    filters.value=filter || '';
    filterField.hidden=reading || (catalog?.length || 0)<2;
    layoutField.hidden=reading;
    browse.hidden=reading || items.length<2; preview.hidden=!reading;
    title.textContent=item.album.title;
    artist.textContent=[item.album.artist,typeof item.album.count==='number'?item.album.count+' 首':'',elapsed(item.album.seconds || 0)].filter(x=>x && x!=='—').join('  ·  ');
    counter.textContent=String(active+1).padStart(2,'0')+' / '+String(items.length).padStart(2,'0');
    previous.disabled=active===0;next.disabled=active===items.length-1;
    previous.textContent=layout==='vertical'?'↑':'←';next.textContent=layout==='vertical'?'↓':'→';
    inspect.textContent=reading?'继续逛':'查看曲目';inspect.setAttribute('aria-expanded',String(reading));
    const radius=layout==='spine'?4:2;
    const left=Math.min(active,radius), right=Math.min(items.length-active-1,radius);
    wall.style.setProperty('--edge-shift',String((left-right)/2));
    for(const [i,tile] of tiles) {
      if(Math.abs(i-active)>radius){tile.load.abort();tile.button.remove();tiles.delete(i);}
    }
    for(let i=Math.max(0,active-radius);i<=Math.min(items.length-1,active+radius);i++) {
      const {button}=tiles.get(i) || makeTile(i);
      const offset=i-active, distance=Math.abs(offset);
      button.style.setProperty('--offset',String(offset));
      button.style.setProperty('--stagger',String(Math.sin(offset*1.7)));
      button.style.setProperty('--tilt',(42+Math.sin(offset*.7)*20)+'deg');
      button.style.setProperty('--depth',String(900/(900-(Math.sin(offset*1.25)*110-distance*48)*.8)));
      button.style.zIndex=String(20-distance);
      button.dataset.offset=String(offset);
      button.tabIndex=offset===0 && !reading?0:-1;
      button.disabled=reading;
      if(!offset)button.setAttribute('aria-current','true');else button.removeAttribute('aria-current');
    }
  }
  function show(columns:ShelfColumn[],c:number,r:number,expanded=false) {
    const focused=wall.contains(document.activeElement);
    const changed=catalog!==columns;
    catalog=columns;reading=expanded;
    const resetFilter=filter!==null && filter!==columns[c].key;
    if(resetFilter)filter=null;
    if(changed || resetFilter){rebuildItems();buildFilters();}
    active=Math.max(0,items.findIndex(item=>item.column===c && item.row===r));paint();
    if(focused && !reading)focusSelected();
  }
  function focusSelected(){tiles.get(active)?.button.focus({preventScroll:true});}
  function step(key:string){
    if(reading)return;
    const delta=key==='ArrowLeft'||key==='ArrowUp'?-1:1;
    const item=items[active+delta];if(item)select(item.column,item.row);
  }
  let drag:{id:number;x:number;y:number}|undefined, suppressClick=false, lastWheel=-Infinity;
  wall.addEventListener('pointerdown',e=>{
    if(reading || e.button!==0 || !e.isPrimary)return;
    drag={id:e.pointerId,x:e.clientX,y:e.clientY};suppressClick=false;
  });
  wall.addEventListener('pointermove',e=>{
    if(reading)return;
    if(drag?.id===e.pointerId){
      const delta=layout==='vertical'?e.clientY-drag.y:e.clientX-drag.x;
      if(Math.abs(delta)>8){suppressClick=true;wall.setPointerCapture(e.pointerId);}
      if(Math.abs(delta)>Math.max(38,wall.clientWidth*.063)){
        step(delta<0?'ArrowRight':'ArrowLeft');drag.x=e.clientX;drag.y=e.clientY;
      }
    } else if(!drag && layout==='spine' && e.pointerType==='mouse' && !matchMedia('(prefers-reduced-motion: reduce)').matches){
      const rect=wall.getBoundingClientRect();
      wall.style.setProperty('--look',((e.clientX-rect.left)/Math.max(1,rect.width)*2-1)*-7+'deg');
    }
  });
  function endDrag(){drag=undefined;window.setTimeout(()=>{suppressClick=false;},0);}
  wall.addEventListener('pointerup',endDrag);wall.addEventListener('pointercancel',endDrag);
  wall.addEventListener('pointerleave',()=>{wall.style.removeProperty('--look');if(!suppressClick)drag=undefined;});
  wall.addEventListener('wheel',e=>{
    if(reading || e.ctrlKey || !items.length)return;
    const delta=Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY;
    if(!delta)return;
    e.preventDefault();
    if(performance.now()-lastWheel<160)return;
    step(delta>0?'ArrowRight':'ArrowLeft');lastWheel=performance.now();
  },{passive:false});
  function visibleCovers() {
    const covers=new Map<ShelfAlbum,HTMLImageElement>();
    for(const [index,{button}] of tiles) {
      const image=button.querySelector('img');
      if(image?.naturalWidth)covers.set(items[index].album,image);
    }
    return covers;
  }
  return {show,step,list,visibleCovers,focusSelected,focusPreview:()=>inspect.focus({preventScroll:true}),hide(){
    filterField.hidden=layoutField.hidden=true;
    clearTiles();items=[];catalog=undefined;reading=false;list.replaceChildren();drag=undefined;
  }};
}


