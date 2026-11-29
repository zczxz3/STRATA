import './opening.css';
import {fieldSwitch} from './field-mode';
import { setButtonLabel } from './button-label';
import './developer-entry.css';
import { startupInstrument } from './startup-instrument';
import { welcomeCorners } from './welcome-corners';
import { ramp } from './frame-easing';
import cues from './opening-cues.json';
import { identityProfile, type ProfileEntry } from './identity';
import { previousScreen } from './overview-nav';
import { hidePageNavigation, showPageNavigation } from './page-navigation';
import { apiPrefix } from '../bridge-paths.mjs';

const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const page = find('opening');
const stage = find('cinema-frame');
const field = find<HTMLCanvasElement>('boot-field');
const labels = find('labels');
const caption = find('voice-caption');
const captionLayer = caption.closest('.voice-caption-layer')!;
const play = find<HTMLButtonElement>('play');
play.before(fieldSwitch());
const access = find<HTMLButtonElement>('developer-access');
const sound = find<HTMLButtonElement>('sound');
const gentle = matchMedia('(prefers-reduced-motion: reduce)');
let identity: ReturnType<typeof identityProfile> | undefined;
const params = new URLSearchParams(location.search);
let holdWelcome = params.get('view') === 'welcome';
const voice = find<HTMLAudioElement>('voice');
const developerCue = find<HTMLAudioElement>('developer-cue');
const { fps, lastFrame, logoSettledFrame, welcomeCompleteFrame } = cues;
const captions = cues.lines.map(({text, frame, from, to}) => ({
  text, start: frame, end: frame + Math.round((to - from) * 1000) * fps / 1000,
}));
type State = 'ready' | 'playing' | 'preview' | 'ended' | 'profile' | 'overview';
let state: State = 'ready';
let colorPass: Animation | undefined;
let frame = 0, animation = 0, generation = 0;
let timelineStart = 0;
let needsSoundGesture = false;
let desktopVoice: AbortController | undefined;
let developerEntry = false, cueFailed = false;
let resumeOnShow = false;
let holdFrame = lastFrame, lastHoldTime = 0;
let lastVisual = -1;
const stills = [0, 75, 209, 388, 501, 637, 679, logoSettledFrame, welcomeCompleteFrame, lastFrame];
const welcomeHoldMs = 3000;
const welcomeDissolveMs = 720;

function createOpeningArt() {
  const instrument = startupInstrument(document.querySelector('#cine-svg')!, field, find<HTMLCanvasElement>('boot-trail'));
  const drawCorners = welcomeCorners(find('welcome-corners'));
  voice.src = import.meta.env.BASE_URL + 'instrument/opening-voice.wav';
  void instrument.ready.then(() => paint(frame)).catch(() => {
    find('media-status').textContent = '方块素材读取失败。';
  });
  return { instrument, drawCorners };
}
let art: ReturnType<typeof createOpeningArt> | undefined;

function setState(next: State) {
  state = next;
  page.dataset.state = next;
  play.hidden = next === 'playing';
  access.hidden = next === 'profile';
  updateSoundButton();
}
function updateSoundButton() {
  if (developerEntry && (cueFailed || developerCue.ended)) {
    sound.hidden = false;
    if (cueFailed) setButtonLabel(sound, '重试提示音', 'Retry cue');
    else setButtonLabel(sound, '重听提示音', 'Replay cue');
  } else if (state === 'playing' && !developerEntry) {
    sound.hidden = false;
    if (needsSoundGesture || voice.muted) setButtonLabel(sound, '开启声音', 'Enable sound');
    else setButtonLabel(sound, '静音', 'Mute');
  } else {
    sound.hidden = true;
  }
}
function paint(next: number, timelineTick = false) {
  if (state === 'profile' || state === 'overview') return;
  const { instrument, drawCorners } = art ??= createOpeningArt();
  frame = Math.min(lastFrame, Math.max(0, Math.floor(next)));
  // Keep the phase transitions for viewers who request less movement.
  // With reduced motion, show the completed word as soon as its voice cue starts.
  const stillFrame = frame > logoSettledFrame ? Math.max(frame, welcomeCompleteFrame) : frame;
  const visual = gentle.matches ? stills.filter(f => f <= stillFrame).pop()! : frame;
  const line = captions.find(({start, end}) => frame >= start && frame < end);
  const words = line?.text ?? '';
  if (caption.textContent !== words) caption.textContent = words;
  captionLayer.toggleAttribute('data-welcome', frame >= 640);
  // Captions keep their own clock between reduced-motion stills. A resize or
  // freshly decoded atlas still needs a paint even at the same timeline frame.
  if (!timelineTick || !gentle.matches || visual !== lastVisual) {
    lastVisual = visual;
    instrument.draw(visual);
    const welcomeFrame = state === 'ended' ? Math.floor(holdFrame) : visual;
    instrument.drawBlocks(welcomeFrame, gentle.matches);
    drawCorners(welcomeFrame, gentle.matches);
  }
  labels.style.opacity = String(ramp(frame, 185, 203));
  stage.dataset.frame = String(frame);
  stage.setAttribute('aria-label', frame >= welcomeCompleteFrame ? 'AS · welcome' : '交互式终端开场动画');
}
function stopNarration() {
  ++generation;
  desktopVoice?.abort();
  desktopVoice = undefined;
  voice.pause();
}
function stopTimeline() {
  stopNarration();
  resumeOnShow = false;
  cancelAnimationFrame(animation);
  animation = 0;
}
function enterProfile(entry: ProfileEntry) {
  if (state === 'profile') return;
  colorPass?.cancel();
  colorPass = undefined;
  stopTimeline();
  setState('profile');
  document.documentElement.dataset.screen='profile';
  showPageNavigation('profile');
  caption.textContent = '';
  stage.setAttribute('aria-label', '身份档案');
  identity ??= identityProfile(gentle);
  identity.show(entry);
}
async function enterOverview() {
  if (state === 'overview') return;
  stopTimeline();
  setState('overview');
  page.inert = true;
  // Keep the current document alive so the developer voice can finish over the overview.
  const { mountOverview } = await import('./overview');
  colorPass?.cancel();
  history.replaceState(null, '', './overview.html');
  mountOverview();
  if (!developerEntry && !gentle.matches) {
    const dissolve = page.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: welcomeDissolveMs, easing: 'ease-in-out',
    });
    await dissolve.finished;
  }
  page.hidden = true;
}
function stopAtEnd() {
  stopTimeline();
  art?.instrument.columns.reset();
  setState('ended');
  holdFrame = lastFrame;
  lastHoldTime = 0;
  paint(lastFrame);
  // Prepare the terminal during the existing hold, before it becomes visible.
  if (!holdWelcome) void import('./overview').catch(() => { /* Retried on entry. */ });
  if (!gentle.matches || !holdWelcome) schedule();
}
function tick() {
  animation = 0;
  if (document.hidden || !art || state === 'profile' || state === 'overview') return;
  const { instrument, drawCorners } = art;
  if (state === 'playing') {
    const elapsed = (performance.now() - timelineStart) / 1000;
    if (!developerEntry && elapsed * fps >= lastFrame) return stopAtEnd();
    const next = Math.floor(elapsed * fps);
    if (frame !== next) paint(next, true);
    schedule();
  } else if (state === 'ended') {
    const now = performance.now(), before = Math.floor(holdFrame);
    if (lastHoldTime) holdFrame += (now - lastHoldTime) * fps / 1000;
    lastHoldTime = now;
    const holdMs = gentle.matches ? welcomeHoldMs : welcomeHoldMs - welcomeDissolveMs;
    if (!holdWelcome && !colorPass && (holdFrame - lastFrame) * 1000 / fps >= holdMs) {
      void enterOverview();
      return;
    }
    if (!gentle.matches && Math.floor(holdFrame) !== before) {
      instrument.drawBlocks(Math.floor(holdFrame), false, false);
      drawCorners(Math.floor(holdFrame), false);
    }
    if (!gentle.matches || !holdWelcome) schedule();
  } else if (!gentle.matches) {
    instrument.columns.draw(frame);
    if (instrument.columns.settling) schedule();
  }
}
function schedule() {
  if (!animation && !document.hidden) animation = requestAnimationFrame(tick);
}
function alignNarration() {
  if (state !== 'playing' || developerEntry || document.hidden || voice.readyState < 1) return;
  const target = Math.min((performance.now() - timelineStart) / 1000, lastFrame / fps);
  if (Math.abs(voice.currentTime - target) > .12) voice.currentTime = target;
}
async function startNarration() {
  if (voice.muted) return;
  desktopVoice?.abort();
  needsSoundGesture = false;
  updateSoundButton();
  const id = ++generation;
  alignNarration();
  try {
    await voice.play();
    if (id !== generation) return;
    needsSoundGesture = false;
    updateSoundButton();
  } catch (error) {
    if (id !== generation || !(error instanceof DOMException) || error.name === 'AbortError') return;
    if (error.name !== 'NotAllowedError') {
      find('media-status').textContent = '开场音轨读取失败。';
      return;
    }
    if (params.get('desktop') === '1') {
      const controller = desktopVoice = new AbortController();
      const offset = Math.max(0, Math.round(performance.now() - timelineStart));
      try {
        const response = await fetch(apiPrefix + 'opening-voice?offset=' + offset, {
          method:'POST', headers:{'X-Strata-Bridge':'1'}, signal:controller.signal,
        });
        if (response.ok) {
          // Cancelling this response also stops the Windows player.
          await response.text();
          return;
        }
      } catch { /* Keep the browser's click-to-play control if the desktop device fails. */ }
      finally { if (desktopVoice === controller) desktopVoice = undefined; }
    }
    if (id !== generation) return;
    needsSoundGesture = true;
    updateSoundButton();
  }
}
// Rejoin the visual timeline when the audio first becomes playable or recovers from buffering.
voice.addEventListener('playing', alignNarration);
function run(rewind: boolean) {
  if (developerEntry && !rewind) return;
  if (rewind) {
    delete document.documentElement.dataset.screen;
    hidePageNavigation();
    colorPass?.cancel();
    colorPass = undefined;
    developerCue.pause();
    developerEntry = cueFailed = false;
    identity?.hide();
    holdWelcome = false;
    setState('ready');
    stopNarration();
    voice.currentTime = 0;
    needsSoundGesture = false;
    art?.instrument.columns.reset();
    paint(0);
  }
  timelineStart = performance.now() - frame * 1000 / fps;
  setState('playing');
  if (document.hidden) {
    resumeOnShow = true;
    return;
  }
  schedule();
  void startNarration();
}
play.addEventListener('click', () => void run(true));
function playDeveloperCue() {
  cueFailed = false;
  if (developerCue.error) developerCue.load();
  developerCue.currentTime = 0;
  void developerCue.play().catch(error => {
    if (developerEntry && error.name !== 'AbortError') {
      cueFailed = true;
      updateSoundButton();
    }
  });
  updateSoundButton();
}
developerCue.addEventListener('ended', updateSoundButton);
developerCue.addEventListener('error', () => {
  cueFailed = true;
  updateSoundButton();
});
function enterDeveloperMode() {
  if (state === 'profile' || developerEntry) return;
  // Release the narration's audio session before starting the cue in this gesture.
  stopTimeline();
  developerEntry = true;
  timelineStart = performance.now() - frame * 1000 / fps;
  playDeveloperCue();
  if (gentle.matches) { void enterOverview(); return; }
  // The recording briefly overexposes, wraps the cyan picture left then right,
  // and restores registration before the red hold. Keep both effects on one clock.
  const cyan = 'url(#developer-cyan)', red = 'url(#developer-red)';
  colorPass = stage.animate([
    { offset: 0, filter: 'grayscale(1) contrast(.12) brightness(1.94)', '--developer-slip': 'none' },
    { offset: .10, filter: 'grayscale(.8) contrast(.67) brightness(1.41)', '--developer-slip': 'none', easing: 'step-end' },
    { offset: .19, filter: cyan, '--developer-slip': 'url(#developer-slip-left)', easing: 'step-end' },
    { offset: .36, filter: cyan, '--developer-slip': 'url(#developer-slip-right)', easing: 'step-end' },
    { offset: .50, filter: cyan, '--developer-slip': 'none', easing: 'step-end' },
    { offset: .55, filter: red, '--developer-slip': 'none' },
    { offset: 1, filter: red, '--developer-slip': 'none' },
  ], {duration: 620, fill: 'both'});
  colorPass.onfinish = () => void enterOverview();
  if (state === 'playing') schedule();
}
access.addEventListener('click', event => {
  event.stopPropagation();
  enterDeveloperMode();
});
voice.addEventListener('error', () => {
  if (state === 'playing' && !developerEntry) find('media-status').textContent = '开场音轨读取失败。';
});
sound.addEventListener('click', () => {
  if (developerEntry) playDeveloperCue();
  else if (state === 'playing') {
    if (voice.muted || needsSoundGesture) {
      voice.muted = developerCue.muted = false;
      void startNarration();
    } else {
      voice.muted = developerCue.muted = true;
      stopNarration();
    }
    updateSoundButton();
  }
});
window.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.repeat || e.defaultPrevented || state === 'overview' || document.querySelector('dialog[open]')) return;
  if (state === 'profile') {
    if (!find('identity-cancel').hidden) find('identity-cancel').click();
    else previousScreen();
  } else enterDeveloperMode();
});
stage.addEventListener('click', event => {
  if (event.target instanceof Element && event.target.closest('button, a')) return;
  if (state === 'ready') run(false);
  else if (state === 'playing' && !developerEntry && needsSoundGesture && !voice.muted) startNarration();
});
function locate(e: PointerEvent, press: boolean) {
  if (!art || state === 'ended' || state === 'profile' || state === 'overview' || gentle.matches || !e.isPrimary) return;
  const { instrument } = art;
  const b = field.getBoundingClientRect();
  const x = (e.clientX - b.left) / b.width, y = (e.clientY - b.top) / b.height;
  if (press) instrument.columns.press(x, y);
  else instrument.columns.point(x, y);
  schedule();
}
function leave() {
  if (!art || state === 'profile' || state === 'overview') return;
  art.instrument.columns.leave();
  if (state !== 'ended') schedule();
}
stage.addEventListener('pointermove', e => locate(e, false));
stage.addEventListener('pointerenter', e => locate(e, false));
stage.addEventListener('pointerdown', e => { if (e.button === 0) locate(e, true); });
stage.addEventListener('pointerup', e => { if (e.pointerType !== 'mouse') leave(); });
stage.addEventListener('pointercancel', leave);
stage.addEventListener('pointerleave', leave);
window.addEventListener('blur', leave);
window.addEventListener('pagehide', stopNarration);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    lastHoldTime = 0;
    cancelAnimationFrame(animation);
    animation = 0;
    art?.instrument.columns.reset();
    if (state === 'playing' && !developerEntry) {
      stopNarration();
      resumeOnShow = true;
    }
  } else if (resumeOnShow) {
    resumeOnShow = false;
    void run(false);
  } else {
    paint(frame);
    if (state === 'ended' && (!gentle.matches || !holdWelcome)) schedule();
  }
});
new ResizeObserver(() => paint(frame)).observe(stage);
gentle.addEventListener('change', () => {
  art?.instrument.columns.reset();
  lastHoldTime = 0;
  paint(frame);
  if (state === 'ended' && (!gentle.matches || !holdWelcome)) schedule();
});

const requested = params.get('frame');
if (requested !== null && Number.isFinite(Number(requested))) {
  setState('preview');
  paint(Number(requested));
} else if (holdWelcome) {
  stopAtEnd();
} else if (params.get('view') === 'identity') {
  enterProfile('direct');
} else {
  setState('ready');
  paint(0);
  run(false);
}
