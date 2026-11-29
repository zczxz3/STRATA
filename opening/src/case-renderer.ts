import layout from './rhine-room/layout.json';
import { axes, camera, canvasPen, clamp, fit, mapPoint, nearest, modulo, smooth, type Corners, type Face, type Point } from './archive-rack';
import { dressCase, printAlbum, printRestingCase, sleeveCorners } from './case-print';
import { loadShelfArt } from './shelf-art';
import { createInspectionSurface, inspectionAngle, inspectionFrame } from './inspection-surface';
import {isDarkField,shelfLighting} from './field-mode';
import type { ShelfAlbum, ShelfColumn } from './album-shelf';
import { rackSlotOccupied } from './rack-slots';

const urls=import.meta.glob(['./rhine-room/sel.webp','./rhine-room/rest-L0-*.webp','./rhine-room/inspect-00.webp'],{eager:true,query:'?url&no-inline',import:'default'}) as Record<string,string>;
const roomImages = new Map<string, HTMLImageElement>();
function roomImage(url: string) {
  let image = roomImages.get(url);
  if (!image) {
    image = new Image();
    image.addEventListener('error', () => { roomImages.delete(url); roomReady=undefined; }, {once:true});
    image.src = url; roomImages.set(url, image);
  }
  return image;
}
let roomReady: Promise<void> | undefined;
export function prepareCaseRoom() {
  return roomReady ??= Promise.all(Object.entries(urls)
    .filter(([path]) => !path.endsWith('/inspect-00.webp'))
    .map(([,url]) => roomImage(url).decode().catch(() => {}))).then(() => {});
}
export interface RackTransfer {
  layers: TransferLayer[];
  paintLift: (height:number, cleared:number)=>void;
  showPlate: ()=>void;
}
export type ShelfArt = (column:number,row:number)=>HTMLImageElement|undefined;
interface CasePosition { column:number; row:number; album:string; selected:boolean; distance:number; quad:Point[]; cover:Point[]; slip:Point[]; art?:HTMLImageElement }
export interface TransferLayer {
  image:HTMLCanvasElement; rect:DOMRect; box:CasePosition;
}
interface LiftPlan { slots: Map<number,Set<number>>; height:number }
interface RoomFrame { hits:Hit[]; anchor:Point; portrait:boolean; plan?:LiftPlan; layers?:TransferLayer[]; transfer?:RackTransfer }
interface RackItem {
  c:number; r:number; ci:number; ri:number; s:number; loc:number; x:number; y:number; z:number;
  dist:number; hover:number; occupied:boolean; hero:boolean;
}
type Pose = 'side'|'top'|'front'|'haze';
export interface Slot { column:number; row:number }
export interface Hit extends Slot { poly:Point[]; occupied:boolean; order:number }
export interface RoomState {
  columns:ShelfColumn[]; column:number; row:number; colAt:number; rowAt:number;
  slotC?:number; slotR?:number;
  lift:number; reveal:number; hovered:Slot|null; hoverStrength:number;
  waveColumn:number; waveRow:number;
  inMotion?:boolean;
}
const lightRows=new Map<number,number[][]>();
for (const [s,p,light] of layout.light) {
  const samples=lightRows.get(s) || []; samples.push([p,light]); lightRows.set(s,samples);
}
for (const samples of lightRows.values()) samples.sort((a,b)=>a[0]-b[0]);
function shelfLight(s:number,p:number) {
  const sample=(row:number) => {
    const list=lightRows.get(row)!;
    let i=0; while (i<list.length-1 && p>list[i+1][0]) i++;
    const a=list[i],b=list[i+1];
    return b ? a[1]+(b[1]-a[1])*clamp((p-a[0])/(b[0]-a[0])) : a[1];
  };
  const loc=clamp(s,-1,7), lo=Math.floor(loc), hi=Math.ceil(loc);
  return sample(lo)*(1-loc+lo)+sample(hi)*(loc-lo);
}

function outline(P:Corners):Point[] {
  const {A,B,C,D}=P;
  return [D,[B[0]+D[0]-A[0],B[1]+D[1]-A[1]],B,
    [B[0]+C[0]-A[0],B[1]+C[1]-A[1]],C,[C[0]+D[0]-A[0],C[1]+D[1]-A[1]]];
}

// Each moving case gets its own sprite. Keep the stationary rows between them
// in draw order so the case edges emerge from behind the correct neighbours.
function nearbyCases(items:RackItem[], cam:ReturnType<typeof camera>, w:number,h:number) {
  const visible=items.map((item,index)=>({item,index,distance:Math.hypot(item.s*2.5,item.loc)}))
    .filter(({item,distance})=>{
      if (item.hero) return true;
      if (!item.occupied || distance>7) return false;
      const {x,y,z,hover}=item, points=outline(cam.corners(x,y,z+hover));
      return points.some(p=>p[0]>0) && points.some(p=>p[0]<w) && points.some(p=>p[1]>0) && points.some(p=>p[1]<h);
    }).sort((a,b)=>Number(b.item.hero)-Number(a.item.hero) || a.distance-b.distance);
  const logicalSlots=new Set<string>();
  return visible.filter(({item})=>{
    const key=item.ci+'/'+item.ri;
    if(logicalSlots.has(key))return false;
    logicalSlots.add(key); return true;
  }).slice(0,13);
}
function airborneSleeve(item:RackItem, cam:ReturnType<typeof camera>, columns:ShelfColumn[], distance:number):TransferLayer {
  const P=cam.corners(item.x,item.y,item.z+item.hover), points=outline(P);
  const xs=points.map(p=>p[0]), ys=points.map(p=>p[1]);
  const width=Math.max(...xs)-Math.min(...xs), height=Math.max(...ys)-Math.min(...ys);
  const pad=Math.ceil(Math.max(width,height)*.09)+2;
  const rect=new DOMRect(Math.floor(Math.min(...xs))-pad,Math.floor(Math.min(...ys))-pad,
    Math.ceil(width)+2*pad+1,Math.ceil(height)+2*pad+1);
  const pose=item.hero ? layout.sel : layout.rest;
  const matrix=fit(axes.front.map(k=>pose.fit[k]),axes.front.map(k=>P[k]));
  const image=document.createElement('canvas'), ctx=canvasPen(image,rect.width,rect.height);
  ctx.translate(-rect.x,-rect.y);
  return {image,rect,box:{column:item.ci,row:item.ri,album:columns[item.ci].albums[item.ri].key,selected:item.hero,distance,
    quad:(['A','B','E','C'] as const).map(k=>mapPoint(matrix,pose.fit[k])),
    cover:pose.cover.map(p=>mapPoint(matrix,p)),slip:sleeveCorners(pose.cover).map(p=>mapPoint(matrix,p))}};
}

export function createCaseRenderer(canvas:HTMLCanvasElement, wake:()=>void) {
  const surface=createInspectionSurface(wake);
  let lighting=shelfLighting();
  const images=new Map<string,HTMLImageElement>(), tones=new Map<string,HTMLCanvasElement>();
  const sleeves=new Map<ShelfAlbum,{print:HTMLCanvasElement; art?:HTMLImageElement; load:AbortController}>();
  function updateSleeves(nearby:ReturnType<typeof nearbyCases>,columns:ShelfColumn[],column:number,row:number,artAt?:ShelfArt) {
    const visible=new Set<ShelfAlbum>();
    function prepare(ci:number,ri:number) {
      const album=columns[ci].albums[ri];
      if(visible.has(album))return;
      visible.add(album);
      const seed=artAt?.(ci,ri);
      const prior=sleeves.get(album);
      if (prior && (!seed || prior.art===seed)) {
        sleeves.delete(album); sleeves.set(album,prior);
        return;
      }
      prior?.load.abort();
      const sleeve={print:printRestingCase(album,seed),art:seed,load:new AbortController()};
      sleeves.set(album,sleeve);
      if (!seed && (album.art || album.bundled)) void loadShelfArt(album.art,album.bundled,sleeve.load.signal).then(image=>{
        if (!image || sleeve.load.signal.aborted) return;
        sleeve.art=image; sleeve.print=printRestingCase(album,image); wake();
      });
    }
    prepare(column,row);
    for (const {item} of nearby) prepare(item.ci,item.ri);
    // Keep a small return path behind the visible cases while browsing or inspecting.
    for (const [album,sleeve] of sleeves) {
      if (sleeves.size<=20)break;
      if(!visible.has(album)){sleeve.load.abort(); sleeves.delete(album);}
    }
  }
  let disposed=false, selected:ShelfAlbum|undefined;
  let printed:ReturnType<typeof printAlbum>|undefined;
  let selectedArt:HTMLImageElement|undefined;
  let standing:HTMLCanvasElement|undefined, reading:HTMLCanvasElement|undefined;
  let selectedSlot='', clearingSince=0;
  const fading=new Map<string,{shell:HTMLCanvasElement; from:number; since:number}>();
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  function compose() {
    const sel=images.get('sel'), inspect=images.get('inspect-00');
    standing=printed && sel ? dressCase(printed,sel,false) : undefined;
    reading=printed && inspect ? dressCase(printed,inspect,true) : undefined;
    wake();
  }
  function load(key:string, url:string) {
    const image=roomImage(url);
    const loaded=()=>{ if (!disposed) { images.set(key,image); if (key==='sel'||key==='inspect-00') compose(); else wake(); } };
    if (image.complete && image.naturalWidth) loaded();
    else image.addEventListener('load', loaded, {once:true});
  }
  const detailPath='./rhine-room/inspect-00.webp';
  let detailRequested=false;
  for (const [path,url] of Object.entries(urls)) {
    if (path!==detailPath) load(path.split('/').pop()!.replace('.webp',''),url);
  }
  function select(album:ShelfAlbum, seed?:HTMLImageElement) {
    if (selected?.key===album.key && selected.title===album.title && selected.artist===album.artist &&
        selected.art===album.art && selected.fileNo===album.fileNo && selected.bundled===album.bundled &&
        selected.count===album.count && selected.seconds===album.seconds && selected.date===album.date && selected.genre===album.genre && selected.codec===album.codec && (!seed || selectedArt===seed)) return;
    selected=album;
    selectedArt=seed;
    printed=printAlbum(album,seed); compose();
  }

  // Quantise only the texture tint, never the box position. Cache the small face
  // rasters so depth mist and the sampled studio light do not require per-frame filters.
  function texture(face:Pose, fog:number, light:number) {
    const original=images.get('rest-L0-'+face);
    if (!original) return;
    const mist=Math.round(fog*9), illumination=Math.round(clamp(light,-48,48)/12);
    const id=face+'/'+mist+'/'+illumination;
    let out=tones.get(id);
    if (!out) {
      out=document.createElement('canvas');
      const scale=Math.min(1,400/original.height); out.width=Math.max(1,Math.round(original.width*scale)); out.height=Math.round(original.height*scale);
      const ctx=out.getContext('2d')!;
      if(isDarkField()) ctx.filter='brightness(.32)';
      ctx.drawImage(original,0,0,out.width,out.height);ctx.filter='none';
      ctx.globalCompositeOperation='source-atop';
      if (illumination) {
        ctx.fillStyle=illumination>0 ? 'white' : 'black'; ctx.globalAlpha=Math.abs(illumination)*.065;
        ctx.fillRect(0,0,out.width,out.height);
      }
      ctx.fillStyle=lighting.floor; ctx.globalAlpha=mist/9; ctx.fillRect(0,0,out.width,out.height);
      tones.set(id,out);
    }
    return out;
  }

  function render(w:number,h:number,state:RoomState, pass:'rack'|'locate'|'lift'|'split'|'plate',
    artAt?:ShelfArt, plan?:LiftPlan, height=0, cleared=0):RoomFrame {
    const {columns,colAt,rowAt,column,row,lift,reveal,hovered,hoverStrength,waveColumn,waveRow}=state;
    const album=columns[column].albums[row], now=performance.now();
    const focusC=state.slotC ?? nearest(column,colAt,columns.length);
    const focusR=state.slotR ?? nearest(row,rowAt,columns[column].albums.length);
    const key=JSON.stringify([focusC,focusR,album.key]);
    if (key!==selectedSlot) {
      if (standing && selectedSlot) fading.set(selectedSlot,{shell:standing,from:clamp((now-clearingSince)/190),since:now});
      const prior=fading.get(key);
      const visible=prior ? prior.from*clamp(1-(now-prior.since)/190) : 0;
      clearingSince=selectedSlot ? now-visible*190 : now-190;
      selectedSlot=key; fading.delete(key);
    }
    const clear=pass!=='rack' || reduced.matches ? 1 : smooth(clamp((now-clearingSince)/190));
    for (const [k,item] of fading) if (reduced.matches || now-item.since>=190) fading.delete(k);
    if (clear<1 || fading.size) wake();
    const follow=height*(.88+.12*height);
    const cam=camera(w,h,((plan?.height ?? 0)*.90+5.5)*follow,Math.atan2(5.5*follow,layout.sel.depth)), {dx,dy,wave}=layout;
    const hits:Hit[]=[];
    let anchor:Point=[w*.33,h*.42];
    const centerCol=Math.round(colAt), centerRow=Math.round(rowAt);
    const cases:RackItem[]=[];
    for (let c=centerCol-2;reveal<1 && c<=centerCol+7;c++) {
      const s=c-colAt, ci=modulo(c,columns.length), group=columns[ci], count=group.albums.length;
      for (let r=centerRow-42;r<=centerRow+30;r++) {
        const loc=r-rowAt, ri=modulo(r,count);
        const hero=c===focusC && r===focusR;
        const occupied=hero || rackSlotOccupied(c,r,colAt,rowAt,columns.length,count);
        const x=s*dx, y=-loc*dy;
        const dist=cam.depth(x,y,0);
        if (dist<8) continue;
        const cs=c-waveColumn, rs=r-waveRow;
        const swell=wave.h*Math.exp(-((rs/wave.r)**2+(cs/wave.c)**2));
        const prominence=Math.exp(-7*(cs*cs+rs*rs));
        const rises=occupied && plan?.slots.get(c)?.has(r);
        const z=swell+layout.pick*prominence+(hero ? lift*.78 : 0)+(rises ? plan!.height*height : 0);
        const base=cam.project(x,y,z+layout.box[2]/2);
        const margin=cam.scale*31000/dist;
        if (base[0]<-margin || base[0]>w+margin || base[1]<-margin || base[1]>h+margin) continue;
        const hover=hovered ? .57*hoverStrength*Math.exp(-((c-hovered.column)**2)*3-((r-hovered.row)**2)/6) : 0;
        cases.push({c,r,s,loc,x,y,z,dist,hover,occupied,hero,ci,ri});
      }
    }
    cases.sort((a,b)=>b.dist-a.dist);
    const nearby=nearbyCases(cases,cam,w,h);
    if (pass==='locate') {
      const slots=new Map<number,Set<number>>();
      for (const {item} of nearby) {
        if (!slots.has(item.c)) slots.set(item.c,new Set());
        slots.get(item.c)!.add(item.r);
      }
      // The lowest travelling base must clear the highest surrounding case
      // before there can be any sideways travel or opening of the faces.
      const top=Math.max(...cases.map(item=>item.z+item.hover))+layout.box[2];
      const low=Math.min(...nearby.map(({item})=>item.z+item.hover));
      return {hits,anchor,portrait:cam.portrait,plan:nearby.length ? {slots,height:top-low+.6} : undefined};
    }
    const base=canvasPen(canvas,w,h);
    if (reveal<1) {
      base.fillStyle=lighting.floor; base.fillRect(0,0,w,h);
    }
    let pen=base;
    if (pass!=='plate') {
      updateSleeves(nearby,columns,column,row,artAt);
      select(album,sleeves.get(album)?.art);
    }
    const layers:TransferLayer[]=[];
    const projectFace=(P:Corners,face:Face,pose:typeof layout.rest|typeof layout.sel)=>{
      const keys=axes[face]; return fit(keys.map(key=>pose.fit[key]),keys.map(key=>P[key]));
    };
    const paint=(m:DOMMatrix, img:CanvasImageSource, box:number[], alpha=1)=>{
      if(alpha<=0) return;
      if(pen===base) {
        // Cull the complete projected sprite, including the baked shadow beyond the case.
        const [x,y,bw,bh]=box, cx=x+bw/2,cy=y+bh/2;
        const px=m.a*cx+m.c*cy+m.e,py=m.b*cx+m.d*cy+m.f;
        const rx=(Math.abs(m.a)*bw+Math.abs(m.c)*bh)/2+1,ry=(Math.abs(m.b)*bw+Math.abs(m.d)*bh)/2+1;
        if(px+rx<0 || px-rx>w || py+ry<0 || py-ry>h) return;
      }
      pen.save(); pen.globalAlpha=alpha; pen.transform(m.a,m.b,m.c,m.d,m.e,m.f);
      pen.drawImage(img,box[0],box[1],box[2],box[3]); pen.restore();
    };
    const fields:Face[]=['side','top','front'];
    for (const [order,item] of cases.entries()) {
      const {c,r,s,loc,x,y,z,dist,hover,hero,occupied}=item;
      const travelling=occupied && plan?.slots.get(c)?.has(r);
      if (travelling && pass==='plate') continue;
      pen=base;
      if (travelling && pass==='split') {
        const layer=airborneSleeve(item,cam,columns,Math.hypot(s*2.5,loc));
        layers.push(layer); pen=layer.image.getContext('2d')!;
      }
      const P=cam.corners(x,y,z+hover);
      const mist=clamp(layout.fog.veil+((Math.max(0,dist-layout.fog.start)/layout.fog.depth)**2),0,.96);
      const fog=travelling ? mist : mist+(.95-mist)*cleared*.80;
      const light=shelfLight(s,loc);
      const haze=smooth(clamp((s-1.5)/2));
      const rest=layout.rest;
      const prior=pass==='rack' && occupied && !hero && fading.size ? fading.get(JSON.stringify([c,r,columns[item.ci].albums[item.ri].key])) : undefined;
      const shell=hero ? standing : prior?.shell;
      const clarity=hero ? clear : prior ? prior.from*(1-smooth(clamp((now-prior.since)/190))) : 0;
      if (!shell || clarity<1) {
        for (const face of fields) {
          const img=texture(face,fog,light), layer=rest.layers[face];
          if (img && haze<1) paint(projectFace(P,face,rest),img,[...layer.off,...layer.size]);
        }
        const insert=occupied ? sleeves.get(columns[item.ci].albums[item.ri]) : undefined;
        if (insert) paint(projectFace(P,'front',rest),insert.print,[0,0,...rest.size]);
        if (haze>0) {
          const img=texture('haze',fog,light);
          if (img) paint(projectFace(P,'front',rest),img,[...rest.haze.off,...rest.haze.size],haze);
        }
      }
      if (shell && clarity>0) {
        const m=projectFace(P,'front',layout.sel);
        paint(m,shell,[0,0,...layout.sel.size],clarity*(hero ? 1-reveal : 1));
        if (hero) anchor=mapPoint(m,layout.sel.cover[1]);
      }
      const poly=outline(hover ? cam.corners(x,y,z) : P);
      hits.push({column:c,row:r,poly,occupied,order});
    }
    pen=base;

    if (reveal>0) {
      if (!detailRequested) {
        detailRequested=true;
        load('inspect-00',urls[detailPath]);
      }
      pen.save();pen.globalAlpha=reveal;pen.drawImage(surface.image(w,h,cam.portrait),0,0,w,h);
      const [left,top,bw,bh]=layout.inspect.crop;
      const shot=inspectionFrame(w,h,cam.portrait);
      const m=new DOMMatrix().translate(shot.x,shot.y).rotate(-inspectionAngle*180/Math.PI)
        .scale(shot.width/bw,shot.height/bh).translate(-bw/2,-bh/2);
      pen.transform(m.a,m.b,m.c,m.d,m.e,m.f);
      if (!reading && printed) reading=dressCase(printed,undefined,true);
      if (reading) pen.drawImage(reading,0,0,bw,bh);
      pen.restore();
      const [x,y]=layout.inspect.cover[1],pin=mapPoint(m,[x-left,y-top]);
      anchor=[anchor[0]+(pin[0]-anchor[0])*reveal,anchor[1]+(pin[1]-anchor[1])*reveal];
      if (reveal>.45) {
        hits.length=0;
        hits.push({column:focusC,row:focusR,
          occupied:true,order:1,poly:[[0,0],[bw,0],[bw,bh],[0,bh]].map(p=>mapPoint(m,p))});
      }
    }
    for (const {box} of layers) box.art=box.selected ? selectedArt : sleeves.get(columns[box.column].albums[box.row])?.art;
    return {hits,anchor,portrait:cam.portrait,layers};
  }
  function draw(w:number,h:number,state:RoomState, extract:boolean|'plate'=false, artAt?:ShelfArt):RoomFrame {
    if(lighting!==shelfLighting()) {lighting=shelfLighting();tones.clear();}
    if (!extract) return render(w,h,state,'rack',artAt);
    const {plan}=render(w,h,state,'locate');
    if (!plan) return render(w,h,state,'rack',artAt);
    if (extract==='plate') return render(w,h,state,'plate',artAt,plan,1,1);
    const air=render(w,h,state,'split',artAt,plan,1,1);
    const plate=document.createElement('canvas');
    plate.width=canvas.width; plate.height=canvas.height;
    plate.getContext('2d')!.drawImage(canvas,0,0);
    const rest=render(w,h,state,'lift',artAt,plan);
    let lastHeight=0,lastCleared=0;
    return {...rest,transfer:{layers:air.layers!,paintLift(height,cleared) {
      if (lastHeight===height && lastCleared===cleared) return;
      render(w,h,state,'lift',artAt,plan,height,cleared);
      lastHeight=height; lastCleared=cleared;
    },showPlate() {
      if (lastHeight===-1) return;
      const pen=canvas.getContext('2d')!;
      pen.save(); pen.resetTransform(); pen.drawImage(plate,0,0); pen.restore();
      lastHeight=-1;
    }}};
  }
  return {draw,dispose() { disposed=true; surface.dispose(); for (const s of sleeves.values()) s.load.abort(); sleeves.clear(); tones.clear(); images.clear(); }};
}

export function paintVacatedRack(canvas:HTMLCanvasElement,w:number,h:number,columns:ShelfColumn[],column:number,row:number) {
  const renderer=createCaseRenderer(canvas,()=>{});
  try {
    renderer.draw(w,h,{columns,column,row,colAt:column,rowAt:row,waveColumn:column,waveRow:row,
      lift:0,reveal:0,hovered:null,hoverStrength:0},'plate');
  } finally { renderer.dispose(); }
}
