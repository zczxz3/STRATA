import type { ShelfAlbum, ShelfColumn } from './album-shelf';
import { loadShelfArt } from './shelf-art';
import { node } from './archive-info';
import './flat-shelf.css';

function poster(album:ShelfAlbum, zone:string, c:number, r:number) {
  const button=node('button','','flat-case');
  button.type='button';
  button.dataset.album=album.key; button.dataset.column=String(c); button.dataset.row=String(r);
  button.title=[album.title,album.artist].filter(Boolean).join(' · ');
  button.setAttribute('aria-label','选择专辑 · '+button.title);
  const cover=node('span','','flat-cover');
  const copy=node('span','','poster-copy');
  copy.append(node('strong',album.title),node('span',album.artist,'poster-artist'));
  const detail=node('span','查看曲目 ↗','poster-open');
  button.append(cover,node('span',zone,'poster-zone'),copy,detail);
  return button;
}

export function mountFlatShelf(root:HTMLElement, select:(c:number,r?:number)=>void, open:()=>void) {
  const filters=node('div','','poster-filters'), wall=node('div','','poster-wall');
  filters.setAttribute('role','group'); filters.setAttribute('aria-label','筛选音乐分区');
  const scroller=root.parentElement!;
  let catalog:ShelfColumn[]|undefined, signature='', filterKey:string|null=null;
  let buttons:HTMLButtonElement[][]=[], current:HTMLButtonElement|undefined;
  let loads=new AbortController();
  const observer=new IntersectionObserver(entries=>{
    for (const {target,isIntersecting} of entries) {
      if(!isIntersecting) continue;
      observer.unobserve(target);
      const tile=target as HTMLButtonElement;
      const album=catalog?.[Number(tile.dataset.column)]?.albums[Number(tile.dataset.row)];
      if(!album) continue;
      const signal=loads.signal;
      void loadShelfArt(album.art,album.bundled,signal).then(image=>{
        if(image && !signal.aborted) tile.querySelector('.flat-cover')?.replaceChildren(image);
      });
    }
  },{root:scroller,rootMargin:'320px'});

  function arrange() {
    if(!catalog) return;
    const count=catalog.reduce((n,col)=>n+(filterKey===null || col.key===filterKey?col.albums.length:0),0);
    const compact=count>=4 && count<=6;
    wall.classList.toggle('compact-posters',compact);
    let ordinary=0;
    buttons.forEach((group,c)=>{
      const hidden=filterKey!==null && catalog![c].key!==filterKey;
      for(const tile of group) {
        tile.hidden=hidden;
        if(hidden) continue;
        const i=tile===current?-1:ordinary++;
        tile.classList.toggle('wide-poster',i>=0 && (compact ? count===6 && i>=3 : i%5===0 || i%5>=3));
        tile.classList.toggle('tall-poster',compact && count!==5 && i===1);
        tile.classList.toggle('last-wide',count%2===0 && i===count-2);
      }
    });
    wall.dataset.count=String(Math.min(count,5));
    for(const filter of filters.querySelectorAll('button')) {
      filter.setAttribute('aria-pressed',String((filter.dataset.zone??null)===filterKey));
    }
  }
  filters.onclick=event=>{
    const button=(event.target as Element).closest('button');
    if(!button || !catalog) return;
    filterKey=button.dataset.zone??null;
    const c=catalog.findIndex(group=>group.key===filterKey);
    if(c>=0 && Number(current?.dataset.column)!==c) select(c);
    else arrange();
    scroller.scrollTop=0;
  };
  wall.onclick=event=>{
    const tile=(event.target as Element).closest<HTMLButtonElement>('.flat-case');
    if(!tile) return;
    if(tile===current) open(); else select(Number(tile.dataset.column),Number(tile.dataset.row));
  };
  function build(columns:ShelfColumn[]) {
    loads.abort();loads=new AbortController();observer.disconnect();
    const addFilter=(text:string,key?:string)=>{
      const b=node('button',text);b.type='button';if(key!==undefined)b.dataset.zone=key;filters.append(b);
    };
    filters.replaceChildren();filters.hidden=columns.length<2;
    addFilter('全部分区');
    const page=document.createDocumentFragment();
    buttons=columns.map((column,c)=>{
      addFilter(column.title,column.key);
      return column.albums.map((album,r)=>{
        const tile=poster(album,column.title,c,r);
        page.append(tile);observer.observe(tile);return tile;
      });
    });
    wall.replaceChildren(page);root.replaceChildren(filters,wall);current=undefined;
  }
  function show(columns:ShelfColumn[],c:number,r:number) {
    const hadFocus=wall.contains(document.activeElement);
    if(catalog!==columns) {
      catalog=columns;
      const next=JSON.stringify(columns.map(col=>[col.key,col.title,col.albums.map(a=>[a.key,a.title,a.artist,a.art,a.bundled])]));
      if(signature!==next) {build(columns);signature=next;}
    }
    const selected=buttons[c][r];
    if(current===selected) return;
    if(current) {current.removeAttribute('aria-current');current.setAttribute('aria-label','选择专辑 · '+current.title);}
    current=selected;selected.setAttribute('aria-current','true');selected.setAttribute('aria-label','查看曲目 · '+selected.title);
    if(filterKey!==null && filterKey!==columns[c].key) filterKey=null;
    arrange();
    if(hadFocus) selected.focus({preventScroll:true});
    revealSelected();
  }
  function revealSelected() {
    if(!current) return;
    const clip=scroller.getBoundingClientRect(),tile=current.getBoundingClientRect();
    const top=clip.top+(filters.hidden?0:filters.offsetHeight);
    if(tile.top<top || tile.height>clip.bottom-top) scroller.scrollTop+=tile.top-top;
    else if(tile.bottom>clip.bottom) scroller.scrollTop+=tile.bottom-clip.bottom;
  }
  function step(key:string) {
    if(!current) return;
    const horizontal=key==='ArrowLeft'||key==='ArrowRight';
    const sign=key==='ArrowLeft'||key==='ArrowUp'?-1:1;
    const origin=current.getBoundingClientRect();
    const center=(r:DOMRect)=>[r.x+r.width/2,r.y+r.height/2];
    const [x,y]=center(origin);
    let score=Infinity,best:HTMLButtonElement|undefined;
    for(const tile of wall.querySelectorAll<HTMLButtonElement>('.flat-case:not([hidden])')) {
      if(tile===current)continue;
      const rect=tile.getBoundingClientRect(),[tx,ty]=center(rect);
      const along=sign*(horizontal?tx-x:ty-y),cross=Math.abs(horizontal?ty-y:tx-x);
      if(along<=1)continue;
      const gap=horizontal?Math.max(0,rect.top-origin.bottom,origin.top-rect.bottom):Math.max(0,rect.left-origin.right,origin.left-rect.right);
      const rank=along+cross*.6+gap*4;
      if(rank<score){best=tile;score=rank;}
    }
    if(best){select(Number(best.dataset.column),Number(best.dataset.row));best.focus({preventScroll:true});}
  }
  return {show,step,revealSelected,focusSelected(){current?.focus({preventScroll:true});},hide(){
    if(!catalog)return;
    loads.abort();observer.disconnect();root.replaceChildren();wall.replaceChildren();filters.replaceChildren();
    buttons=[];catalog=current=undefined;signature='';
  }};
}

