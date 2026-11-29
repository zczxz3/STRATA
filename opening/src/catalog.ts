import { bridgeFetch } from './foobar';
import type {SharedTrack} from '../share-format.mjs';

export interface LibrarySong {
  online?: SharedTrack;
  id: string; title: string; artist: string; duration: number;
  album?: string; albumArtist?: string; disc?: number; trackNo?: number;
  previousAlbumTags?: { album?:string; artist:string };
  date?: string; genre?: string; codec?: string; releaseFolder?:string;
  list?: string; index?: number; file?: File; desktopId?: string; bundled?: boolean;
  folder?: { id: string; title: string; en: string };
  locations?: { list: string; index: number }[];
}
export interface Catalog { songs: LibrarySong[]; playlists: { id: string; title: string }[] }
let database: Promise<IDBDatabase> | undefined;
export function archive() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('strata-song-library', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('songs', { keyPath: 'id' });
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => { database = undefined; reject(open.error); };
  });
}
async function webSongs(): Promise<LibrarySong[]> {
  const db = await archive();
  return new Promise((resolve, reject) => {
    const read = db.transaction('songs').objectStore('songs').getAll();
    read.onsuccess = () => resolve(read.result);
    read.onerror = () => reject(read.error);
  });
}
// Older builds stored imported files in IndexedDB. On first selection hand the
// file to foobar2000 and remember the returned ID to avoid duplicate cards.
export async function desktopSong(song: LibrarySong): Promise<LibrarySong> {
  if (song.list) return song;
  if (!song.file) throw Error('Missing saved file');
  const query = new URLSearchParams({ name: song.file.name, item: '1' });
  const native: LibrarySong = await (await bridgeFetch('library-import?' + query, { method: 'POST', body: song.file })).json();
  try {
    const db = await archive();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('songs', 'readwrite');
      tx.objectStore('songs').put({ ...song, desktopId: native.id });
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } catch { /* Native playback is available even if the local link cannot be cached. */ }
  return native;
}

export function locator(song: LibrarySong) {
  return new URLSearchParams({ id: song.id, list: song.list!, index: String(song.index) }).toString();
}

export async function readCatalog() {
  const [catalog, saved] = await Promise.all([
    bridgeFetch('library').then(r => r.json() as Promise<Catalog>),
    webSongs().catch(() => undefined),
  ]);
  const tracks = catalog.songs;
  const nativeIds = new Set(tracks.map(song => song.id));
  for (const song of saved || []) {
    if (song.file && (!song.desktopId || !nativeIds.has(song.desktopId))) tracks.push(song);
  }
  return { songs: tracks, playlists: catalog.playlists, legacyRead: Boolean(saved) };
}

export function zoneTracks(songs: LibrarySong[], zone: string) {
  if (zone === 'unfiled') return songs.filter(song => !song.locations?.length);
  return songs.flatMap(song => {
    const locations = song.locations?.filter(location => location.list === zone) || [];
    return locations.length ? [{ ...song, ...locations[0], locations }] : [];
  });
}

export function musicZones({ songs, playlists }: Catalog) {
  const counts = new Map<string, number>();
  for (const song of songs) {
    const zones = song.locations?.map(location => location.list) || [];
    if (!zones.length) zones.push('unfiled');
    for (const zone of zones) counts.set(zone, (counts.get(zone) ?? 0) + 1);
  }
  const result = playlists.map(({ id, title }) => ({
    id, title, count: counts.get(id) ?? 0,
  }));
  if (counts.has('unfiled')) result.push({ id: 'unfiled', title: '', count: counts.get('unfiled')! });
  return result;
}
