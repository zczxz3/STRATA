import {action, node} from './archive-info';
import {bridgeFetch, BridgeError} from './foobar';
import {isMusicProvider, musicProviders, providerName, validId} from '../music-providers.mjs';
import type {Provider} from '../share-format.mjs';
import './song-comments.css';

type Sort = 'hot' | 'latest' | 'default';
interface SongReference {
  provider?:Provider;
  id?:string;
  title:string;
  artist:string;
}
interface Comment {
  id:string;
  author:string;
  text:string;
  time:number;
  likes:number;
}
interface Page {
  comments:Comment[];
  nextCursor?:string|null;
}

export function canBrowseComments(provider:unknown, id:unknown):provider is Provider {
  return isMusicProvider(provider) && musicProviders[provider].comments && validId(provider,id);
}

let drawer:ReturnType<typeof createDrawer>|undefined;
export function openSongComments(track:SongReference, opener:HTMLButtonElement) {
  drawer ??= createDrawer();
  drawer.open(track,opener);
}

function createDrawer() {
  const dialog=node('dialog','','song-comments');
  const header=node('header');
  const title=node('h2','歌曲评论');
  title.id='song-comments-title';
  dialog.setAttribute('aria-labelledby',title.id);
  const detail=node('p','','song-comments-track');
  const close=action('关闭',()=>dialog.close());
  close.autofocus=true;
  const heading=node('div');
  heading.append(title,detail);
  header.append(heading,close);

  const tabs=node('div','','song-comments-sort');
  tabs.setAttribute('role','group');
  tabs.setAttribute('aria-label','评论排序');
  const hot=action('热门',()=>setSort('hot'));
  const latest=action('最新',()=>setSort('latest'));
  tabs.append(hot,latest);
  const viewport=node('div','','song-comments-scroll');
  viewport.tabIndex=0;
  viewport.setAttribute('role','region');
  viewport.setAttribute('aria-label','浏览评论');
  const list=node('ol');
  list.setAttribute('aria-label','评论列表');
  const status=node('p','','song-comments-status');
  status.setAttribute('role','status');
  const more=action('加载更多',()=>void load());
  more.className='song-comments-more';
  viewport.append(list,status,more);
  dialog.append(header,tabs,viewport);
  document.body.append(dialog);

  let track:SongReference;
  let opener:HTMLButtonElement;
  let sort:Sort='hot';
  let cursor='';
  let request:AbortController|undefined;
  const seen=new Set<string>();
  const dates=new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium'});
  const counts=new Intl.NumberFormat('zh-CN');

  dialog.addEventListener('close',()=>{
    if (dialog.open) return;
    request?.abort();
    request=undefined;
    list.replaceChildren();
    if (opener.isConnected) opener.focus({preventScroll:true});
  });

  function setSort(next:Sort) {
    if (next===sort) return;
    start(next);
  }
  function reset(next:Sort) {
    request?.abort();
    request=undefined;
    sort=next;
    cursor='';
    seen.clear();
    list.replaceChildren();
    viewport.scrollTop=0;
    hot.setAttribute('aria-pressed',String(sort==='hot'));
    latest.setAttribute('aria-pressed',String(sort==='latest'));
  }
  function start(next:Sort) {
    reset(next);
    void load();
  }
  async function load() {
    const {provider,id}=track;
    if (!id || !canBrowseComments(provider,id)) return;
    if (request || !dialog.open) return;
    const active=new AbortController();
    request=active;
    const requestedCursor=cursor;
    const params=new URLSearchParams({id,sort});
    if (requestedCursor) params.set('cursor',requestedCursor);
    status.textContent='正在读取评论…';
    more.setAttribute('aria-disabled','true');
    try {
      const response=await bridgeFetch('online/'+provider+'/comments?'+params,{signal:active.signal});
      const page=await response.json() as Page;
      if (request!==active || !dialog.open) return;
      const batch=document.createDocumentFragment();
      for (const comment of page.comments) {
        if (seen.has(comment.id)) continue;
        seen.add(comment.id);
        batch.append(renderComment(comment));
      }
      list.append(batch);
      cursor=page.nextCursor && page.nextCursor!==requestedCursor ? page.nextCursor : '';
      status.textContent=seen.size ? cursor ? '' : '已显示全部评论。'
        : cursor ? '这页暂无可显示的评论。' : '这首歌暂无公开评论。';
      if (!cursor && document.activeElement===more) {
        status.tabIndex=-1;
        status.focus({preventScroll:true});
      }
      more.hidden=!cursor;
      more.textContent='加载更多';
    } catch (error) {
      if (request!==active || !dialog.open) return;
      const code=error instanceof BridgeError ? error.status : 0;
      status.textContent=code===404 ? '平台没有返回这首歌的评论。'
        : code===401 ? '该平台要求登录后查看评论。' : '评论暂时无法读取，请重试。';
      more.hidden=code===404 || code===401;
      more.textContent='重试';
    } finally {
      if (request===active) {
        request=undefined;
        more.removeAttribute('aria-disabled');
      }
    }
  }
  function renderComment(comment:Comment) {
    const row=node('li');
    const line=node('div','','song-comment-meta');
    const author=node('strong',comment.author || '匿名用户');
    line.append(author);
    if (comment.time>0 && !Number.isNaN(new Date(comment.time).valueOf())) {
      const timestamp=node('time',dates.format(comment.time));
      timestamp.dateTime=new Date(comment.time).toISOString();
      line.append(timestamp);
    }
    if (comment.likes>0) line.append(node('span',counts.format(comment.likes)+' 赞','song-comment-likes'));
    const content=node('p',comment.text,'song-comment-text');
    row.append(line,content);
    return row;
  }

  return {
    open(source:SongReference, button:HTMLButtonElement) {
      track=source;
      opener=button;
      detail.textContent=[track.title,track.artist,providerName(track.provider)].filter(Boolean).join(' · ');
      if (!dialog.open) dialog.showModal();
      close.focus({preventScroll:true});
      more.hidden=true;
      const available=canBrowseComments(track.provider,track.id);
      const initialSort=track.provider==='kg' ? 'default' : 'hot';
      tabs.hidden=!available || initialSort==='default';
      if (available) start(initialSort);
      else {
        reset(initialSort);
        status.textContent=track.provider ? '当前音源暂不支持查看评论。' : '这首歌没有关联的在线评论来源。';
      }
    },
  };
}
