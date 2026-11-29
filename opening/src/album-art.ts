import { bridgeFetch } from './foobar';

type AlbumTags = { album?: string; albumArtist?: string; artist?: string; bundled?: boolean; releaseFolder?:string };

export function albumInfo(track: AlbumTags) {
  const title = track.album?.trim() || '';
  if (track.releaseFolder) return {key:'album.folder.'+JSON.stringify([title.normalize('NFC').toLowerCase(),track.releaseFolder]),title:title || '未标注专辑',artist:track.albumArtist?.trim() || track.artist?.trim() || ''};
  if (!title) return { key: 'album.untagged', title: '未标注专辑', artist: '' };
  const artist = track.albumArtist?.trim() || track.artist?.trim() || '';
  const key = 'album.' + JSON.stringify([title, artist].map(tag => tag.normalize('NFC').toLowerCase()));
  return { key, title, artist };
}

export async function decodeAlbumArt(source:Blob|string,dimensionsOnly=false) {
  const image=new Image();image.alt='';image.decoding='async';
  const url=typeof source==='string' ? source : URL.createObjectURL(source);
  try {
    if (dimensionsOnly) {
      await new Promise<void>((resolve,reject)=>{
        image.onload=()=>resolve();image.onerror=()=>reject(Error('Unreadable cover'));image.src=url;
      });
      image.onload=image.onerror=null;
    } else {image.src=url;await image.decode();}
    return image;
  }
  finally {if (typeof source!=='string') URL.revokeObjectURL(url);}
}

export async function readAlbumImage(route: string | undefined, bundled: boolean | undefined, signal: AbortSignal,dimensionsOnly=false) {
  let missing=false;
  if (route) {
    try {
      const response = await bridgeFetch(route, { signal });
      if (response.status===204) missing=true;
      else {
        const source=await response.blob();
        if (signal.aborted) return;
        const image=await decodeAlbumArt(source,dimensionsOnly);
        if (!signal.aborted) return {image,source};
      }
    } catch { /* Missing or unreadable artwork keeps the printed sleeve visible. */ }
  }
  return missing && !signal.aborted ? null : undefined;
}

export async function loadAlbumArt(route:string|undefined,bundled:boolean|undefined,signal:AbortSignal) {
  return (await readAlbumImage(route,bundled,signal))?.image;
}
