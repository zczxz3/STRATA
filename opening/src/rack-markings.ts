import { canvasPen, type Point } from './archive-rack';
import { rackSlotOccupied } from './rack-slots';
import {isDarkField} from './field-mode';
import type { ShelfColumn } from './album-shelf';

export function drawTracking(canvas: HTMLCanvasElement, pin: Point, w:number, h:number, end:Point, portrait: boolean, inspection:number) {
  const p=canvasPen(canvas,w,h);
  const [x,y]=pin;
  const [endX,endY]=end;
  const elbow=portrait ? Math.min(w*.93,x+26) : endX-28;
  const accent=isDarkField()?'#ff717c':'#9a1a2e';
  p.lineWidth=.85; p.strokeStyle=accent;
  p.beginPath(); p.moveTo(x+4,y);
  if (portrait) p.lineTo(elbow,y+15);
  p.lineTo(elbow,endY); p.lineTo(endX,endY); p.stroke();
  const span=Math.min(54,Math.max(18,(elbow-x)*.29));
  const branchX=x+span, branchY=y-(portrait ? 37 : 45);
  p.globalAlpha=1-inspection;
  p.strokeStyle=isDarkField()?'rgba(202,218,219,.58)':'rgba(52,67,71,.55)';
  p.beginPath(); p.moveTo(x+4,y-1); p.lineTo(branchX,branchY); p.stroke();
  p.strokeRect(branchX-6,branchY-6,12,12);
  p.globalAlpha=1;
  p.strokeStyle=accent; p.lineWidth=1.2; p.strokeRect(x-4,y-4,8,8);
  p.fillStyle=accent; p.fillRect(endX-1.5,endY-1.5,3,3);
  p.globalAlpha=1-inspection;
  const pitch=portrait ? 8 : Math.min(15,w*.011);
  const originX=portrait ? w*.77 : w*.62, originY=portrait ? h*.27 : h*.20;
  drawRegistration(p,originX,originY,pitch);
  p.globalAlpha=1;
}

export function drawRegistration(p:CanvasRenderingContext2D, originX:number, originY:number, pitch:number) {
  p.strokeStyle='rgba(165,189,192,.28)'; p.lineWidth=.75;
  for (const [row,start,count] of [[0,4,2],[1,3,4],[2,3,2],[3,1,3],[4,0,2]]) {
    for (let i=start;i<start+count;i++) p.strokeRect(originX+i*pitch,originY+row*pitch,pitch,pitch);
  }
  p.fillStyle='rgba(170,198,201,.45)';
  for (let j=0;j<5;j++) for (let i=0;i<7-j;i++) {
    p.fillRect(originX+pitch*7+i*3.2,originY+pitch*3+j*3.2,1,1);
  }
}

export function drawRackMap(canvas: HTMLCanvasElement, columns: ShelfColumn[], colAt:number, rowAt:number, slotC:number, slotR:number) {
  const w=canvas.clientWidth, h=canvas.clientHeight;
  if (!w || !h) return;
  const p=canvasPen(canvas,w,h);
  const xSpace=w/8, ySpace=h/6;
  const mod=(n:number,length:number) => ((n%length)+length)%length;
  for (let c=Math.round(colAt)-3;c<=Math.round(colAt)+3;c++) {
    const ci=mod(c,columns.length), group=columns[ci];
    for (let r=Math.round(rowAt)-2;r<=Math.round(rowAt)+2;r++) {
      const x=w/2+(c-colAt)*xSpace, y=h/2+(r-rowAt)*ySpace;
      const occupied=rackSlotOccupied(c,r,colAt,rowAt,columns.length,group.albums.length);
      if (c===slotC && r===slotR) {
        p.strokeStyle='#ff7480'; p.lineWidth=1; p.strokeRect(x-4.5,y-3.5,9,7);
        p.fillStyle='#ff5966'; p.fillRect(x-2,y-1,4,2);
      } else {
        p.fillStyle=occupied ? (isDarkField()?'#d0d6d9':'#414b4f') : '#86898c';
        p.fillRect(x-1,y-1,occupied ? 5 : 1.4,occupied ? 2 : 1.4);
      }
    }
  }
}
