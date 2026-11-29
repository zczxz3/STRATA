import { bridgeFetch, BridgeError, playbackError } from './foobar';
import './playback-queue.css';

interface QueueTrack {
  id:string;
  list:string;
  index:number;
  title:string;
  artist:string;
  removable:boolean;
}
interface QueueSnapshot { revision:string; tracks:QueueTrack[] }
interface PlayingList {
  list:string; title:string; current:number; offset:number; total:number; pageSize:number;
  tracks:Omit<QueueTrack,'removable'>[];
}

function mountPlayingList(host:HTMLElement) {
  const heading=document.createElement('h3');
  heading.className='playback-list-heading';
  heading.textContent='当前播放列表';
  const name=document.createElement('p');
  name.className='playing-list-name';
  const notice=document.createElement('p');
  notice.className='playback-queue-notice';
  notice.setAttribute('role','status');
  const rows=document.createElement('ol');
  rows.className='playing-list-rows';
  rows.setAttribute('aria-label','当前播放列表');
  const paging=document.createElement('div');
  paging.className='playing-list-paging';
  const previous=document.createElement('button'), next=document.createElement('button'), range=document.createElement('span');
  previous.type=next.type='button';
  previous.textContent='上一页'; next.textContent='下一页';
  paging.hidden=true;
  paging.append(previous,range,next);
  host.append(heading,name,notice,rows,paging);

  let visible=false, generation=0, list='', offset:number|undefined, signature='';
  let currentRequest:AbortController|undefined, snapshot:PlayingList|undefined, selecting=false, commandNotice='';
  function paint(data:PlayingList) {
    if (data.list!==list) offset=undefined;
    list=data.list;
    snapshot=data;
    name.textContent=data.title;
    const key=JSON.stringify(data.tracks);
    if (signature!==key) {
      const focused=document.activeElement instanceof HTMLButtonElement && rows.contains(document.activeElement)
        ? document.activeElement.dataset.index : undefined;
      signature=key;
      rows.start=data.offset+1;
      const fragment=document.createDocumentFragment();
      for (const track of data.tracks) {
        const row=document.createElement('li'),button=document.createElement('button');
        button.type='button'; button.dataset.index=String(track.index); button.disabled=!track.id;
        button.textContent=track.title; button.setAttribute('aria-label','播放 '+[track.title,track.artist].filter(Boolean).join(' · '));
        if (track.artist) {
          const artist=document.createElement('small');
          artist.textContent=track.artist;button.append(artist);
        }
        button.onclick=()=>void play(track);
        row.append(button);fragment.append(row);
      }
      rows.replaceChildren(fragment);
      if (focused!==undefined) rows.querySelector<HTMLButtonElement>('button[data-index="'+focused+'"]')?.focus({preventScroll:true});
    }
    for (const button of rows.querySelectorAll('button')) {
      if (Number(button.dataset.index)===data.current) button.setAttribute('aria-current','true');
      else button.removeAttribute('aria-current');
    }
    paging.hidden=data.total<=data.pageSize;
    previous.disabled=data.offset===0;next.disabled=data.offset+data.pageSize>=data.total;
    range.textContent=(data.offset+1)+'–'+Math.min(data.offset+data.pageSize,data.total)+' / '+data.total;
  }
  async function refresh() {
    if (!visible || document.hidden) return;
    currentRequest?.abort();
    const request=currentRequest=new AbortController();
    try {
      const query=offset===undefined ? '' : '?'+new URLSearchParams({list,offset:String(offset)});
      const data:PlayingList=await (await bridgeFetch('library-playing-list'+query,{signal:request.signal})).json();
      if (request.signal.aborted) return;
      paint(data);
      if (!selecting) notice.textContent=commandNotice || (data.tracks.length ? '' : '当前播放列表为空。');
    } catch {
      if (!request.signal.aborted && !selecting) notice.textContent='无法读取当前播放列表。';
    }
  }
  function page(direction:number) {
    if (!snapshot) return;
    commandNotice='';
    offset=Math.max(0,snapshot.offset+direction*snapshot.pageSize);
    void refresh();
  }
  previous.onclick=()=>page(-1);
  next.onclick=()=>page(1);
  async function play(track:PlayingList['tracks'][number]) {
    if (selecting || !visible) return;
    const view=generation;
    selecting=true;rows.inert=true;commandNotice='';
    notice.textContent='正在准备播放 '+track.title+'…';
    try {
      const query=new URLSearchParams({list:track.list,index:String(track.index),id:track.id});
      await bridgeFetch('library-play?'+query,{method:'POST'});
      if (view===generation) notice.textContent='';
    } catch (error) {
      if (view===generation) {
        commandNotice=error instanceof BridgeError && error.status===409 ? '列表已变化，请重新选择曲目。' : playbackError(error,'未能播放这首歌，请重试。');
        notice.textContent=commandNotice;
      }
    } finally {
      selecting=false;rows.inert=false;
      if (visible) void refresh();
    }
  }
  return {
    open() {
      visible=true;offset=undefined;snapshot=undefined;signature='';commandNotice='';
      rows.replaceChildren();name.textContent='';paging.hidden=true;
      notice.textContent='正在读取当前播放列表…';
    },
    close() {visible=false;generation++;currentRequest?.abort();},
    refresh,
  };
}

export function mountPlaybackQueue(host:HTMLElement) {
  const rows = document.createElement('ol');
  rows.className = 'playback-queue-list';
  rows.setAttribute('aria-label','待播曲目');
  const status = document.createElement('p');
  status.className = 'playback-queue-notice';
  status.setAttribute('role','status');
  const queueHeading=document.createElement('h3');
  queueHeading.className='playback-list-heading';
  queueHeading.textContent='待播队列';
  const playingList=mountPlayingList(host);
  host.append(queueHeading,status,rows);

  let visible=false, modifying=false, timer=0;
  let revision='', request:AbortController|undefined;
  let nextNotice='';
  let viewGeneration=0, focusAfterRemoval:number|undefined;

  function paint(snapshot:QueueSnapshot) {
    if (revision===snapshot.revision) return;
    const focused = rows.contains(document.activeElement);
    const previous = focused ? [...rows.children].findIndex(row=>row.contains(document.activeElement)) : -1;
    revision = snapshot.revision;
    const fragment = document.createDocumentFragment();
    for (const [position,track] of snapshot.tracks.entries()) {
      const row = document.createElement('li'), text = document.createElement('span');
      text.textContent=track.title;
      if (track.artist) {
        const artist=document.createElement('small');
        artist.textContent=track.artist;
        text.append(artist);
      }
      row.append(text);
      if (track.removable) {
        const button=document.createElement('button');
        button.type='button';
        button.textContent='移除';
        button.setAttribute('aria-label','从队列移除 '+track.title);
        button.onclick=()=>void remove(track,position);
        row.append(button);
      }
      fragment.append(row);
    }
    rows.replaceChildren(fragment);
    const position=focusAfterRemoval ?? previous;
    if (position>=0 && visible && (focused || document.activeElement===document.body)) {
      const remaining=[...rows.querySelectorAll('button')];
      const next=remaining[Math.min(position,remaining.length-1)];
      if (next) next.focus({preventScroll:true});
      else {status.tabIndex=-1;status.focus({preventScroll:true});}
    }
    focusAfterRemoval=undefined;
  }

  async function refresh() {
    clearTimeout(timer);
    if (!visible || modifying || document.hidden) return;
    void playingList.refresh();
    request?.abort();
    const current=request=new AbortController();
    try {
      const response=await bridgeFetch('library-queue',{signal:current.signal});
      const snapshot:QueueSnapshot=await response.json();
      if (current.signal.aborted) return;
      paint(snapshot);
      const text=nextNotice || (snapshot.tracks.length?'':'待播队列为空。');
      if (status.textContent!==text) status.textContent=text;
      nextNotice='';
    } catch {
      if (!current.signal.aborted) status.textContent='无法读取待播队列。';
    } finally {
      if (request===current && visible) timer=window.setTimeout(()=>void refresh(),4000);
    }
  }

  async function remove(track:QueueTrack,position:number) {
    if (modifying || !visible) return;
    const view=viewGeneration;
    modifying=true;
    clearTimeout(timer);
    request?.abort();
    request=undefined;
    for (const button of rows.querySelectorAll('button')) button.disabled=true;
    const query=new URLSearchParams({revision,id:track.id,list:track.list,index:String(track.index)});
    let notice='';
    try {
      await bridgeFetch('library-queue-remove?'+query,{method:'POST'});
      if (view===viewGeneration) focusAfterRemoval=position;
    } catch (error) {
      notice=error instanceof BridgeError && error.status===409 ? '队列已变化，请重新选择要移除的曲目。' : '未能移除曲目，请重试。';
    } finally {
      modifying=false;
      for (const button of rows.querySelectorAll('button')) button.disabled=false;
      if (visible) {
        nextNotice=view===viewGeneration ? notice : '';
        status.textContent=nextNotice;
        void refresh();
      }
    }
  }

  function open() {
    if (visible) return;
    visible=true;
    playingList.open();
    nextNotice='';
    status.textContent='正在读取待播队列…';
    document.addEventListener('visibilitychange',refresh);
    void refresh();
  }
  function close() {
    visible=false;
    playingList.close();
    request?.abort();
    request=undefined;
    clearTimeout(timer);
    ++viewGeneration;focusAfterRemoval=undefined;
    document.removeEventListener('visibilitychange',refresh);
  }
  return {open,close,refresh};
}
