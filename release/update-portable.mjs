import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const update = dirname(fileURLToPath(import.meta.url));
const root = dirname(update);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = file => existsSync(file) ? sha(readFileSync(file)) : null;

function target(name) {
  const parts = name.split('/');
  if (!/^(?:app\/(?:opening\/|dist\/|package(?:-lock)?\.json$|start\.mjs$|setup-player\.mjs$)|使用说明\.txt$|Start STRATA\.cmd$)/.test(name)
      || parts.some(part => !part || part === '.' || part === '..' || /[\\:\0]/.test(part))) throw Error('更新路径无效');
  let path = root;
  for (const part of parts) {
    path = join(path, part);
    if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw Error('请使用普通便携目录：' + name);
  }
  return path;
}

async function stopBridge() {
  const env = {...process.env, STRATA_UPDATE_NODE:join(root,'tools/node/node.exe'), STRATA_UPDATE_ENTRY:join(root,'app/start.mjs')};
  const ps = command => execFileSync(join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',command], {encoding:'utf8',windowsHide:true,env,timeout:20000}).trim();
  const select = `$ErrorActionPreference='Stop'; $bridge = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -eq $env:STRATA_UPDATE_NODE -and $_.CommandLine -match ([regex]::Escape($env:STRATA_UPDATE_ENTRY) + '"?\\s+--serve(?:\\s|$)') })`;
  if (!ps(select + '; $bridge.ProcessId')) return;
  const origin = 'http://127.0.0.1:5273';
  const options = {headers:{'X-Strata-Bridge':'1'},signal:AbortSignal.timeout(4000),redirect:'error'};
  const id = sha('isolated-player-v1\0' + (root+'\\').toLowerCase());
  if (await (await fetch(origin+'/__strata-portable',options)).text() !== id) throw Error('请退出当前目录的 STRATA 网页服务后重试。');
  const state = await fetch(origin+'/api/foobar/state',options);
  if (state.ok && (await state.json()).playback === 'playing') throw Error('请先暂停播放并关闭 STRATA 页面，再运行更新。');
  ps(select + '; foreach($p in $bridge){ Stop-Process -Id $p.ProcessId -ErrorAction Stop; Wait-Process -Id $p.ProcessId -Timeout 8 -ErrorAction SilentlyContinue }; exit 0');
}

async function apply() {
  const manifest = JSON.parse(readFileSync(join(update,'manifest.json'),'utf8'));
  const pkg = join(root,'app/package.json');
  if (!existsSync(pkg) || !existsSync(join(root,'Start STRATA.cmd'))) throw Error('请将整个 STRATA-update 文件夹放到 Start STRATA.cmd 旁。');
  const installed = JSON.parse(readFileSync(pkg,'utf8'));
  if (installed.name !== 'strata-portable' || ![manifest.from,manifest.to].includes(installed.version)) throw Error('此增量包只适用于 v'+manifest.from+'。其他版本请下载完整包。');
  const lock = createRequire(pkg)('proper-lockfile');
  const unlock = await lock.lock(root,{lockfilePath:join(root,'.strata-update.lock')});
  try {
    const changes = [];
    for (const file of manifest.files) {
      const path = target(file.name);
      const current = digest(path);
      if (current === file.after) continue;
      if (current !== file.before) throw Error('文件与发行版不一致：'+file.name);
      const payload = join(update,'files',file.name);
      if (digest(payload) !== file.after) throw Error('更新文件校验失败：'+file.name);
      changes.push({path,payload});
    }
    if (changes.length) {
      await stopBridge();
      // Replace one file at a time. Interrupted updates can resume on either digest.
      for (const {path,payload} of changes) {
        mkdirSync(dirname(path),{recursive:true});
        const temporary = path+'.'+randomUUID()+'.tmp';
        try {
          writeFileSync(temporary,readFileSync(payload),{flag:'wx'});
          renameSync(temporary,path);
        } finally { rmSync(temporary,{force:true}); }
      }
    }
    console.log('STRATA v'+manifest.to+' 已就绪。双击 Start STRATA.cmd 启动。');
  } finally { await unlock(); }
}
apply().catch(error => {console.error(error.message); process.exitCode=1;});
