import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const source = fileURLToPath(new URL('./native/DesktopLyrics.cs', import.meta.url));
const builds = new Map();

async function compiler() {
  const framework = join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET');
  for (const architecture of ['Framework64', 'Framework']) {
    const path = join(framework, architecture, 'v4.0.30319', 'csc.exe');
    if (await access(path).then(() => true, () => false)) return path;
  }
  throw Error('桌面歌词需要系统的 .NET Framework 4.x 编译器。');
}

async function build(directory, target, contents) {
  const executable = join(target, 'DesktopLyrics.exe');
  if (await access(executable).then(() => true, () => false)) return executable;
  const csc = await compiler();
  await mkdir(directory, {recursive:true});
  const temporary = await mkdtemp(join(directory, '.build-'));
  try {
    const snapshot = join(temporary, 'DesktopLyrics.cs');
    await writeFile(snapshot, contents);
    await run(csc, ['/nologo', '/target:winexe', '/optimize+', '/codepage:65001',
      '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll', '/reference:System.Web.Extensions.dll',
      '/out:' + join(temporary, 'DesktopLyrics.exe'), snapshot], {windowsHide:true, timeout:45000});
    await unlink(snapshot);
    // Publish a complete directory. Concurrent services can build the same source on any local filesystem.
    try { await rename(temporary, target); }
    catch (error) { if (!await access(executable).then(() => true, () => false)) throw error; }
    return executable;
  } finally { await rm(temporary, {recursive:true, force:true}); }
}

async function executableIn(data) {
  const directory = join(data, 'cache', 'desktop-lyrics');
  const contents = await readFile(source);
  const hash = createHash('sha256').update(contents).digest('hex');
  const target = join(directory, hash);
  if (!builds.has(target)) builds.set(target, build(directory, target, contents).finally(() => builds.delete(target)));
  return builds.get(target);
}

const text = value => typeof value === 'string' ? value.slice(0, 4096) : '';

export async function openDesktopLyricWindow({onClose, onCommand} = {}) {
  if (process.platform !== 'win32') throw Error('桌面歌词需要 Windows。');
  const data = process.env.STRATA_DATA_DIR || join(process.env.LOCALAPPDATA || homedir(), 'STRATA');
  const executable = await executableIn(data);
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
