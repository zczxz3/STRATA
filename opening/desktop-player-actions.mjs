import {createHash} from 'node:crypto';
import {readPlayingList,playFromPlayingList} from './foobar-library.mjs';

export function playbackOrders(option) {
  const names=option?.enumNames || [];
  const shuffle=names.indexOf('Shuffle (tracks)');
  return {normal:names.indexOf('Default'),repeatPlaylist:names.indexOf('Repeat (playlist)'),
    repeatTrack:names.indexOf('Repeat (track)'),shuffle:shuffle>=0 ? shuffle : names.indexOf('Random')};
}

export function fadeFrame(state) {
  return {type:'fade',available:true,enabled:state.enabled,milliseconds:Math.round(state.seconds*1000)};
}

const staleList='当前播放列表已变化，请重新打开列表后选择曲目。';
const playErrors=new Map([
  [409,staleList],[422,'暂时没有可播放的音源。'],[428,'音源需要验证身份，请先在播放器登录。'],
  [502,'音源暂时没有响应，请重试。'],[504,'foobar2000 未能及时开始播放，请重试。'],
]);

function listLabel(value) {
  if (typeof value!=='string') return '';
  if (value.length<=192) return value;
  return value.slice(0,191).replace(/[\ud800-\udbff]$/u,'')+'…';
}

export function createDesktopPlayerActions({player,command,trackId,fadeSettings,runtime}) {
  let locations=new Map(),lastList=null,pageRequest=0;
  async function listPage(offset) {
    if (offset===undefined || offset===-1) offset=null;
    if (offset!==null && (!Number.isInteger(offset) || offset<0 || offset>999999999)) throw Error('列表页码无效。');
    const request=++pageRequest;
    const page=await readPlayingList(offset,lastList,20);
    if (request!==pageRequest) return;
    const nextLocations=new Map();
    const tracks=page.tracks.map(({id,list,index,title,artist})=>{
      const token=id ? createHash('sha256').update(JSON.stringify([list,index,id])).digest('base64url') : '';
      if (token) nextLocations.set(token,{id,list,index});
      return {token,title:listLabel(title),artist:listLabel(artist)};
    });
    locations=nextLocations;
    lastList=page.list;
    return {type:'list',offset:page.offset,total:page.total,current:page.current,title:listLabel(page.title),tracks};
  }
  async function fade(enabled) {
    try { return fadeFrame(await fadeSettings(enabled)); }
    catch (error) {
      if (error.status===424) throw Error('请在方便时重启 foobar2000 以加载过渡组件，再重试。',{cause:error});
      if (error.status===502) throw Error('暂时无法安装过渡组件，请检查网络后重试。',{cause:error});
      throw Error('无法确认过渡设置，请检查 foobar2000 是否已连接。',{cause:error});
    }
  }
  return {
    readFade:()=>fade(),
    async execute(action,value,expectedTrackId) {
      if (action==='crossfade') {
        if (typeof value!=='boolean') throw Error('过渡开关需要指定开启或关闭。');
        return fade(value);
      }
      if (action==='list') {
        try { return await listPage(value); }
        catch (error) { throw Error('无法读取当前播放列表，请重新打开。',{cause:error}); }
      }
      if (action==='select') {
        const location=locations.get(value);
        if (!location) throw Error(staleList);
        let status;
        try { status=await playFromPlayingList(location,runtime); }
        catch (error) { throw Error('未能播放所选曲目，请重新打开列表并重试。',{cause:error}); }
        if (status!==204) throw Error(playErrors.get(status) || '未能播放所选曲目。');
        return;
      }
      if (!['previous','next','play','pause','order','seek','volume','mute'].includes(action)) throw Error('未知的播放操作。');
      if (action==='volume' && (!Number.isInteger(value) || value<0 || value>100)) throw Error('音量须为 0 到 100 的整数。');
      if (action==='mute' && typeof value!=='boolean') throw Error('静音开关需要指定开启或关闭。');
      let native;
      try { native=await player(); }
      catch (error) { throw Error('无法连接 foobar2000，请先打开播放器。',{cause:error}); }
      if (action==='order') {
        const orders=playbackOrders(native.options?.find(option=>option.id==='playbackOrder'));
        if (typeof value!=='string' || !Object.hasOwn(orders,value) || orders[value]<0) throw Error('当前播放器不支持此播放顺序。');
        value=orders[value];
      } else if (action==='seek') {
        if (!expectedTrackId || expectedTrackId!==trackId(native)) throw Error('曲目已切换，请重新拖动进度。');
        if (!Number.isFinite(value) || value<0) throw Error('播放位置无效。');
        if (native.playbackState==='stopped' || !Number.isFinite(native.activeItem.duration) || native.activeItem.duration<=0)
          throw Error('当前曲目无法调整播放进度。');
      }
      try { if (await command(native,action,value)) return; }
      catch (error) { throw Error('foobar2000 未能执行播放操作，请重试。',{cause:error}); }
      throw Error('播放器未接受此操作，请刷新后重试。');
    },
  };
}
