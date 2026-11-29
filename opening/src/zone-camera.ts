import type {zoneField,Point} from './zone-prisms';

export function mapGestures(map:HTMLElement, field:ReturnType<typeof zoneField>) {
  function center():Point { return {x:map.clientWidth/2,y:map.clientHeight/2}; }
  function zoomAt(zoom:number, target:Point, anchor=field.unproject(target)) {
    const camera=field.camera,s=field.scale;
    zoom=Math.max(.42,Math.min(3.6,zoom));
    const origin=field.project(camera),newScale=s*zoom/camera.zoom;
    field.setCamera({x:anchor.x-(target.x-origin.x)/newScale,y:anchor.y-(target.y-origin.y)/newScale,zoom});
  }
  function local(e:{clientX:number;clientY:number}):Point {
    const box=map.getBoundingClientRect();return {x:e.clientX-box.left,y:e.clientY-box.top};
  }
  map.addEventListener('wheel',e=>{
    e.preventDefault();
    const distance=e.deltaY*(e.deltaMode===1 ? 16 : e.deltaMode===2 ? map.clientHeight : 1);
    zoomAt(field.camera.zoom*Math.exp(-Math.max(-250,Math.min(250,distance))*.0023),local(e));
  },{passive:false});

  const contacts=new Map<number,Point>();
  let start:Point={x:0,y:0},anchor:Point=start,initialSpan=0,initialZoom=1;
  let dragged=false,blockClick=false;
  function pair() {
    const [a,b]=contacts.values();
    return {mid:{x:(a.x+b.x)/2,y:(a.y+b.y)/2},span:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
  }
  function baseline() {
    if (contacts.size===1) {
      start=contacts.values().next().value!;anchor=field.unproject(start);
    } else if (contacts.size===2) {
      const {mid,span}=pair();anchor=field.unproject(mid);initialSpan=span;initialZoom=field.camera.zoom;
    }
  }
  map.addEventListener('pointerdown',e=>{
    if (e.button!==0 || contacts.size>=2) return;
    if (!contacts.size) {dragged=false;blockClick=false;}
    contacts.set(e.pointerId,local(e));
    // Capture on the original hit target so an ordinary tap still activates its native link.
    (e.target as Element).setPointerCapture(e.pointerId);
    if (contacts.size===2) dragged=true;
    baseline();
  });
  map.addEventListener('pointermove',e=>{
    if (!contacts.has(e.pointerId)) return;
    const p=local(e);contacts.set(e.pointerId,p);
    if (contacts.size===2) { const {mid,span}=pair();zoomAt(initialZoom*span/initialSpan,mid,anchor); }
    else {
      if (!dragged && Math.hypot(start.x-p.x,start.y-p.y)<6) return;
      dragged=true;zoomAt(field.camera.zoom,p,anchor);
    }
    map.classList.add('dragging');
  });
  function finish(e:PointerEvent) {
    if (!contacts.delete(e.pointerId)) return;
    if (dragged) blockClick=true;
    if (contacts.size) baseline();else map.classList.remove('dragging');
  }
  map.addEventListener('pointerup',finish);map.addEventListener('pointercancel',finish);
  map.addEventListener('lostpointercapture',finish);
  map.addEventListener('dragstart',e=>e.preventDefault());
  map.addEventListener('click',e=>{
    if (blockClick && e.detail) { e.preventDefault();e.stopImmediatePropagation(); }
  },true);
  map.addEventListener('keydown',e=>{
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const step=80/field.scale,c=field.camera;
    switch(e.key) {
      case '+': case '=': zoomAt(c.zoom*1.25,center());break;
      case '-': zoomAt(c.zoom/1.25,center());break;
      case '0': case 'Home':field.reset();break;
      case 'ArrowLeft':c.x-=step;field.setCamera(c);break;
      case 'ArrowRight':c.x+=step;field.setCamera(c);break;
      case 'ArrowUp':c.y-=step;field.setCamera(c);break;
      case 'ArrowDown':c.y+=step;field.setCamera(c);break;
      default:return;
    }
    e.preventDefault();
  });

  return {center,zoomAt};
}
