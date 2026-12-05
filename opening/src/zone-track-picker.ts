import { desktopSong, zoneTracks, type Catalog, type LibrarySong } from './catalog';
import { bridgeFetch, BridgeError } from './foobar';
import { onlineSelectionUrl } from './overview-nav';
import { zoneName } from './zone-name';
import './zone-track-picker.css';

type Mode = 'add' | 'remove';

export function mountZoneTrackPicker(parent:HTMLElement,
  refresh:(message?:string)=>Promise<Catalog|undefined>, setBusy?:(busy:boolean)=>void) {
  const dialog=document.createElement('dialog');
  dialog.id='zone-tracks';
  dialog.setAttribute('aria-labelledby','zone-tracks-heading');
  dialog.innerHTML=`<form>
    <h2 id="zone-tracks-heading"></h2>
    <p id="zone-remove-hint">音频文件会保留。移出最后一个分区的歌曲可在「未归入歌单」找到。</p>
    <input id="zone-track-search" type="search" aria-label="筛选歌曲" placeholder="歌名、歌手或专辑" autocomplete="off">
    <div id="zone-track-options"></div>
    <p id="zone-track-message" role="status"></p>
    <div class="zone-track-actions">
      <a id="zone-online-search" class="paper-action">在线搜索</a>
      <button type="button" data-cancel>取消</button>
      <button type="submit" disabled></button>
    </div></form>`;
  parent.append(dialog);
  const find=<T extends HTMLElement>(selector:string)=>dialog.querySelector<T>(selector)!;
  const options=find('#zone-track-options'), message=find('#zone-track-message');
  const search=find<HTMLInputElement>('#zone-track-search'), online=find<HTMLAnchorElement>('#zone-online-search');
  const submit=find<HTMLButtonElement>('[type=submit]'), cancel=find<HTMLButtonElement>('[data-cancel]');
  let edit:{zone:Catalog['playlists'][number]; songs:LibrarySong[]; mode:Mode}|undefined;
  let saving=false;

  function updateSelection() {
    const count=options.querySelectorAll('input:checked').length;
    submit.disabled=saving || !count;
    submit.textContent=edit?.mode==='remove' ? (count ? '移出所选（'+count+'）' : '移出所选') : '加入分区';
  }
  function open(catalog:Catalog, zoneId:string, mode:Mode) {
    const zone=catalog.playlists.find(list=>list.id===zoneId);
    if (!zone) return;
    const remove=mode==='remove';
    const songs=remove ? zoneTracks(catalog.songs,zone.id)
      : catalog.songs.filter(song=>!song.locations?.some(loc=>loc.list===zone.id));
    edit={zone,songs,mode};
    find('h2').textContent=remove ? '从「'+zoneName(zone)+'」移出歌曲' : '从音乐库添加歌曲';
    online.hidden=remove;
    online.href=onlineSelectionUrl(zone.id);
    find('#zone-remove-hint').hidden=!remove;
    const choices=document.createDocumentFragment();
    for (const song of songs) {
      const label=document.createElement('label'), check=document.createElement('input');
      const fields=[song.title,song.artist,song.album].filter(Boolean);
      label.dataset.search=fields.join(' ').toLocaleLowerCase();
      check.type='checkbox';check.value=song.id;
      const copies=remove ? song.locations?.length || 1 : 1;
      label.append(check,document.createTextNode(fields.join(' · ')+(copies>1 ? '（一并移出 '+copies+' 条）' : '')));
      choices.append(label);
    }
    options.replaceChildren(choices);
    search.value='';search.hidden=!songs.length;
    message.textContent=songs.length ? '' : remove ? '这个分区暂时没有歌曲。' : '音乐库中没有可添加的歌曲。';
    updateSelection();
    if (!dialog.open) dialog.showModal();
  }
  search.oninput=()=>{
    const query=search.value.trim().toLocaleLowerCase();
    let matches=0;
    for (const label of options.querySelectorAll('label')) {
      label.hidden=!label.dataset.search!.includes(query);
      if (!label.hidden) matches++;
    }
    message.textContent=matches ? '' : '没有找到匹配的歌曲。';
  };
  options.onchange=updateSelection;
  function syncTarget(catalog:Catalog|undefined) {
    if (!dialog.open || !edit) return;
    const target=catalog?.playlists.find(list=>list.id===edit!.zone.id);
    if (!target || target.title!==edit.zone.title) dialog.close();
  }
  search.onkeydown=event=>{if(event.key==='Enter')event.preventDefault();};
  cancel.onclick=()=>dialog.close();
  dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault();});
  dialog.addEventListener('close',()=>{if(!dialog.open)edit=undefined;});
  find<HTMLFormElement>('form').onsubmit=async event=>{
    event.preventDefault();
    const current=edit;
    const selected=new Set(Array.from(options.querySelectorAll<HTMLInputElement>('input:checked'),box=>box.value));
    if (!dialog.open || !current || !selected.size || saving) return;
    saving=true;setBusy?.(true);
    cancel.disabled=submit.disabled=options.inert=true;
    const remove=current.mode==='remove';
    const query=new URLSearchParams({zone:current.zone.id});
    try {
      let ids=[...selected];
      if (remove) query.set('original',current.zone.title);
      else {
        ids=[];
        for (const song of current.songs) if(selected.has(song.id))ids.push((await desktopSong(song)).id);
      }
      await bridgeFetch((remove?'library-zone-remove?':'library-zone-add?')+query,{method:'POST',body:JSON.stringify(ids)});
      await refresh(remove ? '已从分区移出 '+selected.size+' 首歌曲。' : '');
      dialog.close();
    } catch (error) {
      if (remove && error instanceof BridgeError && error.status===409 && dialog.open) {
        const catalog=await refresh();
        if (!dialog.open) return;
        if (catalog?.playlists.some(zone=>zone.id===current.zone.id)) {
          open(catalog,current.zone.id,'remove');
          message.textContent='分区内容已变化，请重新选择。';
        } else dialog.close();
      } else {
        message.textContent=remove ? '未能移出歌曲，请检查 foobar2000 连接后重试。' : '未能完成添加，请检查 foobar2000 连接后重试。';
      }
    } finally {
      saving=false;setBusy?.(false);
      cancel.disabled=options.inert=false;
      updateSelection();
    }
  };
  return {dialog,open,syncTarget};
}
