import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const builds = new Map();

async function compiler() {
  const framework = join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET');
  for (const architecture of ['Framework64', 'Framework']) {
    const path = join(framework, architecture, 'v4.0.30319', 'csc.exe');
    if (await access(path).then(() => true, () => false)) return path;
  }
  throw Error('此功能需要系统的 .NET Framework 4.x 编译器。');
}

async function build(directory, target, contents, name, flags) {
  const executable = join(target, name + '.exe');
  if (await access(executable).then(() => true, () => false)) return executable;
  const csc = await compiler();
  await mkdir(directory, {recursive:true});
  const working = await mkdtemp(join(tmpdir(), 'strata-native-')).catch(() => mkdtemp(join(directory, '.compile-')));
  try {
    const filename = name + '.exe';
    await writeFile(join(working, name + '.cs'), contents);
    await run(csc, ['/nologo', '/optimize+', '/codepage:65001', ...flags,
      '/out:' + filename, name + '.cs'], {cwd:working, windowsHide:true, timeout:45000});
    // Stage on the destination volume so two launches can safely share a completed build.
    const staging = await mkdtemp(join(directory, '.build-'));
    try {
      await copyFile(join(working, filename), join(staging, filename));
      try { await rename(staging, target); }
      catch (error) { if (!await access(executable).then(() => true, () => false)) throw error; }
    } finally { await rm(staging, {recursive:true, force:true}); }
    return executable;
  } finally { await rm(working, {recursive:true, force:true}); }
}

export async function nativeExecutable(directory, source, flags, bundled) {
  const name = basename(source, '.cs');
  const contents = await readFile(source);
  const hash = createHash('sha256').update(contents).digest('hex');
  if (bundled) {
    const executable = join(bundled, hash, name + '.exe');
    if (await access(executable).then(() => true, () => false)) return executable;
  }
  const target = join(directory, hash);
  if (!builds.has(target)) builds.set(target, build(directory, target, contents, name, flags).finally(() => builds.delete(target)));
  return builds.get(target);
}
