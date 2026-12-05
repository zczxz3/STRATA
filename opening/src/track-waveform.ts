import {readDesktopAudio,type DesktopTrack} from './foobar';

const bins = 640;
const encodedLength = 4*Math.ceil(bins/3);
const cacheKey = 'strata.waveform.v1';
const analysisRate = 32000;
const maxAutoBytes = 64*1024*1024;
type Entry = [string,string];

function recent(): Entry[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(cacheKey) || '[]');
    return Array.isArray(list) ? list.slice(0,32).filter((item): item is Entry =>
      Array.isArray(item) && typeof item[0]==='string' && typeof item[1]==='string' && item[1].length===encodedLength) : [];
  } catch { return []; }
}

function measure(buffer: AudioBuffer) {
  const channels = Array.from({length:buffer.numberOfChannels}, (_,i)=>buffer.getChannelData(i));
  const peaks = new Uint8Array(bins);
  for (let x=0; x<bins; x++) {
    const start=Math.floor(x*buffer.length/bins), end=Math.floor((x+1)*buffer.length/bins);
    const stride=Math.max(1,Math.floor((end-start)/384));
    let peak=0;
    for (const channel of channels)
      for (let i=start; i<end; i+=stride) peak=Math.max(peak,Math.abs(channel[i]));
    peaks[x]=Math.round(Math.min(1,peak)*255);
  }
  return String.fromCharCode(...peaks);
}

function waveformPath(peaks: string) {
  if (peaks.length!==bins) return '';
  const path=[];
  for (let x=0;x<bins;x++) {
    const half=Math.max(.42,peaks.charCodeAt(x)*17/255);
    path.push('M'+x+' '+(18-half).toFixed(1)+'v'+(2*half).toFixed(1));
  }
  return path.join('');
}

class TrackWaveform {
  path = '';
  private buffer?: AudioBuffer;
  private pending?: {controller:AbortController; promise:Promise<AudioBuffer|null>; manual:boolean};
  private timer = 0;
  private attempted = false;

  withinAutoBudget = false;
  private measuredOverBudget = false;

  constructor(readonly key: string, private id: string) {
    const hit=recent().find(([key])=>key===this.key);
    if (hit) try { this.path=waveformPath(atob(hit[1])); } catch { /* Rebuild an unreadable entry. */ }
  }

  updateBudget(seconds:number, channels:number|undefined) {
    // decodeAudioData retains the source channel count. An unknown layout has no safe stereo estimate.
    this.withinAutoBudget=!this.measuredOverBudget && Number.isFinite(seconds) && seconds>0 &&
      channels!==undefined && Number.isInteger(channels) && channels>0 && channels<=32 &&
      seconds*analysisRate*channels*Float32Array.BYTES_PER_ELEMENT<=maxAutoBytes;
  }

  load(bufferedOnly=false,manual=false) {
    clearTimeout(this.timer);
    this.timer=0;
    if(this.buffer)return Promise.resolve(this.buffer);
    if(this.pending) {
      if(manual)this.pending.manual=true;
      return this.pending.promise;
    }
    const controller=new AbortController();
    const read=async()=>{
      // The browser cannot cancel decodeAudioData. Wait before fetching another
      // recording so a superseded selection holds neither input bytes nor PCM.
      while (decoding) {
        await decoding.pending!.promise.catch(()=>{});
        controller.signal.throwIfAborted();
      }
      const data=await readDesktopAudio(this.id,controller.signal,bufferedOnly);
      controller.signal.throwIfAborted();
      if(!data || current!==this || (!this.pending?.manual && !this.withinAutoBudget))return null;
      decoding=this;
      const buffer=await new OfflineAudioContext(2,1,analysisRate).decodeAudioData(data);
      if(current!==this)return null;
      if(buffer.length*buffer.numberOfChannels*Float32Array.BYTES_PER_ELEMENT>maxAutoBytes) {
        this.measuredOverBudget=true;
        this.withinAutoBudget=false;
      }
      if(!this.pending?.manual && !this.withinAutoBudget)return null;
      if (!this.path) {
        const peaks=measure(buffer);
        this.path=waveformPath(peaks);
        try {
          const others=recent().filter(([key])=>key!==this.key).slice(0,31);
          localStorage.setItem(cacheKey,JSON.stringify([[this.key,btoa(peaks)],...others]));
        } catch { /* This page can still use the measured waveform. */ }
      }
      this.buffer=buffer;
      return buffer;
    };
    const promise=read().finally(()=>{
      if(this.pending?.controller!==controller)return;
      if(decoding===this)decoding=undefined;
      this.pending=undefined;
    });
    this.pending={controller,promise,manual};
    return promise;
  }

  get decoded() { return !!this.buffer; }

  prepareAhead(playing: boolean) {
    if (!playing || !this.withinAutoBudget) { this.cancelRead(); return; }
    if (this.path || this.buffer || this.pending || this.timer || this.attempted || document.hidden ||
        matchMedia('(pointer: coarse)').matches) return;
    this.timer=window.setTimeout(()=>{
      this.timer=0;
      if (document.hidden) return;
      this.attempted=true;
      void this.load().catch(()=>{}); // The player can retry a failed background read.
    },350);
  }

  cancelRead(keepPending=false) {
    clearTimeout(this.timer); this.timer=0;
    if (!keepPending && this.pending && decoding!==this) {
      this.pending.controller.abort(); this.pending=undefined; this.attempted=false;
    }
  }
  dispose() { this.cancelRead(); this.buffer=undefined; }
}

let current: TrackWaveform | undefined;
// Native decoding cannot be interrupted. Rejoin it when returning to the same recording,
// and release the job as soon as it finishes, including after a track change.
let decoding:TrackWaveform|undefined;
document.addEventListener('visibilitychange',()=>{if (document.hidden) current?.cancelRead();});
export function waveformFor(track: DesktopTrack | null, duration: number) {
  const key=track?.analysable ? JSON.stringify([track.id,Math.round(duration*10),track.format]) : '';
  if (current?.key!==key) {
    current?.dispose();
    current=key && track ? (decoding?.key===key ? decoding : new TrackWaveform(key,track.id)) : undefined;
  }
  current?.updateBudget(duration,track?.channelCount);
  return current;
}

