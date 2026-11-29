import type {ShareGroup} from '../share-format.mjs';
import {bridgeFetch} from './foobar';

export type ShareSelection={zone?:string;group?:ShareGroup};
export function composeShare(selection:ShareSelection={}) {
  void import('./music-share').then(module=>module.compose(selection));
}
export function openShareFile() {
  const input=document.createElement('input');
  input.type='file';input.accept='.strata';
  input.onchange=()=>{const file=input.files?.[0];if(file)receive(file);};
  input.click();
}
function receive(file:File) {
  void import('./received-view').then(module=>module.openReceived(file));
}

export function senderLinks(scope:{zone:string}|{song:string}) {
  const wrap=document.createElement('span');
  wrap.className='received-origins';
  wrap.hidden=true;
  void bridgeFetch('online/share/origins?'+new URLSearchParams(scope)).then(r=>r.json()).then((items:{id:string;title:string;author:string}[])=>{
    if (!wrap.isConnected || !items.length) return;
    wrap.append('寄件人 ');
    for (const item of items) {
      const button=document.createElement('button');
      button.type='button';button.className='file-link';
      const name=item.author || '匿名寄件人';
      button.textContent=items.length>1?name+' · '+item.title:name;
      button.title='回看《'+item.title+'》的档案和留言';
      button.onclick=()=>void import('./received-view').then(m=>m.openReceived(item.id));
      wrap.append(button);
    }
    wrap.hidden=false;
  }).catch(()=>{});
  return wrap;
}
window.addEventListener('dragover',event=>{
  if(event.dataTransfer?.types.includes('Files') && !(event.target instanceof HTMLInputElement))event.preventDefault();
});
window.addEventListener('drop',event=>{
  const file=Array.from(event.dataTransfer?.files || []).find(f=>/\.strata$/i.test(f.name));
  if(file){event.preventDefault();receive(file);}
});
