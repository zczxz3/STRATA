import raisedCase from './rhine-room/sel.webp';
import {isDarkField,shelfLighting} from './field-mode';

// Screen coordinates for the inspection photograph, shared with the Canvas renderer.
export const inspectionAngle=.043;
export function inspectionFrame(w:number,h:number,portrait:boolean) {
  const width=Math.min(w*(portrait ? .70 : .44),h*(portrait ? .30 : .72)*4.5/3.5);
  return {x:w*(portrait ? .5 : .32),y:h*(portrait ? .28 : .50),width,height:width*3.5/4.5};
}

export function createInspectionSurface(wake:()=>void) {
  const sheet=document.createElement('canvas'),edge=new Image();
  let lastW=0,lastH=0,version=0,lighting=shelfLighting();
  edge.onload=()=>{lastW=0;wake();};edge.src=raisedCase;
  function image(w:number,h:number,portrait:boolean) {
    if(lastW===w && lastH===h && lighting===shelfLighting()) return sheet;
    lighting=shelfLighting();
    lastW=w;lastH=h;version++;
    const scale=Math.min(1,1400/Math.max(w,h));
    sheet.width=Math.max(1,Math.round(w*scale));sheet.height=Math.max(1,Math.round(h*scale));
    const p=sheet.getContext('2d')!;
    p.scale(sheet.width/w,sheet.height/h);
    p.fillStyle=lighting.floor;p.fillRect(0,0,w,h);
    const box=inspectionFrame(w,h,portrait);
    // Only the ends of three photographed spines enter the margin.
    if(edge.naturalWidth) {
      const span=Math.min(w*.28,h*.5),tall=span*edge.height/edge.width;
      p.save();
      for(let i=0;i<3;i++){
        p.globalAlpha=.055+i*.026;
        const tip=w*(portrait ? .014+i*.011 : .045+i*.027);
        p.drawImage(edge,tip-span,h*(.77+i*.052),span,tall);
      }
      p.restore();
    }
    // The light comes from above left. Keep the contact shadow local to the acrylic.
    p.save();p.translate(box.x,box.y);p.rotate(-inspectionAngle);
    const {width:sw,height:sh}=box;
    p.filter='blur('+Math.max(3,sw*.024*scale)+'px)';
    p.fillStyle='rgba(93,139,141,.14)';
    p.fillRect(-sw*.48+sw*.016,-sh*.48+sh*.034,sw*.96,sh*.96);
    p.filter='blur('+Math.max(1.5,sw*.008*scale)+'px)';
    p.fillStyle=isDarkField()?'rgba(0,0,0,.8)':'rgba(49,59,63,.22)';
    p.fillRect(-sw*.46,sh*.474,sw*.92,sh*.026);
    p.restore();
    return sheet;
  }
  return {image,get version(){return version;},dispose(){edge.onload=null;}};
}
