import { bridgeFetch, BridgeError, type DesktopTrack } from './foobar';
import {mountCaptionSearch} from './caption-search';
import { LyricPlayback } from './current-lyric';
import {saveSetting,setting,translationKey,type SourceMode} from './lyric-settings';
import {CaptionWindow} from './caption-window';

export function mountCaptionSheet(lyrics:LyricPlayback, seek:(time:number)=>void, track:()=>DesktopTrack|null|undefined) {
  const byId=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
  const sheet=byId('caption-sheet');
  const source=byId<HTMLSelectElement>('caption-source'), translation=byId<HTMLButtonElement>('caption-translate');
  const status=byId('caption-status'), viewport=byId('caption-lines'), follow=byId<HTMLButtonElement>('caption-follow');
  const attach=byId<HTMLButtonElement>('caption-import'), file=byId<HTMLInputElement>('caption-file'), retry=byId<HTMLButtonElement>('caption-retry');
  const encodingField=byId('caption-encoding-field'), encoding=byId<HTMLSelectElement>('caption-encoding');
  const reset=byId<HTMLButtonElement>('caption-reset'), search=byId<HTMLButtonElement>('caption-search');
  const picker=mountCaptionSearch(lyrics,track,search);
  const gallery=document.getElementById('gallery-lyrics');
  for(const area of [sheet,gallery,document.querySelector('.bar-lyric')]) {
    area?.addEventListener('contextmenu',event=>{
      if(!lyrics.id || (event.target instanceof Element && event.target.closest('input,select,summary')))return;
      event.preventDefault();picker.open();
    });
  }
  let failedImportTrack='';
  let held=false, timer=0, uploadTrack='', uploading=false;
  let visible=false,inView=false,parent:Element|null=null;
  const active=()=>visible && inView && !document.hidden;
  const list=new CaptionWindow(viewport,active,()=>{if(!held) center();});
  let described:LyricPlayback['state']|undefined,rendered:LyricPlayback['state']|undefined;
  let translate=setting(translationKey)!=='off';

  function center() {
    if (active()) list.mark(lyrics.index,true);
  }
  function resume() {
    window.clearTimeout(timer); held=false; follow.hidden=true;
    center();
  }
  function browse() {
    if (lyrics.state.kind!=='synced') return;
    held=true; follow.hidden=lyrics.index<0;
    window.clearTimeout(timer);
    timer=window.setTimeout(resume,5000);
  }
  function mark() {
    list.mark(lyrics.index,!held);
    if (held) follow.hidden=lyrics.index<0;
  }
  function showTranslation() {
    sheet.dataset.translation=translate?'on':'off';
    if(gallery)gallery.dataset.translation=sheet.dataset.translation;
    translation.setAttribute('aria-pressed',String(translate));
  }
  function clearRows() {
    clearTimeout(timer); held=false;
    follow.hidden=true; list.clear();
  }
  function describe() {
    described=lyrics.state;
    clearRows();
    source.value=lyrics.mode;
    const {kind,source:label,lines}=lyrics.state;
    encodingField.hidden=!lyrics.state.localEncoding && (!lyrics.id || lyrics.id!==failedImportTrack);
    encoding.value=lyrics.encoding;
    const messages={idle:'播放一首歌后显示字幕',loading:'正在读取歌词…',error:'未能读取歌词，请重试',missing:'暂无歌词，可在歌词选项中搜索或导入 LRC',instrumental:'纯音乐 · 无人声字幕',plain:'文本歌词 · 无时间轴',synced:'同步歌词'};
    const encodingMessages:Record<string,string>={
      unknown:'无法读取本地歌词，请选择 LRC 编码。',
      ambiguous:'本地歌词有多种可能的编码，请选择 LRC 编码。',
    };
    const message=encodingMessages[lyrics.state.localEncoding || ''] || messages[kind];
    status.textContent=[lyrics.state.selected?'手选版本':'',label,message].filter(Boolean).join(' · ');
    reset.hidden=!lyrics.state.selected;source.disabled=Boolean(lyrics.state.selected);search.disabled=!lyrics.id;
    retry.hidden=kind!=='error'; attach.disabled=!lyrics.id || uploading;
    translation.hidden=!lines.some(line=>line.translation);
    viewport.hidden=!lines.length;
  }

  source.onchange=()=>lyrics.setSource(source.value as SourceMode);
  reset.onclick=async()=>{
    const id=lyrics.id;reset.disabled=true;
    try {await bridgeFetch('captions-reset?'+new URLSearchParams({id}),{method:'POST'});lyrics.choiceChanged(id);}
    catch {if(lyrics.id===id)status.textContent='未能取消手选版本，请重试。';}
    finally {reset.disabled=false;}
  };
  encoding.onchange=()=>lyrics.setEncoding(encoding.value);
  function updateTranslation() {showTranslation(); list.reflow(true); if (!held) center();}
  translation.onclick=()=>{
    translate=!translate; saveSetting(translationKey,translate?'on':'off');
    updateTranslation();
  };
  window.addEventListener('storage',event=>{
    if (event.key===translationKey || event.key===null) {
      translate=setting(translationKey)!=='off'; updateTranslation();
    }
  });
  follow.onclick=resume; retry.onclick=()=>lyrics.reload();
  viewport.addEventListener('wheel',browse,{passive:true});
  viewport.addEventListener('pointerdown',browse);
  viewport.addEventListener('keydown',event=>{
    if (!['ArrowUp','ArrowDown','PageUp','PageDown','Home','End','Tab'].includes(event.key)) return;
    browse();
    const row=(event.target as HTMLElement).closest<HTMLElement>('[data-index]');
    if (row && list.moveFocus(Number(row.dataset.index),event.key,event.shiftKey)) event.preventDefault();
  });
  viewport.addEventListener('click',event=>{
    if(!(event.target as HTMLElement).closest('.caption-stamp'))return;
    const row=(event.target as HTMLElement).closest<HTMLElement>('[data-index]');
    if (!row) return;
    const time=lyrics.state.lines[Number(row.dataset.index)]?.at;
    if (time!=null) { clearTimeout(timer); held=false; follow.hidden=true; seek(time); }
  });
  attach.onclick=()=>{ uploadTrack=lyrics.id; file.value=''; file.click(); };
  file.onchange=async ()=>{
    const f=file.files?.[0],id=uploadTrack;
    if (!f || !id || lyrics.id!==id) return;
    if (f.size>512*1024) { status.textContent='LRC 文件需小于或等于 512 KiB。'; return; }
    uploading=true; attach.disabled=true;
    try {
      const query=new URLSearchParams({id,encoding:lyrics.encoding});
      await bridgeFetch('captions-import?'+query,{method:'POST',body:f});
      failedImportTrack='';
      lyrics.imported(id);
    } catch (error) {
      if (lyrics.id===id) {
        if (error instanceof BridgeError && error.status===422) {
          failedImportTrack=id; encodingField.hidden=false;
          status.textContent='未读到有效时间戳，请确认 LRC 编码后重新导入。';
        } else status.textContent='导入失败，请确认当前曲目后重试。';
      }
    } finally { uploading=false; attach.disabled=!lyrics.id; }
  };
  lyrics.onDocument=()=>{picker.trackChanged();queueMicrotask(sync);};
  lyrics.onLine=sync;
  new ResizeObserver(() => {
    if (active()) {
      list.reflow();
      if (!held) center();
    }
  }).observe(viewport);
  showTranslation();
  function sync() {
    if (!visible || document.hidden) return;
    if (described!==lyrics.state) describe();
    if (!inView || viewport.hidden) return;
    if (rendered!==lyrics.state) {
      list.setLines(lyrics.state.lines,lyrics.index);
      rendered=lyrics.state;
    }
    mark();
  }
  const intersection=new IntersectionObserver(([entry])=>{
    inView=entry.isIntersecting;
    sync();
  });
  document.addEventListener('visibilitychange',sync);
  return {setVisible(show:boolean) {
    if (show===visible && parent===sheet.parentElement) return;
    intersection.disconnect();
    if (!show && visible) {
      clearRows();
      rendered=described=undefined;
    }
    visible=show;inView=false;parent=sheet.parentElement;
    if (show) {sync();intersection.observe(viewport);}
  }};
}
