import {execFile} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {access, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, rmdir, stat, writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {dirname, join, resolve} from 'node:path';
import {promisify} from 'node:util';

const run = promisify(execFile);
const installerName = 'foobar2000-x64_v2.26.3.exe';
const checksums = {
  [installerName]: 'b8a92891013d3af81ee7b51393e85e963dc099e7e4958f8cf392bfa252425183',
  'beefweb.zip': 'e59005e1681f70b9ca12e12b08bf2e6d30b5fbffe6bf3d5918f39926fe8efb47',
  '7zip/7z.exe': 'dc0493429fe28136fcb177a0e77c9875cbb3b0bff5f2f8eeba4df302e98cef76',
  '7zip/7z.dll': '500db9eb17f3c21b729ba41dd02ecfe1823da05028c7e4ba129084cc74cc364e',
};

const marker = 'portable_mode_enabled';
const executable = 'foobar2000.exe';
const component = 'profile/user-components-x64/foo_beefweb';
const config = 'profile/beefweb/config.json';
const playerHeader = 'X-Strata-Player';

async function readPortableConfig(directory, legacyPort) {
  try {
    if (!(await lstat(directory)).isDirectory()) throw Error('Expected a regular directory');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    await Promise.all([marker, executable, component + '/foo_beefweb.dll'].map(file => access(join(directory, file))));
    const setup = JSON.parse(await readFile(join(directory, config), 'utf8'));
    const managed = /^[a-f0-9]{64}$/.test(setup.responseHeaders?.[playerHeader] ?? '');
    if (setup.allowRemote === false && Number.isInteger(setup.port) && setup.port >= 1024 &&
        setup.port <= 65535 && (setup.port === legacyPort || managed)) return setup;
  } catch { /* An unrecognized install must be left untouched. */ }
  throw Error('Cannot use the existing foobar2000 folder in this release. Extract the ZIP to a new folder.');
}

// A busy port can belong to a leftover player from a different extraction.
// Only reuse it if the running component already serves this directory's marker.
async function availablePort(port) {
  const server = createServer();
  return new Promise((resolvePort, reject) => {
    server.once('error', error => {
      if (port && ['EADDRINUSE', 'EACCES'].includes(error.code)) resolvePort(null);
      else reject(error);
    });
    server.listen({host: '127.0.0.1', port, exclusive: true}, () => {
      const selected = server.address().port;
      server.close(error => error ? reject(error) : resolvePort(selected));
    });
  });
}

const shell = join(process.env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
async function queryWindowsPlayer(command, playerExe, port) {
  const {stdout} = await run(shell, ['-NoProfile', '-NonInteractive', '-Command', command], {
    windowsHide: true, timeout: 10000,
    env: {...process.env, STRATA_CHECK_EXE: playerExe, STRATA_CHECK_PORT: String(port ?? '')},
  });
  return stdout.trim() === 'match';
}

async function choosePort(preferred, identity, playerExe) {
  if (await availablePort(preferred)) return preferred;
  try {
    const response = await fetch('http://127.0.0.1:' + preferred + '/api/__strata-identity', {
      redirect: 'error', signal: AbortSignal.timeout(1000),
    });
    await response.body?.cancel();
    if (response.status === 404 && response.headers.get(playerHeader) === identity) {
      // An already copied profile can carry the same header until its launcher runs.
      const check = "$owners = Get-NetTCPConnection -State Listen -LocalPort $env:STRATA_CHECK_PORT -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess -Unique; if (@($owners).Count -eq 1 -and (Get-Process -Id $owners).Path -eq $env:STRATA_CHECK_EXE) { 'match' }";
      if (process.platform !== 'win32' || await queryWindowsPlayer(check, playerExe, preferred)) return preferred;
    }
  } catch { /* An unrelated listener may not speak HTTP. */ }
  return availablePort(0);
}

async function requireStoppedForMigration(playerExe) {
  if (process.platform !== 'win32') return;
  // Run only when an existing profile changes endpoint, never during playback.
  const check = "if (Get-Process -Name foobar2000 -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:STRATA_CHECK_EXE }) { 'match' }";
  if (await queryWindowsPlayer(check, playerExe))
    throw Error('请先退出此目录的 foobar2000，再重新启动 STRATA 以更新播放器配置。 ' + playerExe);
}

async function installPlayer(root, target, settings, legacyPort) {
  const tools = join(root, 'tools');
  await Promise.all(Object.entries(checksums).map(async ([file, expected]) => {
    const binary = await readFile(join(tools, file));
    if (createHash('sha256').update(binary).digest('hex') !== expected) throw Error('Release file failed validation: ' + file);
  }));
  const extract = (file, destination, ...flags) =>
    run(join(tools, '7zip', '7z.exe'), ['x', join(tools, file), '-o' + destination, '-y', ...flags], {
      windowsHide: true,
      timeout: 45000,
    });

  const staging = await mkdtemp(join(root, '.foobar-setup-'));
  try {
    await extract(installerName, staging, '-x!$PLUGINSDIR', '-x!$R0', '-x!uninstall.exe');
    const plugin = join(staging, component);
    await mkdir(plugin, {recursive: true});
    await extract('beefweb.zip', plugin, 'x64/foo_beefweb.dll', 'beefweb.root/*');
    await rename(join(plugin, 'x64/foo_beefweb.dll'), join(plugin, 'foo_beefweb.dll'));
    await rmdir(join(plugin, 'x64'));
    await mkdir(dirname(join(staging, config)), {recursive: true});
    await writeFile(join(staging, config), JSON.stringify(settings));
    await writeFile(join(staging, marker), '', {flag: 'wx'});
    await readPortableConfig(staging, legacyPort);

    try { await rename(staging, target); }
    catch (error) {
      if (!(await readPortableConfig(target, legacyPort))) throw error;
    }
  } finally {
    if (dirname(resolve(staging)) === root)
      await rm(staging, {recursive: true, force: true, maxRetries: 3, retryDelay: 100});
  }
}

export async function setupPlayer(root, legacyPort) {
  if (!Number.isInteger(legacyPort) || legacyPort < 1024 || legacyPort > 65535) throw Error('Invalid local player port');
  root = await realpath(root);
  const directory = await stat(root, {bigint: true});
  const pathKey = process.platform === 'win32' ? root.toLowerCase() : root;
  const identity = createHash('sha256').update(JSON.stringify([pathKey, String(directory.dev), String(directory.ino)])).digest('hex');
  const target = join(root, 'foobar2000');
  const playerExe = join(target, executable);
  const configFile = join(target, config);
  let current = await readPortableConfig(target, legacyPort);
  const sameDirectory = current?.responseHeaders?.[playerHeader] === identity;
  const preferred = sameDirectory ? current.port : 18000 + parseInt(identity.slice(0, 8), 16) % 20000;
  const port = await choosePort(preferred, identity, playerExe);
  const headers = {...current?.responseHeaders, [playerHeader]: identity};
  const settings = {...(current ?? {allowRemote: false, musicDirs: []}), port, responseHeaders: headers};
  if (!current) {
    await installPlayer(root, target, settings, legacyPort);
    current = await readPortableConfig(target, legacyPort);
  }
  if (current.port !== port || current.responseHeaders?.[playerHeader] !== identity) {
    await requireStoppedForMigration(playerExe);
    const temporaryFile = configFile + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temporaryFile, JSON.stringify(settings), {flag: 'wx'});
      await rename(temporaryFile, configFile);
    } finally {
      await rm(temporaryFile, {force: true});
    }
  }
  Object.assign(process.env, {
    STRATA_BEEFWEB_PORT: String(port), STRATA_PLAYER_MARKER: identity,
    STRATA_PLAYER_EXE: playerExe, BEEFWEB_CONFIG_FILE: configFile,
  });
  return playerExe;
}
