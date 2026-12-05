import { musicSpectrum } from './music-spectrum';
import { attachMusicFocus } from './music-focus';
import './music.css';
import { setButtonLabel } from './button-label';
import { albumInfo, loadAlbumArt } from './album-art';
import { coverPalette } from './cover-palette';
import { bridgeFetch, BridgeError, clock, FoobarSession, type DesktopState, type DesktopTrack } from './foobar';
import { waveformFor } from './track-waveform';
import { mountPlaybackBar } from './playback-bar';
import { mountShelfPlayer } from './shelf-player';
import { mountPlaybackOrder } from './playback-order';
import { mountCrossfade } from './crossfade';
import { collectionUrl, locator, mountLibrary } from './song-library';
import {openSongComments} from './song-comments';
import './record-player.css';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const seek = byId<HTMLInputElement>('seek-track');
const volume = byId<HTMLInputElement>('volume');
const toggle = byId<HTMLButtonElement>('toggle');
const back = byId<HTMLButtonElement>('back-ten');
const forward = byId<HTMLButtonElement>('forward-ten');
const previousTrack = byId<HTMLButtonElement>('previous-track');
const nextTrack = byId<HTMLButtonElement>('next-track');
const mute = byId<HTMLButtonElement>('mute');
const status = byId('player-status');
const comments=byId<HTMLButtonElement>('current-comments');
comments.onclick=()=>{
  const track=session?.state?.track;
  if (track) openSongComments({...track.online,title:track.title,artist:track.artist},comments);
};
const trace = document.querySelector<SVGPathElement>('#wave-trace')!;
const peakTrace = document.querySelector<SVGPathElement>('#wave-peak')!;
const traceMode = byId('trace-mode');
const spectrumRetry = byId<HTMLButtonElement>('spectrum-retry');
const deck=document.querySelector<HTMLElement>('.music-deck')!;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let lastDraw = -Infinity;
let lastTimeline = -Infinity;
let spectrumVisible: boolean|undefined;
let viewportReady = false;
let viewportTimer = 0;
let lastShape: {energy:string;peak:string} | undefined;
let scrubPointer: number | null = null;
let scrubTime = 0;
let scrubFrame = 0;
const retry = byId<HTMLButtonElement>('retry-desktop');
let connecting: Promise<void> | undefined;
const desktopRail = byId('desktop-rail');
const elapsedTime = byId('elapsed');
const totalTime = byId('duration');
let session: FoobarSession | undefined;
let desktopSpectrum: ReturnType<typeof musicSpectrum> | undefined;
let desktopTrackId: string | undefined;
let deckWaveform: ReturnType<typeof waveformFor>;
type Waveform=NonNullable<typeof deckWaveform>;
let spectrumRead:{waveform:Waveform;manual:boolean}|undefined;
let nextSpectrumRead=0;
const peaks = byId('desktop-peaks');
const waveformStatus = byId('waveform-status');
const sleeve = byId<HTMLAnchorElement>('player-album');
const sleeveInsert = sleeve.querySelector<HTMLElement>('.sleeve-insert')!;
let trackRequest: AbortController | undefined;
let desktopTimer = 0;
const setOrder=(index:number)=>session?.command('order',index);
const desktopOrder=mountPlaybackOrder(byId<HTMLSelectElement>('desktop-order'), setOrder);
const desktopCrossfade=mountCrossfade(byId('desktop-crossfade'));
const bar=mountPlaybackBar(byId('library-playback'),()=>toggle.click(),
  time=>{if(duration()>0)setPosition(Math.min(time,duration()));},byId('shelf-display-actions'),byId('player-captions'));
const selectionNotice=byId('deck-playback-notice');
const selectionMessage=selectionNotice.querySelector('span')!;
const dismissSelection=selectionNotice.querySelector('button')!;
const shelfPlayer=mountShelfPlayer({
  toggle:()=>toggle.click(), seek:setPosition, volume:value=>session?.command('volume',value),
  mute:()=>mute.click(), order:setOrder, showLyricsIn:bar.showLyricsIn,
  showSelection(song,error) {
    selectionNotice.hidden=!song;
    selectionMessage.textContent=song ? (error ? '《'+song.title+'》'+error : '正在准备播放《'+song.title+'》…') : '';
    dismissSelection.hidden=!error;
  },
});
dismissSelection.onclick=shelfPlayer.dismissFailure;

function duration() { return session?.state?.duration ?? 0; }
function position() { return session?.time ?? 0; }

function showDuration(seconds: number) {
  const label = seconds > 0 ? clock(seconds) : '--:--';
  if (totalTime.textContent === label) return;
  totalTime.textContent = label;
  elapsedTime.dataset.duration = label;
}

function paintTrace(time: number, reset: boolean) {
  if (!desktopSpectrum || deck.hidden || !spectrumVisible) return;
  const paused = session?.state?.playback !== 'playing';
  const overview = paused && time === 0 && scrubPointer === null;
  const mode = overview ? '整曲频谱' : paused ? '暂停频谱' : '实时频谱';
  if (traceMode.textContent !== mode) traceMode.textContent = mode;
  const shape = overview ? desktopSpectrum.preview : desktopSpectrum.frame(time, reset);
  if (lastShape === shape) return;
  lastShape = shape;
  trace.setAttribute('d', shape.energy);
  peakTrace.setAttribute('d', shape.peak);
}

function paintTime(time: number, force = false, resetSpectrum = false) {
  if (!session?.state || document.hidden) return;
  if (scrubPointer !== null) time = scrubTime;
  const now = performance.now();
  if (force || now - lastTimeline >= 95) {
    lastTimeline = now;
    // The bar owns the lyric clock on both screens.
    bar.paint(time);
    shelfPlayer.paint(time);
    if (!deck.hidden) {
      const elapsed = clock(time);
      if (elapsedTime.textContent !== elapsed) elapsedTime.textContent = elapsed;
      const tenth = Math.round(time * 10) / 10;
      if (seek.valueAsNumber !== tenth) seek.value = String(tenth);
      const spoken = elapsed + ' / ' + totalTime.textContent;
      if (seek.getAttribute('aria-valuetext') !== spoken) seek.setAttribute('aria-valuetext', spoken);
      const progress = (duration() ? 100 * time / duration() : 0) + '%';
      if (desktopRail.style.getPropertyValue('--progress') !== progress) desktopRail.style.setProperty('--progress',progress);
    }
  }
  if (!deck.hidden && (force || now - lastDraw >= (reduced.matches ? 250 : 48))) {
    paintTrace(time, resetSpectrum);
    lastDraw = now;
  }
}

function transportState(playing: boolean) {
  document.querySelector('.music-deck')!.toggleAttribute('data-playing', playing);
  setButtonLabel(toggle, playing ? '暂停' : '播放', playing ? 'Pause' : 'Play');
  document.getElementById('transport-symbol')!.setAttribute('d', playing ? 'M8 6h6v20H8z M19 6h6v20h-6z' : 'M10 5 26 16 10 27Z');
}
toggle.addEventListener('click', () => {
  if (session?.state) session.command(session.state.playback === 'playing' ? 'pause' : 'play');
});
previousTrack.addEventListener('click', () => session?.command('previous'));
nextTrack.addEventListener('click', () => session?.command('next'));
for (const [button, offset] of [[back, -10], [forward, 10]] as const) {
  button.addEventListener('click', () => setPosition(Math.max(0, Math.min(duration(), position() + offset))));
}
function setPosition(time: number) {
  if (session?.state) session.command('seek', time);
}
// The same range remains keyboard-operable. Capture the pointer across the
// whole waveform so playback updates cannot pull it back during a drag.
function stopScrubbing() {
  if (scrubFrame) cancelAnimationFrame(scrubFrame);
  scrubFrame = 0;
  const pointer = scrubPointer;
  scrubPointer = null;
  if (pointer !== null && seek.hasPointerCapture(pointer)) seek.releasePointerCapture(pointer);
}
function positionAt(event: PointerEvent) {
  const bounds = seek.getBoundingClientRect();
  return Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)) * duration();
}
function applyScrub() {
  scrubFrame = 0;
  if (session?.state && scrubPointer !== null) paintTime(scrubTime, true, true);
  else setPosition(scrubTime);
}
seek.addEventListener('pointerdown', event => {
  if (seek.disabled || !event.isPrimary || event.button !== 0) return;
  event.preventDefault();
  seek.focus({preventScroll: true});
  scrubPointer = event.pointerId;
  seek.setPointerCapture(event.pointerId);
  scrubTime = positionAt(event);
  applyScrub();
});
seek.addEventListener('pointermove', event => {
  if (event.pointerId !== scrubPointer) return;
  scrubTime = positionAt(event);
  if (!scrubFrame) scrubFrame = requestAnimationFrame(applyScrub);
});
seek.addEventListener('pointerup', event => {
  if (event.pointerId !== scrubPointer) return;
  scrubTime = positionAt(event);
  stopScrubbing();
  applyScrub();
});
for (const type of ['pointercancel', 'lostpointercapture'] as const) {
  seek.addEventListener(type, event => {
    if (event.pointerId === scrubPointer) stopScrubbing();
  });
}
seek.addEventListener('input', () => {
  if (scrubPointer === null) setPosition(Number(seek.value));
});
mute.addEventListener('click', () => {
  if (!session?.state) return;
  if (!session.state.volume) session.command('volume', 72);
  else session.command('mute', +!session.state.muted);
});
volume.addEventListener('input', () => {
  if (!session?.state) return;
  renderVolume(+volume.value, false);
  session.command('volume', +volume.value);
});
function renderVolume(level: number, muted: boolean) {
  const silent = muted || level === 0;
  volume.value = String(level);
  byId('level').textContent = String(silent ? 0 : level).padStart(2, '0');
  mute.setAttribute('aria-pressed', String(silent));
  setButtonLabel(mute, silent ? '取消静音' : '静音', silent ? 'Unmute' : 'Mute');
  document.getElementById('speaker-waves')!.setAttribute('d', silent ? 'm21 12 7 8m0-8-7 8' : 'M20 11q5 5 0 10m4-14q9 9 0 18');
}
reduced.addEventListener('change', () => paintTime(position(), true));

function clearDesktopTrack() {
  trackRequest?.abort();
  cancelSpectrumRead();
  desktopSpectrum = undefined;
  lastShape = undefined;
  peaks.removeAttribute('d');
  sleeveInsert.replaceChildren();
  deck.style.removeProperty('--record-tone');
  deck.style.removeProperty('--record-accent');
}
function updateSleeve(track: DesktopTrack | null) {
  const album = track && albumInfo(track);
  const title = album?.title || '选择歌曲';
  if (byId('sleeve-title').textContent === title && sleeve.dataset.collection === (album?.key || 'shelf')) return;
  byId('sleeve-title').textContent = title;
  sleeve.dataset.collection = album?.key || 'shelf';
  sleeve.href = collectionUrl(sleeve.dataset.collection).href;
  sleeve.setAttribute('aria-label', album ? '浏览专辑 / Open album · ' + title : '浏览音乐目录 / Browse music library');
}
function cancelSpectrumRead() {
  spectrumRead?.waveform.cancelRead();
  spectrumRead=undefined;
  nextSpectrumRead=0;
}
function changeDesktopTrack(track: DesktopTrack | null, waveform=waveformFor(track,duration())) {
  stopScrubbing();
  clearDesktopTrack();
  spectrumRetry.hidden = true;
  trace.setAttribute('d', 'M0 222H940');
  peakTrace.setAttribute('d', 'M0 222H940');
  traceMode.textContent = track ? '当前音源无可用频谱' : '等待桌面播放';
  waveformStatus.textContent = track ? '当前音源无波形' : '';
  if (!track) return;
  const { signal } = trackRequest = new AbortController();
  void loadAlbumArt('artwork?id=' + track.id, track.bundled, signal).then(image => {
    if (image && !signal.aborted) {
      sleeveInsert.replaceChildren(image);
      const palette = coverPalette(image);
      if (palette) {
        deck.style.setProperty('--record-tone', palette.main);
        deck.style.setProperty('--record-accent', palette.accent);
      }
    }
  });
  if (!waveform) return;
  if (waveform.path) peaks.setAttribute('d',waveform.path);
  waveformStatus.textContent = '';
}
async function readSpectrum(waveform:Waveform,online:boolean,manual=false) {
  if(desktopSpectrum || document.hidden || deck.hidden)return;
  if(!manual && spectrumRead?.manual)return;
  const playing=session?.state?.playback==='playing';
  if(!manual && spectrumVisible===undefined)return;
  if(!manual && spectrumVisible && playing && waveform.withinAutoBudget && !waveform.decoded && !viewportReady)return;
  if(!manual && (!spectrumVisible || (!waveform.decoded && (!playing || !waveform.withinAutoBudget)))) {
    // Finish an inherited local read for the visible timeline while the spectrum is folded.
    if(spectrumRead)cancelSpectrumRead();
    waveform.cancelRead(!spectrumVisible && playing && waveform.withinAutoBudget);
    if(waveform.path && !peaks.hasAttribute('d'))peaks.setAttribute('d',waveform.path);
    if(nextSpectrumRead!==Infinity && traceMode.textContent!=='按需读取频谱')offerSpectrumRead();
    return;
  }
  if(spectrumRead && !manual)return;
  if(!manual && performance.now()<nextSpectrumRead)return;
  if(spectrumRead)cancelSpectrumRead();
  const read=spectrumRead={waveform,manual};
  const cachedOnly=online && !manual;
  if(!cachedOnly)spectrumRetry.hidden=true;
  waveformStatus.textContent = waveform.path || cachedOnly ? '' : '正在读取波形…';
  traceMode.textContent = cachedOnly?'等候播放缓冲':'正在分析音轨…';
  try {
    const buffer = await waveform.load(cachedOnly,manual);
    if(spectrumRead!==read)return;
    if(!buffer) {
      if(!waveform.withinAutoBudget) {
        offerSpectrumRead();
        return;
      }
      nextSpectrumRead=performance.now()+5000;
      spectrumRetry.textContent='立即读取频谱';
      spectrumRetry.hidden=false;
      return;
    }
    spectrumRetry.hidden=true;
    peaks.setAttribute('d',waveform.path);
    waveformStatus.textContent = '';
    desktopSpectrum = musicSpectrum(buffer);
    paintTime(position(), true, true);
  } catch (error) {
    if(spectrumRead!==read)return;
    nextSpectrumRead=Infinity;
    const oversized = error instanceof BridgeError && error.status === 413;
    if (!waveform.path) waveformStatus.textContent = oversized ? '音轨过大，无法生成波形' : '波形读取失败';
    traceMode.textContent = oversized ? '音轨过大，无法分析' : '频谱读取失败';
    spectrumRetry.textContent='重试频谱';
    spectrumRetry.hidden = oversized;
  } finally {if(spectrumRead===read)spectrumRead=undefined;}
}
function offerSpectrumRead() {
  traceMode.textContent='按需读取频谱';
  waveformStatus.textContent='';
  spectrumRetry.textContent='读取频谱';
  spectrumRetry.hidden=false;
}
spectrumRetry.onclick = () => {if(deckWaveform)void readSpectrum(deckWaveform,!!session?.state?.track?.online,true);};
function scheduleClock() {
  if (document.hidden || session?.state?.playback !== 'playing') {
    clearTimeout(desktopTimer);
    desktopTimer=0;
  } else if (!desktopTimer) {
    const liveSpectrum=desktopSpectrum && !deck.hidden && spectrumVisible && !reduced.matches;
    desktopTimer=window.setTimeout(()=>{
      desktopTimer=0;
      paintTime(position());
      scheduleClock();
    },liveSpectrum ? 50 : 100);
  }
}
const spectrumViewport=new IntersectionObserver(([entry])=>{
  clearTimeout(viewportTimer);
  viewportReady=false;
  spectrumVisible=entry.isIntersecting;
  const sync=()=>{if(!deck.hidden && deckWaveform)void readSpectrum(deckWaveform,!!session?.state?.track?.online);};
  if (spectrumVisible) {
    // Scrolling past the graph or the initial font/layout shift need no full audio download.
    viewportTimer=window.setTimeout(()=>{viewportReady=true;sync();},200);
    paintTime(position(),true);
  } else sync();
});
const spectrumDisplay=byId('spectrum-display');
function syncDeckTrack(track:DesktopTrack|null) {
  const id=track?.id || '';
  const waveform=waveformFor(track,duration());
  if(deck.hidden) {
    if(desktopTrackId!==undefined && (desktopTrackId!==id || deckWaveform!==waveform)) {
      desktopTrackId=undefined;deckWaveform=undefined;clearDesktopTrack();
    }
    if(spectrumRead)cancelSpectrumRead();
    if(!track?.online)waveform?.prepareAhead(session?.state?.playback==='playing');
  } else {
    if(desktopTrackId!==id || deckWaveform!==waveform) {
      desktopTrackId=id;deckWaveform=waveform;changeDesktopTrack(track,waveform);
    }
    if(waveform)void readSpectrum(waveform,!!track?.online);
  }
}
document.addEventListener('visibilitychange',()=>{
  if (document.hidden) {
    cancelSpectrumRead();
    scheduleClock();
  }
  // FoobarSession refreshes on return. The native player may have paused or changed tracks.
});
function renderDesktop(state: DesktopState) {
  if (document.hidden) return;
  const { track, playback } = state;
  comments.hidden=!track;
  bar.update(state);
  shelfPlayer.update(state);
  desktopCrossfade.available(!deck.hidden);
  library.setNowPlaying(playback === 'stopped' ? '' : track?.id || '',playback!=='stopped' && track?.bundled);
  updateSleeve(track);
  desktopRail.hidden = false;
  byId('source-format').hidden = false;
  volume.disabled = mute.disabled = false;
  syncDeckTrack(track);
  const fields = {
    'track-title': track?.title || 'foobar2000',
    'source-format': ['foobar2000', track?.format].filter(Boolean).join(' · '),
    'player-status': 'foobar2000 · ' + (playback === 'playing' ? '播放中' : playback === 'paused' ? '已暂停' : '已连接，点击播放'),
  };
  for (const [id, text] of Object.entries(fields)) if (byId(id).textContent !== text) byId(id).textContent = text;
  showDuration(state.duration);
  if (byId('song-library').hidden) document.title = fields['track-title'] + ' · STRATA 音乐播放器';
  seek.disabled = back.disabled = forward.disabled = !track || state.duration <= 0;
  previousTrack.disabled = nextTrack.disabled = !track;
  seek.max = String(state.duration || 1);
  toggle.disabled = false;
  desktopOrder.update(state);
  renderVolume(state.volume, state.muted);
  transportState(playback === 'playing');
  paintTime(position(), true);
  scheduleClock();
}
function disconnected() {
  comments.hidden=true;
  bar.update();
  shelfPlayer.update();
  desktopCrossfade.available(false);
  session?.close();
  session = undefined;
  desktopTrackId = undefined;
  clearTimeout(desktopTimer);
  desktopTimer = 0;
  changeDesktopTrack(null);
  updateSleeve(null);
  desktopOrder.update();
  for (const control of [toggle, seek, back, forward, previousTrack, nextTrack, volume, mute]) control.disabled = true;
  transportState(false);
  desktopRail.hidden = true;
  byId('source-format').hidden = true;
  byId('track-title').textContent = 'foobar2000';
  if (byId('song-library').hidden) document.title = 'foobar2000 · STRATA 音乐播放器';
  elapsedTime.textContent = '00:00';
  showDuration(0);
  byId('level').textContent = '—';
  seek.value = '0';
  seek.removeAttribute('aria-valuetext');
  status.textContent = '未连接到 foobar2000，请检查桌面播放器后重试。';
  retry.hidden = false;
  library.setNowPlaying('');
  library.disconnected();
}

function connectDesktop(): Promise<void> {
  if (session?.state) return Promise.resolve();
  if (connecting) return connecting;
  retry.hidden = true;
  status.textContent = '正在连接 foobar2000…';
  session = new FoobarSession(renderDesktop, disconnected);
  connecting = session.open().catch(error => {
    disconnected();
    throw error;
  }).finally(() => { connecting = undefined; });
  return connecting;
}

retry.addEventListener('click', () => void connectDesktop().catch(() => {}));
attachMusicFocus(document.querySelector<HTMLElement>('.music-deck')!);
const library = mountLibrary({
  connect: connectDesktop,
  async readState() {
    await connectDesktop();
    return session!.readState();
  },
  resume:()=>session?.command('play'),
  openPlayer: shelfPlayer.open,
  beginPlayback: shelfPlayer.beginPlayback,
  pendingSong: shelfPlayer.pendingSong,
  showBar(visible) {
    clearTimeout(viewportTimer);
    viewportReady=false;
    spectrumVisible=undefined;
    spectrumViewport.unobserve(spectrumDisplay);
    if(!visible)spectrumViewport.observe(spectrumDisplay);
    desktopCrossfade.available(!visible && !!session?.state);
    if(!visible)shelfPlayer.close();
    bar.setVisible(visible);
    if(session?.state){syncDeckTrack(session.state.track);if(!visible)paintTime(position(),true);}
  },
  async play(song, albumIds) {
    await connectDesktop();
    if (!session?.state) throw Error('Desktop disconnected');
    await bridgeFetch('library-play?' + locator(song) + '&keepCurrent=1', {
      method: 'POST', body: albumIds ? JSON.stringify(albumIds) : undefined,
    });
    if(session?.state)void session.refresh();
    else void connectDesktop().catch(()=>{});
  },
});
void connectDesktop().catch(() => {});




