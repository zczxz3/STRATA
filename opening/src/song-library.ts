import { bridgeFetch, BridgeError, playbackError, type DesktopState } from './foobar';
import { albumInfo } from './album-art';
import { albumFields, boxCode } from './archive-info';
import { mountArchiveFiles } from './archive-files';
import './archive-files.css';
import { mountShelf, type ShelfAlbum, type ShelfColumn } from './album-shelf';
import { mountFlatShelf } from './flat-shelf';
import type { SolidShelf } from './solid-shelf';
import type { RoomState } from './case-renderer';
import { zoneName } from './zone-name';
import './library.css';
import { dailyMusicUrl, onlineSelectionUrl, previousScreen } from './overview-nav';
import { composeShare, senderLinks } from './share-entry';
import { showPageNavigation } from './page-navigation';
import { mountPlaybackDestination, type PlaybackDestination } from './playback-destination';

import { desktopSong, locator, readCatalog, zoneTracks, type Catalog, type LibrarySong } from './catalog';
export { locator } from './catalog';
interface Album extends ShelfAlbum { tracks:LibrarySong[]; libraryTracks?:LibrarySong[] }
interface LibraryColumn extends ShelfColumn { albums:Album[] }
function findAlbum(albums:Album[], key?:string) {
  const exact=albums.find(a=>a.key===key);
  if (exact || !key?.startsWith('album.')) return exact;
  const folderKey=key.startsWith('album.folder.');
  return albums.find(album=>album.tracks.some(song=>{
    // Older bookmarks may predate folder-aware groups or repaired tag text.
    if (!folderKey && albumInfo({...song,releaseFolder:undefined}).key===key) return true;
    if (!song.previousAlbumTags) return false;
    return albumInfo({...song.previousAlbumTags,bundled:song.bundled,releaseFolder:folderKey ? song.releaseFolder : undefined}).key===key;
  }));
}
interface Player {
  connect: () => Promise<void>;
  readState:()=>Promise<DesktopState>;
  showBar:(visible:boolean)=>void;
  openPlayer:(from?:HTMLElement)=>void;
  pendingSong:()=>{song:LibrarySong;acceptedId?:string}|undefined;
  beginPlayback:(song:LibrarySong,from?:HTMLElement,destination?:PlaybackDestination)=>{started(id:string):void;failed(message:string):void;cancel():void};
  play: (song: LibrarySong, albumIds?: string[]) => Promise<void>;
}
export function collectionUrl(key: string) {
  const url = new URL('./library.html', location.href);
  const zone = new URL(location.href).searchParams.get('zone');
  if (zone && location.pathname.endsWith('/library.html')) url.searchParams.set('zone', zone);
  if (key !== 'shelf') url.searchParams.set('directory', key);
  return url;
}



export function mountLibrary(player: Player) {
  const view = document.querySelector<HTMLElement>('#song-library')!;
  const deck = document.querySelector<HTMLElement>('.music-deck')!;
  const destinationPicker=mountPlaybackDestination();
  let destinationIntent=0;
  const destinations=new Map<string,PlaybackDestination>();
  const nativeIds=new Map<string,string>();
  const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const albumSongs = el('album-songs'), stage = el('case-stage');
  const status = el('library-status'), add = el<HTMLButtonElement>('library-add');
  const retry = el<HTMLButtonElement>('library-retry'), picker = el<HTMLInputElement>('library-files');
  const zonePicker = el<HTMLDialogElement>('zone-tracks');
  const zoneOptions = el('zone-track-options'), zoneMessage = el('zone-track-message');
  const zoneSearch = el<HTMLInputElement>('zone-track-search');
  const zoneSubmit = zonePicker.querySelector<HTMLButtonElement>('[type=submit]')!;
  const zoneCancel = zonePicker.querySelector<HTMLButtonElement>('[data-cancel]')!;
  let availableSongs: LibrarySong[] = [];
  let lastZone: string | null = null;
  const prev = el<HTMLButtonElement>('shelf-prev'), next = el<HTMLButtonElement>('shelf-next');
  const inspectButton = el<HTMLButtonElement>('inspect-album');
  const flatPanel = el('flat-shelf');
  const shelfNavigation = el('shelf-navigation'), rackMap = el<HTMLCanvasElement>('rack-map');
  const rackMode = el<HTMLButtonElement>('rack-mode'), flatMode = el<HTMLButtonElement>('flat-mode');
  let albums: Album[] = [], selectedKey = '', currentKey = 'shelf';
  let columns: LibraryColumn[] = [], columnKey = '';
  let bookmarks = new Map<string, string>();
  const shelfPositions = new Map<string | null, {column:string; bookmarks:Map<string,string>}>();
  let currentSong = '', currentBundled=false, revision = 0, busy = false;
  let fullCatalog:Catalog={songs:[],playlists:[]};
  let catalogSignature:string|undefined;
  let prepareTimer=0, albumCandidate='', lastPrepare=-Infinity;
  let candidate:{url:string; row?:HTMLElement}|undefined;
  const preparing=new Set<string>(), prepared=new Map<string,number>();
  function songInColumn(song:LibrarySong, key:string) {
    const location=song.locations?.find(loc=>'list.'+loc.list===key);
    return location && location.list!==song.list ? {...song,...location} : song;
  }
  function cancelPreparation() {
    clearTimeout(prepareTimer); prepareTimer=0; candidate=undefined;
  }
  function prepareCandidate() {
    if (!candidate || prepareTimer || preparing.size>=2) return;
    const {url,row}=candidate;
    candidate=undefined;
    if (view.hidden || document.hidden || document.querySelector('dialog[open]') || (row && !row.getClientRects().length)) return;
    const now=performance.now();
    for (const [key,until] of prepared) if (until<=now) prepared.delete(key);
    if (preparing.has(url) || prepared.has(url)) return;
    preparing.add(url); lastPrepare=now;
    void bridgeFetch('library-prepare?'+url).then(()=>{
      prepared.set(url,performance.now()+30000);
    }).catch(()=>{}).finally(()=>{
      preparing.delete(url); prepareCandidate();
    });
  }
  function schedulePreparation(song?:LibrarySong,row?:HTMLElement) {
    cancelPreparation();
    if (!song?.online || !song.list || song.index==null || view.hidden || document.hidden) return;
    candidate={url:locator(songInColumn(song,columnKey)),row};
    const dwell=row ? 220 : 550;
    prepareTimer=window.setTimeout(()=>{
      prepareTimer=0; prepareCandidate();
    },Math.max(dwell,400-(performance.now()-lastPrepare)));
  }
  function prepareSelectedAlbum() {
    const song=albums[index()]?.tracks[0];
    const key=song?.online && song.list ? locator(songInColumn(song,columnKey)) : '';
    if (key===albumCandidate) return;
    albumCandidate=key; schedulePreparation(song);
  }
  document.addEventListener('visibilitychange',()=>{if (document.hidden) cancelPreparation();});
  window.addEventListener('pagehide',cancelPreparation);
  const files=mountArchiveFiles({
    play:s=>void playSong(s),
    album:s=>visit(collectionUrl(albumInfo(s).key).href),
    tagsChanged(before,after) {
      if (currentSong===after.id) void player.readState().catch(()=>{});
      if (view.hidden) return;
      const previous=albumInfo(before).key,updated=albumInfo(after).key;
      if (previous!==updated && selectedKey===previous) {
        const url=new URL(location.href);
        if (currentKey===previous) url.searchParams.set('directory',updated);
        bookmarks.set(columnKey,updated);
        history.replaceState({...history.state,shelfAlbum:updated},'',url);
      }
      void refresh();
    },
    playNext:async s=>{await bridgeFetch('library-play?'+locator(s as LibrarySong),{method:'POST'});},
  });
  const zoneShare=el<HTMLButtonElement>('zone-share');
  zoneShare.onclick=()=>{ if(lastZone) composeShare({zone:lastZone}); };
  const currentFile=el<HTMLButtonElement>('current-file');
  currentFile.onclick=async()=>{
    const id=currentSong;
    try {
      const [catalog,at]=await Promise.all([readCatalog(),bridgeFetch('library-current?'+new URLSearchParams({id})).then(r=>r.json())]);
      const song=catalog.songs.find(s=>s.id===id);
      if(song && currentSong===id)files.track({...song,...at});
    } catch {if(currentSong===id) el('player-status').textContent='当前曲目位置已变化，请重试。';}
  };
  el('album-document').onclick=()=>{
    const album=albums[index()];
    if(album) files.release({...album,tracks:album.libraryTracks || album.tracks});
  };
  function index() { return Math.max(0, albums.findIndex(a => a.key === selectedKey)); }
  function inspected() { return currentKey.startsWith('album.'); }
  function columnIndex() { return Math.max(0, columns.findIndex(c => c.key === columnKey)); }
  function rowIndex() { return Math.max(0, columns[columnIndex()]?.albums.findIndex(a => a.key === selectedKey) ?? 0); }
  function toggleInspect() {
    const album = albums[index()];
    if (!album) return;
    if (inspected() && history.state?.fromAlbumShelf) { history.back(); return; }
    const url = collectionUrl(inspected() ? 'shelf' : album.key);
    if (!inspected() && columns.length > 1) url.searchParams.set('column', columnKey);
    visit(url.href, inspected() ? null : { fromAlbumShelf: true, fromFlat: !flatPanel.hidden });
  }
  function selectPosition(c: number, r?: number, step?: {axis: 'row' | 'column'; delta: number}) {
    const col = columns[c];
    if (!col || inspected()) return;
    ++destinationIntent;
    const row = r ?? Math.max(0, col.albums.findIndex(a => a.key === bookmarks.get(col.key)));
    if (columnKey===col.key && selectedKey===col.albums[row].key) {
      // Centering a second visible copy changes only the rack position.
      if (flatPanel.hidden) showRack(step);
      return;
    }
    columnKey = col.key;
    selectedKey = col.albums[row].key;
    bookmarks.set(columnKey, selectedKey);
    const url = new URL(location.href);
    if (url.searchParams.has('column')) url.searchParams.set('column', columnKey);
    history.replaceState({...history.state, shelfColumn: columnKey, shelfAlbum: selectedKey}, '', url);
    if (!flatPanel.hidden) flatShelf.show(columns, c, row);
    else { showRack(step); paintAlbum(); }
    prepareSelectedAlbum();
  }
  function move(axis: 'column' | 'row', delta: number) {
    if (!columns.length || inspected()) return;
    const c = columnIndex(), count = columns[c].albums.length;
    if (axis === 'column' && columns.length > 1) selectPosition((c + delta + columns.length) % columns.length, undefined, {axis,delta});
    if (axis === 'row' && count > 1) selectPosition(c, (rowIndex() + delta + count) % count, {axis,delta});
  }
  let solid:SolidShelf|undefined, triedSolid=false;
  let loadSolid:Promise<((stage:HTMLElement)=>SolidShelf|undefined)|undefined>|undefined;
  let rackIntent=0;
  function prepareRack(ready:()=>void, stillWanted?:()=>boolean) {
    if (triedSolid) {ready();return;}
    const intent=++rackIntent;
    const loading=loadSolid??=import('./solid-shelf').then(module=>module.prepareSolidShelf()).catch(()=>undefined);
    void loading.then(create=>{
      if (loadSolid===loading) loadSolid=undefined;
      if (intent!==rackIntent || view.hidden || !columns.length || stillWanted?.()===false) return;
      triedSolid=true;
      try {solid=create?.(stage);} catch { /* Use the Canvas shelf if WebGL initialization fails. */ }
      view.classList.toggle('solid-shelf',!!solid);
      ready();
    });
  }
  function showRack(step?:{axis:'row'|'column';delta:number}) {
    const motionStep=triedSolid ? step : undefined;
    prepareRack(()=>shelf.show(columns,columnIndex(),rowIndex(),inspected(),motionStep));
  }
  const shelf = mountShelf(stage, selectPosition, move, toggleInspect, key => {
    const album = albums.find(a => a.key === key);
    if (album?.tracks.length) void playSong(album.tracks[0], album);
  },rackMap,()=>solid);
  const flatShelf = mountFlatShelf(flatPanel, selectPosition, toggleInspect);
  const rackPanel=el('shelf-view'), workspace=el('library-workspace'), trayScroll=el('flat-shelf-scroll');
  const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
  let motion:ReturnType<SolidShelf['travel']>|undefined;
  let motionScroll=0, rackScroll=0;
  let motionHeight=0;
  function restingPose():RoomState {
    const column=columnIndex(),row=rowIndex();
    const {slotC,slotR}=shelf.restingSlot(columns,column,row);
    return {columns,column,row,slotC,slotR,colAt:slotC,rowAt:slotR,waveColumn:slotC,waveRow:slotR,lift:0,reveal:0,hovered:null,hoverStrength:0};
  }
  function clearMotion() {
    ++rackIntent;
    motion?.dispose(); motion=undefined;
    shelfNavigation.inert=flatPanel.inert=rackPanel.inert=false;
  }

  function setShelfMode(flat: boolean) {
    const url = new URL(location.href);
    if (currentKey !== 'shelf' || !columns.length) return;
    if (flat === (url.searchParams.get('view')==='flat')) {
      if (flat) ++rackIntent;
      return;
    }
    const intent=++destinationIntent;
    if (!flat && reducedMotion.matches && !flatPanel.hidden) {
      rackMode.focus({preventScroll:true});
      prepareRack(async ()=>{
        const layoutIntent=rackIntent;
        await solid?.prepareRestingRack(restingPose());
        if (intent!==destinationIntent || layoutIntent!==rackIntent || view.hidden) return;
        // show() draws a frozen rack synchronously. Keep the flat covers on
        // screen up to the same frame that reveals the finished glass cases.
        if (solid && reducedMotion.matches) shelf.freeze();
        applyShelfMode(flat,url);
      },()=>intent===destinationIntent);
      return;
    }
    applyShelfMode(flat,url);
  }
  function applyShelfMode(flat:boolean,url:URL) {
    if (flat) url.searchParams.set('view', 'flat');
    else url.searchParams.delete('view');
    history.replaceState({...history.state, shelfColumn:columnKey, shelfAlbum:selectedKey}, '', url);
    flatMode.setAttribute('aria-pressed',String(flat)); rackMode.setAttribute('aria-pressed',String(!flat));
    (flat ? flatMode : rackMode).focus({preventScroll:true});
    if (motion) { motion.reverseTo(flat); return; }
    if (reducedMotion.matches || flat === !flatPanel.hidden || (flat && !solid)) { showDirectory(); return; }
    prepareRack(()=>startShelfFlight(flat));
  }
  function startShelfFlight(flat:boolean) {
    if (!solid) {showDirectory();return;}
    if (!flat) paintAlbum();
    if(flat) rackScroll=workspace.scrollTop;
    shelf.freeze();
    rackPanel.hidden=false;
    view.classList.add('solid-flight');
    view.classList.replace('has-rack','has-flat'); flatPanel.hidden=false;
    flatShelf.show(columns,columnIndex(),rowIndex());
    flatShelf.revealSelected();
    motionScroll=trayScroll.scrollTop;
    motionHeight=workspace.clientHeight;
    shelfNavigation.inert=rackPanel.inert=flatPanel.inert=true;
    motion=solid.travel(restingPose(),flatPanel,trayScroll,flat,view,showDirectory);
  }
  trayScroll.addEventListener('scroll',()=>{
    if (motion && trayScroll.scrollTop!==motionScroll) showDirectory();
  },{passive:true});
  window.addEventListener('resize',()=>{ if (motion) showDirectory(); });
  new ResizeObserver(()=>{
    if (motion && motionHeight!==workspace.clientHeight) showDirectory();
  }).observe(workspace);
  reducedMotion.addEventListener('change',()=>{ if (reducedMotion.matches) showDirectory(); });
  window.addEventListener('pagehide',e=>{clearMotion();if(!e.persisted){shelf.dispose();solid?.dispose();}});
  window.addEventListener('pageshow',event=>{ if (event.persisted) route(); });
  flatMode.onclick = () => setShelfMode(true);
  rackMode.onclick = () => setShelfMode(false);
  function duration(secs: number) {
    const n = Math.floor(secs);
    return n ? Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0') : '—';
  }
  const number = (n: number) => String(n).padStart(2,'0');
  function renderSongs(album: Album, songs: LibrarySong[]) {
    const rows = document.createDocumentFragment();
    for (const [i, song] of songs.entries()) {
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.className = 'track-row'; b.dataset.song = song.id;
      b.onclick=()=>void playSong(song,album);
      b.onpointerenter=e=>{if (e.pointerType!=='touch') schedulePreparation(song,b);};
      b.onfocus=()=>schedulePreparation(song,b);
      b.onblur=b.onpointerleave=()=>{
        if (candidate?.row===b && document.activeElement!==b && !b.matches(':hover')) cancelPreparation();
      };
      b.setAttribute('aria-label', '播放 / Play · ' + song.title + ' · ' + song.artist);
      if (isCurrentRow(song.id)) b.setAttribute('aria-current', 'true');
      const seq = document.createElement('b'), name = document.createElement('span'), time = document.createElement('time');
      seq.textContent = number(i + 1); name.textContent = song.title; time.textContent = duration(song.duration);
      if (song.artist) { const sub = document.createElement('small'); sub.textContent = song.artist; name.append(sub); }
      b.append(seq, name, time);
      const card=document.createElement('button');card.type='button';card.className='file-link';card.textContent='曲目卡';card.setAttribute('aria-label','查看曲目卡 · '+song.title);
      card.onclick=()=>files.track(songInColumn(song,columnKey));
      li.className='track-with-file';li.append(b,card);rows.append(li);
    }
    albumSongs.replaceChildren(rows);
  }
  function isCurrentRow(id:string) {
    return !!currentSong && (id===currentSong || nativeIds.get(id)===currentSong || (currentBundled && id==='included:default'));
  }
  function setNowPlaying(id: string,bundled=false) {
    if (currentSong === id && currentBundled===Boolean(id && bundled)) return;
    currentBundled=!!id && bundled;
    currentSong = id;
    currentFile.disabled=!id;
    if (!view.hidden) for (const b of view.querySelectorAll<HTMLElement>('.track-row')) {
      if (isCurrentRow(b.dataset.song!)) b.setAttribute('aria-current','true'); else b.removeAttribute('aria-current');
    }
  }
  function paintShelfNavigation() {
    const c=columnIndex(), column=columns[c];
    if (!column) return;
    el('shelf-number').textContent = number(rowIndex()+1); el('shelf-total').textContent = number(column.albums.length);
    el('column-number').textContent = '歌单 / COLUMN ' + number(c+1) + ' / ' + number(columns.length);
    el('column-title').textContent = column.title;
    el('shelf-arrows').hidden = column.albums.length < 2 || inspected();
    el('column-arrows').hidden = columns.length < 2 || inspected();
  }
  function paintAlbum() {
    const i = index(), album = albums[i];
    if (!album) return;
    el('album-title').textContent = album.title;
    el('album-artist').textContent = album.artist;
    el('album-count').textContent = number(album.tracks.length);
    el('album-duration').textContent = duration(album.tracks.reduce((total, s) => total + s.duration, 0));
    paintShelfNavigation();
    el('file-number').textContent = boxCode(album.key);
    const detail = inspected();
    el('shelf-view').classList.toggle('is-reading', detail);
    view.querySelector<HTMLElement>('.album-facts')!.hidden = !detail;
    inspectButton.setAttribute('aria-expanded', String(detail));
    const fromFlat = detail && history.state?.fromFlat;
    inspectButton.querySelector('.action-label span')!.textContent = fromFlat ? '返回平铺' : detail ? '放回原位' : '查看整张专辑';
    inspectButton.querySelector('small')!.textContent = fromFlat ? 'Back to flat view' : detail ? 'Return to slot' : 'Access file';
    inspectButton.lastElementChild!.textContent = detail ? '↙' : '↗';
    albumSongs.hidden = false;
    renderSongs(album, detail ? album.tracks : album.tracks.slice(0,3));
  }
  function showDirectory() {
    if (view.hidden) return;
    const returnScroll=motion ? rackScroll : undefined;
    clearMotion();
    const wasInspecting = inspected();
    const requested = new URL(location.href).searchParams.get('directory') || 'shelf';
    const album=findAlbum(albums,requested);
    currentKey = album?.key || 'shelf';
    if (columns.length) {
      const requestedColumn = new URL(location.href).searchParams.get('column') || history.state?.shelfColumn;
      let column = columns.find(c => c.key === (requestedColumn || columnKey)) || columns[0];
      if (album && !column.albums.some(a => a.key === album.key)) column = columns.find(c => c.albums.some(a => a.key === album.key))!;
      columnKey = column.key;
      selectedKey = album?.key || findAlbum(column.albums,history.state?.shelfAlbum || bookmarks.get(column.key))?.key || column.albums[0].key;
      bookmarks.set(columnKey, selectedKey);
    }
    const hasBoxes = albums.length > 0;
    const flat = hasBoxes && !inspected() && new URL(location.href).searchParams.get('view') === 'flat';
    const rack = hasBoxes && !flat;
    shelfNavigation.hidden = !rack;
    el('shelf-modes').hidden = !hasBoxes || inspected();
    flatMode.setAttribute('aria-pressed', String(flat));
    rackMode.setAttribute('aria-pressed', String(!flat));
    rackPanel.hidden = !rack;
    rackPanel.inert=flat;
    flatPanel.hidden = !flat;
    view.classList.toggle('has-rack', rack);
    view.classList.toggle('has-flat', flat);
    if (hasBoxes) el('library-title').textContent=flat?'专辑墙':lastZone?'分区音乐库':'Album Shelf';
    if (rack && returnScroll!==undefined) workspace.scrollTop=returnScroll;
    if (!flat) flatShelf.hide();
    if (!rack) shelf.hide();
    if (!rack) solid?.pause();
    if (hasBoxes) {
      el('empty-directory').hidden = true;
      if (flat) {
        flatShelf.show(columns, columnIndex(), rowIndex());
        if (wasInspecting) flatShelf.focusSelected();
      } else {
        paintAlbum(); showRack();
      }
    } else {
      el('empty-directory').textContent = lastZone ? '这个分区暂时没有歌曲。' : '专辑架暂时没有歌曲。';
      el('empty-directory').hidden = false;
    }
    prepareSelectedAlbum();
  }
  function indexCatalog(songs: LibrarySong[], playlists: Catalog['playlists']) {
    const placements = new Map<string, {index:number; album:Album}[]>();
    const groups = new Map<string, Album>();
    for (const song of songs) {
      if (song.desktopId) nativeIds.set(song.id,song.desktopId);
      const info = albumInfo(song);
      let group = groups.get(info.key);
      if (!group) { group = {...info, fileNo: groups.size + 1, tracks: []}; groups.set(info.key, group); }
      group.tracks.push(song);
      if (!group.art && song.list) group.art = 'library-art?' + locator(song);
      if (song.bundled) group.bundled = true;
      for (const loc of song.locations || []) {
        if (!placements.has(loc.list)) placements.set(loc.list,[]);
        placements.get(loc.list)!.push({index:loc.index,album:group});
      }
    }
    albums = Array.from(groups.values());
    if (lastZone) {
      for (const song of fullCatalog.songs) {
        const group=groups.get(albumInfo(song).key);
        if (group) (group.libraryTracks ??= []).push(song);
      }
    }
    const discOrder=(a:LibrarySong,b:LibrarySong)=>(a.disc || 1)-(b.disc || 1) || (a.trackNo || Infinity)-(b.trackNo || Infinity);
    for(const album of albums) {
      album.tracks.sort(discOrder);
      const libraryTracks=album.libraryTracks?.sort(discOrder) || album.tracks;
      Object.assign(album,albumFields(libraryTracks));
      if (libraryTracks[0]?.releaseFolder) {
        const credits=[...new Set(libraryTracks.map(t=>t.albumArtist || t.artist).filter(Boolean))];
        album.artist=credits.length>1?'多位艺人':credits[0] || '';
      }
    }
    columns = [];
    const assigned = new Set<Album>();
    for (const list of playlists) {
      const slots=placements.get(list.id);
      if (!slots?.length) continue;
      const boxes=[...new Set(slots.sort((a,b)=>a.index-b.index).map(slot=>slot.album))];
      columns.push({key:'list.'+list.id,title:zoneName(list),albums:boxes});
      for (const box of boxes) assigned.add(box);
    }
    const loose = albums.filter(a => !assigned.has(a));
    if (loose.length) columns.push({ key: 'unfiled', title: zoneName({id:'unfiled'}), albums: loose });
    showDirectory();
  }
  function indexZone(zone:string|null) {
    const {songs,playlists}=fullCatalog;
    availableSongs=zone ? songs.filter(song=>!song.locations?.some(loc=>loc.list===zone)) : [];
    indexCatalog(zone ? zoneTracks(songs,zone) : songs,zone ? playlists.filter(list=>list.id===zone) : playlists);
  }
  function disconnected() {
    if (view.hidden) return;
    ++revision;
    catalogSignature=undefined;
    fullCatalog={songs:[],playlists:[]};indexCatalog([], []);
    document.getElementById('empty-directory')!.hidden = true;
    add.disabled = true;
    retry.hidden = false;
    status.textContent = '无法读取 foobar2000 的音乐目录，请重试连接。';
  }
  async function refresh(message = '') {
    const run = ++revision;
    retry.hidden = true;
    add.disabled = true;
    if (!albums.length) status.textContent = '正在读取歌单…';
    try {
      await player.connect();
      const catalog=await readCatalog();
      if (run !== revision || view.hidden) return;
      const zone = new URL(location.href).searchParams.get('zone');
      view.querySelector('.library-heading .received-origins')?.remove();
      if(zone && zone!=='unfiled')el('library-title').after(senderLinks({zone}));
      const signature=JSON.stringify([catalog.playlists,catalog.songs],(_key,value)=>
        value instanceof File ? [value.name,value.size,value.type,value.lastModified] : value);
      if (signature!==catalogSignature) {
        fullCatalog=catalog;
        indexZone(zone);
        catalogSignature=signature;
      }
      status.textContent = [message, catalog.legacyRead ? '' : '无法读取此浏览器以前收藏的歌曲。'].filter(Boolean).join(' ');
      add.disabled = busy || Boolean(zone && !catalog.playlists.some(list => list.id === zone));
    } catch {
      if (run === revision && !view.hidden) disconnected();
    }
  }
  function route() {
    ++destinationIntent;
    destinationPicker.close();
    cancelPreparation(); albumCandidate='';
    const url=new URL(location.href);
    const directory=url.searchParams.get('directory');
    const legacyShelf=url.pathname.endsWith('/library.html') && directory && directory!=='shelf' && !directory.startsWith('album.');
    if (url.hash==='#playlist' || legacyShelf) {
      url.pathname=new URL('./library.html',url).pathname;
      const list=directory==='playlists' ? url.searchParams.get('list') : directory?.startsWith('list.') ? directory.slice(5) : null;
      if (list && !url.searchParams.has('zone')) url.searchParams.set('zone',list);
      url.searchParams.delete('directory');
      url.searchParams.delete('list');
      if (url.hash==='#playlist') url.hash='';
      history.replaceState(history.state,'',url);
    }
    const open = location.pathname.endsWith('/library.html'), changed = view.hidden === open;
    const zone = open ? new URL(location.href).searchParams.get('zone') : null;
    const scopeChanged = open && zone !== lastZone;
    if (scopeChanged) {
      el('library-title').parentElement?.querySelector('.received-origins')?.remove();
      shelfPositions.set(lastZone,{column:columnKey,bookmarks});
      const position=shelfPositions.get(zone);
      columnKey=position?.column || '';
      bookmarks=position?.bookmarks || new Map();
      lastZone=zone;
    }
    el<HTMLAnchorElement>('library-daily').href = dailyMusicUrl(zone);
    el<HTMLAnchorElement>('zone-online-search').href = onlineSelectionUrl(zone);
    add.hidden = zone === 'unfiled';
    const back = el<HTMLAnchorElement>('return-player');
    back.href = zone ? './overview.html#' + encodeURIComponent(zone) : './music.html';
    back.querySelector('.action-label span')!.textContent = zone ? '返回分区' : '返回播放器';
    back.querySelector('small')!.textContent = zone ? 'Back to zones' : 'Back to player';
    zoneShare.hidden=!zone || zone==='unfiled';
    back.closest('header')!.hidden = !zone;
    document.documentElement.dataset.screen = open ? 'shelf' : 'player';
    el('library-title').textContent=zone?'分区音乐库':'Album Shelf';
    showPageNavigation(open ? 'shelf' : 'player', (page, href) => {
      if (page!=='shelf' && page!=='player') return false;
      visit(href);
      return true;
    });
    view.hidden = !open; deck.hidden = open;
    player.showBar(open);
    document.documentElement.classList.remove('open-on-library');
    if (open) {
      document.title = '音乐目录 · STRATA';
      if (changed || scopeChanged) {
        el('library-title').focus({preventScroll:true});
        if (scopeChanged && catalogSignature!==undefined) indexZone(zone);
        else if (scopeChanged) {
          indexCatalog([], []);
          el('empty-directory').hidden = true;
        }
        else if (albums.length) showDirectory();
        void refresh();
      } else showDirectory();
    } else {
      ++revision; clearMotion(); shelf.hide(); flatShelf.hide(); solid?.pause();
      document.title = el('track-title').textContent + ' · STRATA 音乐播放器';
      if (changed) el('track-title').focus({preventScroll:true});
    }
    if (changed) window.scrollTo(0,0);
  }
  function visit(url: string, state: { fromAlbumShelf: boolean; fromFlat?: boolean } | null = null) {
    if (new URL(url, location.href).href === location.href) return;
    history.pushState({ ...state, strataPrevious: location.href }, '', url); route();
  }
  for (const id of ['player-album','return-player']) {
    el<HTMLAnchorElement>(id).addEventListener('click', event => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = el<HTMLAnchorElement>(id).href;
      if (id==='return-player' && new URL(target).pathname.endsWith('/overview.html')) {
        const origin=document.referrer && new URL(document.referrer);
        if (origin && origin.origin===location.origin && /\/(overview|zones)\.html$/.test(origin.pathname) && !history.state?.strataPrevious) {
          event.preventDefault(); history.back();
        }
        return;
      }
      event.preventDefault(); visit(target);
    });
  }
  const dock=view.ownerDocument.getElementById('library-playback')!;
  for(const link of dock.querySelectorAll<HTMLAnchorElement>('.bar-title,.bar-cover')) {
    link.setAttribute('aria-haspopup','dialog');
    link.setAttribute('aria-controls','shelf-player');
    if(!link.classList.contains('bar-title'))link.setAttribute('aria-label','打开盒内播放器');
  }
  function switchPlaybackView(event:MouseEvent) {
    const link=(event.target as Element).closest<HTMLAnchorElement>('.bar-open,.bar-title,.bar-cover,[data-sheet-full]');
    if (!link || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    ++destinationIntent;
    const destination=link.matches('.bar-open,[data-sheet-full]')?'player':'box';
    const pending=player.pendingSong();
    if(pending) rememberDestination(destination,pending.song.id,pending.acceptedId || nativeKey(pending.song));
    else if(currentSong) rememberDestination(destination,currentSong,currentBundled?'included:default':undefined);
    openDestination(destination,link);
  }
  dock.addEventListener('click',switchPlaybackView);
  el('shelf-player').addEventListener('click',switchPlaybackView);
  inspectButton.addEventListener('click', toggleInspect);
  // After a rack swipe, some touch browsers deliver the tap without a compatibility click.
  let inspectTouch: Touch | undefined;
  inspectButton.addEventListener('touchstart', event => {
    inspectTouch = event.touches.length === 1 ? event.changedTouches[0] : undefined;
  }, {passive:true});
  inspectButton.addEventListener('touchcancel', () => { inspectTouch = undefined; });
  inspectButton.addEventListener('touchend', event => {
    const start = inspectTouch, end = event.changedTouches[0];
    inspectTouch = undefined;
    if (!start || start.identifier !== end.identifier || !event.cancelable ||
        Math.hypot(end.clientX-start.clientX, end.clientY-start.clientY) > 8 ||
        !inspectButton.contains(document.elementFromPoint(end.clientX, end.clientY))) return;
    event.preventDefault();
    inspectButton.click();
  }, {passive:false});
  prev.addEventListener('click', () => move('row', -1));
  next.addEventListener('click', () => move('row', 1));
  el('column-prev').addEventListener('click', () => move('column', -1));
  el('column-next').addEventListener('click', () => move('column', 1));
  view.addEventListener('keydown', event => {
    if (motion || zonePicker.open || currentKey !== 'shelf' || !columns.length || event.altKey || event.ctrlKey || event.metaKey ||
        (event.target as Element).closest('input,select,textarea,[contenteditable="true"]')) return;
    const keys = { ArrowLeft: ['row',-1], ArrowRight: ['row',1], ArrowUp: ['column',1], ArrowDown: ['column',-1] } as const;
    const direction = keys[event.key as keyof typeof keys];
    if (direction) {
      if (!flatPanel.hidden) {
        if ((event.target as Element).closest('.poster-filters') || !flatPanel.contains(event.target as Node)) return;
        event.preventDefault();flatShelf.step(event.key);return;
      }
      event.preventDefault();
      move(direction[0], direction[1]);
      stage.focus({preventScroll:true});
    }
    else if (event.key === 'Enter' && !(event.target as Element).closest('a,button')) { event.preventDefault(); toggleInspect(); }
  });
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.repeat || event.defaultPrevented || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    if (!view.hidden && inspected()) { toggleInspect(); inspectButton.focus(); }
    else if (!view.hidden && !flatPanel.hidden) setShelfMode(false);
    else previousScreen(new URL(location.href).searchParams.has('zone') ? './zones.html' : './overview.html');
  });
  let selection=0, playJob:Promise<void>|undefined;
  let lastFeedback:ReturnType<Player['beginPlayback']>|undefined;
  function nativeKey(song:LibrarySong) {
    if (song.bundled && currentBundled) return currentSong;
    return song.desktopId || nativeIds.get(song.id) || song.id;
  }
  function lastDestination(id:string):PlaybackDestination|undefined {
    try {
      const stored=sessionStorage.getItem('strata.playback.destination.'+id);
      if(stored==='box' || stored==='player')return stored;
    } catch { /* The in-memory choice also works without session storage. */ }
    return destinations.get(id);
  }
  function rememberDestination(destination:PlaybackDestination,...ids:(string|undefined)[]) {
    for (const id of new Set(ids)) {
      if (!id)continue;
      destinations.set(id,destination);
      try {sessionStorage.setItem('strata.playback.destination.'+id,destination);} catch { /* Already kept in memory. */ }
    }
  }
  function selectedPlayback(song:LibrarySong) {
    const pending=player.pendingSong(), id=nativeKey(song);
    if(pending) return pending.song.id===song.id || nativeKey(pending.song)===id || pending.acceptedId===id;
    return !!currentSong && currentSong===id;
  }
  async function confirmCurrent(song:LibrarySong) {
    if (player.pendingSong()) return selectedPlayback(song);
    // foobar can advance between polls. A surface-only return must still refer
    // to the song the listener clicked.
    try {
      const state=await player.readState();
      return state.playback!=='stopped' && !!state.track &&
        (state.track.id===nativeKey(song) || !!(song.bundled && state.track.bundled));
    } catch {return selectedPlayback(song);}
  }
  function openDestination(destination:PlaybackDestination,from?:HTMLElement) {
    if (destination==='box') player.openPlayer(from);
    else visit(new URL('./music.html',location.href).href);
  }
  function playSong(song: LibrarySong, group?: Album) {
    if (busy && !playJob) return;
    cancelPreparation();
    const intent=++destinationIntent;
    const trigger=document.activeElement instanceof HTMLElement?document.activeElement:undefined;
    const last=lastDestination(nativeKey(song)) || lastDestination(song.id);
    function enter(destination:PlaybackDestination,current:boolean) {
      if(intent!==destinationIntent)return;
      rememberDestination(destination,song.id,nativeKey(song));
      if (current) {
        if (!player.pendingSong()) lastFeedback?.cancel();
        openDestination(destination,trigger);
      } else startPlayback(song,group,destination,trigger);
    }
    function choose(destination:PlaybackDestination) {
      if (selectedPlayback(song)) void confirmCurrent(song).then(current=>enter(destination,current));
      else enter(destination,false);
    }
    if (view.hidden) choose('player');
    else if (!last) destinationPicker.choose(song,choose,trigger);
    else void confirmCurrent(song).then(current=>{
      if(intent!==destinationIntent)return;
      if(current) enter(last,true);
      else destinationPicker.choose(song,choose,trigger);
    });
  }
  function startPlayback(song:LibrarySong,group:Album|undefined,destination:PlaybackDestination,trigger?:HTMLElement) {
    const sourceColumn=view.hidden ? '' : columnKey;
    const origin=location.href;
    const attempt=++selection, feedback=player.beginPlayback(song,trigger,destination);
    lastFeedback=feedback;
    if (destination==='player') openDestination('player',trigger);
    busy = true; add.disabled = true;
    // Only the latest queued selection needs a native play command.
    const start=async()=>{
      if(attempt!==selection)return;
      try {
        await player.connect();
        let native=song;
        const ids=new Set<string>();
        for(const track of group?.tracks || [song]) {
          if(attempt!==selection)return;
          const item=track.list?track:await desktopSong(track);
          if(item.id!==track.id) nativeIds.set(track.id,item.id);
          ids.add(item.id);
          if(track===song)native=songInColumn(item,sourceColumn);
        }
        if(attempt!==selection)return;
        if(native.id!==song.id) rememberDestination(lastDestination(song.id) || destination,native.id);
        // A box with one collected song continues in its source playlist.
        await player.play(native,ids.size>1?[...ids]:undefined);
        feedback.started(native.id);
        if(attempt===selection && !view.hidden && location.href===origin)status.textContent='';
      } catch(error) {
        if(attempt!==selection)return;
        const message=playbackError(error,'播放失败，请检查桌面播放器或重新选歌。');
        feedback.failed(message);
        if(!view.hidden && location.href===origin) {
          status.textContent=message;
          if(error instanceof BridgeError && error.status===409)void refresh(message);
        }
      }
    };
    playJob=(playJob?playJob.then(start):start()).finally(()=>{
      if(attempt===selection){playJob=undefined;busy=false;add.disabled=!retry.hidden;}
    });
  }
  retry.addEventListener('click', () => void refresh());
  add.addEventListener('click', () => {
    if (!new URL(location.href).searchParams.has('zone')) { picker.click(); return; }
    const choices = document.createDocumentFragment();
    for (const song of availableSongs) {
      const label = document.createElement('label'), check = document.createElement('input');
      label.dataset.search=[song.title,song.artist,song.album].filter(Boolean).join(' ').toLocaleLowerCase();
      check.type = 'checkbox'; check.value = song.id;
      label.append(check, document.createTextNode([song.title, song.artist].filter(Boolean).join(' · ')));
      choices.append(label);
    }
    zoneOptions.replaceChildren(choices);
    zoneSearch.value='';
    zoneSearch.hidden=!availableSongs.length;
    zoneMessage.textContent = availableSongs.length ? '' : '音乐库中没有可添加的歌曲。';
    zoneSubmit.disabled = true;
    zonePicker.showModal();
  });
  zoneSearch.addEventListener('input',()=>{
    const query=zoneSearch.value.trim().toLocaleLowerCase();
    let matches=0;
    for(const option of zoneOptions.querySelectorAll('label')) {
      option.hidden=!option.dataset.search!.includes(query);
      if(!option.hidden) matches++;
    }
    zoneMessage.textContent=matches ? '' : '没有找到匹配的歌曲。';
  });
  zoneOptions.addEventListener('change', () => {
    zoneSubmit.disabled = !zoneOptions.querySelector('input:checked');
  });
  zoneCancel.addEventListener('click', () => zonePicker.close());
  zonePicker.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  zonePicker.querySelector('form')!.addEventListener('submit', async event => {
    event.preventDefault();
    const zone = new URL(location.href).searchParams.get('zone');
    const selected = new Set(Array.from(zoneOptions.querySelectorAll<HTMLInputElement>('input:checked'), box => box.value));
    if (!zone || !selected.size || busy) return;
    const songs = availableSongs.filter(song => selected.has(song.id));
    busy = true;
    zoneSubmit.disabled = zoneCancel.disabled = zoneOptions.inert = true;
    try {
      const ids: string[] = [];
      for (const song of songs) ids.push((await desktopSong(song)).id);
      await bridgeFetch('library-zone-add?' + new URLSearchParams({zone}), { method: 'POST', body: JSON.stringify(ids) });
      zonePicker.close();
      await refresh();
    } catch {
      zoneMessage.textContent = '未能完成添加，请检查 foobar2000 连接后重试。';
    } finally {
      busy = false;
      zoneSubmit.disabled = zoneCancel.disabled = zoneOptions.inert = false;
      add.disabled = !retry.hidden;
    }
  });
  picker.addEventListener('change', async () => {
    const files = Array.from(picker.files || []);
    picker.value = '';
    if (!files.length || busy) return;
    busy = true;
    add.disabled = true;
    const failed: string[] = [];

    for (const [i, file] of files.entries()) {
      status.textContent = '正在添加 ' + (i + 1) + ' / ' + files.length + ' · ' + file.name;
      try {
        await player.connect();
        await bridgeFetch('library-import?' + new URLSearchParams({ name: file.name }), { method: 'POST', body: file });
      } catch { failed.push(file.name); }
    }
    try {
      await refresh(failed.length ? '未能保存：' + failed.join('、') : '');
    } finally { busy = false; add.disabled = !retry.hidden; }
  });
  window.addEventListener('hashchange', route);
  window.addEventListener('popstate', route);
  window.addEventListener('strata-library-changed',()=>{if(!view.hidden)void refresh();});
  window.addEventListener('focus', () => { if (!view.hidden && !busy && !zonePicker.open) void refresh(); });
  route();
  return { disconnected, setNowPlaying };
}
