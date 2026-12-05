import { providerName } from '../music-providers.mjs';
import { apiPrefix } from '../bridge-paths.mjs';
import type { SharedTrack } from '../share-format.mjs';

export interface DesktopTrack {
  channelCount?: number;
  online?: Pick<SharedTrack, 'provider' | 'id'>; local?: boolean;
  id: string; title: string; artist: string; album: string; albumArtist: string; format: string; bundled: boolean; analysable: boolean; releaseFolder?: string;
}
export interface DesktopState {
  track: DesktopTrack | null; position: number; duration: number;
  playback: 'playing' | 'paused' | 'stopped'; volume: number; muted: boolean; order: number; repeatIndex: number;
  orders?: Record<'normal' | 'repeatPlaylist' | 'repeatTrack' | 'shuffle', number>;
}
type Action = 'play' | 'pause' | 'seek' | 'volume' | 'mute' | 'order' | 'previous' | 'next';

export function clock(seconds:number) {
  const whole=Math.floor(Math.max(0,seconds));
  return [Math.floor(whole/60),whole%60].map(n=>String(n).padStart(2,'0')).join(':');
}

export class BridgeError extends Error {
  constructor(readonly status: number) { super('foobar2000 request failed'); }
}

export function playbackError(error: unknown, fallback: string) {
  if (error instanceof BridgeError) {
    if (error.status === 428) return '酷狗要求验证身份。请在音源页登录酷狗，或在酷狗客户端完成验证后重试。';
    if (error.status === 422) return '原音源和已登录的平台均未提供这首歌同一版本的完整音频。';
    if (error.status === 504) return 'foobar2000 尚未开始播放这首歌，请重试。';
    if (error.status === 502) return '音源暂时没有响应，请重试。';
  }
  return fallback;
}

export function playbackSource(response: Response, fallback: string) {
  const source=response.headers.get('X-Strata-Playback-Source');
  return source==='local' ? '本地曲库' : providerName(source) || fallback;
}

export async function bridgeFetch(route: string, options?: RequestInit) {
  const response = await fetch(apiPrefix + route, { ...options, headers: { 'X-Strata-Bridge': '1' }, cache: 'no-store' });
  if (!response.ok) throw new BridgeError(response.status);
  return response;
}

// Serialize controls. A direct track check can overtake a slow background poll.
export class FoobarSession {
  state?: DesktopState;
  private received = 0;
  private timer = 0;
  private active = true;
  private busy = false;
  private refreshDue = false;
  private controlling = false;
  private sequence = 0;
  private published = 0;
  private pending: { action: Action; value?: number }[] = [];
  private failures = 0;
  constructor(private update: (state: DesktopState) => void, private lost: () => void) {}

  private schedule() {
    clearTimeout(this.timer);
    if (!this.active || this.busy) return;
    const requested=this.pending.length>0 || this.refreshDue;
    if (!requested && document.hidden) return;
    const interval=this.state?.playback==='playing' ? 450 : 1500;
    this.timer=window.setTimeout(()=>void this.sync(),requested ? 0 : interval);
  }
  private visibilityChanged=()=>{
    if (document.hidden) this.schedule();
    else void this.refresh();
  };

  get time() {
    if (!this.state) return 0;
    const elapsed = this.state.playback === 'playing' ? (performance.now() - this.received) / 1000 : 0;
    const time = this.state.position + elapsed;
    return this.state.duration > 0 ? Math.min(this.state.duration, time) : time;
  }
  private accept(state: DesktopState) {
    this.state = state;
    this.received = performance.now();
    this.update(state);
  }
  async open() {
    const state = await (await bridgeFetch('connect', { method: 'POST' })).json();
    if (!this.active) return;
    this.accept(state);
    document.addEventListener('visibilitychange',this.visibilityChanged);
    this.schedule();
  }
  command(action: Action, value?: number) {
    if (!this.active) return;
    this.published=++this.sequence;
    // Each skip advances one track, even when several clicks arrive during a poll.
    if (action!=='previous' && action!=='next' && this.pending.at(-1)?.action === action) this.pending.pop();
    this.pending.push({ action, value });
    void this.sync();
  }
  refresh() {
    if (this.busy) this.refreshDue = true;
    return this.sync();
  }
  async readState():Promise<DesktopState> {
    const ticket=++this.sequence;
    const canPublish=!this.controlling && !this.pending.length;
    const next:DesktopState=await (await bridgeFetch('state')).json();
    if (this.active && canPublish && ticket>this.published) {
      this.published=ticket;
      this.accept(next);
    }
    return this.state && this.published>ticket ? this.state : next;
  }
  private async sync() {
    if (this.busy || !this.active) return;
    clearTimeout(this.timer);
    this.busy = true;
    this.refreshDue = false;
    const cmd = this.pending.shift();
    this.controlling=!!cmd;
    try {
      if(cmd) {
        const route='control?action='+cmd.action+(cmd.value===undefined?'':'&value='+cmd.value);
        const state=await (await bridgeFetch(route,{method:'POST'})).json();
        this.published=++this.sequence;
        if(this.active && !this.pending.length)this.accept(state);
      } else await this.readState();
      this.failures = 0;
    } catch {
      if (this.active && ++this.failures >= 2) { this.close(); this.lost(); }
    } finally {
      this.controlling=false;
      this.busy = false;
      this.schedule();
    }
  }
  close() {
    this.active=false; clearTimeout(this.timer); this.pending=[];
    document.removeEventListener('visibilitychange',this.visibilityChanged);
  }
}

export async function readDesktopAudio(id: string, signal: AbortSignal, bufferedOnly: boolean) {
  const response=await bridgeFetch('audio?id=' + id + (bufferedOnly?'&buffered=1':''), { signal });
  if(bufferedOnly && response.status===204)return null;
  return response.arrayBuffer();
}
