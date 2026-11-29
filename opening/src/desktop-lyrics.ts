import {bridgeFetch} from './foobar';
import {desktopFadeChanges,type FadeState} from './crossfade';
import {lyricPreferences,preferencesChanged,saveSetting} from './lyric-settings';

type DesktopState={supported:boolean; enabled:boolean; locked:boolean; fade?:FadeState};
type Change={enabled?:boolean; locked?:boolean; preferences?:ReturnType<typeof lyricPreferences>};
const stateKey='strata.desktopLyrics.changed';

function windowsDesktop() {
  const hints=(navigator as Navigator & {userAgentData?:{mobile:boolean; platform:string}}).userAgentData;
  return !hints?.mobile && !/Android|Mobi|iPad|iPhone/i.test(navigator.userAgent)
    && /^win/i.test(hints?.platform || navigator.platform);
}

export function mountDesktopLyrics(root:HTMLElement) {
  const toggle=root.querySelector<HTMLButtonElement>('#desktop-lyrics-toggle')!;
  const lock=root.querySelector<HTMLButtonElement>('#desktop-lyrics-lock')!;
  const notice=root.querySelector<HTMLElement>('#desktop-lyrics-notice')!;
  const message=notice.querySelector('span')!, retry=notice.querySelector('button')!;
  let visible=false, pendingWrites=0, writes=Promise.resolve();
  let preferencesDue=false;
  let state:DesktopState|undefined, reading:AbortController|undefined, watching:AbortController|undefined;
  let retryAction:(()=>void)|undefined;
  const supported=windowsDesktop();
  const foreground=()=>supported && visible && !document.hidden;

  function accept(next:DesktopState) {
    const previous=state?.fade, fade=next.fade;
    state=next;
    paint();
    if (fade && typeof fade.enabled==='boolean' && Number.isFinite(fade.seconds) && fade.seconds>=0 &&
        (fade.enabled!==previous?.enabled || fade.seconds!==previous?.seconds)) {
      desktopFadeChanges.dispatchEvent(new CustomEvent('change',{detail:fade}));
    }
  }

  function paint() {
    toggle.hidden=!state?.supported;
    toggle.disabled=lock.disabled=pendingWrites>0;
    toggle.setAttribute('aria-pressed',String(!!state?.enabled));
    toggle.title=state?.enabled?'关闭桌面歌词':'打开桌面歌词';
    lock.hidden=!state?.supported || !state.enabled;
    lock.textContent=state?.locked?'解锁位置':'锁定位置';
    lock.title=state?.locked?'解锁后可拖动桌面歌词':'锁定后鼠标可穿透桌面歌词，可在此解锁';
  }
  function report(text='',action?:()=>void) {
    message.textContent=text;
    notice.hidden=!text;
    retryAction=action;
  }
  async function read(route:string, options:RequestInit) {
    const response=await bridgeFetch(route,options);
    if (response.status===204 && route==='desktop-lyrics') return {supported:false,enabled:false,locked:false};
    const data=await response.json() as DesktopState;
    if (typeof data?.supported!=='boolean' || typeof data.enabled!=='boolean' || typeof data.locked!=='boolean')
      throw Error('Invalid desktop lyrics state');
    return data;
  }
  function stopReads() {
    reading?.abort(); reading=undefined;
    watching?.abort(); watching=undefined;
  }
  async function watch() {
    if (!foreground() || !state?.enabled || reading || watching || pendingWrites) return;
    const request=watching=new AbortController();
    try {
      while (foreground() && state.enabled && !request.signal.aborted) {
        const params=new URLSearchParams({locked:state.locked?'1':'0',
          fade:state.fade ? [Number(state.fade.enabled),state.fade.seconds].join(',') : ''});
        const next=await read('desktop-lyrics-watch?'+params,{signal:request.signal});
        if (request.signal.aborted) return;
        accept(next);
      }
    } catch {
      if (!request.signal.aborted && !retryAction) report('桌面歌词状态未能同步。',refresh);
    } finally { if (watching===request) watching=undefined; }
  }
  async function refresh() {
    if (!foreground() || reading || pendingWrites) return;
    stopReads();
    const request=reading=new AbortController();
    try {
      const next=await read('desktop-lyrics',{signal:request.signal});
      if (request.signal.aborted) return;
      accept(next);
      if (retryAction===refresh) report();
      if (preferencesDue) sendPreferences();
    } catch {
      if (!request.signal.aborted && !retryAction) report('未能读取桌面歌词状态。',refresh);
    } finally {
      if (reading===request) {reading=undefined;void watch();}
    }
  }
  function write(change:()=>Change|undefined, error:string) {
    stopReads(); pendingWrites++; paint();
    writes=writes.then(async()=>{
      const update=change();
      if (!update) return;
      try {
        accept(await read('desktop-lyrics-set',{method:'POST',body:JSON.stringify(update)}));
        report();
        if (update.enabled!==undefined || update.locked!==undefined) saveSetting(stateKey,String(Date.now()));
      } catch { report(error,()=>write(change,error)); }
    }).finally(()=>{pendingWrites--;paint();void watch();});
  }
  function sendPreferences() {
    preferencesDue=false;
    if (state?.enabled || pendingWrites)
      write(()=>state?.enabled?{preferences:lyricPreferences()}:undefined,'未能同步桌面歌词设置。');
  }
  toggle.onclick=()=>{
    const enabled=!state?.enabled;
    write(()=>enabled?{enabled,preferences:lyricPreferences()}:{enabled},enabled?'未能打开桌面歌词。':'未能关闭桌面歌词。');
  };
  lock.onclick=()=>{
    const locked=!state?.locked;
    write(()=>({locked}),locked?'未能锁定桌面歌词位置。':'未能解锁桌面歌词位置。');
  };
  retry.onclick=()=>retryAction?.();
  if (supported) {
    document.addEventListener('visibilitychange',()=>{if (document.hidden) stopReads();else void refresh();});
    window.addEventListener('pagehide',stopReads);
    window.addEventListener('pageshow',()=>void refresh());
    window.addEventListener('focus',()=>void refresh());
    window.addEventListener('storage',event=>{if (event.key===stateKey) void refresh();});
    window.addEventListener(preferencesChanged,()=>{
      if (reading || !state) {preferencesDue=true;void refresh();}
      else sendPreferences();
    });
  }
  return {
    setVisible(show:boolean) {
      if (visible===show) return;
      visible=show;
      if (show) void refresh(); else stopReads();
    },
  };
}
