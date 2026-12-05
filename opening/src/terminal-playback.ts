import { mountPlaybackBar } from './playback-bar';
import { FoobarSession, type DesktopState } from './foobar';
import { waveformFor } from './track-waveform';

export function mountTerminalPlayback(root:HTMLElement, connected:()=>void, disconnected:()=>void) {
  const find=<T extends HTMLElement=HTMLElement>(selector:string)=>root.querySelector<T>(selector)!;
  const status=find('.source-status'),sourceTrack=find('.source-track'),retry=find<HTMLButtonElement>('.source-connect');
  let session:FoobarSession|undefined,generation=0,timer=0;
  const bar=mountPlaybackBar(find('#terminal-playback'),
    ()=>{if(session?.state)session.command(session.state.playback==='playing'?'pause':'play');},
    time=>session?.command('seek',time),document.querySelector<HTMLElement>('#page-settings .settings-display')!);
  function tick() {
    if(session?.state?.playback!=='playing' || document.hidden)return;
    bar.paint(session.time);
    timer=window.setTimeout(tick,120);
  }
  function syncClock(){clearTimeout(timer);tick();}
  function update(state:DesktopState) {
    bar.update(state);
    const waveform=waveformFor(state.track,state.duration);
    if(!state.track?.online)waveform?.prepareAhead(state.playback==='playing');
    const value=state.track?[state.track.title,state.track.artist].filter(Boolean).join(' · '):'播放待机';
    if(sourceTrack.textContent!==value)sourceTrack.textContent=value;
    syncClock();
  }
  function clear() {
    waveformFor(null,0);
    session?.close();session=undefined;clearTimeout(timer);
    bar.update();sourceTrack.textContent='—';
  }
  function connect() {
    const run=++generation;
    clear();retry.disabled=true;status.textContent='正在连接';root.dataset.connection='connecting';
    function offline() {
      if(run!==generation)return;
      clear();root.dataset.connection='offline';status.textContent='离线';retry.disabled=false;disconnected();
    }
    session=new FoobarSession(update,offline);
    void session.open().then(()=>{
      if(run!==generation)return;
      root.dataset.connection='online';status.textContent='已连接';retry.disabled=false;connected();
    }).catch(offline);
  }
  retry.addEventListener('click',connect);
  document.addEventListener('visibilitychange',syncClock);
  window.addEventListener('pagehide',()=>{++generation;clear();});
  window.addEventListener('pageshow',e=>{if(e.persisted)connect();});
  connect();
  return connect;
}
