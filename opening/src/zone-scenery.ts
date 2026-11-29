import { makePrismBanks, paintPrism, prismPose } from './prism-field';
import {isDarkField} from './field-mode';

// Store the distant banks' height poses once. Panning and zooming then move a few
// textured banks, while playlist pillars still use the full-resolution opening atlas.
function prepareBanks(frames:number,resolution:number) {
  const columns=Math.min(4,frames);
  return makePrismBanks().map(prisms=>{
    const left=Math.floor(Math.min(...prisms.map(p=>p.x-4*p.width*p.depth))),
      top=Math.floor(Math.min(...prisms.map(p=>p.y-6*p.width*p.depth)));
    const width=Math.ceil(Math.max(...prisms.map(p=>p.x+3*p.width*p.depth))-left),
      height=Math.ceil(Math.max(...prisms.map(p=>p.y+3*p.width*p.depth))-top);
    const sw=Math.ceil(width*resolution),sh=Math.ceil(height*resolution);
    const sheet=document.createElement('canvas');
    sheet.width=sw*columns; sheet.height=sh*Math.ceil(frames/columns);
    return {prisms,left,top,width,height,sw,sh,sheet,ctx:sheet.getContext('2d')!,ready:0};
  }).sort((a,b)=>(a.top+a.height*.5)-(b.top+b.height*.5));
}

export function bankCache(atlas:HTMLImageElement,invalidate:()=>void,frames:number,resolution:number) {
  const columns=Math.min(4,frames);
  const banks=prepareBanks(frames,resolution),wave={crest:0,lift:0,width:0};
  let position=0,timer=0,disposed=false,active=false;
  function bake(index:number) {
    const frame=Math.floor(index/banks.length),bank=banks[index%banks.length];
    const {ctx,prisms,left,top,width,height,sw,sh}=bank;
    const x=frame%columns*sw,y=Math.floor(frame/columns)*sh;
    ctx.save(); ctx.beginPath();ctx.rect(x,y,sw,sh);ctx.clip();
    ctx.translate(x,y);ctx.scale(sw/width,sh/height);ctx.translate(-left,-top);
    const t=frame*4.95/Math.max(1,frames-1);
    const poses=prisms.map(p=>{
      prismPose(p,t,wave);
      return {x:p.x,y:p.y,scale:wave.width/27,level:Math.max(0,Math.min(31,wave.lift*31)),
        opacity:p.opacity*.92*(.76+.24*wave.crest)};
    });
    for (const shadow of [true,false]) for (const pose of poses) paintPrism(ctx,atlas,pose,'opal',shadow);
    ctx.restore();bank.ready++;
  }
  // Also time-slice the first view. A cold cache should never monopolise a gesture.
  function batch() {
    if (disposed || !active || document.hidden) return;
    const start=performance.now(),total=banks.length*frames;
    do { bake(position++); } while (position<total && performance.now()-start<3);
    invalidate();
    if (position<total) timer=window.setTimeout(batch,12);
  }
  function setActive(next:boolean) {
    if (active===next) return;
    active=next;
    clearTimeout(timer);
    if (active && !disposed && position<banks.length*frames) timer=window.setTimeout(batch,0);
  }
  return {
    setActive,
    draw(ctx:CanvasRenderingContext2D,dx:number,dy:number,t:number,view:{left:number;top:number;right:number;bottom:number},emphasizeEdges:boolean) {
      const distantOpacity=isDarkField() ? .36 : 1;
      for (const b of banks) {
        if (!b.ready) continue;
        const depth=b.prisms[0].depth;
        const x=b.left-500+dx+Math.sin(t*.16)*9*depth,y=b.top-282+dy+Math.sin(t*.18+.7)*6*depth;
        if (x>view.right || x+b.width<view.left || y>view.bottom || y+b.height<view.top) continue;
        let opacity=distantOpacity;
        if (emphasizeEdges) {
          // Keep the same moving banks in both fields. Bring up their edges around the dark map.
          const nx=(2*x+b.width-view.left-view.right)/(view.right-view.left);
          const ny=(2*y+b.height-view.top-view.bottom)/(view.bottom-view.top);
          const edge=Math.min(1,Math.max(0,(Math.max(Math.abs(nx),Math.abs(ny))-.28)/.66));
          opacity=.065+.26*edge*edge*(3-2*edge);
        }
        // Ease back through the same poses at either end so the ambient wave loops seamlessly.
        const phase=(1-Math.cos(t*.46))*.5*(frames-1);
        const lo=Math.min(b.ready-1,Math.floor(phase)),hi=Math.min(b.ready-1,lo+1);
        const f=hi===lo ? 0 : phase-lo;
        function stamp(frame:number,alpha:number) {
          ctx.globalAlpha=alpha*opacity;
          ctx.drawImage(b.sheet,frame%columns*b.sw,Math.floor(frame/columns)*b.sh,
            b.sw,b.sh,x,y,b.width,b.height);
        }
        if (f<.015) stamp(lo,1);
        else if (f>.985) stamp(hi,1);
        else {stamp(lo,(1-f)/(1-.53*f));stamp(hi,f);}
      }
      ctx.globalAlpha=1;
    },
    dispose(){
      disposed=true;clearTimeout(timer);
      for (const bank of banks) bank.sheet.width=bank.sheet.height=1;
    },
  };
}

