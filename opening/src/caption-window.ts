import {clock} from './foobar';
import type {Caption} from './current-lyric';

// Keep variable-height rows in small pages. Measured page heights survive scrolling
// so the scrollbar can represent the whole document with two empty spacers.
const pageSize=12, estimatedRowHeight=44;

export class CaptionWindow {
  private lines:Caption[]=[];
  private indices:number[]=[];
  private heights:number[]=[];
  private pages=new Map<number,HTMLDivElement>();
  private before=document.createElement('div');
  private after=document.createElement('div');
  private current=-1;
  private frame=0;
  private width=0;
  private pageResize=new ResizeObserver(entries=>{
    if (!this.active() || !entries.some(entry=>{
      const p=Number((entry.target as HTMLElement).dataset.page);
      return this.pages.get(p)===entry.target && Math.abs(this.heights[p]-entry.contentRect.height)>.5;
    })) return;
    this.update(-1,true);
    this.resized();
  });

  constructor(private viewport:HTMLElement,private active:()=>boolean,private resized:()=>void) {
    this.before.ariaHidden=this.after.ariaHidden='true';
    viewport.setAttribute('role','list');
    viewport.addEventListener('scroll',()=>{
      if (!this.frame && this.pages.size) this.frame=requestAnimationFrame(()=>{
        this.frame=0;
        if (this.active()) this.update();
      });
    },{passive:true});
  }

  clear() {
    cancelAnimationFrame(this.frame);this.frame=0;
    this.pageResize.disconnect();
    this.pages.clear();this.indices=[];this.heights=[];this.lines=[];
    this.current=-1;this.viewport.replaceChildren();
  }

  setLines(lines:Caption[],current:number) {
    this.clear();
    this.lines=lines;
    lines.forEach((line,i)=>{if (line.text) this.indices.push(i);});
    if (!this.indices.length) return;
    this.resetEstimates();
    this.current=current;
    this.viewport.append(this.before,this.after);
    this.viewport.scrollTop=0;
    this.width=this.viewport.clientWidth;
    this.update(current);
  }

  private resetEstimates() {
    this.heights=Array.from({length:Math.ceil(this.indices.length/pageSize)},(_,p)=>
      Math.min(pageSize,this.indices.length-p*pageSize)*estimatedRowHeight);
  }

  private offset(page:number) {
    let y=0;
    for(let p=0;p<page;p++) y+=this.heights[p];
    return y;
  }

  private pageAt(y:number) {
    let p=0;
    while(p+1<this.heights.length && y>=this.heights[p]) y-=this.heights[p++];
    return p;
  }

  private ordinal(index:number) {
    let lo=0, hi=this.indices.length;
    while (lo<hi) {
      const mid=(lo+hi)>>>1;
      if (this.indices[mid]<index) lo=mid+1; else hi=mid;
    }
    return this.indices[lo]===index ? lo : -1;
  }

  private makePage(page:number) {
    const el=document.createElement('div');
    el.dataset.page=String(page);
    el.setAttribute('role','presentation');
    for(let ordinal=page*pageSize;ordinal<Math.min(this.indices.length,(page+1)*pageSize);ordinal++) {
      const index=this.indices[ordinal],line=this.lines[index];
      const row=document.createElement('div');
      row.className='caption-row';row.dataset.index=String(index);
      row.setAttribute('role','listitem');
      row.setAttribute('aria-posinset',String(ordinal+1));
      row.setAttribute('aria-setsize',String(this.indices.length));
      if (index===this.current) row.setAttribute('aria-current','true');
      if (line.at!==null) {
        const stamp=document.createElement('button');stamp.type='button';stamp.className='caption-stamp';
        stamp.textContent=clock(line.at);stamp.title='跳播到 '+stamp.textContent;
        stamp.setAttribute('aria-label',stamp.title);
        row.append(stamp);
      }
      const verse=document.createElement('span');verse.className='caption-verse';verse.textContent=line.text;
      if(line.translation) {const tr=document.createElement('small');tr.textContent=line.translation;verse.append(tr);}
      row.append(verse);el.append(row);
    }
    return el;
  }
  private row(index:number) {
    const at=this.ordinal(index);
    return at<0 ? undefined : this.pages.get(Math.floor(at/pageSize))?.children[at%pageSize] as HTMLElement|undefined;
  }

  private update(index=-1,remeasure=false) {
    if (!this.heights.length) return;
    const v=this.viewport, at=this.ordinal(index), height=v.clientHeight;
    const anchor=at>=0 ? Math.floor(at/pageSize) : this.pageAt(v.scrollTop);
    const oldTop=this.offset(anchor), scroll=v.scrollTop;
    let first=0,last=this.heights.length-1;
    if (this.indices.length>4*pageSize) {
      first=Math.max(0,anchor-1);
      last=Math.min(last,Math.max(anchor+1,this.pageAt((at<0?scroll:oldTop)+height)+1));
    }
    if (!remeasure && this.pages.size===last-first+1 && this.pages.has(first) && this.pages.has(last)) return;
    // A translated or wrapped page can change height. Preserve the top page's
    // viewport offset when adjacent estimates are replaced by measured heights.
    for(const [p,el] of this.pages) if(p<first || p>last) {
      if (el.contains(document.activeElement)) v.focus({preventScroll:true});
      this.pageResize.unobserve(el);el.remove();this.pages.delete(p);
    }
    let next:Element=this.after;
    for(let p=last;p>=first;p--) {
      let el=this.pages.get(p);
      if(!el) {
        el=this.makePage(p);this.pages.set(p,el);
        v.insertBefore(el,next);this.pageResize.observe(el);
      }
      next=el;
    }
    for(const [p,el] of this.pages) this.heights[p]=el.getBoundingClientRect().height;
    this.before.style.height=this.offset(first)+'px';
    this.after.style.height=(this.offset(this.heights.length)-this.offset(last+1))+'px';
    if(at<0) v.scrollTop=scroll+this.offset(anchor)-oldTop;
  }

  reflow(force=false) {
    if (!this.pages.size) return;
    const width=this.viewport.clientWidth;
    if (force || this.width!==width) {
      const oldTop=this.viewport.scrollTop,anchor=this.pageAt(oldTop),within=oldTop-this.offset(anchor);
      this.resetEstimates();
      this.before.style.height=this.offset(Math.min(...this.pages.keys()))+'px';
      this.after.style.height=(this.offset(this.heights.length)-this.offset(Math.max(...this.pages.keys())+1))+'px';
      this.viewport.scrollTop=this.offset(anchor)+within;
    }
    this.update(-1,true);
    this.width=width;
  }

  mark(index:number,follow:boolean) {
    if (this.current!==index) {
      this.row(this.current)?.removeAttribute('aria-current');
      this.current=index;
      this.row(index)?.setAttribute('aria-current','true');
    }
    if (follow && index>=0) {
      this.update(index);
      const row=this.row(index);
      if(row) this.viewport.scrollTop+=row.getBoundingClientRect().top-this.viewport.getBoundingClientRect().top-
        (this.viewport.clientHeight-row.offsetHeight)/2;
    }
  }

  moveFocus(index:number,key:string,shift:boolean) {
    const at=this.ordinal(index);
    if (at<0 || this.lines[index].at===null) return false;
    let dest:number;
    if(key==='Home') dest=0;
    else if(key==='End') dest=this.indices.length-1;
    else if (key==='ArrowUp' || key==='ArrowDown' || key==='Tab') {
      dest=at+(key==='ArrowUp' || (key==='Tab' && shift) ? -1 : 1);
      if(key==='Tab' && this.row(this.indices[dest])) return false;
    } else return false;
    if(dest<0 || dest>=this.indices.length) return false;
    const target=this.indices[dest];
    this.update(target);
    const row=this.row(target)!;
    const v=this.viewport, bounds=v.getBoundingClientRect(),r=row.getBoundingClientRect();
    if(r.top<bounds.top) v.scrollTop+=r.top-bounds.top;
    else if(r.bottom>bounds.bottom) v.scrollTop+=r.bottom-bounds.bottom;
    row.querySelector('button')?.focus({preventScroll:true});
    return true;
  }
}

