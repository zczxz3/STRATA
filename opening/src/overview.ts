import './overview.css';
import { showPageNavigation } from './page-navigation';
import { musicZones, readCatalog, type Catalog } from './catalog';
import { bridgeFetch, BridgeError } from './foobar';
import { mountTerminalPlayback } from './terminal-playback';
import { mountZoneMap } from './zone-map';
import { mountZoneTrackPicker } from './zone-track-picker';
import { createZone } from './library-actions';
import { dailyMusicUrl } from './overview-nav';

export function mountOverview() {
  document.documentElement.dataset.screen='zones';
  const root=document.createElement('main');
  root.className='terminal-home';root.dataset.terminal='';
  root.innerHTML=`
    <section class="zones-page" aria-labelledby="map-heading">
      <div class="zones-heading"><h1 id="map-heading" class="quiet-page-title" tabindex="-1">音乐分区</h1>
        <div class="map-controls" data-settings-page="zones" data-settings-group="地图视图" role="group" aria-label="地图缩放 / Map zoom">
          <button data-zoom="out" aria-label="缩小 / Zoom out">−</button><output aria-label="缩放 / Zoom">100%</output>
          <button data-zoom="in" aria-label="放大 / Zoom in">+</button><button data-zoom="reset">复位<small lang="en">Reset</small></button>
        </div>
      <div class="zone-feedback"><span class="zone-status" role="status">正在连接 foobar2000…</span><button class="zone-retry" hidden>重试 / Retry</button></div>
      </div>
      <div class="zone-actions" data-settings-page="zones" data-settings-group="分区管理">
        <a class="zone-action" href="${dailyMusicUrl()}">每日推荐</a>
        <button class="zone-create zone-action" data-settings-done type="button" aria-haspopup="dialog"><span aria-hidden="true">＋</span> 新建分区</button>
      </div>
      <div class="zone-map" tabindex="0" aria-label="音乐分区地图 / Music zone map" aria-describedby="map-hint"><canvas aria-hidden="true"></canvas><div class="zone-labels"></div></div>

      <div class="map-foot"><p id="map-hint"><span>拖动平移 · 滚动或双指缩放</span></p>

      </div>
    </section>
    <section class="sources-page" aria-labelledby="source-heading" hidden>
      <div class="sources-heading"><h1 id="source-heading" tabindex="-1">搜索音乐</h1></div>
      <section class="online-panel" aria-label="在线音乐"></section>
      <div class="source-record" data-settings-page="sources" data-settings-group="本机播放">
        <div class="source-line"><div><small>本机播放器</small><h2>foobar2000</h2></div>
          <span class="source-status" role="status">正在连接</span></div>
        <dl><dt>当前曲目 <small lang="en">Track</small></dt><dd class="source-track">—</dd></dl>
        <button class="source-connect" type="button">重新连接 <small lang="en">Reconnect</small></button>
      </div>
    </section>
    <div id="terminal-playback"></div>
    <dialog class="zone-editor record-sheet" aria-labelledby="zone-name-label"><form class="record-plane">
      <div class="zone-edit-line">
        <label for="zone-name">分区名称</label>
        <div class="zone-name-entry"><input id="zone-name" type="text" maxlength="64" placeholder="未命名分区" autocomplete="off" autofocus></div>
        <div class="record-measure"><small>区内歌曲 / 首</small><div class="zone-song-count">
          <b data-zone-count></b><button type="button" data-remove-tracks aria-haspopup="dialog" aria-controls="zone-tracks" hidden>移出歌曲</button>
        </div></div>
      </div>
      <p data-zone-read-error role="status" hidden><span></span> <button type="button">重新读取</button></p>
      <p class="zone-delete-note" hidden></p>
      <p role="alert" hidden></p><div class="zone-editor-actions">
        <button type="button" data-remove hidden>删除分区</button>
        <button type="button" data-cancel>取消 <small lang="en">Cancel</small></button>
        <button type="submit"><span>保存</span> <small lang="en">Save</small></button></div></form></dialog>`;
  document.body.append(root);
  const find=<T extends HTMLElement=HTMLElement>(selector:string)=>root.querySelector<T>(selector)!;
  const scene=find('.zones-page'), sources=find('.sources-page'), map=find('.zone-map');
  const retry=find<HTMLButtonElement>('.zone-retry'), status=find('.zone-status');
  let catalog:Catalog|undefined;
  const trackPicker=mountZoneTrackPicker(root,async message=>{
    await refresh(undefined,message);
    return catalogReady ? catalog : undefined;
  });
  const {update,syncZoom,setCatalogAvailable}=mountZoneMap(map,find('.map-controls'),find<HTMLDialogElement>('.zone-editor'),find('.zone-create'),{
    openRemoval(zoneId) {
      if (catalogReady && catalog) trackPicker.open(catalog,zoneId,'remove');
    },
    async write(op,zone,name) {
      const query=new URLSearchParams();
      if(zone) {
        query.set('op',op);query.set('list',zone.id);query.set('original',zone.title || '');
        if(op==='delete') query.set('count',String(zone.count));
      }
      if(name) query.set('name',name);
      try {
        if(!zone)return await createZone(name || '');
        const response=await bridgeFetch('library-list-edit?'+query,{method:'POST'});
        const {id}=await response.json();
        if(op==='delete' && location.hash==='#'+encodeURIComponent(id)) history.replaceState(history.state,'',location.pathname+location.search);
        return id as string;
      } catch (error) {
        if(error instanceof BridgeError && error.status===409) {
          await refresh();
          throw Error(op==='delete'?'分区内容已变化，请重新打开并核对后再删除。':'分区已变化或名称已存在，请核对后重试。');
        }
        throw Error('操作失败，请确认 foobar2000 已连接后重试。');
      }
    },
    refresh
  });
  let revision=0, catalogReady=false, reading=false;
  function catalogUnavailable(message:string) {
    catalog=undefined;catalogReady=false;
    trackPicker.syncTarget(undefined);
    setCatalogAvailable(false,message);
    status.textContent=message;retry.hidden=false;
  }
  async function refresh(focusId?:string, committedMessage='') {
    const run=++revision;
    reading=true;retry.hidden=true;status.textContent=map.querySelector('a') ? '' : '正在读取音乐分区…';
    try {
      const latest=await readCatalog();
      if (run!==revision) return;
      catalog=latest;
      const zones=musicZones(catalog);
      trackPicker.syncTarget(catalog);
      setCatalogAvailable(true);
      update(zones,focusId);catalogReady=true;
      status.textContent=committedMessage || (zones.length ? '' : '还没有分区，可在右上角设置中创建。');
    } catch {
      if (run!==revision) return;
      catalogUnavailable(committedMessage+'无法读取最新分区。');
    } finally { if (run===revision) reading=false; }
  }
  let online: ReturnType<typeof import('./online-sources').mountOnlineSources> | undefined;
  async function activateOnline() {
    const {mountOnlineSources} = await import('./online-sources');
    if (sources.hidden) return;
    online ??= mountOnlineSources(find('.online-panel'), () => {
      catalogReady=false;
      if (!scene.hidden) void refresh();
    });
    online.open();
  }
  function route(focus=false) {
    const showingSources=new URLSearchParams(location.search).get('view')==='sources';
    scene.hidden=showingSources;sources.hidden=!showingSources;
    if (showingSources) void activateOnline();
    else {online?.close();syncZoom();}
    document.title=(showingSources ? '音源' : '音乐终端')+' · STRATA';
    showPageNavigation(showingSources ? 'sources' : 'zones', (page, href) => {
      if (page !== 'sources' && page !== 'zones') return false;
      if ((page === 'sources') !== showingSources) {
        history.pushState(null, '', href);
        route(true);
      }
      return true;
    });
    if (focus) find(showingSources ? '#source-heading' : '#map-heading').focus({preventScroll:true});
    if (!showingSources && !catalogReady && !reading && root.dataset.connection==='online') void refresh();
  }
  window.addEventListener('popstate',()=>route(true));
  window.addEventListener('strata-library-changed',()=>{catalogReady=false;if(!scene.hidden)void refresh();});
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden && !scene.hidden && !reading && root.dataset.connection==='online') void refresh();
  });
  route();
  const connect=mountTerminalPlayback(root,()=>{
    catalogReady=false;
    if (!scene.hidden) void refresh();
  },()=>{
    ++revision;reading=false;
    catalogUnavailable('foobar2000 离线，重新连接后可读取分区。');
  });
  retry.addEventListener('click',()=>{if(root.dataset.connection==='online') void refresh(); else connect();});
}

