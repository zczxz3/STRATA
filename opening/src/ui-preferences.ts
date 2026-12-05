// The settings dialog and the page it configures may live in different documents.
function choice<K extends string>(key:string, choices:Record<K,string>, fallback:NoInfer<K>) {
  const changes=new EventTarget();
  let memory:K|undefined;
  function read():K {
    if(memory!==undefined)return memory;
    try {
      const value=localStorage.getItem(key);
      if(value && Object.hasOwn(choices,value))return value as K;
    } catch { /* Private windows may only allow an in-memory setting. */ }
    return fallback;
  }
  let previous=read();
  function notify() {
    const next=read();
    if(previous===next)return;
    previous=next;changes.dispatchEvent(new Event('change'));
  }
  function set(value:string) {
    if(!Object.hasOwn(choices,value) || read()===value)return;
    try {localStorage.setItem(key,value);memory=undefined;} catch {memory=value as K;}
    notify();
  }
  window.addEventListener('storage',event=>{
    if(event.key===key || event.key===null){memory=undefined;notify();}
  });
  window.addEventListener('pageshow',event=>{if(event.persisted)notify();});
  function listen(fn:()=>void, signal?:AbortSignal) {
    changes.addEventListener('change',fn,{signal});
  }
  return {choices,read,set,listen};
}
export const galleryLayout=choice('strata.album-gallery.layout',{spine:'书脊',wall:'展墙',vertical:'竖直'},'spine');
export const galleryLyrics=choice('strata.album-gallery.lyrics',{on:'开启',off:'关闭'},'on');
export const shelfView=choice('strata.shelf.default-view',{rack:'盒架',flat:'画廊'},'rack');
export const catalogAccess=choice('strata.catalog.access',{free:'仅免费（免登录）',all:'全部（含会员）'},'free');
export const mapZoom=choice('strata.zones.default-zoom',{auto:'自动适配','0.75':'75%','1':'100%','1.5':'150%','2':'200%'},'auto');
