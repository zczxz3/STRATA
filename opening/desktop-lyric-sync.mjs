import { captionLines, firstCaptionAfter } from './caption-lines.mjs';

const defaultPreferences={source:'auto',encodings:{},translate:true};
const modeNames=['normal','repeatPlaylist','repeatTrack','shuffle'];

export function createDesktopLyricSync({readState,readLyrics,send,sendPlayer,onPoll,now=()=>performance.now()}) {
  let running=false,preferences=defaultPreferences;
  let player,receivedAt=0,playerUnavailable=false;
  let kind='idle',lines=[],encoding='',retryAt=0;
  let stateRequest,lyricRequest,pollAgain=false,pollTimer,lineTimer,lastFrame;
  let playerFrame,anchoredAt=0,forcePosition=false,lastReadStarted=-Infinity;

  function publishPlayer(state,force) {
    if (!sendPlayer) return;
    const playback=state?.playback==='playing' || state?.playback==='paused' ? state.playback : 'stopped';
    const modes=modeNames.filter(mode=>Number.isInteger(state?.orders?.[mode]) && state.orders[mode]>=0);
    const trackId=playback==='stopped' ? '' : state?.track?.id || '';
    const duration=trackId && Number.isFinite(state.duration) ? Math.max(0,state.duration) : 0;
    let position=trackId && Number.isFinite(state.position) ? Math.max(0,state.position) : 0;
    if (duration) position=Math.min(position,duration);
    const volume=Number.isFinite(state?.volume) ? Math.max(0,Math.min(100,Math.round(state.volume))) : 0;
    const frame={type:'player',available:!!state,playback,modes,volume,muted:state?.muted===true,
      mode:modes.find(mode=>state.orders[mode]===state.order) || '',trackId,position,duration};
    const last=playerFrame, time=now();
    if (!force && last && last.available===frame.available && last.trackId===trackId && last.playback===playback &&
        last.duration===duration && last.mode===frame.mode && last.modes.join()===modes.join() &&
        last.volume===volume && last.muted===frame.muted) {
      let predicted=last.position+(playback==='playing' ? (time-anchoredAt)/1000 : 0);
      if (duration) predicted=Math.min(duration,predicted);
      if (Math.abs(position-predicted)<=(playback==='playing' ? 1 : 0.001)) return;
    }
    playerFrame=frame;anchoredAt=time;
    try {Promise.resolve(sendPlayer(frame)).catch(()=>{if (playerFrame===frame) playerFrame=undefined;});}
    catch {if (playerFrame===frame) playerFrame=undefined;}
  }

  function paint() {
    clearTimeout(lineTimer);
    if (!running) return;
    const track=player?.track;
    let title=track ? [track.title || '未知曲目',track.artist].filter(Boolean).join(' · ') : 'STRATA';
    let line='',translation='';
    if (!track) line=playerUnavailable ? '等待连接 foobar2000' : '等待播放';
    else if (kind==='loading') line='正在读取歌词…';
    else if (kind==='error') line='暂时无法读取歌词';
    else if (kind==='instrumental') line='纯音乐';
    else if (kind==='plain' && lines.length) {
      title+=' · 文本歌词（无时间轴）';
      line=lines[0].text;
    } else if (kind==='synced' && lines.length) {
      let time=Math.max(0,player.position || 0);
      const playing=player.playback==='playing';
      if (playing) time+=Math.max(0,now()-receivedAt)/1000;
      if (player.duration>0) time=Math.min(player.duration,time);
      const next=firstCaptionAfter(lines,time);
      const current=lines[next-1],boundary=lines[next]?.at;
      line=current?.text || (next ? '间奏' : '等待第一句歌词');
      if (current?.text && preferences.translate) translation=current.translation;
      if (playing && boundary!=null && (!player.duration || boundary<=player.duration)) {
        lineTimer=setTimeout(paint,Math.max(1,Math.ceil(Math.round(boundary*1000)-time*1000)));
      }
    } else line=['unknown','ambiguous'].includes(encoding) ? '请在播放器选择 LRC 编码' : '暂无歌词';
    if (lastFrame?.title===title && lastFrame.line===line && lastFrame.translation===translation) return;
    const frame={title,line,translation};
    lastFrame=frame;
    try {
      Promise.resolve(send(frame)).catch(()=>{ if (lastFrame===frame) lastFrame=undefined; });
    } catch { if (lastFrame===frame) lastFrame=undefined; }
  }

  function clearLyrics() {
    lyricRequest?.abort();
    lyricRequest=undefined;
    kind='idle'; lines=[]; encoding=''; retryAt=0;
  }

  async function loadLyrics(track) {
    clearLyrics();
    const request=lyricRequest=new AbortController();
    kind='loading';
    paint();
    try {
      const doc=await readLyrics(track,preferences,request.signal);
      if (request.signal.aborted) return;
      lines=captionLines(doc);
      kind=doc.kind==='synced' && !lines.some(row=>row.text) ? 'missing' : doc.kind;
      encoding=doc.localEncoding || '';
    } catch {
      if (request.signal.aborted) return;
      kind='error';
      retryAt=now()+15000;
    } finally {
      if (lyricRequest===request) lyricRequest=undefined;
    }
    paint();
  }

  function accept(next,force) {
    publishPlayer(next,force);
    const previousId=player?.track?.id;
    player=next?.playback==='stopped' ? undefined : next;
    playerUnavailable=!next;
    receivedAt=now();
    const track=player?.track;
    if (track && (track.id!==previousId || (retryAt && receivedAt>=retryAt))) void loadLyrics(track);
    else {
      if (!track) clearLyrics();
      paint();
    }
  }
  function schedulePoll() {
    clearTimeout(pollTimer);
    const interval=player?.playback==='playing' ? 1500 : 3000;
    pollTimer=setTimeout(poll,pollAgain ? 0 : interval);
    pollAgain=false;
    onPoll?.();
  }
  async function poll() {
    clearTimeout(pollTimer);
    if (!running) return;
    if (stateRequest) { pollAgain=true; return; }
    const request=stateRequest=new AbortController();
    lastReadStarted=now();
    const force=forcePosition; forcePosition=false;
    try {
      const next=await readState(request.signal);
      if (!request.signal.aborted) accept(next,force);
    } catch {
      if (!request.signal.aborted) accept(undefined,force);
    } finally {
      if (stateRequest===request) {
        stateRequest=undefined;
        schedulePoll();
      }
    }
  }

  return {
    start() {
      if (running) return;
      running=true;
      paint();
      return poll();
    },
    updateFromBridge(snapshot,reanchor=false,readStartedAt=now()) {
      if (!running || readStartedAt<lastReadStarted) return;
      // The web control already read back foobar's confirmed state. An older poll may still be in flight.
      lastReadStarted=readStartedAt;
      stateRequest?.abort(); stateRequest=undefined; pollAgain=false;
      accept(snapshot,reanchor || forcePosition);forcePosition=false;
      schedulePoll();
    },
    refresh(nextPreferences,reanchor=false) {
      if (reanchor) {
        forcePosition=true;
        stateRequest?.abort(); stateRequest=undefined; pollAgain=false;
      }
      if (nextPreferences) {
        const previous=preferences;
        preferences={source:nextPreferences.source || 'auto',encodings:{...nextPreferences.encodings},translate:nextPreferences.translate!==false};
        const track=player?.track;
        if (running && track) {
          // A repeated set of preferences also refreshes newly imported LRC
          // bytes. Changing just translation only repaints the current verse.
          const sameSource=previous.source===preferences.source && previous.encodings[track.id]===preferences.encodings[track.id];
          if (sameSource && previous.translate!==preferences.translate) paint();
          else void loadLyrics(track);
        }
      }
      return poll();
    },
    stop() {
      running=false;
      clearTimeout(pollTimer); clearTimeout(lineTimer);
      stateRequest?.abort(); stateRequest=undefined; pollAgain=false;
      clearLyrics();
      player=undefined; playerUnavailable=false; lastFrame=undefined;
      playerFrame=undefined; forcePosition=false;lastReadStarted=-Infinity;
    },
  };
}
