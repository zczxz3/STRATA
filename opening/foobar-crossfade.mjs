import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual, promisify } from 'node:util';
import lockfile from 'proper-lockfile';

const run = promisify(execFile);
const defaultMs = 2000;
const guid = 'AD158637-3B75-4749-A285-50362DCAF461';
const presetName = 'STRATA-Auto-Transition-874C6153';
const isCrossfader = item => item.guid.toUpperCase() === guid;
const lockOptions = { realpath: false, stale: 10000, retries: { retries: 30, minTimeout: 25, maxTimeout: 200, randomize: true } };

async function readChain(path) {
  let json;
  try { json = await readFile(path, 'utf8'); }
  catch (error) {
    // A clean portable profile does not create this file until its first DSP edit.
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const chain = JSON.parse(json.replace(/^\uFEFF/, ''));
  if (!Array.isArray(chain) || !chain.every(item => typeof item?.guid === 'string')) {
    throw Error('无法读取 foobar2000 的音效链。');
  }
  return chain;
}

function stateOf(chain) {
  const dsp = chain.find(isCrossfader);
  if (!dsp) return { enabled: false, seconds: defaultMs / 1000 };
  const setting = Buffer.from(dsp.data, 'base64');
  if (setting.length !== 4) throw Error('无法识别当前交叉淡化时长。');
  return { enabled: true, seconds: setting.readUInt32LE() / 1000 };
}

async function requireRunning(profile) {
  // The portable instance keeps this file exclusively open for its lifetime.
  // A leftover but unlocked marker after a crash does not signify a running player.
  try { await (await open(join(profile, 'running'), 'r')).close(); }
  catch (error) {
    if (error.code === 'EBUSY') return;
    if (error.code !== 'ENOENT') throw error;
  }
  throw Error('请先连接 foobar2000。');
}

async function withPreset(profile, use) {
  const presets = join(profile, 'dsp-presets');
  const path = join(presets, presetName + '.fb2k-dsp');
  await mkdir(presets, { recursive: true });
  const release = await lockfile.lock(path, lockOptions);
  try {
    // The player caches the menu's preset names on first enumeration, but reads
    // the contents afresh each time a known preset is selected.
    const home = join(profile, 'strata-music');
    const marker = join(home, 'crossfade-preset-owner');
    let owner;
    try { owner = await readFile(marker, 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (owner === undefined) {
      try { await access(path); throw Error('同名音效预设已经存在，请保留或更名后重试。'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      await mkdir(home, { recursive: true });
      await writeFile(marker, presetName, { flag: 'wx' });
    } else if (owner !== presetName) {
      throw Error('无法确认 STRATA 音效预设的归属。');
    }
    try { await access(path); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const chain = await readChain(join(profile, 'config.fb2k-dsp'));
      await writeFile(path, JSON.stringify(chain), { flag: 'wx' });
    }
    return await use(path);
  } finally { await release(); }
}

export async function prepareCrossfadePreset(executable) {
  await withPreset(join(dirname(executable), 'profile'), () => {});
}

export function createCrossfade(executable) {
  const folder = dirname(executable);
  const profile = join(folder, 'profile');
  const config = join(profile, 'config.fb2k-dsp');
  const component = join(profile, 'user-components-x64', 'foo_run_main', 'foo_run_main.dll');
  let pending = Promise.resolve();

  async function apply(enabled, path) {
    const original = await readChain(config);
    const state = stateOf(original);
    if (state.enabled === enabled) return state;
    await access(component);
    const ms = Buffer.alloc(4);
    ms.writeUInt32LE(defaultMs);
    const target = enabled
      ? [...original, { data: ms.toString('base64'), guid, name: 'Crossfader' }]
      : original.filter(item => !isCrossfader(item));

    const staging = path + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(staging, JSON.stringify(target), { flag: 'wx' });
      await rename(staging, path);
      await requireRunning(profile);
      if (!isDeepStrictEqual(await readChain(config), original)) {
        throw Error('音效链刚刚被修改，请重试。');
      }
      // foobar may return from its command-line relay before the UI thread applies
      // the preset. Reissue an unchanged target if startup or fast toggles delayed
      // that notification. Keep checking for another writer before each retry.
      for (let i = 0; i < 40; i++) {
        const actual = await readChain(config);
        if (isDeepStrictEqual(actual, target)) return stateOf(actual);
        if (!isDeepStrictEqual(actual, original)) throw Error('播放器中的音效链已更改，请重新读取。');
        if (i === 0 || i === 5 || i === 15) {
          await requireRunning(profile);
          await run(executable, ['/run_main:Playback/DSP settings/' + presetName],
            { cwd: folder, windowsHide: true, timeout: 3000 });
          continue;
        }
        await delay(50);
      }
      throw Object.assign(Error('请重新启动 foobar2000 以加载 STRATA 音效预设及 Run Main 组件。'), { status: 424 });
    } finally {
      await rm(staging, { force: true });
    }
  }

  return {
    async get() {
      await pending;
      return stateOf(await readChain(config));
    },
    set(enabled) {
      const result = pending.then(async () => {
        if (typeof enabled !== 'boolean') throw TypeError('交叉淡化开关需要布尔值。');
        await requireRunning(profile);
        return withPreset(profile, path => apply(enabled, path));
      });
      pending = result.catch(() => {});
      return result;
    },
  };
}
