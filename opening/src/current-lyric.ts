import { bridgeFetch } from './foobar';
import { captionLines, firstCaptionAfter, type Caption, type CaptionDocument as Document } from '../caption-lines.mjs';
import {saveSetting,sourceKey,sourceMode,encodingKey,storedEncoding,encodings,type SourceMode} from './lyric-settings';
export { captionLines, type Caption } from '../caption-lines.mjs';
export {setting,saveSetting,type SourceMode} from './lyric-settings';

export type LyricsState = { kind:Document['kind']|'idle'|'loading'|'error'; source:string; lines:Caption[]; localEncoding?:string; selected?:boolean };
const importKey='strata.lyrics.imported';

export class LyricPlayback {
  id='';
  mode:SourceMode=sourceMode();
  encoding='auto';
  state:LyricsState={kind:'idle',source:'',lines:[]};
  index=-1;
  private segment?:number;
  private time=0;
  private request?:AbortController;
  onDocument?:()=>void;
  onLine?:()=>void;
  constructor(private compact:HTMLElement,private showCue?:(kind:LyricsState['kind'],before?:Caption,current?:Caption,after?:Caption)=>void) {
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
    if(id===this.id && (this.mode==='lrclib' || this.mode==='netease')) {
      this.mode='auto';saveSetting(sourceKey,'auto');
    }
    this.choiceChanged(id);
  }
  choiceChanged(id:string) {
    saveSetting(importKey,id+':'+Date.now());
    if (id===this.id)this.reload();
  }
  private show(state:LyricsState) {
    this.state=state;
    this.index=-1;
    this.segment=undefined;
    this.compact.hidden=true; this.compact.textContent='';
    if (state.kind!=='synced') this.showCue?.(state.kind);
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
        this.show({kind:doc.kind==='synced' && !lines.some(line=>line.text)?'missing':doc.kind,source:doc.source,lines,localEncoding:doc.localEncoding,selected:doc.selected});
      }).catch(()=>{ if (!signal.aborted) this.show({kind:'error',source:'',lines:[]}); });
  }
  private paint() {
    if (this.state.kind!=='synced') return;
    const lines=this.state.lines;
    const segment=firstCaptionAfter(lines,this.time)-1;
    if (segment===this.segment) return;
    this.segment=segment;
    const current=lines[segment]?.text ? lines[segment] : undefined;
    this.index=current ? segment : -1;
    this.compact.textContent=current?.text || '';
    this.compact.hidden=!current;
    if (this.showCue) {
      let before=segment-1, after=segment+1;
      while (current && before>=0 && !lines[before].text) before--;
      while (after<lines.length && !lines[after].text) after++;
      this.showCue('synced',current ? lines[before] : undefined,current,lines[after]);
    }
    this.onLine?.();
  }
}

