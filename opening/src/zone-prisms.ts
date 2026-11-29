import atlasUrl from './startup-prisms.webp';
import { paintPrism, prismPose, type Prism, type PrismSprite } from './prism-field';
import { bankCache } from './zone-scenery';
import {fieldChanges, isDarkField} from './field-mode';

export interface Zone { id: string; count: number; title?: string }
export interface Point { x: number; y: number }
export interface Camera extends Point { zoom: number }
export interface ZoneBank extends Zone, Point { radius: number }

const atlas = new Image();
let atlasReady:Promise<void>|undefined;
function loadAtlas() {
  if (!atlasReady) {
    atlas.src=atlasUrl;
    atlasReady=atlas.decode();
  }
  return atlasReady;
}
const slots = Array.from({length:81}, (_, i) => {
  const u = i % 9 - 4, v = Math.floor(i / 9) - 4;
  return {u, v, rank:u*u + 1.37*v*v + .9*Math.sin(i*13)};
}).sort((a,b) => a.rank-b.rank).slice(0,36);

function zonePillars(zone:ZoneBank):Prism[] {
  let seed=5381;
  for (const ch of zone.id) seed=(Math.imul(seed,33)^ch.charCodeAt(0))>>>0;
  const random=()=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
  const phase=random()*Math.PI*2;
  return slots.slice(0,zone.count).map(({u,v},i) => ({
    x:zone.x+22*(u*.88+v*.48), y:zone.y+22*(-u*.46+v*.75),
    width:i===0 ? 27 : 17+random()*7, depth:1,
    material:i===0 || i===24 ? 'red' : i===7 || i===19 ? 'charcoal' : 'opal',
    base:i===0 ? .4 : .18+.25*random(), phase:phase+u*.39+v*.54,
    frequency:.76+random()*.38, detail:random()*6.28, opacity:.73+.2*random(),
  }));
}

// Fill neighbouring map positions outwards. A new bank leaves earlier positions intact.
export function arrangeZones(zones:Zone[]):ZoneBank[] {
  const directions=[[0,1],[-1,1],[-1,0],[0,-1],[1,-1],[1,0]];
  let q=0,r=0,ring=0,side=0,step=0;
  return zones.map(zone => {
    const bank={...zone,x:q*310+r*155,y:r*207-q*31,radius:24+8*Math.sqrt(Math.min(36,zone.count))};
    if (ring) {
      q+=directions[side][0]; r+=directions[side][1];
      if (++step===ring) { step=0; side++; }
    }
    if (!ring || side===6) { ring++; q=ring; r=-ring; side=0; step=0; }
    return bank;
  });
}

type ViewBounds = { left:number; right:number; top:number; bottom:number };

function surveyMarks(view:ViewBounds, scale:number) {
  const stepX=82, stepY=52;
  const dot=1.15/scale, arm=3/scale;
  const marks=new Path2D();
  for (let row=Math.floor(view.top/stepY); row<=Math.ceil(view.bottom/stepY); row++) {
    const y=row*stepY, offset=(Math.abs(row)%2)*stepX/2;
    for (let col=Math.floor((view.left-offset)/stepX); col<=Math.ceil((view.right-offset)/stepX); col++) {
      const x=col*stepX+offset;
      if (row%4===0 && (col+row/4)%4===0) {
        marks.rect(x-arm,y-dot/2,arm*2,dot);
        marks.rect(x-dot/2,y-arm,dot,arm*2);
      } else {
        marks.rect(x-dot/2,y-dot/2,dot,dot);
      }
    }
  }
  return marks;
}

export function zoneField(canvas:HTMLCanvasElement, {mini=false,overview=false}={}) {
  const ctx=canvas.getContext('2d')!;
  const darkOverview=()=>overview && isDarkField();
  const groundLight=ctx.createRadialGradient(0,0,0,0,0,1);
  groundLight.addColorStop(0,'rgba(200,126,129,.24)');
  groundLight.addColorStop(.38,'rgba(132,111,119,.10)');
  groundLight.addColorStop(1,'rgba(132,111,119,0)');
  const touch=matchMedia('(pointer: coarse)');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const animatedMap=()=>overview && !mini && !reduced.matches;
  let banks:ZoneBank[]=[], tracks:Prism[][]=[];
  let scenery:ReturnType<typeof bankCache>|undefined;
  let camera:Camera={x:0,y:0,zoom:1};
  let width=1,height=1,dpr=1,visible=false,disposed=false,frame=0,lastFrame=0,t=0;
  let requestedAtlas=false,decoded=false,animationTimer=0;
  let bounds={left:0,right:0,top:0,bottom:0};
  const wave={crest:0,lift:0,width:0};
  const stamps:(PrismSprite & {material:Prism['material']})[]=[];
  const drawOrder:number[]=[];
  let changed:(()=>void)|undefined;
  let layoutDirty=true;
  let marks:Path2D|undefined;

  const base=()=>mini ? Math.min(width/740,height/340) : Math.max(.76,Math.min(1.55,width/1020,height/600));
  const scale=()=>base()*camera.zoom;
  const origin=()=>({x:width*.5, y:height*(mini ? .55 : .54)});
  function project(p:Point):Point {
    const o=origin(),s=scale(); return {x:o.x+(p.x-camera.x)*s,y:o.y+(p.y-camera.y)*s};
  }
  function unproject(p:Point):Point {
    const o=origin(),s=scale(); return {x:camera.x+(p.x-o.x)/s,y:camera.y+(p.y-o.y)/s};
  }
  function setCamera(next:Camera) {
    const zoom=Math.max(.42,Math.min(3.6,next.zoom));
    camera={zoom,x:Math.min(bounds.right+300,Math.max(bounds.left-300,next.x)),
      y:Math.min(bounds.bottom+210,Math.max(bounds.top-210,next.y))};
    layoutDirty=true; requestPaint();
  }
  function reset() {
    const x=(bounds.left+bounds.right)/2,y=(bounds.top+bounds.bottom)/2;
    const fit=Math.min(1,width*.83/(base()*(bounds.right-bounds.left+240)),
      height*.70/(base()*(bounds.bottom-bounds.top+180)));
    setCamera({x,y,zoom:Math.max(.63,fit)});
  }

  function drawScenery(view:ViewBounds,s:number,swayX:number,swayY:number,survey:boolean) {
    const {left,right,top,bottom}=view;
    if (survey) {
      ctx.fillStyle='rgba(158,177,183,.23)';
      ctx.fill(marks ??= surveyMarks(view,s));
    }
    // Adjacent stretches of the opening field share one ground plane with the song banks.
    const tileW=1150,tileH=710;
    ctx.lineWidth=.8/s; ctx.strokeStyle='rgba(88,106,122,.17)'; ctx.beginPath();
    for (let row=Math.floor((top-402)/tileH);row<=Math.ceil((bottom+408)/tileH);row++) {
      const dy=row*tileH, stagger=(Math.abs(row)%2)*tileW*.43;
      for (let col=Math.ceil((left-695-stagger)/tileW);col<=Math.floor((right+690-stagger)/tileW);col++) {
        const dx=col*tileW+stagger;
        if (dy+425<top || dy-420>bottom) continue;
        scenery?.draw(ctx,dx,dy,t,view,survey);
        if (survey) continue;
        for (const [gx,gy] of [[-315,-110],[265,-139],[143,161],[-459,246]]) {
          const x=gx+dx+swayX*.4,y=gy+dy+swayY*.4;
          ctx.moveTo(x-71,y);ctx.lineTo(x+65,y);ctx.moveTo(x,y-55);ctx.lineTo(x,y+48);
        }
      }
    }
    ctx.stroke();
  }
  function draw() {
    if (!atlas.naturalWidth) return;
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0,0,width,height);
    const o=origin(),s=scale();
    ctx.translate(o.x-camera.x*s,o.y-camera.y*s); ctx.scale(s,s);
    const left=camera.x-o.x/s,right=left+width/s,top=camera.y-o.y/s,bottom=top+height/s;
    const swayX=Math.sin(t*.16)*9, swayY=Math.sin(t*.18+.7)*6;
    const survey=darkOverview();
    drawOrder.length=0;
    function stage(p:Prism,x:number,y:number) {
      if (x<left-65 || x>right+80 || y<top-50 || y>bottom+115) return;
      prismPose(p,t,wave);
      const i=drawOrder.length;
      const stamp=stamps[i] ??= {x:0,y:0,scale:0,level:0,opacity:0,material:'opal'};
      stamp.x=x; stamp.y=y; stamp.scale=wave.width/27;
      stamp.level=Math.max(0,Math.min(31,wave.lift*31));
      const faceOpacity=survey && p.material==='opal' ? .34 : 1;
      stamp.opacity=p.opacity*(.76+.24*wave.crest)*faceOpacity;
      stamp.material=p.material; drawOrder.push(i);
    }
    drawScenery({left,right,top,bottom},s,swayX,swayY,survey);
    for (let i=0;i<banks.length;i++) {
      const bank=banks[i],r=bank.radius+100;
      if (bank.x+r<left || bank.x-r>right || bank.y+r<top || bank.y-r>bottom) continue;
      if (survey && bank.count>0) {
        ctx.save();
        ctx.translate(bank.x,bank.y+3); ctx.rotate(-.40);
        ctx.scale(bank.radius*2.3,bank.radius*1.1);
        ctx.fillStyle=groundLight; ctx.fillRect(-1,-1,2,2);
        ctx.restore();
      }
      for (const p of tracks[i]) stage(p,p.x+swayX*.42,p.y+swayY*.42);
    }
    drawOrder.sort((a,b)=>stamps[a].y-stamps[b].y);
    for (const shadow of [true,false]) {
      if (survey && shadow) continue;
      for (const i of drawOrder) {
        const stamp=stamps[i]; paintPrism(ctx,atlas,stamp,stamp.material,shadow);
      }
    }
    ctx.globalAlpha=1;
  }
  function tick(now:number) {
    frame=0;
    if (disposed || !visible || document.hidden) return;
    if (lastFrame && !reduced.matches && (animatedMap() || !touch.matches)) t+=Math.min(.25,(now-lastFrame)/1000);
    if (layoutDirty) { changed?.(); marks=undefined; layoutDirty=false; }
    lastFrame=now; draw();
    // Animate the visible zone map at a bounded rate; camera gestures can request an earlier frame.
    if (decoded && animatedMap()) animationTimer=window.setTimeout(requestPaint,1000/(touch.matches ? 8 : 15));
  }
  function requestPaint() {
    clearTimeout(animationTimer);
    if (!disposed && !frame && visible && !document.hidden) frame=requestAnimationFrame(tick);
  }
  function resize() {
    width=Math.max(1,canvas.clientWidth);height=Math.max(1,canvas.clientHeight);
    dpr=Math.min(devicePixelRatio || 1,mini ? 1.25 : 1.5,Math.sqrt((mini ? 600000 : 2100000)/(width*height)));
    canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
    layoutDirty=true; requestPaint();
  }
  const size=new ResizeObserver(resize); size.observe(canvas);resize();
  fieldChanges.addEventListener('change',requestPaint);
  function updateVisibility() {
    if (disposed) return;
    if (!visible || document.hidden) {
      scenery?.setActive(false);
      clearTimeout(animationTimer);cancelAnimationFrame(frame);frame=lastFrame=0;
      return;
    }
    if (!requestedAtlas) {
      requestedAtlas=true;
      void loadAtlas().then(()=>{decoded=true;updateVisibility();}).catch(()=>{});
    }
    if (decoded) {
      if (!scenery) {
        const touchAnimation=touch.matches && animatedMap();
        const still=reduced.matches || (touch.matches && !touchAnimation);
        const frames=still ? 1 : touchAnimation ? 4 : mini ? 8 : 12;
        const resolution=touchAnimation ? .5 : mini ? .56 : 1;
        scenery=bankCache(atlas,requestPaint,frames,resolution);
      }
      scenery.setActive(true);
    }
    requestPaint();
  }
  function refreshScenery() {
    scenery?.dispose();scenery=undefined;updateVisibility();
  }
  const visibility=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;updateVisibility();});
  visibility.observe(canvas);
  document.addEventListener('visibilitychange',updateVisibility);
  touch.addEventListener('change',refreshScenery);reduced.addEventListener('change',refreshScenery);
  return {
    get camera(){return {...camera};}, get scale(){return scale();},project,unproject,setCamera,reset,
    get banks(){return banks;},
    onChange(fn:()=>void){changed=fn;},
    setZones(zones:Zone[],fit:boolean) {
      banks=arrangeZones(zones);tracks=banks.map(zonePillars);
      bounds=banks.reduce((b,p)=>({left:Math.min(b.left,p.x),right:Math.max(b.right,p.x),
        top:Math.min(b.top,p.y),bottom:Math.max(b.bottom,p.y)}),{left:0,top:0,right:0,bottom:0});
      if (fit) reset(); else setCamera(camera);
    },
    dispose(){
      disposed=true;clearTimeout(animationTimer);cancelAnimationFrame(frame);scenery?.dispose();size.disconnect();visibility.disconnect();
      fieldChanges.removeEventListener('change',requestPaint);
      document.removeEventListener('visibilitychange',updateVisibility);
      touch.removeEventListener('change',refreshScenery);reduced.removeEventListener('change',refreshScenery);
    },
  };
}

