import type {DesktopState} from './foobar';

const labels = {
  normal:'顺序播放', repeatPlaylist:'列表循环', repeatTrack:'单曲循环', shuffle:'随机播放',
} as const;
type Mode = keyof typeof labels;

export function mountPlaybackOrder(select:HTMLSelectElement, change:(index:number)=>void) {
  const modes = Object.keys(labels) as Mode[];
  const other = new Option('播放模式','native');
  other.disabled=true;
  select.add(other);
  const choices = modes.map(mode=>{
    const option=new Option(labels[mode],mode);
    select.add(option);
    return {mode,option};
  });
  const caption=select.parentElement?.querySelector<HTMLElement>('[data-order-caption]');
  let state:DesktopState|undefined;
  function nativeIndex(mode:Mode) {
    if (!state) return -1;
    if (state.orders) return state.orders[mode] ?? -1;
    // Older local bridges expose only the repeat-track index and use zero for Default.
    if (mode==='normal') return state.repeatIndex===0 ? -1 : 0;
    return mode==='repeatTrack' ? state.repeatIndex : -1;
  }
  function update(next?:DesktopState) {
    state=next;
    let selected=other, enabled=false;
    for (const {mode,option} of choices) {
      const index=nativeIndex(mode);
      if (option.disabled!==(index<0)) option.disabled=index<0;
      if (!option.disabled) {
        enabled=true;
        if (index===next?.order) selected=option;
      }
    }
    if (other.hidden!==(selected!==other)) other.hidden=selected!==other;
    const fallback=next ? '当前原生模式' : '播放模式';
    if (other.text!==fallback) other.text=fallback;
    if (select.disabled!==!enabled) select.disabled=!enabled;
    if (select.value!==selected.value) select.value=selected.value;
    if (caption && caption.textContent!==selected.text) caption.textContent=selected.text;
  }
  select.onchange=()=>{
    const mode=select.value as Mode;
    const index=nativeIndex(mode);
    if (index>=0 && index!==state?.order) change(index);
  };
  update();
  return {update};
}
