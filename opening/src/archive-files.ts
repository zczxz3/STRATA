import { albumInfo, loadAlbumArt } from './album-art';
import {composeShare,senderLinks} from './share-entry';
import {onlineSearchUrl} from './overview-nav';
import { bridgeFetch } from './foobar';
import { locator, type LibrarySong } from './catalog';
import { action, boxCode, elapsed, node, type AlbumFile } from './archive-info';
import {recordHeader} from './record-sheet';
import {canBrowseComments,openSongComments} from './song-comments';

type SongTags=Pick<LibrarySong,'id'|'title'|'artist'|'album'|'albumArtist'> & {tagEncoding:string};
type Details=Partial<SongTags> & {date?:string;genre?:string;codec?:string;rate?:string;bitrate?:string;channels?:string;bits?:string;label?:string;catalog?:string;composer?:string;source?:string;queued?:boolean;next?:Pick<LibrarySong,'id'|'title'|'list'|'index'>[]};
type Release={text?:string;source?:string;url?:string;date?:string;label?:string;count?:number};
type Hooks={play:(song:LibrarySong)=>void;album:(song:LibrarySong)=>void;tagsChanged:(before:LibrarySong,after:LibrarySong)=>void;playNext:(song:Pick<LibrarySong,'id'|'list'|'index'>)=>Promise<void>};
function facts(entries:[string,string|number|undefined][]) {
  const dl=node('dl','','file-facts');
  for (const [label,value] of entries) if (value) {
    const cell=node('div');cell.append(node('dt',label),node('dd',String(value)));dl.append(cell);
  }
  return dl;
}
export function mountArchiveFiles(hooks:Hooks) {
  const dialog=node('dialog','','archive-document record-sheet'), plane=node('div','','record-plane');
  const {header,setTitle}=recordHeader('archive-document-kind',()=>dialog.close());
  const body=node('div','','file-body');dialog.setAttribute('aria-labelledby','archive-document-title');
  dialog.setAttribute('closedby','any');
  plane.append(header,body);dialog.append(plane);document.body.append(dialog);
  let controller:AbortController|undefined;
  const tagWrites=new Map<string,Promise<SongTags>>();
  dialog.addEventListener('close',()=>controller?.abort());
  function begin(kind:string,title:string,artist:string,readout:string,unit:string,art?:string,bundled?:boolean) {
    controller?.abort();const {signal}=controller=new AbortController();
    setTitle(kind);body.replaceChildren();
    const heading=node('div','','file-heading'),text=node('div'),cover=node('div','','file-cover');
    const h=node('h3'),credit=node('p',artist);h.textContent=title;h.id='archive-document-title';text.append(h,credit);
    const measure=node('div','','record-measure'),value=node('b');
    value.textContent=readout;measure.append(node('small',unit),value);
    heading.append(cover,text,measure);body.append(heading);
    if (!dialog.open) dialog.showModal();
    body.scrollTop=0;
    void loadAlbumArt(art,bundled,signal).then(img=>{if(img && !signal.aborted)cover.replaceChildren(img);else if(!signal.aborted)cover.hidden=true;});
    return {signal,updateHeading(name:string,artistName:string){h.textContent=name;credit.textContent=artistName;}};
  }
  function closeAnd(run:()=>void) {dialog.close();run();}
  function track(song:LibrarySong) {
    const at=song.list?locator(song):'';
    const {signal,updateHeading}=begin('曲目卡',song.title,song.artist,elapsed(song.duration),'时长',at?'library-art?'+at:undefined,song.bundled);
    const data=node('div'), controls=node('div','','file-actions'), message=node('p','','file-notice');
    message.setAttribute('role','status');
    const markKey='strata.track.mark.'+song.id;let stars=0,liked=false;
    try {const saved=JSON.parse(localStorage.getItem(markKey)||'{}');stars=Number(saved.stars)||0;liked=!!saved.liked;} catch { /* First use. */ }
    const marks=node('div','','file-marks'),favorite=action('收藏',()=>{liked=!liked;save();});
    const rating=node('select');rating.setAttribute('aria-label','曲目评分');
    for(let i=0;i<=5;i++)rating.add(new Option(i?i+' 星':'未评分',String(i)));
    function setMarks(){rating.value=String(stars);favorite.setAttribute('aria-pressed',String(liked));favorite.textContent=liked?'已收藏':'收藏';}
    function save(){setMarks();try{localStorage.setItem(markKey,JSON.stringify({stars,liked}));}catch{message.textContent='无法保存到此浏览器。';}}
    rating.onchange=()=>{stars=Number(rating.value);save();};
    setMarks();marks.append(favorite,rating);
    const tagLabel=node('label','歌曲标签编码 '),tagSelect=node('select');
    for (const [value,label] of [['auto','自动识别'],['original','原始文本'],['gb18030','简体中文 · GBK / GB18030'],['big5','繁体中文 · Big5'],['shift_jis','日文 · Shift-JIS'],['windows-1252','西欧 · Windows-1252'],['utf-8','UTF-8']]) tagSelect.add(new Option(label,value));
    tagLabel.append(tagSelect);tagLabel.hidden=true;marks.append(tagLabel);
    let details:Details={},infoRevision=0;
    tagSelect.onchange=async()=>{
      const before=song,encoding=tagSelect.value;
      ++infoRevision;
      tagSelect.disabled=true;
      const write=bridgeFetch('library-tag-encoding?'+at+'&encoding='+encodeURIComponent(encoding),{method:'POST'})
        .then(response=>response.json() as Promise<SongTags>);
      tagWrites.set(before.id,write);
      try {
        const saved=await write;
        if (saved.id!==before.id) throw Error('Track changed');
        hooks.tagsChanged(before,{...before,...saved});
        if (signal.aborted) return;
        paint({...details,...saved});
        message.textContent='已更新这首歌的标签显示。';
        void loadInfo();
      } catch {
        if (!signal.aborted) {tagSelect.value=details.tagEncoding || 'auto';message.textContent='无法保存标签编码，请重新打开曲目卡后重试。';}
      } finally {if (tagWrites.get(before.id)===write) tagWrites.delete(before.id);tagSelect.disabled=false;}
    };
    controls.append(action('播放',()=>closeAnd(()=>hooks.play(song))),action('打开专辑',()=>closeAnd(()=>hooks.album(song))));
    const online=song.online;
    if(online) {
      const search=node('a','在音源页查找这首');
      search.href=onlineSearchUrl(song.title,song.artist);
      controls.append(search,action('分享这首',()=>closeAnd(()=>composeShare({group:{name:song.title,tracks:[online]}}))));
      if (canBrowseComments(online.provider,online.id)) {
        const comments=action('评论',()=>openSongComments({
          ...online,title:song.title,artist:song.artist,
        },comments));
        comments.setAttribute('aria-haspopup','dialog');
        controls.append(comments);
      }
    }
    if(at){
      const enqueue=action('加入待播队列',async()=>{
        enqueue.disabled=true;
        try{
          await bridgeFetch('library-enqueue?'+at,{method:'POST'});
          message.textContent='已加入 foobar2000 待播队列。';
          void loadInfo();
        }
        catch{message.textContent='曲目位置可能已变化，请重新打开曲目卡。';}finally{enqueue.disabled=false;}
      });controls.append(enqueue);
    }
    const next=node('section','','file-next');
    function paint(d:Details) {
      details=d;
      if (d.id===song.id && typeof d.title==='string') {
        song={...song,title:d.title,artist:d.artist || '',album:d.album,albumArtist:d.albumArtist};
        updateHeading(song.title,song.artist);
      }
      tagLabel.hidden=!d.tagEncoding;
      if (d.tagEncoding) tagSelect.value=d.tagEncoding;
      const register=node('div','','file-register');
      function row(label:string, main:string, sub:string, caption:string, reading:string) {
        if(!main && !sub && !reading)return;
        const line=node('div','','register-row'),title=node('strong'),copy=node('div','','register-copy');
        title.textContent=main;copy.append(title);
        if(sub)copy.append(node('small',sub));
        line.append(node('span',label,'register-tag'),copy);
        if(reading) {
          const measure=node('div','','record-measure'),value=node('b');
          value.textContent=reading;measure.append(node('small',caption),value);line.append(measure);
        }
        register.append(line);
      }
      row('专辑',albumInfo(song).title,d.label || '', '发行日期',d.date || song.date || '');
      row('音频格式',d.codec || song.codec || '',d.channels || '', '采样率',Number(d.rate)>0?Number(d.rate)/1000+' kHz':'');
      data.replaceChildren(register,facts([['音源',d.source || song.folder?.title],['碟 / 曲序',[song.disc,song.trackNo].filter(Boolean).join(' / ')],['流派',d.genre || song.genre],['作曲',d.composer],['发行编号',d.catalog],['位深',Number(d.bits)>0?d.bits+' bit':''],['码率',Number(d.bitrate)>0?d.bitrate+' kbps':'']]));
      next.replaceChildren();
      if(d.next?.length) {
        next.append(node('h3',d.queued?'foobar2000 待播队列':'列表中的后续曲目'));
        for(const item of d.next) next.append(action(item.title,async()=>{try{await hooks.playNext(item);dialog.close();}catch{message.textContent='歌单已变化，请重新打开曲目卡。';}}));
      }
    }
    body.append(data,marks,controls,message,next);
    if (online) marks.before(senderLinks({song:online.provider+':'+online.id}));
    paint({});
    async function loadInfo() {
      if(!at)return;
      const revision=++infoRevision;
      const writing=tagWrites.get(song.id);
      if (writing) {await writing.catch(()=>{});if (signal.aborted || revision!==infoRevision) return;}
      try{const d=await(await bridgeFetch('library-file?'+at,{signal})).json();if(!signal.aborted && revision===infoRevision)paint(d);}
      catch{if(!signal.aborted && revision===infoRevision)message.textContent='暂时无法读取音频参数。';}
    }
    void loadInfo();
  }
  function release(album:AlbumFile) {
    const indexed=album.count??album.tracks.length;
    const {signal}=begin('专辑音乐盒',album.title,album.artist,indexed+' 首','本库收录',album.art,album.bundled);
    const info=node('div'), intro=node('section','','file-intro'), text=node('p'), attribution=node('div','','file-credit');
    const editBox=node('div','','album-note-editor'), memo=node('textarea'), control=node('div','','file-actions');
    const noteKey='strata.album.intro.'+album.key;
    let own='', published:Release={};
    try{own=localStorage.getItem(noteKey)||'';}catch{/* Reading remains available. */}
    const edit=action('编辑介绍',()=>{editBox.hidden=false;edit.hidden=true;memo.value=own || published.text || '';memo.focus();});
    memo.maxLength=5000;memo.rows=5;memo.setAttribute('aria-label','我的专辑介绍');
    const save=action('保存介绍',()=>{
      try{const next=memo.value.trim();if(next)localStorage.setItem(noteKey,next);else localStorage.removeItem(noteKey);own=next;editBox.hidden=true;edit.hidden=false;paint(published);}
      catch{attribution.textContent='无法保存到此浏览器。';}
    });
    control.append(save,action('取消',()=>{editBox.hidden=true;edit.hidden=false;}));
    editBox.append(memo,control);editBox.hidden=true;
    intro.append(node('h3','专辑介绍'),text,attribution,edit,editBox);
    const summary=[album.artist?album.artist+'的专辑《'+album.title+'》':'《'+album.title+'》','当前音乐库收录 '+indexed+' 首','合计 '+elapsed(album.seconds || 0)].join('，')+'。';
    text.textContent=summary;
    const list=node('section','','file-next');list.append(node('h3','盒内曲目'));
    for(const song of album.tracks) {
      const row=action('',()=>track(song));
      const trackTitle=[song.trackNo?String(song.trackNo).padStart(2,'0'):'',song.title].filter(Boolean).join(' · ');
      row.append(node('span',trackTitle),node('span',elapsed(song.duration),'track-time'));
      list.append(row);
    }
    function paint(d:Release) {
      info.replaceChildren(facts([['档案号',boxCode(album.key)],['发行日期',d.date || album.date],['唱片厂牌',d.label],['流派',album.genre],['音频格式',album.codec],['收录时长',elapsed(album.seconds || 0)],['发行曲数',d.count?d.count+' 首':'']]));
      published=d;
      text.textContent=own || d.text || summary;attribution.replaceChildren();
      if(own){attribution.textContent='我的专辑介绍 · 已保存在此浏览器';return;}
      if(d.source && d.url && /^https:\/\//.test(d.url)){const a=node('a',d.source+' ↗');a.href=d.url;a.target='_blank';a.rel='noopener noreferrer';attribution.append(a);}
      else attribution.textContent=d.source || '馆藏资料';
    }
    body.append(info,intro,list);paint({});
    const representative=album.tracks.find(s=>s.list);
    if(!representative && !album.bundled)return;
    if(!own)attribution.textContent='正在读取发行资料…';
    const endpoint=representative?'library-album?'+locator(representative):'library-included-album';
    void bridgeFetch(endpoint,{signal}).then(r=>r.json()).then(d=>{if(!signal.aborted)paint(d);}).catch(()=>{
      if(!signal.aborted && !own){attribution.replaceChildren(document.createTextNode('发行资料暂不可用。 '),action('重试',()=>release(album)));}
    });
  }
  return {track,release};
}
