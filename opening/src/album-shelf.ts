import { clamp, contains, modulo, nearest, smooth, type Point } from './archive-rack';
import { createCaseRenderer, type Hit, type Slot, type ShelfArt } from './case-renderer';
import { drawTracking, drawRackMap } from './rack-markings';
import {fieldChanges} from './field-mode';
import type { SolidShelf } from './solid-shelf';

export interface ShelfAlbum { key:string; fileNo:number; title:string; artist:string; art?:string; bundled?:boolean; count?:number; seconds?:number; date?:string; genre?:string; codec?:string }
export interface ShelfColumn { key:string; title:string; albums:ShelfAlbum[] }
type Axis = 'column'|'row';
const liftTime=.18, revealTime=.22, openTime=liftTime+revealTime;

function spring(value=0) {
  return {value, velocity:0};
}
function advance(s:ReturnType<typeof spring>, target:number, dt:number, rate:number, immediate:boolean) {
  const delta=s.value-target, decay=Math.exp(-rate*dt), t=(s.velocity+rate*delta)*dt;
  s.value=target+(delta+t)*decay; s.velocity=(s.velocity-rate*t)*decay;
  if (immediate || (Math.abs(s.value-target)<.002 && Math.abs(s.velocity)<.025)) {
    s.value=target; s.velocity=0;
  }
  return s.value!==target;
}

export function mountShelf(stage:HTMLElement, select:(column:number,row?:number)=>void,
  move:(axis:Axis,direction:number)=>void, inspect:()=>void, playAlbum:(key:string)=>void,
  rackMap=document.querySelector<HTMLCanvasElement>('#rack-map'), solid?:()=>SolidShelf|undefined) {
  const buttons=stage.querySelector<HTMLElement>('#case-buttons, [data-case-buttons]')!;
  const canvas=stage.querySelector<HTMLCanvasElement>('.empty-slots')!;
  const tracking=stage.parentElement!.querySelector<HTMLCanvasElement>('.rack-tracking')!;
  const label=stage.parentElement!.querySelector<HTMLElement>('.album-label')!;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const col=spring(), slot=spring(), waveC=spring(), waveR=spring(), hover=spring(), hoverC=spring(), hoverR=spring();
  let columns:ShelfColumn[]=[], column=0, row=0, colTarget=0,rowTarget=0;
  let open=false, travel=0, armed=false, raf=0, previous:number|undefined, width=0,height=0;
  let renderer:ReturnType<typeof createCaseRenderer>|undefined, hits:Hit[]=[];
  let shown=false;
  let pointer:Point|null=null, hoverTarget:Slot|null=null, waitForPointerMove=false, lastWheel=-Infinity;
  let pendingHover:{slot:Slot;point:Point;timer:number}|undefined;
  let gesture:{id:number; start:Point; hit:Hit|null; dragged:boolean; axis?:Axis; origin:number}|null=null;
  let lastTap:{key:string;time:number; point:Point}|null=null, timer=0;
  const accessible=new Map<string,{button:HTMLButtonElement;poly?:Point[]}>();
  let mapX=NaN, mapY=NaN;
  let surroundReveal=-1;
  let buttonsDirty=true;
  let lastLine:{pin:Point;end:Point;reveal:number;portrait:boolean}|undefined;
  let frozen=false;
  let pickedSlot:Slot|undefined;
  function restingSlot(records:ShelfColumn[], c:number, r:number) {
    return {
      slotC:nearest(c,colTarget,records.length),
      slotR:nearest(r,rowTarget,records[c].albums.length),
    };
  }
  function selectSlot(c:number,r:number) {
    // show() runs inside select. Keep the exact clicked copy, including at a wrap.
    pickedSlot={column:c,row:r};
    const ci=modulo(c,columns.length);
    try { select(ci,modulo(r,columns[ci].albums.length)); }
    finally { pickedSlot=undefined; }
  }
  function wake() { if (shown && !raf && !frozen) raf=requestAnimationFrame(draw); }
  function point(e:PointerEvent):Point { const r=stage.getBoundingClientRect(); return [e.clientX-r.left,e.clientY-r.top]; }
  function pick(p:Point) {
    for (let i=hits.length-1;i>=0;i--) if (contains(hits[i].poly,...p)) return hits[i];
    return null;
  }
  function clearTap() { clearTimeout(timer); lastTap=null; armed=false; }
  function clearHover() {
    if (pendingHover) clearTimeout(pendingHover.timer);
    pendingHover=undefined;
    if (hoverTarget) {hoverTarget=null; wake();}
  }
  function aimHover(hit:Hit|null) {
    if (!hit?.occupied || !pointer || !shown || frozen || open || gesture || waitForPointerMove || travel>0) {
      clearHover(); return;
    }
    if (hoverTarget?.column===hit.column && hoverTarget.row===hit.row) return;
    if (pendingHover?.slot.column===hit.column && pendingHover.slot.row===hit.row &&
        pointer[0]===pendingHover.point[0] && pointer[1]===pendingHover.point[1]) return;
    clearHover();
    // Crossing a row updates the cursor immediately. Lift the glass only when
    // the pointer rests on one case, so sweeping past sleeves leaves them still.
    pendingHover={slot:hit,point:pointer,timer:window.setTimeout(()=>{
      pendingHover=undefined;
      const current=pointer && pick(pointer);
      if (!shown || frozen || open || gesture || waitForPointerMove || travel>0 || !current?.occupied) return;
      if (current.column!==hit.column || current.row!==hit.row) {aimHover(current);return;}
      if (hover.value<.001) {hoverC.value=hit.column; hoverR.value=hit.row;}
      hoverTarget=hit; wake();
    },105)};
  }
  function syncButtons() {
    const present=new Set<string>();
    for (const hit of hits) {
      if (!hit.occupied) continue;
      const c=modulo(hit.column,columns.length), r=modulo(hit.row,columns[c].albums.length);
      const album=columns[c].albums[r], current=hit.column===colTarget && hit.row===rowTarget;
      if (open && !current) continue;
      const id=hit.column+'/'+hit.row;
      present.add(id);
      let entry=accessible.get(id);
      if (!entry) {
        const button=document.createElement('button'); button.type='button'; button.className='case-button'; button.tabIndex=-1;
        buttons.append(button); entry={button}; accessible.set(id,entry);
      }
      const b=entry.button;
      if(b.dataset.column!==String(c))b.dataset.column=String(c);
      if(b.dataset.index!==String(r))b.dataset.index=String(r);
      if(b.dataset.slotColumn!==String(hit.column))b.dataset.slotColumn=String(hit.column);
      if(b.dataset.slotRow!==String(hit.row))b.dataset.slotRow=String(hit.row);
      // A screen reader only needs one entry per album in this column.
      const copy=hit.column!==nearest(c,colTarget,columns.length) || hit.row!==nearest(r,rowTarget,columns[c].albums.length);
      if(copy && !b.hasAttribute('aria-hidden'))b.setAttribute('aria-hidden','true');
      if(!copy && b.hasAttribute('aria-hidden'))b.removeAttribute('aria-hidden');
      const caption=(current ? (open?'放回原位 / Return to slot':'抽出查看 / Access file'):'选中专辑 / Select album')+' · '+album.title;
      if(b.getAttribute('aria-label')!==caption)b.setAttribute('aria-label',caption);
      if(b.style.zIndex!==String(hit.order+1))b.style.zIndex=String(hit.order+1);
      const last=entry.poly;
      if(last && last.length===hit.poly.length && hit.poly.every(([x,y],i)=>x===last[i][0] && y===last[i][1]))continue;
      entry.poly=hit.poly;
      const xs=hit.poly.map(p=>p[0]),ys=hit.poly.map(p=>p[1]),left=Math.min(...xs),top=Math.min(...ys);
      const w=Math.max(1,Math.max(...xs)-left),h=Math.max(1,Math.max(...ys)-top);
      Object.assign(b.style,{left:left+'px',top:top+'px',width:w+'px',height:h+'px',
        clipPath:'polygon('+hit.poly.map(([x,y])=>((x-left)/w*100)+'% '+((y-top)/h*100)+'%').join(',')+')'});
    }
    for (const [id,entry] of accessible) if (!present.has(id)) { entry.button.remove(); accessible.delete(id); }
  }
  function draw(now:number, extract=false, art?:ShelfArt) {
    raf=0;
    const room=solid?.() || renderer;
    if (!shown || !room || !width || !height || !columns.length) { previous=undefined; return; }
    // Start from the pose on screen. Time asleep between gestures is not part of the return.
    const dt=previous===undefined ? 0 : Math.max(0,(now-previous)/1000); previous=now;
    const stageRect=tracking?.offsetWidth && label ? stage.getBoundingClientRect() : null;
    const labelRect=stageRect ? label.getBoundingClientRect() : null;
    let moving=false;
    function step(s:ReturnType<typeof spring>,target:number,rate:number) {
      if (advance(s,target,dt,rate,reduced.matches)) moving=true;
    }
    if (gesture?.axis!=='column') step(col,colTarget,16);
    if (gesture?.axis!=='row') step(slot,rowTarget,16);
    step(waveC,colTarget,11); step(waveR,rowTarget,11);
    const target=open ? openTime : armed ? liftTime : 0;
    // The first leg lifts the sleeve over the lip, the second brings it into view.
    // Advance in seconds so a late frame can cross the boundary in either direction.
    travel=reduced.matches ? target : travel<target ? Math.min(target,travel+dt) : Math.max(target,travel-dt);
    const lift=smooth(clamp(travel/liftTime)),reveal=smooth(clamp((travel-liftTime)/revealTime));
    step(hover,(hoverTarget && !open && !gesture) ? 1 : 0,18);
    if (hoverTarget) { step(hoverC,hoverTarget.column,19); step(hoverR,hoverTarget.row,19); }
    if(rackMap && mapWidth && mapHeight && (mapX!==col.value || mapY!==slot.value)){
      drawRackMap(rackMap,columns,col.value,slot.value,colTarget,rowTarget);
      mapX=col.value; mapY=slot.value;
    }
    const frame=room.draw(width,height,{columns,column,row,slotC:colTarget,slotR:rowTarget,colAt:col.value,rowAt:slot.value,lift,reveal,
      inMotion:moving || travel!==target || !!gesture?.axis,
      hovered:hover.value>.001 ? {column:hoverC.value,row:hoverR.value}:null,hoverStrength:hover.value,waveColumn:waveC.value,waveRow:waveR.value},extract,art);
    hits=frame.hits;
    // Reacquire the pointer after landing. The returning sleeve crosses other
    // slots on screen and should not raise each neighbour along its path.
    const underPointer=pointer && pick(pointer);
    if (!hoverTarget) aimHover(underPointer);
    stage.style.cursor=underPointer?.occupied ? 'pointer' : gesture?.axis ? 'grabbing' : 'default';
    // Pointer gestures pick from this frame's polygons directly. The transparent
    // accessibility buttons need new geometry only on selection and at rest.
    if (buttonsDirty || (!moving && travel===target && !gesture?.axis)) {
      syncButtons(); buttonsDirty=false;
    }
    if (surroundReveal!==reveal) {
      stage.parentElement!.style.setProperty('--rack-surround',String(1-reveal));
      surroundReveal=reveal;
    }
    if (tracking && stageRect && labelRect) {
      const end:Point=[frame.portrait ? labelRect.right-stageRect.left+8 : labelRect.left-stageRect.left-10,
        labelRect.top-stageRect.top+labelRect.height/2];
      if (!lastLine || lastLine.reveal!==reveal || lastLine.portrait!==frame.portrait ||
          frame.anchor[0]!==lastLine.pin[0] || frame.anchor[1]!==lastLine.pin[1] ||
          end[0]!==lastLine.end[0] || end[1]!==lastLine.end[1]) {
        drawTracking(tracking,frame.anchor,width,height,end,frame.portrait,reveal);
        lastLine={pin:frame.anchor,end,reveal,portrait:frame.portrait};
      }
    }
    if (moving || travel!==target) wake();
    if (!raf) previous=undefined;
    return frame.transfer;
  }
  let mapWidth=0,mapHeight=0;
  function measure() {
    width=stage.clientWidth; height=stage.clientHeight;
    mapWidth=rackMap?.clientWidth ?? 0; mapHeight=rackMap?.clientHeight ?? 0;
    mapX=NaN; lastLine=undefined; buttonsDirty=true; wake();
  }
  const observer=new ResizeObserver(()=>{
    if(width!==stage.clientWidth || height!==stage.clientHeight ||
       mapWidth!==(rackMap?.clientWidth ?? 0) || mapHeight!==(rackMap?.clientHeight ?? 0)) measure();
  });
  observer.observe(stage);
  if(rackMap)observer.observe(rackMap);
  reduced.addEventListener('change',wake);
  fieldChanges.addEventListener('change',measure);

  function tap(hit:Hit|null, p:Point, mouse:boolean) {
    if (open) { inspect(); return; }
    if (mouse && lastTap && performance.now()-lastTap.time<320 && Math.hypot(p[0]-lastTap.point[0],p[1]-lastTap.point[1])<12) {
      const key=lastTap.key; clearTap(); playAlbum(key); wake(); return;
    }
    clearTap();
    if (!hit) return;
    const c=modulo(hit.column,columns.length), group=columns[c], r=modulo(hit.row,group.albums.length);
    if (!hit.occupied) {
      if (hit.column!==nearest(c,col.value,columns.length)) return;
      const count=group.albums.length, first=Math.floor(slot.value-count/2)+1;
      const closest=modulo(clamp(hit.row,first,first+count-1),count);
      if (c!==column || closest!==row) select(c,closest);
      return;
    }
    const key=group.albums[r].key;
    if (mouse) lastTap={key,time:performance.now(),point:p};
    if (hit.column!==colTarget || hit.row!==rowTarget) selectSlot(hit.column,hit.row);
    else if (mouse) {
      armed=true; wake();
      timer=window.setTimeout(()=>{ clearTap(); if (shown && !open && columns[column]?.albums[row]?.key===key) inspect(); wake(); },320);
    } else inspect();
  }
  buttons.addEventListener('click',e=>{
    if (e.detail!==0 || !(e.target instanceof HTMLButtonElement)) return;
    const c=Number(e.target.dataset.slotColumn),r=Number(e.target.dataset.slotRow);
    if (c===colTarget && r===rowTarget) inspect(); else selectSlot(c,r);
  });
  stage.addEventListener('pointerdown',e=>{
    if (!e.isPrimary || e.button!==0 || !shown) return;
    const start=point(e);
    clearHover();
    gesture={id:e.pointerId,start,hit:pick(start),dragged:false,origin:0};
    stage.focus({preventScroll:true}); stage.setPointerCapture(e.pointerId); wake();
  });
  stage.addEventListener('pointermove',e=>{
    if (!shown || !e.isPrimary) return;
    const p=point(e);
    if(!pointer || p[0]!==pointer[0] || p[1]!==pointer[1])waitForPointerMove=false;
    pointer=e.pointerType==='touch' ? null:p;
    if (!gesture) {
      const hit=pointer && pick(pointer);
      stage.style.cursor=hit?.occupied ? 'pointer' : 'default';
      aimHover(hit);
      return;
    }
    if (gesture.id!==e.pointerId || !columns.length) return;
    const dx=p[0]-gesture.start[0],dy=p[1]-gesture.start[1];
    if (!gesture.dragged && Math.max(Math.abs(dx),Math.abs(dy))>8) {
      clearTap(); gesture.hit=null; gesture.dragged=true;
      const axis=Math.abs(dx)>=Math.abs(dy) || columns.length===1 ? 'row':'column';
      const count=axis==='row' ? columns[column].albums.length : columns.length;
      if (!open && count>1) {
        gesture.axis=axis;
        gesture.origin=axis==='column' ? colTarget:rowTarget;
      }
    }
    if (!gesture.axis || open) return;
    const across=gesture.axis==='row', distance=across && (columns.length>1 || Math.abs(dx)>=Math.abs(dy)) ? dx:dy;
    const at=across ? slot:col, value=gesture.origin-distance/clamp((across?width:height)*.17,65,150);
    if (value===at.value) return;
    at.value=value; at.velocity=0;
    const next=modulo(Math.round(value),across ? columns[column].albums.length : columns.length);
    if (across && next!==row) selectSlot(colTarget,Math.round(value));
    if (!across && next!==column) select(next);
    wake();
  });
  function release(e:PointerEvent) {
    if (!gesture || gesture.id!==e.pointerId) return;
    const g=gesture; gesture=null;
    if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
    if (e.type==='pointerup' && !g.dragged) tap(g.hit,point(e),e.pointerType==='mouse');
    if (e.pointerType==='touch') pointer=null;
    wake();
  }
  stage.addEventListener('pointerup',release);
  stage.addEventListener('pointercancel',release);
  stage.addEventListener('lostpointercapture',release);
  stage.addEventListener('pointerleave',()=>{pointer=null;clearHover();});
  stage.addEventListener('wheel',e=>{
    if (open || e.ctrlKey || !columns.length) return;
    const axis:Axis=e.shiftKey && columns.length>1 ? 'column':'row';
    if ((axis==='column' ? columns.length:columns[column].albums.length)<2) return;
    const d=Math.abs(e.deltaX)>Math.abs(e.deltaY) ? e.deltaX:e.deltaY;
    if (!d) return;
    e.preventDefault();
    if (performance.now()-lastWheel<160) return;
    clearTap(); lastWheel=performance.now(); move(axis,Math.sign(d));
  },{passive:false});
  return {
    restingSlot,
    freeze() {clearTap(); clearHover(); frozen=true;cancelAnimationFrame(raf);raf=0;previous=undefined;},
    extractCase(art?:ShelfArt) {
      clearTap(); clearHover(); frozen=true; cancelAnimationFrame(raf); previous=undefined;
      width=stage.clientWidth; height=stage.clientHeight;
      return draw(performance.now(),true,art);
    },
    show(records:ShelfColumn[],c:number,r:number,detail:boolean,step?:{axis:Axis;delta:number}) {
      // A case sliding under a stationary cursor is not a new hover gesture.
      if(open && !detail)waitForPointerMove=true;
      clearHover();
      const wasShown=shown, firstShow=!columns.length;
      columns=records; column=c; row=r; open=detail;
      mapX=NaN; buttonsDirty=true;
      if (!shown) {
        shown=true;
        if (!solid?.()) renderer??=createCaseRenderer(canvas,wake);
        previous=undefined; travel=detail?openTime:0;
      }
      const target=firstShow ? {slotC:c,slotR:r} : restingSlot(records,c,r);
      if (gesture?.axis==='column') target.slotC=nearest(c,col.value,columns.length);
      colTarget=pickedSlot?.column ?? (step?.axis==='column' ? colTarget+step.delta : target.slotC);
      rowTarget=pickedSlot?.row ?? (step?.axis==='row' ? rowTarget+step.delta : target.slotR);
      if (!wasShown) {
        col.value=waveC.value=colTarget; slot.value=waveR.value=rowTarget;
      }
      if (frozen) {
        frozen=false; width=stage.clientWidth; height=stage.clientHeight;
        draw(performance.now());
      } else measure();
    },
    dispose() { this.hide(); renderer?.dispose(); renderer=undefined; observer.disconnect(); reduced.removeEventListener('change',wake); fieldChanges.removeEventListener('change',measure); },
    hide() {
      shown=false; previous=undefined; waitForPointerMove=false;
      clearTap(); clearHover(); frozen=false; cancelAnimationFrame(raf); raf=0; pointer=null; gesture=null; hits=[];
      buttons.replaceChildren(); accessible.clear();
      for (const s of [col,slot,waveC,waveR,hover,hoverC,hoverR]) { s.value=0; s.velocity=0; }
    }
  };
}
