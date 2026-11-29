import template from './playback-bar.html?raw';
import captions from './caption-panel.html?raw';
import {mountCaptionSheet} from './caption-sheet';
import {LyricPlayback} from './current-lyric';
import {clock,type DesktopState} from './foobar';
import {loadAlbumArt} from './album-art';
import './listening.css';

export function mountPlaybackBar(host:HTMLElement,toggle:()=>void,seekTo:(time:number)=>void,playerPanel?:HTMLElement) {
  host.classList.add('playback-dock');
  host.innerHTML=template;
  const find=<T extends HTMLElement=HTMLElement>(selector:string)=>host.querySelector<T>(selector)!;
  const panel=find('#bar-captions'),drawer=find('.lyric-drawer'),lyricsButton=find<HTMLButtonElement>('.bar-captions');
  const play=find<HTMLButtonElement>('.bar-play'),seek=find<HTMLInputElement>('.bar-seek');
  const title=find('.bar-title'),artist=find('.bar-artist'),cover=find('.bar-cover'),elapsed=find('.bar-time'),length=find('.bar-duration');
  const lyrics=new LyricPlayback(find('.bar-lyric'));
  (playerPanel || panel).innerHTML=captions;
  const sheet=document.getElementById('caption-sheet')!;
  const captionsView=mountCaptionSheet(lyrics,seekTo);
  let state:DesktopState|undefined, artwork:AbortController|undefined,trackId='',dragging=false;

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
    if(moveFocus)(open?find<HTMLButtonElement>('.lyric-close'):lyricsButton).focus({preventScroll:true});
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
    if(inlineLyrics) {
      sheet.querySelector<HTMLSelectElement>('#caption-source')?.focus();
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
      void loadAlbumArt('artwork?id='+encodeURIComponent(trackId),track.bundled,signal).then(img=>{if(img && !signal.aborted)cover.replaceChildren(img);});
    }
    if(!track)delete cover.dataset.track;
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
