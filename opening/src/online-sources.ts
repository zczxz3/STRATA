import './online-sources.css';
import { bridgeFetch, BridgeError, clock, playbackError, playbackSource } from './foobar';
import {composeShare} from './share-entry';
import { albumResult, type AlbumHit } from './source-albums';
import {canBrowseComments,openSongComments} from './song-comments';

import { musicProviders } from '../music-providers.mjs';
import type { Provider } from '../share-format.mjs';
type Account = { login:boolean; name:string };
type Accounts = Record<Provider, Account>;
type Track = { id:string; title:string; artists:string[]; album:string; ms:number; vip:boolean;albumId?:string;audioId?:string };
type Playlist = { id:string; title:string; count:number };
type SearchKind = 'song' | 'album';
const names = Object.fromEntries(Object.entries(musicProviders).map(([id,provider])=>[id,provider.name]));
const providers=Object.keys(names) as Provider[];
const blank = ():Account => ({login:false, name:''});

function button(title:string, fn:()=>void) {
  const el = document.createElement('button');
  el.type='button'; el.textContent=title; el.addEventListener('click',fn);
  return el;
}
function message(error:unknown) {
  const status = error instanceof BridgeError ? error.status : 0;
  switch (status) {
    case 401: return '登录已过期，请重新扫码。';
    case 409: return '分区或登录状态已变化，请重新选择。';
    case 410: return '请重新搜索或打开歌单，再选择这首歌。';
    case 422: return '平台没有提供可播放的完整音频，请检查账号权限或换一首歌。';
    case 503: return '无法写入 foobar2000，请重新连接本机播放器。';
    default: return '音源暂时没有响应，请重试。';
  }
}

export function mountOnlineSources(root:HTMLElement, changed:()=>void) {
  root.innerHTML = '<h2>在线音乐</h2><div class="online-switch" role="group" aria-label="音乐平台">' +
    Object.entries(names).map(([id,name])=>`<button data-provider="${id}">${name}</button>`).join('') + '</div>' +
    '<div class="online-account"><span data-account role="status"></span><button data-login>扫码登录</button></div>' +
    '<form class="online-search"><div class="online-search-kinds" role="group" aria-label="搜索类别"><button type="button" data-kind="song" aria-pressed="true">歌曲</button><button type="button" data-kind="album" aria-pressed="false">专辑</button></div><input type="search" maxlength="120" aria-label="歌曲或歌手" placeholder="输入歌名或歌手" required><button type="submit">搜索</button><button type="button" data-daily aria-pressed="false">每日推荐</button><button type="button" data-lists>我的歌单</button></form>' +
    '<p class="online-status" role="status"></p><div class="online-tools" hidden><button data-back hidden>返回歌单</button><label>加入分区 <select aria-label="目标分区"></select></label></div>' +
    '<form class="online-import" hidden><label>本地播放列表名称 <input maxlength="64" required></label><button>保存歌单</button><button type="button">取消</button></form>' +
    '<div class="online-results"></div><button data-more hidden>显示更多</button>' +
    '<dialog class="online-qr" aria-labelledby="qr-title"><div class="qr-heading"><h2 id="qr-title"></h2><button data-close aria-label="关闭登录">关闭</button></div>' +
    '<label class="qr-channel">扫码方式 <select aria-label="扫码方式"><option value="qqmusic">QQ 音乐 App</option><option value="qq">手机 QQ</option><option value="wechat">微信</option></select></label>' +
    '<div class="qr-frame"><img hidden alt="登录二维码"></div><p role="status"></p><button data-retry>刷新二维码</button></dialog>';
  const find = <T extends HTMLElement=HTMLElement>(selector:string) => root.querySelector<T>(selector)!;
  const account=find('[data-account]'), login=find<HTMLButtonElement>('[data-login]'), lists=find<HTMLButtonElement>('[data-lists]');
  const daily=find<HTMLButtonElement>('[data-daily]');
  const search=find<HTMLFormElement>('form'), query=find<HTMLInputElement>('input'), tools=find('.online-tools'), zone=find<HTMLSelectElement>('select[aria-label="目标分区"]');
  const kinds=find('.online-search-kinds');
  const status=find('.online-status'), results=find('.online-results'), more=find<HTMLButtonElement>('[data-more]'), back=find<HTMLButtonElement>('[data-back]');
  const dialog=find<HTMLDialogElement>('dialog'), qrStatus=find('.online-qr p'), qrImage=find<HTMLImageElement>('.qr-frame img');
  const channel=find<HTMLSelectElement>('.qr-channel select'), retry=find<HTMLButtonElement>('[data-retry]');
  let provider:Provider='ne', accounts=Object.fromEntries(providers.map(id=>[id,blank()])) as Accounts, accountKnown=false;
  let providerChosen=false, openingAccounts=Promise.resolve();
  let active=false, session=0, revision=0, qrRun=0, accountRun=0, timer=0;
  let afterLogin:(()=>void)|undefined;
  let songs:Track[]=[], shown=0, heading='', detail=false, fetching:AbortController|undefined;
  let searchKind:SearchKind='song';
  const albumPageSize=30;
  let albumSearch:{query:string; offset:number; ids:Set<string>; signal:AbortSignal}|undefined;
  const endpoint = (op:string, params:Record<string,string>={}) => 'online/'+provider+'/'+op+'?'+new URLSearchParams(params);

  function setSearchKind(next:SearchKind) {
    searchKind=provider==='ne' ? next : 'song';
    query.placeholder=searchKind==='album' ? '输入专辑名或歌手' : '输入歌名或歌手';
    query.setAttribute('aria-label',searchKind==='album' ? '专辑或歌手' : '歌曲或歌手');
    for (const tab of kinds.querySelectorAll<HTMLButtonElement>('[data-kind]'))
      tab.setAttribute('aria-pressed',String(tab.dataset.kind===searchKind));
  }
  function paintAccount() {
    const a=accounts[provider];
    account.textContent=names[provider]+' · '+(accountKnown ? (a.login ? ['已登录',a.name].filter(Boolean).join(' · ') : '未登录') : '账号状态待确认');
    login.textContent=a.login ? '退出登录' : '扫码登录';
    lists.hidden=!a.login;
    kinds.hidden=provider!=='ne';
    setSearchKind(searchKind);
    for (const tab of root.querySelectorAll<HTMLButtonElement>('[data-provider]')) tab.setAttribute('aria-pressed',String(tab.dataset.provider===provider));
  }
  async function readAccounts(chooseDefault=false) {
    const n=++accountRun;
    try {
      const data=await (await bridgeFetch('online/status')).json() as Accounts;
      if (active && n===accountRun) {
        accounts=data; accountKnown=true;
        if(chooseDefault && !providerChosen && !accounts[provider].login) provider=providers.find(id=>accounts[id].login) || provider;
        paintAccount();
      }
    } catch { if (active && n===accountRun) { accountKnown=false; paintAccount(); } }
  }
  async function readZones(initialZone='') {
    const n=session;
    if (initialZone) {
      const pending=new Option('正在确认目标分区…','');
      pending.disabled=true;
      zone.add(pending);
      pending.selected=true;
    }
    try {
      const rows = await (await bridgeFetch('online/zones')).json() as Playlist[];
      if (!active || n!==session) return;
      const selected=initialZone || zone.value;
      const online=rows.find(z=>z.title==='在线收听');
      zone.replaceChildren(new Option('在线收听',online?.id || ''), ...rows.filter(z=>z!==online).map(z=>new Option(z.title==='Default Playlist'?'未命名分区':z.title,z.id)));
      if (Array.from(zone.options).some(o=>o.value===selected)) zone.value=selected;
      else if (initialZone) {
        const missing=new Option('请选择可用的目标分区','');
        missing.disabled=true;
        zone.add(missing);
        missing.selected=true;
      }
    } catch {
      if (active && n===session && initialZone && zone.selectedOptions[0]?.disabled)
        zone.selectedOptions[0].textContent='目标分区无法读取';
    }
  }
  const importForm=find<HTMLFormElement>('.online-import'), importName=importForm.querySelector('input')!;
  const submitImport=importForm.querySelector('button')!, importList=button('导入整张歌单',()=>{
    importForm.hidden=false;importName.value=heading.slice(0,64);importName.focus();importName.select();
  });
  tools.insertBefore(importList,zone.parentElement);importList.hidden=true;
  function share(name:string,rows:Track[]) {
    composeShare({group:{name,tracks:rows.map(t=>({provider,id:t.id,title:t.title,artist:t.artists.join(' / '),album:t.album,ms:Math.round(t.ms),albumId:t.albumId,audioId:t.audioId}))}});
  }
  const shareList=button('分享歌单',()=>share(heading,songs));
  tools.insertBefore(shareList,zone.parentElement);shareList.hidden=true;
  let remoteId='';
  importForm.querySelector<HTMLButtonElement>('button[type=button]')!.onclick=()=>{importForm.hidden=true;};
  importForm.onsubmit=async event=>{
    event.preventDefault();
    const n=revision,name=importName.value.trim();
    if(!remoteId || !name || submitImport.disabled)return;
    submitImport.disabled=true;status.textContent='正在将歌单按原顺序保存到 foobar2000…';
    try {
      const result=await (await bridgeFetch(endpoint('import',{id:remoteId,name}),{method:'POST'})).json();
      changed();void readZones();
      if(n===revision){importForm.hidden=true;status.textContent='已导入 '+result.count+' 首。 ';
        const link=document.createElement('a');link.href='./library.html?'+new URLSearchParams({zone:result.id});link.textContent='打开「'+name+'」';status.append(link);}
    }catch(error){
      if(n===revision) {
        if(error instanceof BridgeError && error.status===409) status.textContent='已有同名播放列表，请换一个名称。';
        else if(error instanceof BridgeError && error.status===422) status.textContent='平台返回的曲目不完整，未创建本地播放列表。';
        else status.textContent=message(error);
      }
    }
    finally{submitImport.disabled=false;}
  };
  zone.add(new Option('在线收听',''));
  function resetResults() {
    fetching?.abort(); ++revision;
    albumSearch=undefined;more.disabled=false;
    results.replaceChildren(); songs=[]; shown=0; detail=false; heading='';
    daily.setAttribute('aria-pressed','false');
    tools.hidden=back.hidden=more.hidden=importForm.hidden=importList.hidden=shareList.hidden=true;remoteId='';status.textContent='';
  }
  function selectProvider(next:Provider) {
    providerChosen=true;
    if(next!==provider){provider=next;resetResults();query.value='';}
    paintAccount();
  }
  async function write(track:Track, play:boolean, row:HTMLElement) {
    const destination=zone.selectedOptions[0];
    if (!destination || destination.disabled) {
      status.textContent='请先选择可用的目标分区。';
      zone.focus();
      return;
    }
    const n=revision, source=provider, target=destination.textContent;
    const access=row.querySelector<HTMLElement>('.online-access')!;
    const controls=row.querySelectorAll<HTMLButtonElement>('button:not(.online-song-comment)');
    controls.forEach(b=>b.disabled=true);
    status.textContent=play ? '正在连接音频…' : '正在加入分区…';
    try {
      const response=await bridgeFetch(endpoint(play?'play':'add',{id:track.id,zone:zone.value}),{method:'POST'});
      changed();
      if (n===revision) {
        status.textContent=play ? '正在播放「'+track.title+'」。' : '「'+track.title+'」已在「'+target+'」。';
        if(play)access.textContent=playbackSource(response,names[source])+' · 正在播放完整版';
      }
    } catch (error) {
      if(n!==revision)return;
      const verify=error instanceof BridgeError && error.status===428;
      if(!play || !(error instanceof BridgeError) || (!verify && error.status!==422)){status.textContent=play?playbackError(error,message(error)):message(error);return;}
      status.textContent=playbackError(error,message(error));
      if(verify){
        access.replaceChildren();
        if(accountKnown && !accounts.kg.login) access.append(button('扫码登录酷狗',()=>{
          const resume=n===revision && source==='kg' ? ()=>{
            if(n===revision && row.isConnected) void write(track,true,row);
          } : undefined;
          selectProvider('kg');
          if(!accounts.kg.login) openLogin(resume);
        }));
      } else {
        access.textContent=accountKnown && !accounts[source].login ? names[source]+'尚未登录。' : names[source]+'暂未提供完整版。';
      }
      for(const other of providers.filter(id=>id!==source && (verify || accounts[id].login))) {
        access.append(button('在'+names[other]+'查找',()=>{
          selectProvider(other);
          setSearchKind('song');
          query.value=[track.title,track.artists[0]].filter(Boolean).join(' ').slice(0,120);
          void read('search',query.value);
        }));
      }
    }
    finally { controls.forEach(b=>b.disabled=false); }
  }
  function nextPage() {
    const batch=document.createDocumentFragment();
    for (const track of songs.slice(shown,shown+30)) {
      const row=document.createElement('div'), text=document.createElement('div'), title=document.createElement('strong'), meta=document.createElement('span');
      row.className='online-song'; title.textContent=track.title;
      meta.textContent=[track.artists.join(' / '),track.album,track.ms?clock(track.ms/1000):'',names[provider],track.vip?'会员或付费曲目':''].filter(Boolean).join(' · ');
      const access=document.createElement('span');access.className='online-access';
      text.append(title,meta,access);
      const play=button('播放',()=>void write(track,true,row)), add=button('加入',()=>void write(track,false,row));
      play.setAttribute('aria-label','播放 '+track.title); add.setAttribute('aria-label','将 '+track.title+' 加入所选分区');
      row.append(text,play,add,button('分享',()=>share(track.title,[track])));
      if (canBrowseComments(provider,track.id)) {
        const source={provider,id:track.id,title:track.title,artist:track.artists.join(' / ')};
        const comments=button('评论',()=>openSongComments(source,comments));
        comments.className='online-song-comment';
        comments.setAttribute('aria-label','查看 '+track.title+' 的评论');
        comments.setAttribute('aria-haspopup','dialog');
        row.append(comments);
      }
      batch.append(row);
    }
    shown=Math.min(shown+30,songs.length); results.append(batch); more.hidden=shown>=songs.length;
  }
  async function nextAlbumPage() {
    const page=albumSearch;
    if (!page || more.disabled) return;
    more.disabled=true;
    try {
      const response=await bridgeFetch(endpoint('search',{q:page.query,type:'album',offset:String(page.offset)}),{signal:page.signal});
      const hits=await response.json() as AlbumHit[];
      if (albumSearch!==page) return;
      const batch=document.createDocumentFragment();
      for (const album of hits) {
        if (page.ids.has(album.id)) continue;
        page.ids.add(album.id);
        batch.append(albumResult(album,{
          zone, signal:page.signal, changed,
          async load(id) {
            const response=await bridgeFetch('online/ne/album?'+new URLSearchParams({id}),{signal:page.signal});
            return ((await response.json()) as {tracks:Track[]}).tracks;
          },
          async add(id, selectedZone, ids) {
            const params=new URLSearchParams({id,zone:selectedZone});
            const response=await bridgeFetch('online/ne/album-add?'+params,{
              method:'POST', body:JSON.stringify({ids}),
            });
            return ((await response.json()) as {count:number}).count;
          },
        }));
      }
      results.append(batch);
      page.offset+=hits.length;
      tools.hidden=zone.parentElement!.hidden=!page.ids.size;
      status.textContent=page.ids.size ? '已显示 '+page.ids.size+' 张专辑' : '没有找到匹配的专辑。';
      more.hidden=hits.length<albumPageSize;
    } catch (error) {
      if (albumSearch!==page) return;
      status.textContent=message(error);
      more.hidden=false;
    } finally {
      if (albumSearch===page) more.disabled=false;
    }
  }
  async function read(op:'search'|'daily'|'lists'|'list', value='', title='') {
    resetResults();
    const n=revision;
    detail=op==='list';
    back.hidden=!detail; tools.hidden=!detail; zone.parentElement!.hidden=true;
    if (op==='daily') {
      daily.setAttribute('aria-pressed','true');
      if (!musicProviders[provider].daily || (accountKnown && !accounts[provider].login)) {
        status.textContent=musicProviders[provider].daily
          ? '登录'+names[provider]+'后查看每日推荐。' : names[provider]+'暂未提供每日推荐。';
        return;
      }
    }
    status.textContent='正在读取'+names[provider]+'…';
    fetching=new AbortController();
    if (op==='search' && searchKind==='album') {
      albumSearch={query:value,offset:0,ids:new Set(),signal:fetching.signal};
      await nextAlbumPage();
      return;
    }
    try {
      const r=await bridgeFetch(endpoint(op,op==='search'?{q:value}:op==='list'?{id:value}:{}),{signal:fetching.signal});
      const data=await r.json();
      if (n!==revision) return;
      if (op==='lists') {
        const rows=data as Playlist[];
        status.textContent=rows.length?'我的歌单 · '+rows.length:'这个账号还没有歌单。';
        for (const list of rows) {
          const item=button('',()=>void read('list',list.id,list.title));
          const name=document.createElement('span'), count=document.createElement('span');
          item.className='online-list'; name.textContent=list.title; count.textContent=list.count+' 首 ›';
          item.append(name,count); results.append(item);
        }
      } else {
        songs=data as Track[];
        heading=detail ? title : op==='daily' ? names[provider]+' · 每日推荐' : '搜索结果';
        remoteId=detail?value:'';importList.hidden=!detail;
        shareList.hidden=!detail || !songs.length;
        const empty=detail ? '这个歌单还没有歌曲。' : op==='daily' ? '平台今天还没有返回推荐歌曲。' : '没有找到匹配的歌曲。';
        status.textContent=songs.length ? heading+' · '+songs.length+' 首' : empty;
        tools.hidden=!detail && !songs.length; zone.parentElement!.hidden=!songs.length;
        nextPage();
      }
    } catch (error) {
      if (n!==revision) return;
      if (op==='daily' && error instanceof BridgeError && error.status===401) {
        status.textContent='请重新扫码登录'+names[provider]+'。 ';
        status.append(button('重新扫码',()=>openLogin()));
      } else status.textContent=message(error);
      if (op!=='search') void readAccounts();
    }
  }
  function stopQR() { ++qrRun; clearTimeout(timer); qrImage.hidden=true; qrImage.removeAttribute('src'); }
  async function startQR() {
    stopQR(); const n=qrRun;
    retry.disabled=true; qrStatus.textContent='正在获取二维码…';
    const source=provider;
    const scanner=provider==='qq'?channel.selectedOptions[0].text:names[provider]+' App';
    try {
      const r=await bridgeFetch(endpoint('qr',provider==='qq'?{channel:channel.value}:{}),{method:'POST'});
      const data=await r.json() as {image:string;token:string};
      if (n!==qrRun || !dialog.open) return;
      qrImage.src=data.image; qrImage.hidden=false; retry.disabled=false;
      qrStatus.textContent='请用'+scanner+'扫码。';
      async function poll() {
        if (n!==qrRun || !dialog.open) return;
        if (!document.hidden) try {
          const r=await bridgeFetch(endpoint('check',{token:data.token}),{method:'POST'});
          const {state}=await r.json();
          if (n!==qrRun || !dialog.open) return;
          if (state==='ok') {
            const resume=afterLogin;
            const intent=revision;
            dialog.close(); await readAccounts();
            if (active && intent===revision && provider===source && accounts[source].login) {
              if(resume) resume();
              else void read(daily.getAttribute('aria-pressed')==='true' ? 'daily' : 'lists');
            }
            return;
          }
          if (state==='expired' || state==='error') { qrImage.hidden=true; qrStatus.textContent=state==='expired'?'二维码已过期，请刷新。':'平台未确认登录，请刷新二维码重试。'; return; }
          qrStatus.textContent=state==='scanned'?'已扫码，请在手机上确认登录。':'请用'+scanner+'扫码。';
        } catch { if (n!==qrRun) return; qrStatus.textContent='连接中断，正在重试…'; }
        if (n===qrRun) timer=window.setTimeout(()=>void poll(),2200);
      }
      timer=window.setTimeout(()=>void poll(),1800);
    } catch (error) { if (n===qrRun) { qrStatus.textContent=message(error); retry.disabled=false; } }
  }
  dialog.addEventListener('close',()=>{stopQR();afterLogin=undefined;});
  find('[data-close]').onclick=()=>dialog.close();
  retry.onclick=()=>void startQR(); channel.onchange=()=>void startQR();
  function openLogin(resume?:()=>void) {
    afterLogin=resume;
    find('#qr-title').textContent=names[provider]+'扫码登录';
    find('.qr-channel').hidden=provider!=='qq';
    dialog.showModal(); void startQR();
  }
  login.onclick=async ()=>{
    providerChosen=true;
    if (!accounts[provider].login) {
      openLogin(); return;
    }
    const selected=provider; login.disabled=true;
    try {
      await bridgeFetch(endpoint('logout'),{method:'POST'});
      accounts[selected]=blank();
      if (provider===selected) { resetResults(); paintAccount(); }
    } catch (error) { if (provider===selected) status.textContent=message(error); }
    finally { login.disabled=false; }
  };
  for (const tab of root.querySelectorAll<HTMLButtonElement>('[data-provider]')) tab.onclick=()=>{
    const next=tab.dataset.provider as Provider;
    const reopen=next!==provider && daily.getAttribute('aria-pressed')==='true';
    selectProvider(next);
    if(reopen) {
      daily.setAttribute('aria-pressed','true');
      void openDaily();
    }
  };
  search.onsubmit=async event=>{
    event.preventDefault();const n=revision, term=query.value.trim();
    if(!term)return;
    if(!providerChosen)await openingAccounts;
    if(active && n===revision && term===query.value.trim())void read('search',term);
  };
  for (const tab of kinds.querySelectorAll<HTMLButtonElement>('[data-kind]')) tab.onclick=()=>{
    const next=tab.dataset.kind as SearchKind;
    if (next===searchKind) return;
    setSearchKind(next);
    if (query.value.trim()) search.requestSubmit();
    else query.focus();
  };
  async function openDaily() {
    const n=revision;
    await openingAccounts;
    if (!active || n!==revision) return;
    void read('daily');
  }
  lists.onclick=back.onclick=()=>void read('lists');
  more.onclick=()=>{if(albumSearch)void nextAlbumPage();else nextPage();};
  daily.onclick=()=>void openDaily();
  paintAccount();
  return {
    open() {
      if(active)return;
      active=true;++session;
      const params=new URLSearchParams(location.search),requested=params.get('provider');
      if(providers.includes(requested as Provider))selectProvider(requested as Provider);
      openingAccounts=readAccounts(true);
      const dailyLink=params.get('browse')==='daily';
      setSearchKind(params.get('browse')==='album' ? 'album' : 'song');
      const initialZone=params.get('zone');
      const zonesReady=readZones(initialZone && /^p\d+$/.test(initialZone) ? initialZone : '');
      const term=params.get('q')?.trim().slice(0,120);
      if(term){query.value=term;search.requestSubmit();}
      else if(dailyLink) {
        daily.setAttribute('aria-pressed','true');
        const n=revision;
        void zonesReady.then(()=>{if(n===revision)void openDaily();});
      }
    },
    close() { active=false; ++session; ++accountRun; resetResults(); stopQR(); if (dialog.open) dialog.close(); },
  };
}
