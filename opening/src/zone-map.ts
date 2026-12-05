import {mapGestures} from './zone-camera';
import { zoneField, type Camera, type Zone } from './zone-prisms';

import {namePrefix,savedName,zoneName} from './zone-name';
import {recordHeader} from './record-sheet';
import {mapZoom} from './ui-preferences';

type ZoneEdits = {
  openRemoval(zoneId:string):void;
  write(op:'create'|'rename'|'delete',zone?:Zone,name?:string):Promise<string>;
  refresh(focusId?:string):Promise<void>;
};

export function mountZoneMap(map:HTMLElement, controls:HTMLElement, editor:HTMLDialogElement,
  createButton:HTMLButtonElement, edits:ZoneEdits) {
  const field=zoneField(map.querySelector('canvas')!, {overview:true});
  const labels=map.querySelector<HTMLElement>('.zone-labels')!;
  const amount=controls.querySelector<HTMLOutputElement>('output')!;
  const minus=controls.querySelector<HTMLButtonElement>('[data-zoom="out"]')!;
  const plus=controls.querySelector<HTMLButtonElement>('[data-zoom="in"]')!;
  let links:HTMLAnchorElement[]=[];
  let initialized=false;
  const input=editor.querySelector('input')!;
  const error=editor.querySelector('[role="alert"]') as HTMLElement;
  let editing:Zone|undefined;
  let saving=false;
  const submit=editor.querySelector<HTMLButtonElement>('[type=submit]')!;
  const cancel=editor.querySelector<HTMLButtonElement>('[data-cancel]')!;

  const {header,setTitle}=recordHeader('zone-name-label');
  editor.querySelector('form')!.prepend(header);
  const editLine=editor.querySelector<HTMLElement>('.zone-edit-line')!;
  const count=editLine.querySelector<HTMLElement>('[data-zone-count]')!;
  const removeTracks=editLine.querySelector<HTMLButtonElement>('[data-remove-tracks]')!;
  const remove=editor.querySelector<HTMLButtonElement>('[data-remove]')!;
  const readStatus=editor.querySelector<HTMLElement>('[data-zone-read-error]')!;
  const readAgain=readStatus.querySelector('button')!;
  const note=editor.querySelector<HTMLElement>('.zone-delete-note')!;
  let confirming=false;
  let catalogAvailable=true;

  function showCount(zone?:Zone) {
    count.textContent=zone && !catalogAvailable ? '—' : String(zone?.count ?? 0);
    removeTracks.hidden=!zone || zone.id==='unfiled';
    removeTracks.disabled=!catalogAvailable || !zone?.count || saving;
    submit.disabled=remove.disabled=saving || (!!zone && !catalogAvailable);
    readStatus.hidden=!zone || catalogAvailable;
  }
  function setCatalogAvailable(available:boolean, message='') {
    catalogAvailable=available;
    map.inert=!available;
    readStatus.querySelector('span')!.textContent=message;
    if(editor.open)showCount(editing);
  }
  readAgain.onclick=async()=>{
    readAgain.disabled=true;
    try {await edits.refresh();} finally {readAgain.disabled=false;}
  };
  function openEditor(zone?:Zone) {
    editing=zone;confirming=false;
    setTitle(zone?'编辑分区':'新建分区');
    showCount(zone);
    editLine.hidden=false;note.hidden=error.hidden=true;
    remove.hidden=!zone || zone.id==='unfiled';
    input.required=zone?.id!=='unfiled';
    input.setCustomValidity('');
    input.value=zone?zoneName(zone):'';
    submit.querySelector('span')!.textContent=zone?'保存':'创建分区';
    submit.querySelector('small')!.textContent=zone?'Save':'Create';
    editor.showModal();
    input.focus({preventScroll:true});input.select();
  }
  createButton.addEventListener('click',()=>openEditor());
  removeTracks.onclick=()=>{
    if (editing && !saving) edits.openRemoval(editing.id);
  };
  input.addEventListener('input',()=>{ input.setCustomValidity(''); error.hidden=true; });
  remove.onclick=()=>{
    if(!editing || saving) return;
    confirming=true;setTitle('删除分区');
    note.textContent='删除「'+zoneName(editing)+'」及其对应的播放列表？其中有 '+editing.count+' 首歌曲，音频文件会保留。';
    note.hidden=false;remove.hidden=editLine.hidden=error.hidden=true;
    input.required=false;input.setCustomValidity('');
    submit.querySelector('span')!.textContent='确认删除';
    submit.querySelector('small')!.textContent='Delete';
    cancel.focus();
  };
  function showName(zone:Zone, link:HTMLAnchorElement) {
    const name=zoneName(zone);
    link.querySelector('b')!.textContent=name;
    link.title=name;
    link.setAttribute('aria-label',name+'，'+zone.count+' 首，打开分区音乐盒架');
    link.nextElementSibling!.setAttribute('aria-label','编辑分区 · '+name);
  }
  editor.querySelector('form')!.addEventListener('submit',async e=>{
    e.preventDefault();
    if(saving || (editing && !catalogAvailable)) return;
    const zone=editing, deleting=confirming, name=input.value.trim();
    if(!deleting && input.required && !name) {input.setCustomValidity('请输入分区名称。');input.reportValidity();return;}
    if(!deleting && name && links.some(link=>link.id!=='zone-'+zone?.id && link.title===name)){
      error.textContent='已有同名分区，请换一个名称。';error.hidden=false;return;
    }
    saving=true;submit.disabled=cancel.disabled=remove.disabled=removeTracks.disabled=input.disabled=true;
    try {
      if(zone?.id==='unfiled'){
        if(name) localStorage.setItem(namePrefix+zone.id,name);else localStorage.removeItem(namePrefix+zone.id);
        await edits.refresh();
      } else if(deleting || !zone || savedName(zone.id) || name!==zoneName(zone)) {
        const id=await edits.write(deleting?'delete':zone?'rename':'create',zone,name);
        if(zone) {
          try{localStorage.removeItem(namePrefix+zone.id);}catch{/* Native playlist already saved. */}
        }
        await edits.refresh(zone?undefined:id);
      }
      editor.close();
      const trigger=zone && !deleting?document.getElementById('zone-'+zone.id)?.nextElementSibling:null;
      (trigger instanceof HTMLButtonElement?trigger:createButton).focus({preventScroll:true});
    } catch(reason) {
      error.textContent=reason instanceof Error?reason.message:'分区操作失败，请重试。';error.hidden=false;
    } finally {
      saving=false;submit.disabled=cancel.disabled=remove.disabled=input.disabled=false;
      if(editor.open) {showCount(editing);(confirming?cancel:input).focus();}
    }
  });
  cancel.onclick=()=>editor.close();
  editor.addEventListener('cancel',e=>{if(saving)e.preventDefault();});
  editor.addEventListener('close',()=>{if(!editor.open)editing=undefined;});
  window.addEventListener('storage',e=>{
    if (e.key!==null && !e.key.startsWith(namePrefix)) return;
    field.banks.forEach((bank,i)=>{
      if (links[i] && (e.key===null || e.key===namePrefix+bank.id)) showName(bank,links[i]);
    });
  });
  function layout() {
    const zoom=field.camera.zoom;
    amount.value=Math.round(zoom*100)+'%';
    minus.disabled=zoom<=.421;plus.disabled=zoom>=3.599;
    map.classList.toggle('compact',field.banks.length>1 && field.scale<.62);
    const mapWidth=map.clientWidth;
    const widths=links.map(link=>link.parentElement!.offsetWidth);
    field.banks.forEach((bank,i)=>{
      const link=links[i];
      if (!link) return;
      const {x,y}=field.project(bank),r=bank.radius*field.scale;
      const marker=link.closest<HTMLElement>('.zone-marker')!;
      marker.classList.toggle('caption-left',x>mapWidth/2 && x+Math.max(14,r)*.52+widths[i]>mapWidth-4);
      marker.style.transform='translate('+x.toFixed(1)+'px,'+y.toFixed(1)+'px)';
      marker.style.setProperty('--bank-radius',Math.max(14,r).toFixed(1)+'px');
    });
  }
  field.onChange(layout);
  const {center,zoomAt}=mapGestures(map,field);
  function applyZoom() {
    const value=mapZoom.read();
    if(value==='auto')field.reset();
    else field.setCamera({...field.camera,zoom:Number(value)});
  }
  let appliedZoom=mapZoom.read();
  function syncZoom() {
    if(!initialized || appliedZoom===mapZoom.read() || !map.clientWidth)return;
    appliedZoom=mapZoom.read();applyZoom();
  }
  mapZoom.listen(syncZoom);
  minus.onclick=()=>zoomAt(field.camera.zoom/1.25,center());
  plus.onclick=()=>zoomAt(field.camera.zoom*1.25,center());
  controls.querySelector<HTMLButtonElement>('[data-zoom="reset"]')!.onclick=()=>field.reset();
  window.addEventListener('pagehide', () => {
    if (initialized) history.replaceState({...history.state, zoneCamera: field.camera, zoneZoomPreference:appliedZoom}, '');
  });

  function update(zones:Zone[],focusId?:string) {
    if (editor.open && editing && !saving) {
      const current=zones.find(zone=>zone.id===editing!.id);
      if (current && current.title===editing.title && (!confirming || current.count===editing.count)) {
        editing=current;
        showCount(current);
      } else editor.close();
    }
    const requested=location.hash.slice(1);
    const active=document.activeElement;
    const focused=active instanceof HTMLAnchorElement && labels.contains(active) ? active.id : '';
    const markers=document.createDocumentFragment();
    links=zones.map((zone,i)=>{
      const link=document.createElement('a');
      link.className='zone-cluster';link.id='zone-'+zone.id;link.draggable=false;
      link.href='./library.html?'+new URLSearchParams({zone:zone.id});
      const marker=document.createElement('div'),caption=document.createElement('div');
      marker.className='zone-marker';marker.toggleAttribute('data-empty',zone.count===0);
      caption.className='zone-caption';
      const count=document.createElement('small'),name=document.createElement('b');
      count.textContent=String(zone.count);
      link.append(count,document.createTextNode(' · '),name);
      const rename=document.createElement('button');
      rename.className='zone-rename';rename.type='button';rename.title='编辑分区';rename.setAttribute('aria-haspopup','dialog');
      rename.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4 12.8 8.9-8.9 3.2 3.2-8.9 8.9-4 .8z M11.2 5.6l3.2 3.2"/></svg>';
      rename.addEventListener('click',()=>openEditor(zone));
      const pillar=document.createElement('a');
      pillar.className='zone-pillar';pillar.href=link.href;pillar.draggable=false;pillar.tabIndex=-1;pillar.setAttribute('aria-hidden','true');
      caption.append(link,rename);marker.append(pillar,caption);markers.append(marker);
      showName(zone,link);
      const rememberCamera=()=>history.replaceState({...history.state,zoneCamera:field.camera,zoneZoomPreference:appliedZoom},'','#'+encodeURIComponent(zone.id));
      link.addEventListener('click',rememberCamera);pillar.addEventListener('click',rememberCamera);
      link.addEventListener('focus',()=>{
        if (!link.matches(':focus-visible')) return;
        const bank=field.banks[i],p=field.project(bank);
        if (p.x<60 || p.y<100 || p.x>map.clientWidth-120 || p.y>map.clientHeight-100)
          field.setCamera({...field.camera,x:bank.x,y:bank.y});
      });
      return link;
    });
    labels.replaceChildren(markers);
    field.setZones(zones,!initialized);
    if (focusId) {
      const bank=field.banks.find(bank=>bank.id===focusId);
      if (bank) field.setCamera({zoom:field.camera.zoom,x:bank.x,y:bank.y});
    } else if (!initialized) {
      const at=zones.findIndex(zone=>encodeURIComponent(zone.id)===requested);
      const camera=history.state?.zoneCamera as Camera|undefined;
      if (camera && [camera.x,camera.y,camera.zoom].every(Number.isFinite)) field.setCamera(camera);
      else if (at!==-1) {
        const bank=field.banks[at];
        field.setCamera({zoom:1,x:bank.x,y:bank.y});
      }
      appliedZoom=mapZoom.read();
      if((!camera && appliedZoom!=='auto') || (camera && (history.state?.zoneZoomPreference ?? 'auto')!==appliedZoom))applyZoom();
      if (at!==-1) links[at].focus({preventScroll:true});
    } else if (focused) links.find(link=>link.id===focused)?.focus({preventScroll:true});
    initialized=true;
  }
  layout();
  return {update,syncZoom,setCatalogAvailable};
}

