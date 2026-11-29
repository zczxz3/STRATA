import type {ShareGroup} from '../share-format.mjs';
import {action,node} from './archive-info';
import {albumInfo} from './album-art';
import {mountShelf,type ShelfAlbum} from './album-shelf';
import {mapGestures} from './zone-camera';
import {zoneField} from './zone-prisms';

export function receivedMap(parent:HTMLElement, groups:ShareGroup[], enter:(index:number)=>void) {
  const map=node('div','','receipt-map'), canvas=node('canvas'), labels=node('div');
  map.tabIndex=0;map.setAttribute('aria-label','分区地图，可拖动平移、滚轮缩放');canvas.ariaHidden='true';
  const reset=action('复位',()=>field.reset()), tools=node('div','','receipt-map-tools');
  map.append(canvas,labels);parent.append(map,tools);tools.append(reset);
  const field=zoneField(canvas);
  mapGestures(map,field);
  const pins=groups.map((g,i)=>{
    const button=action('',()=>enter(i)), label=node('span',g.tracks.length+' · '+g.name);
    button.className='receipt-pin';
    button.append(label);labels.append(button);
    button.onfocus=()=>{
      const bank=field.banks[i], p=field.project(bank);
      if (p.x<60 || p.x>map.clientWidth-100 || p.y<70 || p.y>map.clientHeight-60)
        field.setCamera({...field.camera,x:bank.x,y:bank.y});
    };
    return button;
  });
  field.onChange(()=>field.banks.forEach((bank,i)=>{
    const p=field.project(bank),button=pins[i];
    button.style.left=p.x+'px';button.style.top=p.y+'px';
    button.classList.toggle('pin-left',p.x>map.clientWidth*.62);
  }));
  field.setZones(groups.map((g,i)=>({id:String(i),title:g.name,count:g.tracks.length})),true);
  if(groups.length>3) {
    const select=node('select');select.setAttribute('aria-label','按名称打开分区');
    select.add(new Option('按名称打开分区',''));groups.forEach((g,i)=>select.add(new Option(g.name,String(i))));
    select.onchange=()=>{if(select.value!=='') enter(Number(select.value));};tools.prepend(select);
  }
  return ()=>field.dispose();
}

export function receivedShelf(parent:HTMLElement,group:ShareGroup,showTracks:(indices:number[])=>void) {
  const indexed=new Map<string,ShelfAlbum & {indices:number[]}>();
  group.tracks.forEach((track,i)=>{
    const info=albumInfo(track);
    let album=indexed.get(info.key);
    if(!album){album={...info,fileNo:indexed.size+1,count:0,seconds:0,indices:[]};indexed.set(info.key,album);}
    album.indices.push(i);album.count=album.indices.length;album.seconds=(album.seconds || 0)+track.ms/1000;
  });
  const albums=[...indexed.values()],columns=[{key:'received',title:group.name,albums}];
  const stage=node('div','','receipt-case-stage'),canvas=node('canvas','','empty-slots'),hits=node('div');
  stage.tabIndex=0;stage.setAttribute('role','group');stage.setAttribute('aria-label','音乐盒架，左右键选专辑，回车抽出');
  hits.dataset.caseButtons='';stage.append(canvas,hits);
  const caption=node('div','','receipt-case-caption'),title=node('h3'),artist=node('p'),count=node('small');
  let row=0,expanded=false;
  const toggle=action('抽出音乐盒',()=>inspect()),prev=action('上一盒',()=>move(-1)),next=action('下一盒',()=>move(1));
  const nav=node('div','','receipt-case-nav');nav.append(prev,count,next);
  caption.append(title,artist,toggle,nav);parent.append(stage,caption);
  const shelf=mountShelf(stage,(_c,r)=>{row=r??row;expanded=false;paint();},(_axis,d)=>move(d),inspect,key=>{
    row=albums.findIndex(a=>a.key===key);expanded=true;paint();
  },null);
  function move(d:number){row=(row+albums.length+d)%albums.length;expanded=false;paint(albums.length>1?d:undefined);}
  function inspect(){expanded=!expanded;paint();}
  function paint(delta?:number) {
    const album=albums[row];
    shelf.show(columns,0,row,expanded,delta===undefined?undefined:{axis:'row',delta});
    title.textContent=album.title;artist.textContent=album.artist;
    count.textContent=(row+1)+' / '+albums.length;
    prev.hidden=next.hidden=albums.length===1;
    toggle.textContent=expanded?'放回音乐盒':'抽出音乐盒';toggle.setAttribute('aria-expanded',String(expanded));
    showTracks(expanded?album.indices:[]);
  }
  stage.onkeydown=e=>{
    if(e.target!==stage || !['ArrowLeft','ArrowRight','Enter',' '].includes(e.key))return;
    e.preventDefault();if(e.key==='ArrowLeft')move(-1);else if(e.key==='ArrowRight')move(1);else inspect();
  };
  paint();
  return ()=>shelf.dispose();
}
