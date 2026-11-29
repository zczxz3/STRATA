import {lyricEncodings} from './foobar-lyrics.mjs';
import {createDesktopLyricSync} from './desktop-lyric-sync.mjs';
import {openDesktopLyricWindow} from './desktop-lyric-window.mjs';

const sourceModes = new Set(['auto', 'local', 'lrclib', 'netease']);
const defaultPreferences = {source:'auto', translate:true, encodings:{}};

function fail(status, message) {
  return Object.assign(new Error(message), {status});
}

async function readOptions(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) throw fail(413, 'Preferences too large');
    chunks.push(chunk);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw fail(400, 'Expected JSON'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !Object.keys(value).length || Object.keys(value).some(k => !['enabled','locked','preferences'].includes(k))) {
    throw fail(400, 'Invalid desktop lyrics request');
  }
  for (const key of ['enabled','locked']) {
    if (key in value && typeof value[key] !== 'boolean') throw fail(400, 'Expected a boolean');
  }
  if ('preferences' in value) {
    const prefs = value.preferences;
    if (!prefs || !sourceModes.has(prefs.source) || typeof prefs.translate !== 'boolean' ||
        !prefs.encodings || typeof prefs.encodings !== 'object' || Array.isArray(prefs.encodings) ||
        Object.entries(prefs.encodings).some(([id,enc]) => !/^[a-f0-9]{64}$/.test(id) || !lyricEncodings.includes(enc))) {
      throw fail(400, 'Invalid lyric preferences');
    }
  }
  return value;
}

function reply(res, value) {
  if (!res.destroyed) res.writeHead(200, {'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(value));
}

export function createDesktopLyrics({readState, readLyrics, playerActions, openWindow = openDesktopLyricWindow, supported = process.platform === 'win32'}) {
  let active, locked = false, disposed = false;
  let preferences = defaultPreferences, operations = Promise.resolve(), commands = Promise.resolve();
  const watchers = new Set();
  const sync = createDesktopLyricSync({readState, readLyrics, send:frame => active?.window?.send(frame),
    sendPlayer:frame => active?.window?.sendPlayer?.(frame),
    onPoll() { if (active?.window && Date.now()>=active.fadeRetryAt) void refreshFade(active); },
  });
  function status() {
    const state={supported,enabled:!!active?.window,locked};
    if (active?.fade?.available) state.fade={enabled:active.fade.enabled,seconds:active.fade.milliseconds/1000};
    return state;
  }
  const notify = () => { for (const finish of watchers) finish(); };

  function send(owner,frame) {
    if (active!==owner || !owner?.window) return;
    // A user can close the window between a native command and its reply.
    try { Promise.resolve(owner.window.sendPlayer?.(frame)).catch(()=>{}); } catch {}
  }
  function setFade(owner,frame) {
    if (active!==owner) return;
    if (frame?.type!=='fade' || typeof frame.available!=='boolean' || typeof frame.enabled!=='boolean' ||
        !Number.isFinite(frame.milliseconds) || frame.milliseconds<0) throw Error('过渡设置无效。');
    owner.fadeRetryAt=frame.available ? Infinity : Date.now()+30000;
    const last=owner.fade;
    if (last?.available===frame.available && last.enabled===frame.enabled && last.milliseconds===frame.milliseconds) return;
    owner.fade=frame;
    send(owner,frame);
    notify();
  }
  async function refreshFade(owner,frame) {
    if (!owner?.window || !playerActions?.readFade) return;
    const revision=++owner.fadeRevision;
    owner.fadeRetryAt=Infinity;
    try {
      const next=frame || await playerActions.readFade();
      if (owner.fadeRevision===revision) setFade(owner,next);
    } catch {
      if (active!==owner || owner.fadeRevision!==revision) return;
      setFade(owner,{type:'fade',available:false,enabled:false,milliseconds:0});
    }
  }

  function command(owner,{action,value,trackId}) {
    if (active!==owner || !owner.window || !playerActions) return;
    const isList=action==='list';
    const listRevision=isList || action==='select' ? ++owner.listRevision : owner.listRevision;
    const current=()=>active===owner && (!isList || owner.listRevision===listRevision);
    const run=async()=>{
      if (!current()) return;
      const fadeRevision=action==='crossfade' ? ++owner.fadeRevision : 0;
      const confirm=action==='seek' || action==='volume' || action==='mute';
      if (fadeRevision) owner.fadeRetryAt=Infinity;
      try {
        const frame=await playerActions.execute(action,value,trackId);
        if (!current()) {
          if (fadeRevision && active?.window && active!==owner) void refreshFade(active);
          return;
        }
        if (frame?.type==='fade') {
          if (owner.fadeRevision===fadeRevision) setFade(owner,frame);
          else void refreshFade(owner);
        } else if (frame) send(owner,frame);
        else await sync.refresh(undefined,confirm);
      } catch (error) {
        if (!current()) return;
        send(owner,{type:'notice',message:error?.message || '播放器操作失败，请重试。'});
        if (fadeRevision) void refreshFade(owner);
        if (confirm) void sync.refresh(undefined,true);
      }
    };
    // Page reads can overlap each other without delaying playback controls.
    // Mutations from successive windows retain their original execution order.
    const result=commands.then(run);
    if (!isList) commands=result.catch(()=>{});
    return result;
  }
  function stop(closeWindow) {
    const owner = active;
    active = undefined;
    locked = false;
    sync.stop();
    notify();
    if (closeWindow) return owner?.window?.close();
  }

  async function apply(options) {
    if (!supported) throw fail(501, 'Desktop lyrics require Windows');
    if (disposed) throw fail(503, 'Bridge closed');
    if (options.enabled === false) {
      await stop(true);
      return status();
    }
    if (options.preferences) preferences = options.preferences;
    if (options.enabled && !active) {
      // Keep a window's exit notification from closing a newer window.
      const owner = {listRevision:0,fadeRevision:0,fadeRetryAt:Infinity};
      active = owner;
      try {
        const window = await openWindow({
          onClose:() => { if (active === owner) stop(false); },
          onCommand:message => command(owner,message),
        });
        if (active !== owner) { await window.close(); throw fail(503, 'Window closed during startup'); }
        owner.window = window;
        sync.refresh(preferences);
        sync.start();
        void refreshFade(owner);
      } catch (error) {
        if (active === owner) await stop(true);
        throw error;
      }
    } else if (active && options.preferences) {
      sync.refresh(preferences);
    }
    if (active && 'locked' in options && options.locked !== locked) {
      active.window.setLocked(options.locked);
      locked = options.locked;
      notify();
    }
    return status();
  }

  function watch(res,expectedLocked,expectedFade) {
    const state=status();
    const fade=state.fade ? Number(state.fade.enabled)+','+state.fade.seconds : '';
    if (!state.enabled || locked!==expectedLocked || (expectedFade!==null && expectedFade!==fade)) return reply(res,state);
    const timer = setTimeout(finish, 25000);
    timer.unref();
    function detach() {
      clearTimeout(timer);
      watchers.delete(finish);
      res.removeListener('close', detach);
    }
    function finish() { detach(); reply(res, status()); }
    watchers.add(finish);
    res.once('close', detach);
  }

  return {
    async request(action, req, res, url) {
      if (action === 'desktop-lyrics') return reply(res, status());
      if (action === 'desktop-lyrics-watch') return watch(res,url.searchParams.get('locked')==='1',url.searchParams.get('fade'));
      try {
        const options = await readOptions(req);
        // Closing, reopening, and concurrent clicks from different tabs share one native window.
        const result = operations.then(() => apply(options));
        operations = result.catch(() => {});
        reply(res, await result);
      } catch (error) {
        if (!res.destroyed) res.writeHead(error.status || 503).end();
      }
    },
    playbackChanged(action,snapshot,readStartedAt) {
      if (!active?.window) return;
      if (snapshot) return sync.updateFromBridge(snapshot,action==='seek',readStartedAt);
      return sync.refresh(undefined,action==='seek');
    },
    fadeChanged(frame) { if (active?.window) return refreshFade(active,frame); },
    lyricsChanged() { if (active?.window) sync.refresh(preferences); },
    dispose() { disposed = true; stop(true); },
  };
}
