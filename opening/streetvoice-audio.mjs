// StreetVoice publishes MPEG audio in 188-byte transport packets. foobar2000's HTTP input
// needs a continuous elementary audio stream to determine the duration and seek correctly.
export function elementaryAudio(packets,state){
  const audio=Buffer.allocUnsafe(packets.length);
  let written=0;
  for(let at=0;at<packets.length;at+=188){
    if(at+188>packets.length || packets[at]!==0x47)throw Error('Invalid transport packet');
    const pid=((packets[at+1]&31)<<8)|packets[at+2];
    const flags=packets[at+3];
    if(!(flags&16))continue;
    let pos=at+4;
    if(flags&32)pos+=1+packets[pos];
    const end=at+188;
    if(pos>=end)continue;
    if(packets[at+1]&64){
      if(pos+9>end || packets.readUIntBE(pos,3)!==1 || (packets[pos+3]&0xe0)!==0xc0){
        if(pid===state.pid)state.pid=undefined;
        continue;
      }
      if(state.pid!==undefined && state.pid!==pid)throw Error('Multiple audio streams');
      const length=packets.readUInt16BE(pos+4),header=packets[pos+8];
      state.remaining=length ? length-3-header : Infinity;
      state.pid=pid;
      pos+=9+header;
    }
    if(pid!==state.pid || pos>=end || state.remaining<=0)continue;
    const n=Math.min(end-pos,state.remaining);
    packets.copy(audio,written,pos,pos+n);
    written+=n;state.remaining-=n;
  }
  return audio.subarray(0,written);
}
