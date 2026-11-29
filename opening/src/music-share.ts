import {profileLabels,readShare,shareLimit,type MusicShare,type ProfileKey,type SharedTrack,type ShareGroup} from '../share-format.mjs';
import {action,node} from './archive-info';
import {musicZones,readCatalog,type LibrarySong} from './catalog';
import {zoneName} from './zone-name';
import {openShareFile,type ShareSelection} from './share-entry';
import './music-share.css';
import {printValue,recordHeader} from './record-sheet';

import { providerName } from '../music-providers.mjs';
const keys=Object.keys(profileLabels) as ProfileKey[];
const dialog=node('dialog','','share-dialog record-sheet'),body=node('div','','share-body');
const plane=node('div','','record-plane'),status=node('p','','share-status');
const {header,setTitle}=recordHeader('share-heading',()=>dialog.close());
let generation=0;
dialog.setAttribute('aria-labelledby','share-heading');status.setAttribute('role','status');
plane.append(header,body,status);dialog.append(plane);document.body.append(dialog);
dialog.addEventListener('close',()=>{generation++;body.replaceChildren();});
function begin(title:string,english:string) {
  setTitle(title,english);body.replaceChildren();status.textContent='';
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
  return ++generation;
}
function check(label:string) {
  const input=node('input'),wrap=node('label');input.type='checkbox';wrap.append(input,node('span',label));return {input,wrap};
}
function field(label:string,value:string,max:number,multi=false) {
  const wrap=node('label',label),input=multi?node('textarea'):node('input');
  input.value=value;input.maxLength=max;wrap.append(input);return {wrap,input};
}
function profile():Record<string,string> {
  try {return JSON.parse(localStorage.getItem('strata.identity.v1') || '{}')?.fields || {};} catch {return {};}
}
type Choice=ShareGroup & {id:string;skipped:number};
async function choices(selection:ShareSelection):Promise<Choice[]> {
  if(selection.group)return [{...selection.group,name:selection.group.name.slice(0,128),id:'picked',skipped:0}];
  const catalog=await readCatalog();
  const zones=musicZones(catalog);
  const members=new Map(zones.map(z=>[z.id,[] as {order:number;song:LibrarySong}[]]));
  for(const song of catalog.songs) {
    if(!song.locations?.length)members.get('unfiled')?.push({order:0,song});
    else for(const loc of song.locations)members.get(loc.list)?.push({order:loc.index,song});
  }
  return zones.filter(z=>!selection.zone || z.id===selection.zone).map(z=>{
    const rows=members.get(z.id)!.sort((a,b)=>a.order-b.order);
    const tracks=rows.flatMap(({song})=>song.online?[song.online]:[]);
    return {id:z.id,name:zoneName(z),tracks,skipped:rows.length-tracks.length};
  });
}
function cover(share:MusicShare) {
  const panel=node('section','','share-cover'),info=node('div','','share-cover-info');
  info.append(node('h3',share.title),node('p',share.author || '匿名分享'));
  if(share.note)info.append(node('blockquote',share.note));
  const facts=node('dl');
  for(const key of keys)if(share.fields[key])facts.append(node('dt',profileLabels[key]),node('dd',share.fields[key]!));
  if(facts.childElementCount)info.append(facts);
  panel.append(info);return panel;
}
function trackText(track:SharedTrack) {
  const label=node('span',track.title,'share-track');
  label.append(node('small',[track.artist,track.album,providerName(track.provider)].filter(Boolean).join(' · ')));
  return label;
}
function download(share:MusicShare) {
  const blob=new Blob([JSON.stringify(share)],{type:'application/json'});
  if(blob.size>shareLimit)throw Error('档案超过 2 MiB，请减少所选曲目。');
  const url=URL.createObjectURL(blob),a=node('a');
  a.href=url;a.download=(share.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').slice(0,90) || '音乐档案')+'.strata';
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
export async function compose(selection:ShareSelection={}) {
  const run=begin('分享音乐','SHARE MUSIC');status.textContent='正在读取可分享的在线歌曲…';
  let groups:Choice[];
  try {groups=await choices(selection);} catch {
    if(run===generation){status.textContent='未能读取音乐分区，请确认 foobar2000 已连接。';body.append(action('重试',()=>void compose(selection)),action('打开收到的档案',openShareFile));}return;
  }
  if(run!==generation)return;
  status.textContent='';
  const identity=profile(),editor=node('div','','share-editor'),fields=node('div','','share-fields');
  const title=field('档案标题',groups.length===1?groups[0].name.slice(0,100):'我的音乐档案',100);
  const author=field('署名',identity.name || '',80),note=field('留言','',800,true);
  author.input.placeholder='填写署名';note.input.placeholder='写一条留言';
  fields.append(title.wrap,author.wrap,note.wrap);editor.append(fields);
  const disclosed=new Map<ProfileKey,HTMLInputElement>();
  const privacy=node('fieldset');privacy.append(node('legend','随档案公开'));
  for(const key of keys)if(identity[key]) {
    const box=check(profileLabels[key]+' · '+identity[key]);disclosed.set(key,box.input);privacy.append(box.wrap);
  }
  if(disclosed.size)editor.append(privacy);
  editor.append(node('h3','选择在线歌曲'));
  type SelectionRow={name:string;selected:()=>SharedTrack[]};
  const selectionRows:SelectionRow[]=[];
  const preview=action('预览档案',()=>{
    try {
      const share=readShare({format:'strata.music',version:1,title:title.input.value,author:author.input.value,note:note.input.value,
        fields:Object.fromEntries([...disclosed].filter(([,input])=>input.checked).map(([k])=>[k,identity[k]])),
        groups:selectionRows.map(row=>({name:row.name,tracks:row.selected()})).filter(g=>g.tracks.length)});
      setTitle('导出预览','EXPORT PREVIEW');body.replaceChildren(cover(share));status.textContent='';
      for(const g of share.groups) {
        const summary=node('details'),rows=node('ol');summary.open=true;
        summary.append(node('summary',g.tracks.length+' · '+g.name));for(const t of g.tracks){const li=node('li');li.append(trackText(t));rows.append(li);}
        summary.append(rows);body.append(summary);
      }
      const actions=node('footer');
      actions.append(action('返回编辑',()=>{setTitle('分享音乐','SHARE MUSIC');body.replaceChildren(editor);status.textContent='';}),action('导出 .strata',()=>{
        try{download(share);status.textContent='音乐档案已导出。';}catch(e){status.textContent=e instanceof Error?e.message:'未能导出音乐档案。';}
      }));body.append(actions);dialog.scrollTop=0;
    } catch(e){status.textContent=title.input.value.trim() && e instanceof Error?e.message:'请填写档案标题。';}
  });
  function count() {
    const size=selectionRows.reduce((n,g)=>n+g.selected().length,0);
    preview.disabled=!size;preview.textContent=size?'预览档案 · '+size+' 首':'预览档案';
  }
  for(const group of groups) {
    const section=node('section','','share-group'),row=node('div','','share-group-head');
    const all=check(group.name),expand=action('选曲',()=>{list.hidden=!list.hidden;expand.setAttribute('aria-expanded',String(!list.hidden));});
    const list=node('div','','share-choices');list.hidden=true;expand.setAttribute('aria-expanded','false');
    const boxes=group.tracks.map(t=>{
      const box=check(t.title);box.wrap.lastElementChild!.replaceWith(trackText(t));box.input.checked=!!(selection.group || selection.zone);list.append(box.wrap);return box.input;
    });
    const selected=()=>group.tracks.filter((_,i)=>boxes[i].checked);
    function mark() {const n=selected().length;all.input.checked=n>0 && n===boxes.length;all.input.indeterminate=n>0 && n<boxes.length;count();}
    all.input.disabled=expand.disabled=!boxes.length;
    all.input.onchange=()=>{for(const b of boxes)b.checked=all.input.checked;mark();};list.onchange=mark;
    const countLabel=node('div','','share-available');
    const number=node('b');printValue(number,String(group.tracks.length));
    countLabel.append(number,node('span','首可分享'));
    const name=all.wrap.querySelector('span')!;
    printValue(name,group.name);
    if(group.skipped)countLabel.append(node('small','略过 '+group.skipped+' 首非平台曲目'));
    row.append(all.wrap,countLabel,expand);
    section.append(row,list);editor.append(section);selectionRows.push({name:group.name,selected});mark();
  }
  if(!groups.some(g=>g.tracks.length))editor.append(node('p','这里暂时没有可分享的在线歌曲。你也可以在「音源」的搜索结果中直接分享一首。'));
  const foot=node('footer');foot.append(action('打开收到的档案',openShareFile),preview);editor.append(foot);body.append(editor);count();
}

