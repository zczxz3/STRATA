import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { nativeExecutable } from './native-helper.mjs';

const source = fileURLToPath(new URL('./native/DesktopLyrics.cs', import.meta.url));
const text = value => typeof value === 'string' ? value.slice(0, 4096) : '';

export async function openDesktopLyricWindow({onClose, onCommand} = {}) {
  if (process.platform !== 'win32') throw Error('桌面歌词需要 Windows。');
  const data = process.env.STRATA_DATA_DIR || join(process.env.LOCALAPPDATA || homedir(), 'STRATA');
  const executable = await nativeExecutable(join(data, 'cache', 'desktop-lyrics'), source, ['/target:winexe',
    '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll', '/reference:System.Web.Extensions.dll']);
  return new Promise((resolve, reject) => {
    const child = spawn(executable, [], {windowsHide:true, stdio:['pipe','pipe','pipe'],
      env:{...process.env, STRATA_LYRIC_POSITION_FILE:join(data, 'desktop-lyric-position.json')}});
    let ready = false, closed = false, closing = false, diagnostic = '', killTimer;
    let markExited;
    const exited = new Promise(done => { markExited = done; });
    const lines = createInterface({input:child.stdout, crlfDelay:Infinity});
    const deadline = setTimeout(() => fail(Error('桌面歌词窗口启动超时。')), 10000);
    deadline.unref();

    function close() {
      if (!closing && !closed) {
        closing = true;
        child.stdin.end();
        killTimer = setTimeout(() => child.kill(), 1500);
        killTimer.unref();
      }
      return exited;
    }
    function fail(error) {
      clearTimeout(deadline);
      if (!ready) reject(error);
      close();
    }
    function write(message) {
      if (!closed && !closing && child.stdin.writable) child.stdin.write(JSON.stringify(message) + '\n', 'utf8');
    }
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-1024); });
    child.stdin.on('error', error => { if (!closing) fail(error); });
    child.once('error', fail);
    child.once('close', () => {
      closed = true;
      clearTimeout(deadline); clearTimeout(killTimer); lines.close();
      markExited();
      if (!ready) reject(Error(diagnostic.trim() || '桌面歌词窗口未能打开。'));
      else onClose?.();
    });
    lines.on('line', line => {
      if (closed || closing || line.length > 4096) return;
      let reply;
      try { reply = JSON.parse(line); } catch { return; }
      if (ready) {
        if (reply?.event === 'command' && typeof reply.action === 'string' && onCommand) {
          const command = {action:reply.action, value:reply.value};
          if (reply.action === 'seek') command.trackId = reply.trackId;
          Promise.resolve().then(() => onCommand(command))
            .catch(() => write({type:'notice', message:'播放器未能完成操作，请重试。'}));
        }
        return;
      }
      if (reply?.event !== 'ready' || !/^\d+$/.test(reply.hwnd) || reply.hwnd === '0') return;
      ready = true; clearTimeout(deadline);
      resolve({
        send({title, line, translation}) { write({type:'text', title:text(title), line:text(line), translation:text(translation)}); },
        sendPlayer:write,
        setLocked(locked) { write({type:'lock', locked:locked === true}); },
        close,
      });
    });
  });
}
