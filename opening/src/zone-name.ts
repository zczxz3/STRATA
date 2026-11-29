export const namePrefix='strata.zone-name.';
export function savedName(id:string) {
  try { return localStorage.getItem(namePrefix+id) || ''; } catch { return ''; }
}
export function zoneName(zone:{id:string;title?:string}) {
  const title=zone.id==='unfiled'?'未归入歌单':zone.title;
  return savedName(zone.id) || (title && title!=='Default Playlist'?title:'未命名分区');
}
