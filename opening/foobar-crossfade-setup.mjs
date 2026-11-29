import {execFile} from 'node:child_process';
import {constants} from 'node:fs';
import {access,copyFile,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {promisify} from 'node:util';

const run=promisify(execFile);
const download='https://github.com/regorxxx/ajquery-xxx/releases/download/v0.97/foo_run_main-1.0.2-V2.fb2k-component';
const archiveHash='96ae470ff517dddf1b2e6dd923492576142908bbc8e382625f4fc145bb6dac90';
const componentHash='cd285e5e83f5967c5383aba19a459d06925e9a4c55864457f76b8b654c8c5473';
const digest=buffer=>createHash('sha256').update(buffer).digest('hex');

// Install only into STRATA's portable player, on demand. Keep first launch offline-capable.
export async function ensureCrossfadeComponent(executable) {
  const root=dirname(executable), name='foo_run_main.dll';
  const directory=join(root,'profile','user-components-x64','foo_run_main');
  const target=join(directory,name);
  await access(join(root,'portable_mode_enabled'));
  try { await access(target); return false; }
  catch(error) { if(error.code!=='ENOENT')throw error; }
  const reply=await fetch(download,{signal:AbortSignal.timeout(15000)});
  if(!reply.ok)throw Error('Unable to download Run Main');
  const archive=Buffer.from(await reply.arrayBuffer());
  if(digest(archive)!==archiveHash)throw Error('Unexpected Run Main archive');
  const temp=await mkdtemp(join(tmpdir(),'strata-crossfade-setup-'));
  try {
    const packed=join(temp,'component.zip'), extracted=join(temp,'x64',name);
    await writeFile(packed,archive);
    await run(join(process.env.SystemRoot,'System32','tar.exe'),['-xf',packed,'-C',temp,'x64/'+name],
      {windowsHide:true,timeout:6000});
    if(digest(await readFile(extracted))!==componentHash)throw Error('Unexpected Run Main component');
    await mkdir(directory,{recursive:true});
    try { await copyFile(extracted,target,constants.COPYFILE_EXCL); }
    catch(error) { if(error.code!=='EEXIST')throw error; }
    return true;
  } finally {
    await rm(temp,{recursive:true,force:true});
  }
}
