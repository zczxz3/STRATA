import { BridgeError, clock } from './foobar';

export interface AlbumHit {
  id:string;
  title:string;
  artists:string[];
  count:number;
  cover?:string;
}

interface AlbumTrack {
  id:string;
  title:string;
  artists:string[];
  ms:number;
}

interface AlbumAccess {
  zone:HTMLSelectElement;
  signal:AbortSignal;
  load:(id:string)=>Promise<AlbumTrack[]>;
  add:(id:string, zone:string, ids:string[])=>Promise<number>;
  changed:()=>void;
}

const scrollAnchors = new WeakMap<HTMLElement, {
  controller:AbortController;
  closing:HTMLDetailsElement[];
}>();

export function albumResult(album:AlbumHit, access:AlbumAccess) {
  const entry=document.createElement('details');
  entry.className='online-album';
  entry.setAttribute('name','online-album-results');
  const summary=document.createElement('summary');
  const title=document.createElement('strong');
  const info=document.createElement('span');
  const hint=document.createElement('span');
  title.textContent=album.title;
  info.textContent=[album.artists.join(' / '), album.count>0 ? album.count+' 首' : ''].filter(Boolean).join(' · ');
  hint.className='online-album-hint';
  hint.ariaHidden='true';
  const heading=document.createElement('span');
  heading.append(title,info);
  summary.append(heading,hint);
  if (album.cover) {
    try {
      const url=new URL(album.cover);
      if (url.protocol==='https:' && /(?:^|\.)music\.126\.net$/.test(url.hostname)) {
        const cover=document.createElement('img');
        cover.src=url.href;
        cover.loading='lazy';
        cover.alt='';
        summary.prepend(cover);
      }
    } catch { /* An absent cover does not affect selection. */ }
  }
  const panel=document.createElement('div');
  panel.className='online-album-panel';
  panel.inert=true;
  const status=document.createElement('p');
  status.className='online-album-status';
  status.setAttribute('role','status');
  status.textContent='正在读取专辑曲目…';
  panel.append(status);
  entry.append(summary,panel);

  let loading=false, loaded=false;
  const active=()=>entry.isConnected && !access.signal.aborted;
  async function loadTracks() {
    if (loading || loaded || !entry.open || !active()) return;
    loading=true;
    status.textContent='正在读取专辑曲目…';
    try {
      const tracks=await access.load(album.id);
      if (!active()) return;
      loaded=true;
      if (tracks.length) {
        const slide=entry.open && !matchMedia('(prefers-reduced-motion: reduce)').matches;
        const from=slide ? panel.offsetHeight : 0;
        showTracks(tracks);
        if (from) {
          const to=panel.offsetHeight;
          panel.animate(
            [{blockSize:from+'px',overflow:'clip'},{blockSize:to+'px',overflow:'clip'}],
            {duration:190,easing:'cubic-bezier(.16,1,.3,1)'},
          );
        }
      }
      else status.textContent='平台没有返回这张专辑的曲目。';
    } catch {
      if (!active()) return;
      status.textContent='专辑曲目读取失败。 ';
      const retry=document.createElement('button');
      retry.type='button';
      retry.textContent='重试';
      retry.onclick=()=>void loadTracks();
      status.append(retry);
    } finally { loading=false; }
  }
  let openedAt:number|undefined;
  summary.addEventListener('click',()=>{
    const list=entry.parentElement;
    const scroller=entry.closest<HTMLElement>('.sources-page');
    if (!list || !scroller) return;
    const pending=scrollAnchors.get(list);
    pending?.controller.abort();
    const closing=pending?.closing.filter(row=>row!==entry) ?? [];
    if (entry.open) {
      if (openedAt!==undefined) anchorSummary(list,scroller,[...closing,entry],openedAt,false);
      return;
    }
    openedAt=summary.getBoundingClientRect().top-scroller.getBoundingClientRect().top;
    const previous=list.querySelector<HTMLDetailsElement>('.online-album[open]');
    if (previous) closing.push(previous);
    if (closing.length) anchorSummary(list,scroller,closing,openedAt,true);
  });
  entry.addEventListener('toggle',()=>{
    panel.inert=!entry.open;
    if (entry.open) void loadTracks();
  });

  function anchorSummary(list:HTMLElement, scroller:HTMLElement, closing:HTMLDetailsElement[], offset:number, switching:boolean) {
    const controller=new AbortController();
    const {signal}=controller;
    scrollAnchors.set(list,{controller,closing});
    scroller.toggleAttribute('data-album-scroll-anchor',true);
    const headers=closing.map(row=>row.querySelector('summary')!);
    const stop=()=>controller.abort();
    const sync=()=>{
      if (signal.aborted) return;
      if (!active() || entry.open!==switching) {
        stop();
        return;
      }
      const collapsed=closing.every((row,index)=>row.getBoundingClientRect().bottom-headers[index].getBoundingClientRect().bottom<1);
      // A third click can arrive while the first two panels are still collapsing.
      if (switching || collapsed) {
        const current=summary.getBoundingClientRect().top-scroller.getBoundingClientRect().top;
        scroller.scrollTop+=current-offset;
      }
      if (collapsed) stop();
    };
    const observer=new ResizeObserver(sync);
    for (const row of closing) observer.observe(row);
    const frame=requestAnimationFrame(sync);
    access.signal.addEventListener('abort',stop,{once:true});
    for (const type of ['wheel','touchmove'])
      scroller.addEventListener(type,stop,{once:true,passive:true,signal});
    scroller.addEventListener('pointerdown',event=>{
      // Let the next title's click take over any panels still closing.
      if (!(event.target instanceof Element && list.contains(event.target.closest('.online-album summary')))) stop();
    },{passive:true,signal});
    signal.addEventListener('abort',()=>{
      cancelAnimationFrame(frame);
      observer.disconnect();
      access.signal.removeEventListener('abort',stop);
      scrollAnchors.delete(list);
      scroller.removeAttribute('data-album-scroll-anchor');
    },{once:true});
  }

  function showTracks(tracks:AlbumTrack[]) {
    const form=document.createElement('form');
    const choices=document.createElement('fieldset');
    choices.setAttribute('aria-label',album.title+'的曲目');
    const append=document.createElement('button');
    append.type='submit';
    const actions=document.createElement('div');
    actions.className='online-album-actions';
    const boxes=tracks.map((track,index)=>{
      const row=document.createElement('label');
      const check=document.createElement('input');
      check.type='checkbox';
      check.setAttribute('aria-label','选择 '+track.title);
      const seq=document.createElement('span');
      seq.className='online-album-number';
      seq.textContent=String(index+1).padStart(2,'0');
      seq.ariaHidden='true';
      const copy=document.createElement('span');
      const name=document.createElement('strong');
      name.textContent=track.title;
      const artist=document.createElement('small');
      artist.textContent=track.artists.join(' / ');
      const duration=document.createElement('time');
      if (track.ms>0) duration.textContent=clock(track.ms/1000);
      copy.append(name,artist);
      row.append(check,seq,copy,duration);
      choices.append(row);
      return check;
    });
    let busy=false;
    const buttonLabel=()=>{
      const count=boxes.filter(box=>box.checked).length;
      const destination=access.zone.selectedOptions[0];
      const target=destination && !destination.disabled ? '「'+destination.textContent+'」' : '分区';
      append.disabled=busy || count===0;
      append.textContent=busy ? '正在加入…' : count ? '将 '+count+' 首加入'+target : '加入所选曲目';
    };
    choices.addEventListener('change',buttonLabel);
    access.zone.addEventListener('change',buttonLabel,{signal:access.signal});
    status.textContent='';
    actions.append(append,status);
    form.append(actions,choices);
    panel.prepend(form);
    buttonLabel();
    form.onsubmit=async event=>{
      event.preventDefault();
      if (busy) return;
      const target=access.zone.selectedOptions[0];
      if (!target || target.disabled) {
        status.textContent='请先选择可用的目标分区。';
        access.zone.focus();
        return;
      }
      const ids=Array.from(new Set(tracks.filter((_,i)=>boxes[i].checked).map(track=>track.id)));
      if (!ids.length) return;
      busy=choices.disabled=true;
      status.textContent='';
      buttonLabel();
      try {
        const count=await access.add(album.id,target.value,ids);
        access.changed();
        if (!active()) return;
        for (const box of boxes) box.checked=false;
        status.textContent=count ? '已将 '+count+' 首加入「'+target.textContent+'」。' : '所选曲目已在「'+target.textContent+'」。';
      } catch (error) {
        if (!active()) return;
        const code=error instanceof BridgeError ? error.status : 0;
        status.textContent=code===409 || code===404 ? '目标分区已变化，请改选后重试。'
          : code===410 ? '专辑曲目已过期，请重新搜索这张专辑。' : '未能完成添加，请重试。';
      } finally {
        busy=choices.disabled=false;
        buttonLabel();
      }
    };
  }
  return entry;
}
