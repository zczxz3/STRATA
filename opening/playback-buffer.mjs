const MiB=1024*1024;

function extent(response) {
  const length=Number(response.headers.get('content-length'));
  if (!Number.isSafeInteger(length) || length<=0) return;
  if (response.status===200) return {start:0,length,total:length};
  if (response.status!==206) return;
  const range=/^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') || '');
  if (!range) return;
  const [start,end,total]=range.slice(1).map(Number);
  if ([start,end,total].every(Number.isSafeInteger) && end-start+1===length && end<total)
    return {start,length,total};
}

// Only complete encodings received by the native player may be used for analysis.
// Ranges may arrive out of order as foobar reads tags, seeks and opens the decoder.
export function createPlaybackBuffer({maxTrack=32*MiB,maxBytes=48*MiB,maxTracks=3}={}) {
  const tracks=new Map();
  let bytes=0;
  function forget(key) {
    const entry=tracks.get(key);
    if (!entry) return;
    bytes-=entry.data.length;
    entry.data=null; // A superseded transfer may still be writing to its own client.
    tracks.delete(key);
  }
  function capture(key,response) {
    const range=extent(response), type=response.headers.get('content-type');
    const representation=response.headers.get('x-strata-audio-representation');
    let entry=tracks.get(key);
    if (entry && (entry.representation!==representation || entry.data.length!==range?.total || entry.type!==type)) {
      forget(key); entry=undefined;
    }
    if (!response.body || !range || !representation || !['audio/mpeg','audio/flac'].includes(type) ||
        range.total>maxTrack || range.total>maxBytes) return;
    if (!entry) {
      while (tracks.size>=maxTracks || bytes+range.total>maxBytes) forget(tracks.keys().next().value);
      entry={data:Buffer.allocUnsafeSlow(range.total),spans:[],type,representation,complete:false};
      bytes+=range.total;
    } else tracks.delete(key);
    tracks.set(key,entry);
    if (entry.complete) return;
    let offset=range.start;
    return chunk=>{
      if (!entry.data || entry.complete) return;
      const end=offset+chunk.length;
      if (!chunk.length) return;
      if (end>range.start+range.length) {forget(key);return;}
      chunk.copy(entry.data,offset);
      const spans=entry.spans;
      let first=0;
      while (first<spans.length && spans[first][1]<offset) first++;
      let left=offset,right=end,last=first;
      while (last<spans.length && spans[last][0]<=right) {
        left=Math.min(left,spans[last][0]);right=Math.max(right,spans[last][1]);last++;
      }
      spans.splice(first,last-first,[left,right]);
      offset=end;
      entry.complete=left===0 && right===entry.data.length;
      // Random seeking should never turn this optional bridge into an unbounded range index.
      if (spans.length>64) forget(key);
    };
  }
  function read(key) {
    const entry=tracks.get(key);
    if (!entry?.complete) return;
    let data=entry.data;
    if (entry.type==='audio/mpeg' && data.length>=10 && data.toString('ascii',0,3)==='ID3') {
      // The helper prepends this ID3v2.4 title/cover to MP3 for foobar.
      const n=data.subarray(6,10).reduce((size,b)=>size*128+b,0);
      if (n+10<data.length) data=data.subarray(n+10);
    }
    return {bytes:data,type:entry.type};
  }
  // A second decoder read can reuse even a small, fully covered tag or tail range.
  // Validate the current grant with the helper before exposing any cached bytes.
  function nativeRead(key,rangeHeader) {
    const entry=tracks.get(key);
    if (!entry) return;
    const total=entry.data.length;
    let start=0, end=total-1;
    if (rangeHeader) {
      const range=/^bytes=(\d*)-(\d*)$/i.exec(rangeHeader);
      if (!range || !(range[1] || range[2])) return;
      if (range[1]) {
        start=Number(range[1]);
        if (range[2]) end=Math.min(end,Number(range[2]));
      } else start=Math.max(0,total-Number(range[2]));
      if (!Number.isSafeInteger(start) || start>end) return;
    }
    if (!entry.spans.some(([left,right])=>left<=start && right>end)) return;
    return head=>{
      if (!entry.data) return;
      if (head.ok && head.headers.get('x-strata-audio-representation')!==entry.representation) {
        forget(key);
        return;
      }
      if (head.headers.get('content-type')!==entry.type || Number(head.headers.get('content-length'))!==end-start+1 ||
          (rangeHeader ? head.status!==206 || head.headers.get('content-range')!==`bytes ${start}-${end}/${total}` : head.status!==200)) return;
      const body=entry.data.subarray(start,end+1);
      let offset=0;
      return new Response(new ReadableStream({
        pull(controller) {
          const next=body.subarray(offset,offset+65536);
          controller.enqueue(next);offset+=next.length;
          if (offset===body.length) controller.close();
        },
      }),{status:head.status,headers:head.headers});
    };
  }
  return {capture,read,nativeRead,forget,clear(){for(const key of tracks.keys())forget(key);}};
}
