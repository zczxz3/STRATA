import type {DesktopTrack} from './foobar';

const bins = 640;
const encodedLength = 4*Math.ceil(bins/3);
const cacheKey = 'strata.waveform.v1';
type Entry = [string,string];

function recent(): Entry[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(cacheKey) || '[]');
    return Array.isArray(list) ? list.slice(0,32).filter((item): item is Entry =>
      Array.isArray(item) && typeof item[0]==='string' && typeof item[1]==='string' && item[1].length===encodedLength) : [];
  } catch { return []; }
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

// Older versions stored a compact timeline. Display it when available.
export function cachedWaveform(track: DesktopTrack, duration: number) {
  const key = JSON.stringify([track.id, Math.round(duration * 10), track.format]);
  const entry = recent().find(([id]) => id === key);
  if (entry) try { return waveformPath(atob(entry[1])); } catch { /* Invalid legacy entry. */ }
  return '';
}
