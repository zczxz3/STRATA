import { catalogAccess, galleryLayout, galleryLyrics, mapZoom, shelfView } from './ui-preferences';
import { bridgeFetch, BridgeError, type DesktopState } from './foobar';
import { mountPlaybackOrder } from './playback-order';
import { mountCrossfade } from './crossfade';
import { composeShare, openShareFile } from './share-entry';
import { createZone, importSongs } from './library-actions';

const names={zones:'分区',shelf:'专辑',player:'播放器',sources:'音源',profile:'档案'};
type Category=keyof typeof names;
type Preference={choices:Record<string,string>;read():string;set(value:string):void;listen(fn:()=>void,signal?:AbortSignal):void};

function section(title:string) {
  const group=document.createElement('section'), heading=document.createElement('h3');
  heading.textContent=title;group.append(heading);group.dataset.globalSection='';
  return group;
}
function button(label:string, action:()=>void) {
  const control=document.createElement('button');
  control.type='button';control.className='paper-action';control.textContent=label;control.onclick=action;
  return control;
}
function selectPreference(label:string, preference:Preference, signal:AbortSignal) {
  const field=document.createElement('label'), select=document.createElement('select');
  for(const [key,text] of Object.entries(preference.choices))select.add(new Option(text,key));
  const update=()=>{select.value=preference.read();};
  update();preference.listen(update,signal);
  select.onchange=()=>preference.set(select.value);
  field.append(label,select);
  return field;
}
function zoneCreation() {
  const group=section('分区管理'), form=document.createElement('form');
  form.className='settings-zone-create';
  form.innerHTML='<label>分区名称<input required maxlength="64" autocomplete="off"></label><button class="paper-action" type="submit">新建分区</button><span role="status"></span>';
  const input=form.querySelector('input')!, submit=form.querySelector('button')!, status=form.querySelector('span')!;
  form.onsubmit=async event=>{
    event.preventDefault();
    const name=input.value.trim();
    if(submit.disabled)return;
    if(!name){status.textContent='请输入分区名称。';input.focus();return;}
    submit.disabled=input.disabled=true;status.textContent='正在创建…';
    try {
      await createZone(name);
      window.dispatchEvent(new Event('strata-library-changed'));
      status.textContent='已创建「'+name+'」';input.value='';
    } catch(error) {
      status.textContent=error instanceof BridgeError && error.status===409?'已有同名分区，请换一个名称。':'创建失败，请检查 foobar2000 连接后重试。';
    } finally {submit.disabled=input.disabled=false;}
  };
  group.append(form);return group;
}

function libraryImport() {
  const group=section('曲库'), picker=document.createElement('input'), status=document.createElement('span');
  picker.type='file';picker.multiple=true;picker.accept='audio/*,.m4a,.mp3,.flac,.wav,.ogg,.opus,.wv,.ape,.aif,.aiff';picker.hidden=true;
  status.setAttribute('role','status');
  const add=button('添加本地歌曲',()=>picker.click());
  picker.onchange=async ()=>{
    const files=Array.from(picker.files || []);picker.value='';
    if(!files.length || add.disabled)return;
    add.disabled=true;
    let connected:Promise<void>|undefined;
    const connect=()=>connected ??= bridgeFetch('connect',{method:'POST'}).then(()=>{});
    try {
      const failed=await importSongs(files,connect,text=>{status.textContent=text;});
      if(failed.length<files.length)window.dispatchEvent(new Event('strata-library-changed'));
      status.textContent=failed.length?'未能保存：'+failed.join('、'):'已添加 '+files.length+' 首歌曲。';
    } finally {add.disabled=false;}
  };
  group.append(add,picker,status);return group;
}

let lastPlaybackWrite:Promise<Response>|undefined;
function nativePlayback(signal:AbortSignal) {
  const group=section('播放选项');
  group.insertAdjacentHTML('beforeend','<label>播放模式<select aria-label="播放模式" disabled></select></label><div><label class="cue-setting">自动过渡 <span data-fade-duration></span><input type="checkbox" data-crossfade disabled></label><p data-fade-notice role="status" hidden><span data-fade-message></span> <button type="button" class="paper-action">重新读取</button></p></div>');
  const select=group.querySelector('select')!, status=document.createElement('p');
  status.setAttribute('role','status');
  const retry=button('重新连接',()=>void request('connect',true));
  const mute=button('静音',()=>{
    if(state)void request('control?action='+(state.volume?'mute&value='+Number(!state.muted):'volume&value=72'),true);
  });
  const order=mountPlaybackOrder(select,index=>void request('control?action=order&value='+index,true));
  const fade=mountCrossfade(group);
  let state:DesktopState|undefined, busy=false;
  async function request(route:string,write=false) {
    if(busy)return;
    busy=true;select.disabled=mute.disabled=retry.disabled=true;
    let pending:Promise<Response>|undefined;
    try {
      if(lastPlaybackWrite)await lastPlaybackWrite.catch(()=>{});
      if(signal.aborted && !write)return;
      pending=bridgeFetch(route,{method:write?'POST':'GET'});
      if(write)lastPlaybackWrite=pending;
      const response=await pending;
      if(signal.aborted)return;
      state=await response.json() as DesktopState;
      if(signal.aborted)return;
      order.update(state);mute.disabled=false;mute.setAttribute('aria-pressed',String(state.muted || state.volume===0));
      mute.textContent=state.muted || state.volume===0?'取消静音':'静音';
      retry.hidden=true;status.textContent='';fade.available(true);
    } catch {
      if(signal.aborted)return;
      state=undefined;order.update();fade.available(false);mute.disabled=true;
      status.textContent='未能读取 foobar2000 的播放设置。';retry.hidden=false;
    } finally {
      if(lastPlaybackWrite===pending)lastPlaybackWrite=undefined;
      busy=false;retry.disabled=false;
    }
  }
  group.append(mute,status,retry);retry.hidden=true;
  signal.addEventListener('abort',()=>fade.available(false),{once:true});
  void request('state');
  return group;
}

function categorySections(category:Category,local:boolean,dialog:HTMLDialogElement,signal:AbortSignal) {
  const groups:HTMLElement[]=[];
  switch(category) {
    case 'zones': {
      const group=section('地图偏好');
      group.append(selectPreference('打开地图时的缩放',mapZoom,signal));groups.push(group);
      if(!local)groups.push(zoneCreation());
      break;
    }
    case 'shelf': {
      const group=section('专辑浏览');
      group.append(selectPreference('默认展示方式',shelfView,signal));
      // The live gallery supplies its own layout picker and caption switch.
      if(!local || dialog.querySelector('#gallery-layout-field')?.hasAttribute('hidden'))
        group.append(selectPreference('画廊样式',galleryLayout,signal));
      if(!local) {
        const label=document.createElement('label'),input=document.createElement('input');
        label.className='cue-setting';input.type='checkbox';
        const update=()=>{input.checked=galleryLyrics.read()==='on';};
        update();galleryLyrics.listen(update,signal);input.onchange=()=>galleryLyrics.set(input.checked?'on':'off');
        label.append('盒架与画廊同步歌词',input);group.append(label);
      }
      groups.push(group);
      if(!local)groups.push(libraryImport());
      break;
    }
    case 'player':
      if(!local)groups.push(nativePlayback(signal));
      break;
    case 'sources': {
      const group=section('聚合搜索');
      group.append(selectPreference('播放权限',catalogAccess,signal));groups.push(group);
      if(!local) {
        const connection=section('本机播放'), status=document.createElement('span');
        status.setAttribute('role','status');
        const reconnect=button('重新连接 foobar2000',async ()=>{
          reconnect.disabled=true;status.textContent='正在连接…';
          try {await bridgeFetch('connect',{method:'POST'});status.textContent='已连接';}
          catch {status.textContent='连接失败，请重试。';}
          finally {reconnect.disabled=false;}
        });
        connection.append(reconnect,status);groups.push(connection);
      }
      break;
    }
    case 'profile':
      if(!local || !dialog.querySelector('#identity-share')) {
        const group=section('音乐档案');
        group.append(button('分享音乐',()=>{dialog.close();composeShare();}),button('接收档案',()=>{dialog.close();openShareFile();}));
        groups.push(group);
      }
      break;
  }
  return groups;
}

const openers=new WeakMap<HTMLDialogElement,(origin:Category)=>void>();
function setup(dialog:HTMLDialogElement) {
  const grid=dialog.querySelector<HTMLElement>('.settings-grid')!;
  const general=grid.querySelector('.settings-general');
  const tabs=document.createElement('div');
  tabs.className='settings-categories';tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','设置分类');
  grid.before(tabs);grid.setAttribute('role','tabpanel');grid.id=dialog.id+'-panel';
  const keys=Object.keys(names) as Category[];
  let origin:Category, selectedCategory:Category|undefined, life:AbortController|undefined;
  function select(category:Category) {
    if(selectedCategory===category && !life?.signal.aborted)return;
    selectedCategory=category;
    life?.abort();life=new AbortController();
    for(const item of grid.querySelectorAll(':scope > [data-global-section]'))item.remove();
    for(const item of grid.querySelectorAll<HTMLElement>(':scope > section'))item.hidden=item!==general && category!==origin;
    for(const tab of tabs.querySelectorAll('button')){
      const selected=tab.dataset.category===category;
      tab.tabIndex=selected?0:-1;tab.setAttribute('aria-selected',String(selected));
      if(selected)grid.setAttribute('aria-labelledby',tab.id);
    }
    for(const item of categorySections(category,category===origin,dialog,life.signal))grid.insertBefore(item,general);
    dialog.scrollTop=0;
  }
  for(const key of keys) {
    const tab=button(names[key],()=>select(key));tab.className='';tab.dataset.category=key;
    tab.id=dialog.id+'-tab-'+key;tab.setAttribute('role','tab');tab.setAttribute('aria-controls',grid.id);
    tab.onkeydown=event=>{
      let index=keys.indexOf(key);
      if(event.key==='ArrowLeft')index=(index+keys.length-1)%keys.length;
      else if(event.key==='ArrowRight')index=(index+1)%keys.length;
      else if(event.key==='Home')index=0;
      else if(event.key==='End')index=keys.length-1;
      else return;
      event.preventDefault();event.stopPropagation();
      select(keys[index]);(tabs.children[index] as HTMLButtonElement).focus();
    };
    tabs.append(tab);
  }
  dialog.addEventListener('close',()=>{if(!dialog.open)life?.abort();});
  return (page:Category)=>{origin=page;selectedCategory=undefined;select(page);dialog.showModal();};
}
export function openMusicSettings(dialog:HTMLDialogElement,origin:Category) {
  let open=openers.get(dialog);
  if(!open){open=setup(dialog);openers.set(dialog,open);}
  open(origin);
}
