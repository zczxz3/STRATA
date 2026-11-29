import {decodeAlbumArt,readAlbumImage} from './album-art';

// The tray and both rack renderers share encoded previews. Decoded pixels belong to each view.
type PreviewSource=Blob|string|null;
const previews=new Map<string,{source:PreviewSource;expires:number}>();
const bytes=(src:PreviewSource)=>src instanceof Blob ? src.size : 0;
let cacheBytes=0;
function remember(key:string,src:PreviewSource) {
  const previous=previews.get(key);
  if (previous) {cacheBytes-=bytes(previous.source);previews.delete(key);}
  previews.set(key,{source:src,expires:src===null ? Date.now()+30000 : Infinity});cacheBytes+=bytes(src);
  for (const [oldKey,old] of previews) {
    if (previews.size<=32 && cacheBytes<=8*1024*1024) break;
    previews.delete(oldKey);cacheBytes-=bytes(old.source);
  }
}

export async function loadShelfArt(route:string|undefined,bundled:boolean|undefined,signal:AbortSignal) {
  const cap=matchMedia('(max-width: 740px), (pointer: coarse)').matches ? 512 : 1024;
  const key=JSON.stringify([route,bundled===true,cap]);
  if (signal.aborted || (!route && !bundled)) return;
  try {
    const cached=previews.get(key);
    if (cached && cached.expires>Date.now()) {
      previews.delete(key);previews.set(key,cached);
      if (cached.source===null) return;
      const image=await decodeAlbumArt(cached.source);
      return signal.aborted ? undefined : image;
    }
    const art=await readAlbumImage(route,bundled,signal,true);
    if (art===null) remember(key,null); // Confirmed missing artwork, valid briefly if tags change.
    if (!art || signal.aborted) return;
    const {image}=art,longest=Math.max(image.naturalWidth,image.naturalHeight);
    if (longest<=cap) {
      await image.decode();
      if (signal.aborted) return;
      remember(key,art.source);return image;
    }
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.naturalWidth*cap/longest));
    canvas.height=Math.max(1,Math.round(image.naturalHeight*cap/longest));
    const ctx=canvas.getContext('2d');
    if (!ctx) return;
    let bitmap:ImageBitmap|undefined;
    try {bitmap=await createImageBitmap(art.source instanceof Blob ? art.source : image,{
      resizeWidth:canvas.width,resizeHeight:canvas.height,resizeQuality:'high'
    });}
    catch { /* Older image decoders can still draw the original into a bounded canvas. */ }
    try {if (signal.aborted) return;ctx.drawImage(bitmap || image,0,0,canvas.width,canvas.height);}
    finally {bitmap?.close();}
    const preview=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'));
    if (!preview || signal.aborted) return;
    remember(key,preview);
    const result=await decodeAlbumArt(preview);
    return signal.aborted ? undefined : result;
  } catch {return;}
}
