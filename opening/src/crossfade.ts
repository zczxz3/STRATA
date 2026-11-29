import {bridgeFetch,BridgeError} from './foobar';

export type FadeState = {enabled:boolean; seconds:number};
export const desktopFadeChanges = new EventTarget();
// Both views control the same output. A view opened mid-change waits for the native reply.
let writing:Promise<void>|undefined;

export function mountCrossfade(host:HTMLElement) {
  const input=host.querySelector<HTMLInputElement>('[data-crossfade]')!;
  const duration=host.querySelector<HTMLElement>('[data-fade-duration]')!;
  const notice=host.querySelector<HTMLElement>('[data-fade-notice]')!;
  const message=notice.querySelector<HTMLElement>('[data-fade-message]')!;
  const retry=notice.querySelector<HTMLButtonElement>('button')!;
  let active=false, generation=0;
  let last:FadeState|undefined;

  function report(text='') {
    message.textContent=text;
    notice.hidden=!text;
  }
  function paint(state?:FadeState) {
    last=state;
    input.disabled=!state;
    input.indeterminate=!state;
    input.checked=state?.enabled ?? false;
    duration.textContent=state ? state.seconds+' 秒' : '';
  }
  async function readState(route:string,method:'GET'|'POST') {
    const data=await (await bridgeFetch(route,{method})).json() as FadeState;
    if(typeof data?.enabled!=='boolean' || !Number.isFinite(data.seconds) || data.seconds<0) throw Error('Invalid DSP state');
    return data;
  }
  async function refresh() {
    const ticket=++generation;
    paint();report();
    // A reopened sheet must read the result of any preceding native change.
    if(writing)await writing;
    if(!active || ticket!==generation)return;
    try {
      const state=await readState('crossfade','GET');
      if(active && ticket===generation)paint(state);
    } catch {
      if(active && ticket===generation)report('暂时无法读取 foobar2000 的过渡设置。');
    }
  }
  input.onchange=()=>{
    if(!active || !last || writing)return;
    const enabled=input.checked, ticket=++generation;
    input.checked=last.enabled;input.disabled=true;report();
    writing=(async()=>{
      try {
        const state=await readState('crossfade-set?enabled='+(enabled?'1':'0'),'POST');
        if(!active || ticket!==generation)return;
        paint(state);
        if(state.enabled!==enabled)report('foobar2000 未应用这项设置。');
      } catch(error) {
        if(active && ticket===generation) {
          paint();
          if(error instanceof BridgeError && error.status===424)
            report('请在方便时重启 foobar2000 以加载过渡组件，再重新读取设置。');
          else if(error instanceof BridgeError && error.status===502)
            report('暂时无法安装过渡组件，请检查网络后重试。');
          else report('未能确认设置是否生效，请重新读取。');
        }
      }
    })().finally(()=>{writing=undefined;});
  };
  retry.onclick=()=>void refresh();
  function desktopChanged(event:Event) {
    if (writing) { void refresh(); return; }
    generation++;
    paint((event as CustomEvent<FadeState>).detail);
    report();
  }
  paint();
  return {
    available(value:boolean) {
      if(active===value)return;
      active=value;
      if(value) {
        desktopFadeChanges.addEventListener('change',desktopChanged);
        void refresh();
      } else {
        desktopFadeChanges.removeEventListener('change',desktopChanged);
        generation++;paint();report();
      }
    },
  };
}
