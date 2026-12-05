import {bridgeFetch, clock, type DesktopTrack} from './foobar';
import {captionLines, type LyricPlayback} from './current-lyric';
import type {CaptionDocument} from '../caption-lines.mjs';
import './caption-search.css';

type Candidate={id:string;title:string;artist:string;album:string;duration:number;kind?:CaptionDocument['kind']};
const kinds={synced:'同步歌词',plain:'文本歌词',instrumental:'纯音乐',missing:'此版本暂无歌词'};

function describeVersion(doc:CaptionDocument) {
  const lines=captionLines(doc).filter(line=>line.text);
  const translated=lines.findIndex(line=>line.translation);
  const chinese=lines.findIndex(line=>/\p{Script=Han}/u.test(line.translation) &&
    !/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(line.translation));
  const label=[kinds[doc.kind],chinese>=0?'含中文译词':translated>=0?'含译词':''].filter(Boolean).join(' · ');
  const start=chinese>=0?chinese:Math.max(0,translated);
  return {kind:doc.kind,label,sample:lines.slice(start,start+8)};
}

export function mountCaptionSearch(lyrics:LyricPlayback, track:()=>DesktopTrack|null|undefined, trigger:HTMLButtonElement) {
  const dialog=document.createElement('dialog');
  dialog.id='lyric-picker';dialog.setAttribute('aria-labelledby','lyric-picker-title');
  dialog.innerHTML=`<header><h2 id="lyric-picker-title">搜索歌词</h2><button type="button" data-close aria-label="关闭搜索歌词">×</button></header>
    <form role="search"><select aria-label="搜索来源"><option value="lrclib">LRCLIB</option><option value="ne">网易云音乐</option><option value="qq">QQ 音乐</option><option value="kg">酷狗音乐</option></select>
    <input type="search" aria-label="歌名或歌手" placeholder="歌名或歌手" maxlength="256" required><button>搜索</button></form>
    <p role="status"></p><div class="lyric-matches" aria-label="候选版本" role="group"></div>
    <section class="lyric-preview" hidden aria-label="歌词预览"><h3></h3><pre tabindex="0"></pre></section>
    <footer><button type="button" data-apply disabled>使用此版本</button></footer>`;
  document.body.append(dialog);
  const find=<T extends HTMLElement>(selector:string)=>dialog.querySelector<T>(selector)!;
  const form=find<HTMLFormElement>('form'),query=find<HTMLInputElement>('input'),provider=find<HTMLSelectElement>('select');
  const status=find('p'),list=find('.lyric-matches'),preview=find('section'),content=find('pre'),heading=find('h3');
  const apply=find<HTMLButtonElement>('[data-apply]'),close=find<HTMLButtonElement>('[data-close]');
  let request:AbortController|undefined, observer:IntersectionObserver|undefined;
  let trackId='',selected='',saving=false;

  function params() {return new URLSearchParams({id:trackId,provider:provider.value});}
  function resetPreview() {
    selected='';apply.disabled=true;preview.hidden=true;content.textContent='';
  }
  function stopSearch() {observer?.disconnect();request?.abort();}
  function showMatches(rows:Candidate[],signal:AbortSignal) {
    const loads=new Map<HTMLButtonElement,()=>Promise<ReturnType<typeof describeVersion>>>();
    const visible=new Set<HTMLButtonElement>();
    let checking=false,active:HTMLButtonElement|undefined;
    // Check visible alternatives one at a time. Clicking any row starts its preview immediately.
    async function checkVisible() {
      if(checking)return;
      checking=true;
      try {
        for(const button of visible) {
          visible.delete(button);
          if(signal.aborted)break;
          try {await loads.get(button)!();} catch { /* A click can retry a failed lookup. */ }
        }
      } finally {checking=false;}
    }
    observer=new IntersectionObserver(entries=>{
      if(signal.aborted)return;
      for(const entry of entries) {
        const button=entry.target as HTMLButtonElement;
        if(entry.isIntersecting)visible.add(button);else visible.delete(button);
      }
      void checkVisible();
    },{root:list});
    const current=track();
    const preferred=(current?.online?.provider===provider.value && rows.find(row=>row.id===current.online?.id))
      || rows.find(row=>row.title===current?.title && row.album===current.album) || rows[0];
    let initial:HTMLButtonElement|undefined;
    for(const row of rows) {
      const button=document.createElement('button');button.type='button';button.setAttribute('aria-pressed','false');
      const title=document.createElement('strong'),details=document.createElement('small');
      const meta=[row.artist,row.album,row.duration>0?clock(row.duration):''].filter(Boolean);
      title.textContent=row.title;details.textContent=[...meta,row.kind?kinds[row.kind]:''].filter(Boolean).join(' · ');
      const args=params();args.set('candidate',row.id);
      let pending:Promise<ReturnType<typeof describeVersion>>|undefined;
      function load() {
        pending??=bridgeFetch('captions-preview?'+args,{signal})
          .then(response=>response.json() as Promise<CaptionDocument>).then(doc=>{
            const version=describeVersion(doc);
            if(!signal.aborted)details.textContent=[...meta,version.label].join(' · ');
            return version;
          }).catch(error=>{pending=undefined;throw error;});
        return pending;
      }
      button.onclick=async()=>{
        active?.setAttribute('aria-pressed','false');active=button;button.setAttribute('aria-pressed','true');
        resetPreview();preview.hidden=false;content.hidden=true;heading.textContent='正在读取此版本…';
        try {
          const version=await load();
          if(signal.aborted || active!==button)return;
          heading.textContent=row.title+' · '+version.label;
          content.textContent=version.sample.map(line=>(line.at===null?'':clock(line.at)+'  ')+line.text+
            (line.translation?'\n'+line.translation:'')).join('\n');
          content.scrollTop=0;content.hidden=!content.textContent;
          if(version.kind!=='missing'){selected=row.id;apply.disabled=false;}
        } catch {if(!signal.aborted && active===button)heading.textContent='未能读取这个版本，请重新选择或更换来源。';}
      };
      loads.set(button,load);button.append(title,details);list.append(button);observer.observe(button);
      if(row===preferred)initial=button;
    }
    initial?.click();
  }
  async function search() {
    stopSearch();const {signal}=request=new AbortController();resetPreview();list.replaceChildren();list.scrollTop=0;
    const term=query.value.trim();
    if(!term){status.textContent='请输入歌名或歌手。';query.focus();return;}
    const args=params();args.set('q',term);status.textContent='正在搜索…';
    try {
      const rows:Candidate[]=await (await bridgeFetch('captions-search?'+args,{signal})).json();
      if(signal.aborted)return;
      status.textContent=rows.length?'找到 '+rows.length+' 个版本。':'没有找到匹配版本，可修改关键词或更换来源。';
      if(rows.length)showMatches(rows,signal);
    } catch {if(!signal.aborted)status.textContent='搜索来源暂时不可用，请重试或更换来源。';}
  }
  function open() {
    const current=track();
    if(!current || current.id!==lyrics.id || dialog.open || saving)return;
    trackId=current.id;query.value=[current.title,current.artist].filter(Boolean).join(' ').slice(0,256);
    provider.value=current.online?.provider || (lyrics.mode==='netease'?'ne':'lrclib');
    dialog.showModal();query.focus();void search();
  }
  trigger.onclick=open;
  form.onsubmit=event=>{event.preventDefault();if(!saving)void search();};
  provider.onchange=()=>void search();close.onclick=()=>dialog.close();
  dialog.oncancel=event=>{if(saving)event.preventDefault();};
  dialog.onclose=()=>{if(!dialog.open){stopSearch();trackId='';}};
  apply.onclick=async()=>{
    if(!selected || trackId!==lyrics.id || saving)return;
    const id=trackId,args=params();args.set('candidate',selected);
    saving=true;form.inert=list.inert=true;close.disabled=apply.disabled=true;
    try {
      await bridgeFetch('captions-select?'+args,{method:'POST'});
      lyrics.choiceChanged(id);if(dialog.open)dialog.close();
    } catch {if(dialog.open)status.textContent='未能保存此版本，请确认当前曲目后重试。';}
    finally {saving=false;form.inert=list.inert=false;close.disabled=apply.disabled=false;}
  };
  return {open,trackChanged(){if(dialog.open && trackId!==lyrics.id)dialog.close();}};
}
