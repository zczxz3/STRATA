import {randomUUID} from 'node:crypto';
import {readFileSync, statSync} from 'node:fs';
import {mkdir, rename, unlink, writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import lockfile from 'proper-lockfile';

export const tagEncodings=['auto','original','utf-8','gb18030','big5','shift_jis','windows-1252'];
const directory=process.env.STRATA_DATA_DIR || join(process.env.LOCALAPPDATA || homedir(),'STRATA');
const file=join(directory,'tag-encodings.json');
let values={}, checkedAt=0, version;

function read() {
  try {return JSON.parse(readFileSync(file,'utf8'));}
  catch (error) {if (error.code==='ENOENT') return {};throw error;}
}

export function tagEncodingFor(id) {
  // One metadata check per second across all rows and requests, only while
  // serving tracks. Also observe changes made by another STRATA process.
  const now=Date.now();
  if (now>=checkedAt+1000 || now<checkedAt) {
    checkedAt=now;
    try {
      const stat=statSync(file,{throwIfNoEntry:false,bigint:true});
      const current=stat ? stat.ino+':'+stat.mtimeNs+':'+stat.size : 'missing';
      if (current!==version) { values=stat ? read() : {}; version=current; }
    } catch { /* A transient read failure keeps the last good settings. */ }
  }
  const value=values?.[id];
  return tagEncodings.includes(value) ? value : 'auto';
}

export async function setTagEncoding(id,value) {
  if (!/^[a-f0-9]{64}$/.test(id) || !tagEncodings.includes(value)) throw Error('Invalid tag encoding');
  await mkdir(directory,{recursive:true});
  const release=await lockfile.lock(file,{realpath:false,retries:{retries:12,minTimeout:15,maxTimeout:250}});
  const tmp=join(directory,'tag-encodings-'+randomUUID()+'.tmp');
  try {
    const latest=read();
    if (value==='auto') delete latest[id]; else latest[id]=value;
    await writeFile(tmp,JSON.stringify(latest),{flag:'wx'});
    await rename(tmp,file);
    values=latest;version=undefined;checkedAt=0;
  } finally {
    await unlink(tmp).catch(()=>{});
    await release();
  }
}
