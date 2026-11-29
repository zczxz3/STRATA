import { validId } from './music-providers.mjs';

export const shareLimit = 2 * 1024 * 1024;
export const profileLabels = {code:'档案编号',sex:'性别',age:'年龄',nationality:'国籍',occupation:'职业'};

function string(value, max, required = false) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw Error('无效的档案字段');
  return value.trim();
}
export function shareTrack(value) {
  if (!value || !validId(value.provider,value.id)) throw Error('无法识别曲目的平台标识');
  const {provider,id} = value;
  const track = {provider,id,title:string(value.title,512,true),artist:string(value.artist,1024),album:string(value.album,512),ms:value.ms};
  if (!Number.isSafeInteger(track.ms) || track.ms<0) throw Error('无效的曲目时长');
  if (provider==='kg') for (const key of ['albumId','audioId']) {
    if (value[key] != null && value[key]!=='') {
      if (!/^\d{1,24}$/.test(String(value[key]))) throw Error('无效的酷狗曲目标识');
      track[key]=String(value[key]);
    }
  }
  return track;
}
export function shareGroup(value) {
  if (!Array.isArray(value?.tracks) || !value.tracks.length || value.tracks.length>5000) throw Error('分区曲目数量无效');
  return {name:string(value.name,128,true),tracks:value.tracks.map(shareTrack)};
}
export function readShare(value) {
  if (value?.format!=='strata.music' || value.version!==1) throw Error('请选择支持的 STRATA 音乐档案');
  if (!Array.isArray(value.groups) || !value.groups.length || value.groups.length>256) throw Error('档案中的分区数量无效');
  const fields={};
  for (const key of Object.keys(profileLabels)) if(value.fields?.[key]) fields[key]=string(value.fields[key],80);
  const groups=value.groups.map(shareGroup);
  if (groups.reduce((n,g)=>n+g.tracks.length,0)>5000) throw Error('每份档案最多可包含 5000 首歌曲');
  return {format:'strata.music',version:1,title:string(value.title,100,true),author:string(value.author,80),note:string(value.note,800),fields,groups};
}
