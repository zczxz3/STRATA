import type { ShelfAlbum } from './album-shelf';
import { boxCode, elapsed } from './archive-info';
import { fit, type Point } from './archive-rack';
import layout from './rhine-room/layout.json';

function canvas(width:number,height:number) {
  const c=document.createElement('canvas'); c.width=width; c.height=height; return c;
}

// Artwork and the printed slip use all four photographed corners, even in the steep shelf pose.
function stamp(ctx:CanvasRenderingContext2D, image:HTMLCanvasElement, quad:number[][]) {
  const source:Point[]=[[0,0],[image.width,0],[image.width,image.height],[0,image.height]];
  for (const indices of [[0,1,2],[0,2,3]]) {
    const dest=indices.map(i=>quad[i] as Point);
    const m=fit(indices.map(i=>source[i]),dest);
    ctx.save(); ctx.beginPath(); ctx.moveTo(...dest[0]); ctx.lineTo(...dest[1]); ctx.lineTo(...dest[2]); ctx.closePath(); ctx.clip();
    ctx.transform(m.a,m.b,m.c,m.d,m.e,m.f); ctx.drawImage(image,0,0); ctx.restore();
  }
}

export function printCover(image?:HTMLImageElement) {
  const cover=canvas(640,640), p=cover.getContext('2d')!;
  p.fillStyle='#e9e9e7'; p.fillRect(0,0,640,640);
  if (image) {
    const scale=Math.min(640/image.width,640/image.height), w=image.width*scale,h=image.height*scale;
    p.drawImage(image,(640-w)/2,(640-h)/2,w,h);
  } else {
    p.strokeStyle='#aaa'; p.lineWidth=3;
    for (let r=44;r<218;r+=10) { p.beginPath(); p.arc(320,320,r,0,Math.PI*2); p.stroke(); }
    p.fillStyle='#922433'; p.fillRect(288,317,64,6);
  }
  return cover;
}
// Dimensions on the front-facing master. The printed stock sits inside the clear rim.
export const sleeveInsert={x:84,y:84,w:236,h:556,fold:10};

export function printSleeveInsert(album:ShelfAlbum) {
  const {w,h,fold}=sleeveInsert, sheet=canvas(w*2,h*2), p=sheet.getContext('2d')!;
  p.scale(2,2);
  const ink=p.createLinearGradient(0,0,w,h);
  ink.addColorStop(0,'#ab2838');ink.addColorStop(.6,'#9c2032');ink.addColorStop(1,'#751729');
  p.fillStyle=ink;p.fillRect(0,0,w,h);
  p.fillStyle='#691929';p.fillRect(0,0,fold,h);
  p.fillStyle='#da6a71';p.fillRect(fold,0,1,h);
  p.fillStyle='#651529';p.fillRect(fold+4,18,w-fold-7,345);
  p.fillStyle='#f8f6ef';p.fillRect(fold+4,16,w-fold-7,344);
  const x=24,lineWidth=w-x-14;
  function line(text:string,y:number,size:number) {
    do {p.font='600 '+size+'px "Barlow Condensed", "Microsoft YaHei", sans-serif';}
    while(p.measureText(text).width>lineWidth && --size>=12);
    p.fillText(text,x,y,lineWidth);
  }
  p.fillStyle='#962334';p.fillRect(x,34,3,16);
  p.font='600 13px "Barlow Condensed", sans-serif';p.fillText('STRATA / AUDIO',x+8,47);
  p.fillStyle='#211e20';
  line(boxCode(album.key),92,26);p.fillRect(x,107,lineWidth,1.5);
  line(album.title,144,25);line(album.artist,176,20);
  line([album.date?.slice(0,4),album.genre].filter(Boolean).join(' / '),257,15);
  line([album.count!=null ? album.count+' 首' : '',album.seconds!=null ? elapsed(album.seconds) : '',album.codec].filter(Boolean).join(' · '),328,16);
  p.fillStyle='#f8ede3';p.font='600 60px "Barlow Condensed", sans-serif';
  p.fillText(String(album.fileNo).padStart(2,'0'),x,h-22,lineWidth-30);
  // Edge graduations printed in the same ink pass as the number.
  for(let i=0;i<22;i++) {
    const length=i%5===0?24:12;
    p.fillRect(w-12-length,h-101+3.8*i,length,i%5===0?2:1);
  }
  return sheet;
}

export function printAlbum(album:ShelfAlbum, image?:HTMLImageElement) {
  return {cover:printCover(image),slip:printSleeveInsert(album)};
}

// The resting sleeves are photographed at a different angle from the raised one.
export function printRestingCase(album:ShelfAlbum, image?:HTMLImageElement) {
  const {cover,slip}=printAlbum(album,image), pose=layout.rest;
  const sheet=canvas(Math.ceil(pose.size[0]/2),Math.ceil(pose.size[1]/2));
  const p=sheet.getContext('2d')!;
  p.scale(sheet.width/pose.size[0],sheet.height/pose.size[1]);
  stamp(p,cover,pose.cover);
  stamp(p,slip,sleeveCorners(pose.cover));
  p.globalCompositeOperation='source-atop';
  p.fillStyle='rgba(226,227,225,.27)'; p.fillRect(0,0,pose.size[0],pose.size[1]);
  return sheet;
}

export function sleeveCorners(cover:number[][]) {
  const {x,y,w,h}=sleeveInsert;
  const [tl,tr,br,bl]=cover;
  return [[x,y],[x+w,y],[x+w,y+h],[x,y+h]].map(([px,py])=>{
    const u=(px-328)/542, v=(py-91)/542;
    return tl.map((_,k)=>(1-v)*(tl[k]*(1-u)+tr[k]*u)+v*(bl[k]*(1-u)+br[k]*u));
  });
}

export function dressCase(album:ReturnType<typeof printAlbum>, shell:HTMLImageElement|undefined, front:boolean) {
  const pose=front ? layout.inspect : layout.sel;
  const [left,top,w,h]=front ? layout.inspect.crop : [0,0,...layout.sel.size];
  const scale=front && shell ? Math.min(1.5,shell.width/w) : 1;
  const c=canvas(Math.round(w*scale),Math.round(h*scale)), p=c.getContext('2d')!;
  p.setTransform(scale,0,0,scale,-left*scale,-top*scale);
  stamp(p,album.cover,pose.cover);
  if (shell) p.drawImage(shell,left,top,w,h);
  stamp(p,album.slip,sleeveCorners(pose.cover));
  return c;
}
