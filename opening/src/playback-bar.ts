import template from './playback-bar.html?raw';
import captions from './caption-panel.html?raw';
import {mountCaptionSheet} from './caption-sheet';
import {LyricPlayback} from './current-lyric';
import {clock,type DesktopState} from './foobar';
import {loadAlbumArt} from './album-art';
import './listening.css';

export function mountPlaybackBar(host:HTMLElement,toggle:()=>void,seekTo:(time:number)=>void,lyricSettings:HTMLElement,playerPanel?:HTMLElement) {
  host.classList.add('playback-dock');
  host.innerHTML=template;
  const find=<T extends HTMLElement=HTMLElement>(selector:string)=>host.querySelector<T>(selector)!;
  const panel=find('#bar-captions'),drawer=find('.lyric-drawer');
  const lyricsButton=document.createElement('button');
  lyricsButton.type='button';
  lyricsButton.className='paper-action bar-captions';
  lyricsButton.textContent='随播歌词面板';
  lyricSettings.append(lyricsButton);
  const settingsDialog=lyricSettings.closest('dialog')!;
  const play=find<HTMLButtonElement>('.bar-play'),seek=find<HTMLInputElement>('.bar-seek');
  const title=find('.bar-title'),artist=find('.bar-artist'),cover=find('.bar-cover'),elapsed=find('.bar-time'),length=find('.bar-duration');
  const cue=document.getElementById('gallery-lyrics');
  const [previousVerse,currentVerse,translation,nextVerse]=cue?.children || [];
  const cueStatus={idle:'',loading:'正在读取歌词…',instrumental:'纯音乐',plain:'文本歌词 · 无时间轴',missing:'暂无同步歌词',error:'暂时无法读取歌词',synced:''};
  const lyrics=new LyricPlayback(find('.bar-lyric'),cue ? (kind,before,current,after)=>{
    const verse=current || after;
    cue.dataset.phase=current ? 'current' : after ? 'upcoming' : 'status';
    previousVerse.textContent=before?.text || '';
    currentVerse.textContent=verse?.text || cueStatus[kind];
    translation.textContent=verse?.translation || '';
    nextVerse.textContent=current ? after?.text || '' : '';
  } : undefined);
  function tintGallery(image?:HTMLImageElement) {
    if(!cue)return;
    const style=document.documentElement.style;
    if(!image){style.removeProperty('--playing-cover-color');return;}
    const sample=document.createElement('canvas');sample.width=sample.height=1;
    const ctx=sample.getContext('2d');
    if(!ctx)return;
    ctx.drawImage(image,0,0,1,1);
    const [r,g,b]=ctx.getImageData(0,0,1,1).data;
    style.setProperty('--playing-cover-color','rgb('+r+' '+g+' '+b+')');
  }
  (playerPanel || panel).innerHTML=captions;
  const sheet=document.getElementById('caption-sheet')!;
  let state:DesktopState|undefined, artwork:AbortController|undefined,trackId='',dragging=false;
  const captionsView=mountCaptionSheet(lyrics,seekTo,()=>state?.track);

  const drawerKey='strata.listening.lyricsOpen';
  let wantsDrawer=false;
  let inlineLyrics:HTMLElement|null=null;
  try {wantsDrawer=sessionStorage.getItem(drawerKey)==='1';}catch{/* An in-memory preference works for this page. */}
  function placeLyrics() {
    const target=inlineLyrics || (drawer.hidden ? playerPanel || panel : panel);
    if(sheet.parentElement!==target)target.append(sheet);
    lyricsButton.setAttribute('aria-controls',inlineLyrics ? sheet.id : panel.id);
    lyricsButton.setAttribute('aria-expanded',String(Boolean(inlineLyrics) || !drawer.hidden));
    captionsView.setVisible(!target.closest('[hidden],dialog:not([open])'));
  }
  function display(open:boolean,moveFocus=false) {
    drawer.hidden=!open || Boolean(inlineLyrics);
    placeLyrics();
    if(moveFocus) {
      const focusTarget=open ? find('.lyric-close') : document.querySelector<HTMLElement>('[aria-controls="'+settingsDialog.id+'"]');
      focusTarget?.focus({preventScroll:true});
    }
  }
  function showLyricsIn(container:HTMLElement|null) {
    if(inlineLyrics===container)return;
    inlineLyrics=container;
    display(!host.hidden && wantsDrawer);
  }
  function choose(open:boolean) {
    wantsDrawer=open;
    try {sessionStorage.setItem(drawerKey,open?'1':'0');}catch{/* Keep the current choice in memory. */}
    display(open,true);
  }
  lyricsButton.onclick=()=>{
    settingsDialog.close();
    if(inlineLyrics) {
      sheet.querySelector<HTMLElement>('.caption-options summary')?.focus();
      return;
    }
    choose(Boolean(drawer.hidden));
  };
  find('.lyric-close').onclick=()=>choose(false);
  window.addEventListener('keydown',event=>{
    if(event.key==='Escape' && !drawer.hidden && !document.querySelector('dialog[open],.page-jump:popover-open')) {
      event.preventDefault();choose(false);
    }
  });
  play.onclick=toggle;
  seek.oninput=()=>{dragging=true;paint(Number(seek.value));};
  seek.onchange=()=>{dragging=false;seekTo(Number(seek.value));};
  seek.onpointercancel=seek.onblur=()=>{dragging=false;};
  function paint(time:number) {
    const at=dragging?Number(seek.value):time;
    lyrics.update(state?.playback==='stopped'?'':state?.track?.id || '',at);
    if(host.hidden)return;
    if(!dragging)seek.value=String(at);
    seek.style.setProperty('--progress',(state?.duration?100*at/state.duration:0)+'%');
    const stamp=clock(at);
    if(elapsed.textContent!==stamp) {elapsed.textContent=stamp;seek.setAttribute('aria-valuetext',stamp+' / '+length.textContent);}
  }
  function update(next?:DesktopState) {
    state=next;
    const track=state?.track, playing=state?.playback==='playing';
    host.classList.toggle('dock-idle',!track || state?.playback==='stopped');
    play.disabled=!state;play.dataset.playing=String(playing);
    play.title=playing?'暂停 / Pause':'播放 / Play';play.setAttribute('aria-label',play.title);
    seek.disabled=!track || !state?.duration;seek.max=String(state?.duration || 1);
    const label=(el:HTMLElement,text:string)=>{if(el.textContent!==text)el.textContent=text;};
    label(title,track?.title || '播放待机');label(artist,track?.artist || 'foobar2000');
    label(length,state?.duration?clock(state.duration):'--:--');
    if(trackId!==(track?.id || '')) {
      artwork?.abort();cover.replaceChildren();delete cover.dataset.track;dragging=false;trackId=track?.id || '';
    }
    if(track && !host.hidden && cover.dataset.track!==trackId) {
      const {signal}=artwork=new AbortController();cover.dataset.track=trackId;
      void loadAlbumArt('artwork?id='+encodeURIComponent(trackId),track.bundled,signal).then(img=>{if(signal.aborted)return;
        if(img)cover.replaceChildren(img);
        tintGallery(img);});
    }
    if(!track){delete cover.dataset.track;tintGallery();}
    paint(state?.position || 0);
  }
  function setVisible(visible:boolean) {
    if(!visible)inlineLyrics=null;
    host.hidden=!visible;
    display(visible && wantsDrawer);
    if(visible)update(state);
  }
  setVisible(!host.hidden);
  return {update,paint,setVisible,showLyricsIn};
}


