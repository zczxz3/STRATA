import {profileLabels,readShare,shareLimit,type MusicShare,type ProfileKey,type SharedTrack} from '../share-format.mjs';
import {providerName} from '../music-providers.mjs';
import {action,elapsed,node} from './archive-info';
import {bridgeFetch,BridgeError,playbackError,playbackSource} from './foobar';
import {onlineSearchUrl} from './overview-nav';
import {openShareFile} from './share-entry';
import {zoneName} from './zone-name';
import './received-view.css';
import {fieldSwitch} from './field-mode';

type Scene='profile'|'map'|'shelf';
type Destination={id:string;title:string};
const labels:Record<ProfileKey,string>={code:'RECORD ID',sex:'SEX',age:'AGE',nationality:'NATIONALITY',occupation:'OCCUPATION'};
let current:{close:()=>boolean}|undefined;
let stopping=Promise.resolve();

export async function openReceived(source:File|string) {
  if(current && !current.close())return;
  const dialog=node('dialog','','receipt-dialog'),bar=node('header','','receipt-top'),main=node('main','','receipt-main');
  const brand=node('span','STRATA','receipt-brand'),close=action('关闭',()=>dismiss());
  const status=node('p','','receipt-status');status.setAttribute('role','status');
  const back=action('返回寄件人档案',()=>go(scene==='shelf'?'map':'profile'));
  bar.append(brand,back,fieldSwitch(),close);dialog.setAttribute('aria-label','收到的音乐档案');dialog.append(bar,main,status);
  document.body.append(dialog);dialog.showModal();back.hidden=true;
  let busy=false,closed=false,scene:Scene='profile',zone=0,revision=0,dispose:(()=>void)|undefined;
  let share:MusicShare,playing:SharedTrack|undefined,form:HTMLFormElement|undefined;
  const checked=new Map<number,Set<number>>(),saved=new Map<number,Destination>();
  const owner={close:dismiss};current=owner;
  function dismiss(){if(busy)return false;dialog.close();clean();return true;}
  function clean() {
    if(closed)return;closed=true;dispose?.();dialog.remove();
    if(current===owner)current=undefined;
    if(playing){const track=playing;stopping=stop(track).catch(()=>{});}
  }
  dialog.addEventListener('close',clean);
  dialog.oncancel=e=>{
    e.preventDefault();if(busy)return;
    if(form){form.remove();form=undefined;main.querySelector<HTMLButtonElement>('[data-collect]')?.focus();}
    else if(scene==='profile')dismiss();else go(scene==='shelf'?'map':'profile');
  };
  function lock(value:boolean) {busy=value;main.inert=value;back.disabled=close.disabled=value;dialog.setAttribute('aria-busy',String(value));}
  function stop(track:SharedTrack){return bridgeFetch('online/share/stop',{method:'POST',body:JSON.stringify(track)}).then(()=>{});}
  function sameTrack(t:SharedTrack){return playing?.provider===t.provider && playing.id===t.id;}
  function audition(track:SharedTrack){
    const button=action('',async()=>{
      if(busy)return;lock(true);status.replaceChildren();
      try {
        await stopping;
        const wasActive=sameTrack(track);
        if(playing){await stop(playing);playing=undefined;}
        if(wasActive)status.textContent='试听已结束。';
        else {
          status.textContent='正在连接'+providerName(track.provider)+'…';
          const r=await bridgeFetch('online/share/play',{method:'POST',body:JSON.stringify(track)});
          playing=track;status.textContent='正在通过'+playbackSource(r,providerName(track.provider))+'试听「'+track.title+'」。';
        }
      } catch(e) {
        status.textContent=playbackError(e,'试听失败，请确认音源连接后重试。');
        if(e instanceof BridgeError && (e.status===422 || e.status===428)){
          const link=node('a','前往音源页');link.href=onlineSearchUrl(track.title,track.artist,e.status===428?'kg':undefined);status.append(' ',link);
        }
      } finally {
        lock(false);
        for(const b of main.querySelectorAll<HTMLButtonElement>('[data-preview-key]')){
          const on=!!playing && b.dataset.previewKey===playing.provider+':'+playing.id;
          b.textContent=on?'结束试听':'试听';b.setAttribute('aria-label',b.textContent+' '+b.dataset.title);
        }
        button.focus({preventScroll:true});
      }
    });
    button.dataset.previewKey=track.provider+':'+track.id;button.dataset.title=track.title;
    button.textContent=sameTrack(track)?'结束试听':'试听';button.setAttribute('aria-label',button.textContent+' '+track.title);button.className='receipt-listen';
    return button;
  }
  function showSaved(host:HTMLElement,index:number){
    const result=saved.get(index);if(!result)return;
    const link=node('a','查看已收下的分区 ↗');link.href='./library.html?'+new URLSearchParams({zone:result.id});
    link.onclick=async e=>{e.preventDefault();if(busy)return;dismiss();await stopping;location.assign(link.href);};
    host.append(link);
  }
  function collect(host:HTMLElement,index:number,items:number[]) {
    if(busy || !items.length)return;
    form?.remove();
    const panel=node('form','','receipt-collect-form');form=panel;
    const group=share.groups[index],dest=node('select'),name=node('input');
    dest.add(new Option('新建分区',''));dest.setAttribute('aria-label','保存到分区');
    name.value=group.name.slice(0,64);name.maxLength=64;name.required=true;name.setAttribute('aria-label','新分区名称');
    const nameLabel=node('label','新分区名称'),destLabel=node('label','保存到');nameLabel.append(name);destLabel.append(dest);
    const confirm=node('button','确认收下 '+items.length+' 首','receipt-primary');confirm.type='submit';
    const cancel=action('取消',()=>{panel.remove();form=undefined;host.querySelector<HTMLButtonElement>('[data-collect]')?.focus();});
    dest.onchange=()=>{name.disabled=!!dest.value;nameLabel.hidden=!!dest.value;};
    const note=node('p','','receipt-form-status');note.setAttribute('role','status');
    panel.append(destLabel,nameLabel,confirm,cancel,note);host.append(panel);dest.focus();
    void bridgeFetch('online/zones').then(r=>r.json()).then((zones:Destination[])=>{
      if(!panel.isConnected)return;
      for(const z of zones)dest.add(new Option(zoneName(z),z.id));
      if(saved.has(index) && zones.some(z=>z.id===saved.get(index)!.id)){
        dest.value=saved.get(index)!.id;name.disabled=nameLabel.hidden=true;
      }
    }).catch(()=>{note.textContent='已有分区暂时无法读取。';});
    panel.onsubmit=async e=>{
      e.preventDefault();if(busy)return;
      const title=dest.value?group.name.slice(0,64):name.value.trim();
      if(!title){name.focus();return;}
      lock(true);status.textContent='正在收下音乐和寄件人档案…';
      try {
        const r=await bridgeFetch('online/share/save?'+new URLSearchParams({zone:dest.value}),{
          method:'POST',body:JSON.stringify({name:title,archive:share,group:index,items})
        });
        const result=await r.json();saved.set(index,{id:result.id,title});
        panel.remove();form=undefined;host.querySelector('.receipt-saved')?.remove();
        const target=node('span','','receipt-saved');host.append(target);showSaved(target,index);
        status.textContent=result.count?'已收下 '+result.count+' 首，寄件人档案和留言已保存。':'曲目已在分区，寄件人档案和留言已保存。';
        window.dispatchEvent(new Event('strata-library-changed'));
      } catch(err) {status.textContent=err instanceof BridgeError && err.status===409?'分区已存在或已变化，请选择已有分区或修改名称。':'收下失败，请确认音乐库已连接后重试。';}
      finally {lock(false);if(form)confirm.focus();else host.querySelector<HTMLAnchorElement>('.receipt-saved a')?.focus();}
    };
  }
  function field(key:ProfileKey) {
    const pair=node('div'),dt=node('dt',labels[key]),value=share.fields[key],dd=node('dd',value);
    dt.lang='en';dt.title=profileLabels[key];
    if(!value){dd.className='receipt-redacted';dd.setAttribute('aria-label',profileLabels[key]+'未公开');}
    pair.append(dt,dd);return pair;
  }
  function profile(){
    const single=share.groups.length===1 && share.groups[0].tracks.length===1;
    const page=node('section','','receipt-profile'),person=node('div','','receipt-person'),gift=node('section','','receipt-gift');
    const sender=node('h1',share.author || '匿名寄件人'),code=node('dl','','receipt-code');
    code.append(field('code'));person.append(node('i','','receipt-streak'),node('p','寄件人档案','receipt-legend'),sender,code);
    const facts=node('dl','','receipt-facts');
    for(const k of ['sex','age','nationality','occupation'] as const)facts.append(field(k));
    gift.append(node('h2',share.title));
    if(share.note)gift.append(node('blockquote',share.note));
    else gift.append(node('p','寄件人未附留言','receipt-muted'));
    if(single){
      const t=share.groups[0].tracks[0],song=node('div','','receipt-single');
      song.append(node('h3',t.title),node('p',[t.artist,t.album,elapsed(t.ms/1000)].filter(Boolean).join(' · ')));
      const actions=node('div','','receipt-actions'),save=action('收下这首',()=>collect(actions,0,[0]));save.dataset.collect='';
      actions.append(audition(t),save);const savedLink=node('span','','receipt-saved');showSaved(savedLink,0);actions.append(savedLink);
      song.append(actions);gift.append(song);
    }else{
      const total=share.groups.reduce((n,g)=>n+g.tracks.length,0);
      gift.append(node('p',share.groups.length+' 个分区 · '+total+' 首','receipt-muted'));
      const enter=action('浏览分区地图 ↗',()=>go('map'));enter.className='receipt-primary';gift.append(enter);
    }
    page.append(person,gift,facts);main.append(page);
  }
  async function go(next:Scene,index=zone){
    if(busy || closed)return;const run=++revision;
    let scenes:typeof import('./received-scenes')|undefined;
    if(next!=='profile'){
      try{scenes=await import('./received-scenes');}
      catch{if(!closed && run===revision)status.textContent='地图和音乐盒架未能加载，请重试。';return;}
      if(closed || run!==revision)return;
    }
    const from=main.querySelector('.receipt-streak')?.getBoundingClientRect();
    dispose?.();dispose=undefined;form=undefined;scene=next;zone=index;
    dialog.dataset.scene=scene;main.replaceChildren();status.replaceChildren();dialog.scrollTop=0;
    back.hidden=scene==='profile';back.textContent=scene==='shelf'?'返回分区地图':'返回寄件人档案';
    if(scene==='profile'){profile();}
    else if(scenes) {
      const head=node('div','','receipt-scene-head');head.append(node('i','','receipt-streak'),node('p',share.author || '匿名寄件人','receipt-legend'),node('h1',scene==='map'?'分区地图':share.groups[index].name));main.append(head);
      if(next==='map')dispose=scenes.receivedMap(main,share.groups,i=>void go('shelf',i));
      else {
        const group=share.groups[index],picks=checked.get(index) || new Set<number>();checked.set(index,picks);
        head.append(node('p','莱茵生命音乐盒架 · '+group.tracks.length+' 首','receipt-muted'));
        const room=node('section','','receipt-room'),rows=node('div','','receipt-tracks'),actions=node('div','','receipt-actions');
        const all=action('收下整个分区',()=>collect(actions,index,group.tracks.map((_,i)=>i)));all.dataset.collect='';all.className='receipt-primary';
        const some=action('',()=>collect(actions,index,[...picks].sort((a,b)=>a-b)));
        function selection(){some.disabled=picks.size===0;some.textContent='收下所选 · '+picks.size+' 首';}
        selection();actions.append(all,some);const savedLink=node('span','','receipt-saved');showSaved(savedLink,index);actions.append(savedLink);
        main.append(room,rows,actions);
        dispose=scenes.receivedShelf(room,group,indices=>{
          rows.replaceChildren();form?.remove();form=undefined;
          for(const i of indices){
            const t=group.tracks[i],row=node('div','','receipt-track'),label=node('label'),box=node('input');
            box.type='checkbox';box.checked=picks.has(i);box.onchange=()=>{if(box.checked)picks.add(i);else picks.delete(i);form?.remove();form=undefined;selection();};
            const copy=node('span',t.title);copy.append(node('small',t.artist));label.append(box,copy);
            row.append(label,node('time',elapsed(t.ms/1000)),audition(t));rows.append(row);
          }
        });
      }
    }
    const streak=main.querySelector<HTMLElement>('.receipt-streak');
    if(from && streak && !matchMedia('(prefers-reduced-motion: reduce)').matches){
      const to=streak.getBoundingClientRect();
      if(to.width && to.height)streak.animate([
        {transform:'translate('+(from.left-to.left)+'px,'+(from.top-to.top)+'px) scale('+from.width/to.width+','+from.height/to.height+')'},
        {transform:'none'}
      ],{duration:380,easing:'cubic-bezier(.2,.72,.24,1)'});
    }
    const h=main.querySelector('h1');if(h){h.tabIndex=-1;h.focus({preventScroll:true});}
  }
  try {
    let data:unknown;
    if(typeof source==='string'){data=await (await bridgeFetch('online/share/archive?'+new URLSearchParams({id:source}))).json();}
    else {
      if(source.size>shareLimit)throw Error('档案超过 2 MiB。');
      data=JSON.parse((await source.text()).replace(/^\uFEFF/,''));
    }
    share=readShare(data);await go('profile');
  }catch(e){
    if(closed)return;status.textContent=e instanceof SyntaxError?'文件无法读取，请选择 .strata 音乐档案。':e instanceof Error?e.message:'无法读取档案。';
    main.append(action('重新选择文件',openShareFile));
  }
}
