import { clamp, smooth, type Point } from './archive-rack';
import type { RackTransfer, TransferLayer } from './case-renderer';

// Project the four corners of a rectangular print onto the photographed case.
// A bounding-box scale loses the rake and the far edge of the shelf.
function project(quad: Point[], width: number, height: number) {
  const [a,b,c,d] = quad;
  const bx=b[0]-c[0], by=b[1]-c[1], dx=d[0]-c[0], dy=d[1]-c[1];
  const ex=a[0]-b[0]+c[0]-d[0], ey=a[1]-b[1]+c[1]-d[1];
  const det=bx*dy-dx*by, g=(ex*dy-dx*ey)/det, h=(bx*ey-ex*by)/det;
  return new DOMMatrix([
    (b[0]-a[0]+g*b[0])/width,(b[1]-a[1]+g*b[1])/width,0,g/width,
    (d[0]-a[0]+h*d[0])/height,(d[1]-a[1]+h*d[1])/height,0,h/height,
    0,0,1,0, a[0],a[1],0,1
  ]);
}

function carryPrint(el:HTMLElement, rackArea:Point[], rackToTile:DOMMatrix, tile:DOMRect, layer:TransferLayer) {
  const bounds=el.getBoundingClientRect(), w=bounds.width, h=bounds.height;
  const start=rackArea.map(([x,y]):Point=>{
    const p=rackToTile.transformPoint({x,y});
    return [p.x/p.w+tile.left-bounds.left,p.y/p.w+tile.top-bounds.top];
  });
  const end:Point[]=[[0,0],[w,0],[w,h],[0,h]];
  // Strip baked ink from the photographed plastic. Only the live cover and
  // slip occupy these two windows as their four registration points move.
  const {image,rect}=layer, pen=image.getContext('2d')!;
  pen.save(); pen.setTransform(image.width/rect.width,0,0,image.height/rect.height,0,0);
  pen.translate(-rect.x,-rect.y); pen.globalCompositeOperation='destination-out';
  pen.beginPath(); pen.moveTo(...rackArea[0]); for (const point of rackArea.slice(1)) pen.lineTo(...point);
  pen.closePath(); pen.fill(); pen.lineWidth=2; pen.stroke(); pen.restore();
  return {
    paint(t:number) {
      const quad=start.map(([x,y],i):Point=>[x+(end[i][0]-x)*t,y+(end[i][1]-y)*t]);
      el.style.transform=project(quad,w,h).toString();
    },
    dispose() { el.style.removeProperty('transform'); }
  };
}

function movingCase(flight:HTMLElement, slot:DOMRect, pane:DOMRect, layer:TransferLayer, box:HTMLButtonElement) {
  const {quad,selected,distance}=layer.box;
  const {image,rect}=layer, tile=box.getBoundingClientRect(), {width:w,height:h}=tile;
  const start=quad.map(([x,y]):Point=>[x+slot.left-tile.left,y+slot.top-tile.top]);
  const end:Point[]=[[0,0],[w,0],[w,h],[0,h]];
  const center:Point=[0,0];
  for (const [x,y] of start) { center[0]+=x/4; center[1]+=y/4; }
  const delay=selected ? 0 : .035+.09*clamp(distance/7);
  const sleeve=document.createElement('div');
  sleeve.className='flat-case '+(selected ? 'travelling-case' : 'travelling-neighbour');
  Object.assign(sleeve.dataset,box.dataset);
  if (selected) sleeve.setAttribute('aria-current','true');
  Object.assign(sleeve.style,{left:tile.left-slot.left+'px',top:tile.top-slot.top+'px',width:w+'px',height:h+'px'});
  const surface=box.querySelector<HTMLElement>('.flat-plastic')!;
  const local=quad.map(([x,y]):Point=>[x-rect.x,y-rect.y]);
  const flatten=new DOMMatrix().scale(w,h).multiply(project(local,1,1).inverse());
  image.className='travelling-sleeve';
  Object.assign(image.style,{width:rect.width+'px',height:rect.height+'px',transform:flatten.toString()});
  const rackToTile=project(quad,w,h).inverse();
  const cover=carryPrint(surface.querySelector('.flat-cover')!,layer.box!.cover,rackToTile,tile,layer);
  const slip=carryPrint(surface.querySelector('.flat-slip')!,layer.box!.slip,rackToTile,tile,layer);
  surface.append(image); sleeve.append(surface); flight.append(sleeve);
  box.classList.add('in-flight');
  function paint(progress:number) {
    const t=clamp((progress-delay)/(1-delay));
    // All four corners unfold together. The projected width is monotonic even
    // when the target lies to the left of the slot or the trip is reversed.
    const turn=smooth(t);
    // Neighbours spread their centres into separate lanes as their faces turn.
    const spread=selected ? turn : smooth(t+.65*t*(1-t));
    const points=start.map(([x,y],i):Point=>[
      x+(end[i][0]-x)*turn+(w/2-center[0])*(spread-turn),
      y+(end[i][1]-y)*turn+Math.min(0,h/2-center[1])*(spread-turn)
    ]);
    if (tile.bottom<=pane.bottom+.5) {
      const excess=Math.max(0,tile.top+Math.max(...points.map(p=>p[1]))-pane.bottom);
      const correction=excess*smooth(clamp(t/.24));
      for (const point of points) point[1]-=correction;
    }
    const pose=project(points,w,h);
    sleeve.style.transform=pose.toString();
    cover.paint(turn); slip.paint(turn);
    image.style.opacity=String(1-turn);
    sleeve.style.setProperty('--flat-mix',String(turn));
    sleeve.style.setProperty('--rack-light',String(1-turn));
    sleeve.style.setProperty('--case-ink',String(smooth(clamp((t-.82)/.18))));
  }
  return {paint,dispose(){
    cover.dispose(); slip.dispose(); image.remove();
    box.append(surface); box.classList.remove('in-flight'); sleeve.remove();
  }};
}

export function unfoldCase(rack:HTMLElement, slot:DOMRect, transfer:RackTransfer,
  boxAt:(column:number,row:number)=>HTMLButtonElement|undefined, toFlat:boolean, finish:()=>void) {
  const view=rack.closest<HTMLElement>('.paper-library')!;
  const room=rack.querySelector<HTMLElement>('.shelf-layout')!;
  const flight=document.createElement('div');
  flight.className='shelf-flight'; flight.inert=true; flight.setAttribute('aria-hidden','true');
  Object.assign(flight.style,{left:slot.left+'px',top:slot.top+'px',width:slot.width+'px',height:slot.height+'px'});
  view.append(flight);
  const pane=view.querySelector<HTMLElement>('#flat-shelf-scroll')!.getBoundingClientRect();
  const inset=[pane.top-slot.top,slot.right-pane.right,slot.bottom-pane.bottom,pane.left-slot.left];
  rack.classList.add('moving-rack');
  Object.assign(rack.style,{left:slot.left+'px',top:slot.top+'px',width:slot.width+'px',height:slot.height+'px'});
  const copy=room.querySelector<HTMLElement>('.rack-copy')!;
  const tracks:ReturnType<typeof movingCase>[]=[];
  for (const layer of transfer.layers) {
    const source=layer.box;
    const target=boxAt(source.column,source.row);
    if (target?.dataset.album===source.album) tracks.push(movingCase(flight,slot,pane,layer,target));
  }
  let previousSpread=-1;
  function paint(t:number) {
    const cleared=smooth(clamp(t/.18));
    const lift=smooth(clamp((t-.18)/.40));
    const spread=clamp((t-.58)/.42);
    copy.style.clipPath='inset(0 0 '+(cleared*100)+'% 0)';
    rack.style.setProperty('--notes-paper',String(1-cleared));
    rack.style.setProperty('--edge-veil',String(1-cleared));
    flight.style.visibility=spread>0 ? 'visible' : 'hidden';
    if (spread>0) transfer.showPlate(); else transfer.paintLift(lift,cleared);
    if (spread!==previousSpread) {
      for (const track of tracks) track.paint(spread);
      const frame=smooth(clamp(spread/.48));
      flight.style.clipPath='inset('+inset.map(px=>Math.max(0,px)*frame+'px').join(' ')+')';
      view.style.setProperty('--tray-ink',String(smooth(clamp((spread-.73)/.27))));
      previousSpread=spread;
    }
  }
  let progress=toFlat?0:1, direction=toFlat?1:-1, last=performance.now(), raf=0;
  function tick(now:number) {
    progress=clamp(progress+direction*Math.max(0,now-last)/1240);
    last=now;
    paint(progress);
    if (progress===(direction>0?1:0)) finish();
    else raf=requestAnimationFrame(tick);
  }
  paint(progress); last=performance.now(); raf=requestAnimationFrame(tick);
  return {
    reverseTo(flat:boolean) { direction=flat?1:-1; },
    dispose() {
      cancelAnimationFrame(raf);
      for (const track of tracks) track.dispose();
      transfer.showPlate();
      copy.style.removeProperty('clip-path'); flight.remove();
      rack.classList.remove('moving-rack');
      for (const key of ['left','top','width','height','--notes-paper','--edge-veil']) rack.style.removeProperty(key);
      view.style.removeProperty('--tray-ink');
    }
  };
}
