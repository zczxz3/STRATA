import { bridgeFetch, type DesktopState } from './foobar';

const columnCount = 48;
const floorDb = -60;

export function mountPlaybackMeter(panel: HTMLDetailsElement, deck: HTMLElement) {
  const display = panel.querySelector<HTMLElement>('.meter-display')!;
  const chart = display.querySelector<HTMLElement>('.meter-history')!;
  chart.style.setProperty('--meter-columns', String(columnCount));
  const value = display.querySelector<HTMLElement>('.meter-reading')!;
  let playback: DesktopState['playback'] = 'stopped';
  let trackId: string | undefined;
  let inView = false, suspended = false;
  let request: AbortController | undefined;
  let retry = 0;

  function eligible() {
    return playback === 'playing' && panel.open && inView && !document.hidden && !deck.hidden && !suspended;
  }
  function reading(db: number, label: string) {
    if (value.textContent !== label) {
      value.textContent = label;
      chart.setAttribute('aria-valuenow', db.toFixed(1));
      chart.setAttribute('aria-valuetext', label);
    }
  }
  function clear(label: string) {
    if (chart.firstChild) chart.replaceChildren();
    reading(floorDb, label);
  }
  function sample(line: string) {
    const level = Number(line);
    if (!line || !Number.isInteger(level) || level < 0 || level > 1000000) {
      clear('当前输出无法读取电平');
      return;
    }
    const db = 20 * Math.log10(level / 1000000);
    const bounded = Math.max(floorDb, db);
    const column = chart.childElementCount === columnCount
      ? chart.lastElementChild as HTMLElement : document.createElement('span');
    column.style.height = (100 * (1 - bounded / floorDb)) + '%';
    chart.prepend(column);
    reading(bounded, level ? db.toFixed(1) + ' dBFS' : '−∞ dBFS');
  }

  async function read(controller: AbortController) {
    try {
      const response = await bridgeFetch('playback-meter', {signal:controller.signal});
      if (!response.body) throw Error('Missing meter stream');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = '';
      try {
        while (!controller.signal.aborted) {
          const chunk = await reader.read();
          if (chunk.done || controller.signal.aborted) break;
          const lines = (pending + decoder.decode(chunk.value, {stream:true})).split('\n');
          pending = lines.pop()!;
          for (const line of lines.slice(-columnCount)) sample(line);
        }
      } finally { reader.releaseLock(); }
    } catch { /* UI state and retries are handled below. */ }
    if (request !== controller) return;
    request = undefined;
    clear('当前输出无法读取电平');
    if (eligible()) retry = window.setTimeout(() => { retry = 0; sync(); }, 5000);
  }
  function sync() {
    if (eligible()) {
      if (!request && !retry) {
        clear('正在读取…');
        request = new AbortController();
        void read(request);
      }
      return;
    }
    clearTimeout(retry);
    retry = 0;
    request?.abort();
    request = undefined;
    clear(playback === 'paused' ? '已暂停' : '等候播放');
  }

  const observer = new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; sync(); });
  observer.observe(display);
  panel.addEventListener('toggle', sync);
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('pagehide', () => { suspended = true; sync(); });
  window.addEventListener('pageshow', () => { suspended = false; sync(); });
  return (state?: DesktopState) => {
    if (trackId !== state?.track?.id) {
      trackId = state?.track?.id;
      clear('等候播放');
    }
    playback = state?.playback ?? 'stopped';
    sync();
  };
}
