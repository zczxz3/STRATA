import template from './shelf-player.html?raw';
import './shelf-player.css';
import {loadAlbumArt} from './album-art';
import {clock, type DesktopState} from './foobar';
import {mountPlaybackQueue} from './playback-queue';
import {mountPlaybackOrder} from './playback-order';
import {mountCrossfade} from './crossfade';
import type {LibrarySong} from './catalog';

interface Controls {
  toggle():void;
  seek(time:number):void;
  volume(value:number):void;
  order(index:number):void;
  mute():void;
  showLyricsIn(host:HTMLElement|null):void;
  showSelection(song?:LibrarySong,error?:string):void;
}

export function mountShelfPlayer(controls:Controls) {
  const sheet=document.createElement('dialog');
  sheet.id='shelf-player';
  sheet.setAttribute('aria-label','音乐盒播放器');
  sheet.innerHTML=template;
  document.body.append(sheet);
  const find=<T extends HTMLElement=HTMLElement>(selector:string)=>sheet.querySelector<T>(selector)!;
  const title=find('#shelf-player-title'), artist=find('[data-sheet-artist]'), art=find('[data-sheet-art]');
  const elapsed=find('[data-sheet-elapsed]'), duration=find('[data-sheet-duration]');
  const play=find<HTMLButtonElement>('[data-sheet-play]'), mute=find<HTMLButtonElement>('[data-sheet-mute]');
  const seek=find<HTMLInputElement>('[data-sheet-seek]'), volume=find<HTMLInputElement>('[data-sheet-volume]');
  const tabs=Array.from(sheet.querySelectorAll<HTMLButtonElement>('[data-sheet-tab]'));
  const lyrics=find('[data-sheet-lyrics]'), queueHost=find('[data-sheet-queue]');
  const status=find('[data-sheet-status]');
  const order=mountPlaybackOrder(find<HTMLSelectElement>('[data-sheet-order]'),controls.order);
  const queue=mountPlaybackQueue(queueHost);
  const crossfade=mountCrossfade(sheet);
  let state:DesktopState|undefined, opener:HTMLElement|undefined, trackId='', artwork:AbortController|undefined;
  let tab:'lyrics'|'queue'='lyrics', seeking=false, gainDragging=false;
  let request:{song:LibrarySong; acceptedId?:string; error?:string}|undefined;
  let confirmTimer=0;
  function clearRequest() {
    clearTimeout(confirmTimer);
    request=undefined;
    controls.showSelection();
  }

  function select(next:typeof tab) {
    tab=next;
    for(const button of tabs) {
      const chosen=button.dataset.sheetTab===tab;
      button.setAttribute('aria-selected',String(chosen));
      button.tabIndex=chosen?0:-1;
    }
    lyrics.hidden=!!request || tab!=='lyrics';
    queueHost.hidden=!!request || tab!=='queue';
    for(const button of tabs)button.disabled=!!request;
    controls.showLyricsIn(lyrics.hidden?null:lyrics);
    if(queueHost.hidden)queue.close();else queue.open();
  }
  for(const button of tabs) {
    button.onclick=()=>select(button===tabs[0]?'lyrics':'queue');
    button.onkeydown=e=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
      e.preventDefault();
      const to=e.key==='Home'?tabs[0]:e.key==='End'?tabs[1]:tabs.find(t=>t!==button)!;
      to.focus();to.click();
    };
  }
  function paint(time:number) {
    if(!sheet.open || request)return;
    const at=seeking?Number(seek.value):time;
    if(!seeking)seek.value=String(time);
    const stamp=clock(at);
    if(elapsed.textContent!==stamp)elapsed.textContent=stamp;
    const spoken=stamp+' / '+duration.textContent;
    if(seek.getAttribute('aria-valuetext')!==spoken)seek.setAttribute('aria-valuetext',spoken);
  }
  function update(next?:DesktopState) {
    state=next;
    if(request?.acceptedId && !request.error && next?.track?.id===request.acceptedId && next.playback!=='stopped') {
      clearRequest();
      if(sheet.open)select(tab);
    }
    if(!sheet.open)return;
    if(request)return;
    crossfade.available(!!next);
    order.update(next);
    sheet.classList.toggle('sheet-playing',state?.playback==='playing');
    const track=state?.track;
    const label=state?.playback==='playing'?'正在播放':state?.playback==='paused'?'已暂停':'播放器';
    if(status.textContent!==label)status.textContent=label;
    title.textContent=track?.title || (state?'播放待机':'播放器未连接');
    artist.textContent=[track?.artist,track?.album].filter(Boolean).join(' · ');
    play.textContent=state?.playback==='playing'?'暂停':'播放';
    play.disabled=!state;
    mute.disabled=volume.disabled=!state;
    const silent=!!state?.muted || state?.volume===0;
    mute.setAttribute('aria-pressed',String(silent));
    mute.textContent=silent?'取消静音':'静音';
    if(!gainDragging)volume.value=String(state?.volume ?? 0);
    seek.disabled=!track || !state?.duration;
    seek.max=String(state?.duration || 1);
    duration.textContent=state?.duration?clock(state.duration):'--:--';
    if(trackId!==(track?.id || '')) {
      trackId=track?.id || '';
      seeking=false; artwork?.abort();art.replaceChildren();art.hidden=true;
      if(track) {
        const {signal}=artwork=new AbortController();
        void loadAlbumArt('artwork?id='+encodeURIComponent(track.id),track.bundled,signal).then(image=>{
          if(image && !signal.aborted) {art.replaceChildren(image);art.hidden=false;}
        });
      }
      if(tab==='queue')queue.refresh();
    }
    paint(state?.position ?? 0);
  }
  play.onclick=controls.toggle;
  mute.onclick=controls.mute;
  seek.oninput=()=>{seeking=true;paint(Number(seek.value));};
  seek.onchange=()=>{seeking=false;controls.seek(Number(seek.value));};
  seek.onpointercancel=seek.onblur=()=>{seeking=false;};
  volume.onpointerdown=()=>{gainDragging=true;};
  volume.oninput=()=>controls.volume(Number(volume.value));
  volume.onchange=volume.onpointercancel=volume.onblur=()=>{gainDragging=false;};
  find('[data-sheet-close]').onclick=()=>sheet.close();
  sheet.addEventListener('close',()=>{
    if(sheet.open)return;
    crossfade.available(false);
    if(request?.error && document.documentElement.dataset.screen==='shelf')clearRequest();
    controls.showLyricsIn(null);queue.close();artwork?.abort();trackId='';seeking=gainDragging=false;
    if(document.documentElement.dataset.screen==='shelf') {
      const song=opener?.dataset.song;
      const replacement=song?document.querySelector<HTMLElement>('.track-row[data-song="'+CSS.escape(song)+'"]'):null;
      const target=opener?.isConnected && opener!==document.body?opener:
        replacement || document.querySelector<HTMLElement>('#library-playback .bar-title');
      target?.focus({preventScroll:true});
    }
    opener=undefined;
  });
  function open(from?:HTMLElement) {
    if(document.documentElement.dataset.screen!=='shelf' || sheet.open)return;
    opener=from||undefined;
    sheet.showModal();
    if(request)showRequest();else update(state);
    select(tab);
  }

  function showRequest() {
    if(!request || !sheet.open)return;
    sheet.classList.remove('sheet-playing');
    const {song,error}=request;
    title.textContent=song.title;artist.textContent=[song.artist,song.album].filter(Boolean).join(' · ');
    status.textContent=error || '正在准备播放…';
    crossfade.available(false);
    order.update();
    play.textContent='播放';play.disabled=seek.disabled=mute.disabled=volume.disabled=true;
    elapsed.textContent='00:00';duration.textContent=song.duration?clock(song.duration):'--:--';
    seek.value='0';seek.setAttribute('aria-valuetext','00:00 / '+duration.textContent);
    artwork?.abort();art.replaceChildren();art.hidden=true;trackId='';
    seeking=gainDragging=false;
  }
  function beginPlayback(song:LibrarySong) {
    clearTimeout(confirmTimer);
    const selection={song};
    request=selection;
    controls.showSelection(song);
    if(sheet.open){showRequest();select(tab);}
    function failed(message:string) {
      if(request!==selection)return;
      clearTimeout(confirmTimer);
      if(!sheet.open && document.documentElement.dataset.screen!=='player'){clearRequest();return;}
      request.error=message;
      controls.showSelection(song,message);
      showRequest();
    }
    return {
      started(id:string) {
        if(request!==selection || request.error)return;
        request.acceptedId=id;
        update(state);
        if(request===selection)confirmTimer=window.setTimeout(()=>failed('尚未收到这首歌的播放状态，请收起后重试。'),12000);
      },
      failed,cancel() {
        if(request!==selection)return;
        clearRequest();
        if(sheet.open){select(tab);update(state);}
      },
    };
  }
  function dismissFailure() {
    if(!request?.error)return;
    clearRequest();
    if(sheet.open){select(tab);update(state);}
  }
  function pendingSong() {
    if(request && !request.error)return {song:request.song,acceptedId:request.acceptedId};
  }
  return {open,beginPlayback,pendingSong,dismissFailure,close:()=>{if(sheet.open)sheet.close();},update,paint};
}


