import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile, link, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const root = join(process.env.STRATA_DATA_DIR || join(process.env.LOCALAPPDATA || homedir(), 'STRATA'), 'received');
const hash = value => createHash('sha256').update(value).digest('hex');

async function putImmutable(dir, key, bytes) {
  await mkdir(dir, { recursive: true });
  const temp = join(dir, randomUUID()+'.tmp'), final = join(dir, key+'.json');
  try {
    await writeFile(temp, bytes, {flag:'wx'});
    try { await link(temp, final); return final; }
    catch (err) { if (err.code !== 'EEXIST') throw err; return null; }
  } finally { await unlink(temp).catch(()=>{}); }
}

// One snapshot can be collected into several playlists, including partial selections.
export function bindReceivedArchive(archive, tracks) {
  const data = JSON.stringify(archive), id = hash(data);
  const songs = [...new Set(tracks.map(t => t.provider+':'+t.id))].sort();
  return async (zone,zoneTitle) => {
    await putImmutable(join(root,'archives'), id, data);
    const record = JSON.stringify({id, zone, zoneTitle, songs, author:archive.author, title:archive.title});
    const added = await putImmutable(join(root,'origins'), hash(record), record);
    return async () => { if (added) await unlink(added); };
  };
}

export async function archiveOrigins(zone, song, resolveZone) {
  const dir = join(root,'origins'), found = new Map();
  let entries;
  try { entries = await readdir(dir); } catch (err) { if (err.code==='ENOENT') return []; throw err; }
  const files=entries.filter(name=>name.endsWith('.json'));
  if (!files.length) return [];
  const current=zone?await resolveZone(zone):null;
  if (zone && !current) return [];
  for (const file of files) {
    let item;
    try { item = JSON.parse(await readFile(join(dir,file),'utf8')); }
    catch (err) { if (err.code==='ENOENT') continue; throw err; }
    if (current) {
      // BeefWeb IDs can be reassigned across launches. Verify current membership
      // before offering a sender, even when a numeric playlist ID matches.
      const sameName=item.zoneTitle===current.title;
      const renamed=item.zone===zone && !current.otherTitles.has(item.zoneTitle);
      if ((!sameName && !renamed) || !item.songs.some(key=>current.songs.has(key))) continue;
    }
    if (song && !item.songs.includes(song)) continue;
    found.set(item.id,{id:item.id, author:item.author, title:item.title});
  }
  return [...found.values()];
}

export async function loadReceivedArchive(id) {
  if (!/^[a-f0-9]{64}$/.test(id)) return null;
  try { return JSON.parse(await readFile(join(root,'archives',id+'.json'),'utf8')); }
  catch (err) { if (err.code==='ENOENT') return null; throw err; }
}
