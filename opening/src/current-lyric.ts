import { bridgeFetch } from './foobar';
import { captionLines, firstCaptionAfter, type Caption, type CaptionDocument as Document } from '../caption-lines.mjs';
import {saveSetting,sourceKey,sourceMode,encodingKey,storedEncoding,encodings,type SourceMode} from './lyric-settings';
export { captionLines, type Caption } from '../caption-lines.mjs';
export {setting,saveSetting,type SourceMode} from './lyric-settings';

export type LyricsState = { kind:Document['kind']|'idle'|'loading'|'error'; source:string; lines:Caption[]; localEncoding?:string };
const importKey='strata.lyrics.imported';

export class LyricPlayback {
  id='';
  mode:SourceMode=sourceMode();
  encoding='auto';
  state:LyricsState={kind:'idle',source:'',lines:[]};
  index=-1;
  private time=0;
  private request?:AbortController;
  onDocument?:()=>void;
  onLine?:()=>void;
  constructor(private compact:HTMLElement) {
    window.addEventListener('storage',event=>{
      if (event.key===sourceKey) { this.mode=sourceMode(); this.reload(); }
      if (this.id && event.key===encodingKey(this.id)) { this.encoding=storedEncoding(this.id); this.reload(); }
      if (event.key===importKey && event.newValue?.startsWith(this.id+':')) this.reload();
    });
  }
  update(track:string,time:number) {
    this.time=time;
    if (track!==this.id) { this.id=track; this.encoding=storedEncoding(track); this.reload(); }
    else this.paint();
  }
  setSource(source:SourceMode) { this.mode=source; saveSetting(sourceKey,source); this.reload(); }
  setEncoding(value:string) {
    if (!this.id || !encodings.includes(value)) return;
    this.encoding=value; saveSetting(encodingKey(this.id),value);
    if (this.mode==='auto' || this.mode==='local') this.reload();
  }
  imported(id:string) {
    saveSetting(importKey,id+':'+Date.now());
    if (id!==this.id) return;
    if (this.mode==='lrclib' || this.mode==='netease') this.setSource('auto');
    else this.reload();
  }
  private show(state:LyricsState) {
    this.state=state;
    this.index=-1;
    this.compact.hidden=true; this.compact.textContent='';
    this.onDocument?.();
    this.paint();
  }
  reload() {
    this.request?.abort();
    this.show({kind:this.id?'loading':'idle',source:'',lines:[]});
    if (!this.id) return;
    const {signal}=this.request=new AbortController();
    const query=new URLSearchParams({id:this.id,source:this.mode});
    if ((this.mode==='auto' || this.mode==='local') && this.encoding!=='auto') query.set('encoding',this.encoding);
    void bridgeFetch('captions?'+query,{signal})
      .then(r=>r.json() as Promise<Document>).then(doc=>{
        if (signal.aborted) return;
        const lines=captionLines(doc);
        this.show({kind:doc.kind==='synced' && !lines.some(line=>line.text)?'missing':doc.kind,source:doc.source,lines,localEncoding:doc.localEncoding});
      }).catch(()=>{ if (!signal.aborted) this.show({kind:'error',source:'',lines:[]}); });
  }
  private paint() {
    if (this.state.kind!=='synced') return;
    const lines=this.state.lines;
    const next=firstCaptionAfter(lines,this.time);
    const i=lines[next-1]?.text?next-1:-1;
    if (i===this.index) return;
    this.index=i;
    this.compact.textContent=lines[i]?.text || '';
    this.compact.hidden=i<0;
    this.onLine?.();
  }
}
