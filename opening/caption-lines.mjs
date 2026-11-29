function decodeText(text) {
  return text.replace(/&(amp|quot|apos|lt|gt|nbsp|#\d{1,7}|#x[\da-f]{1,6});/gi,(entity,key)=>{
    if (key[0]!=='#') return ({amp:'&',quot:'"',apos:"'",lt:'<',gt:'>',nbsp:' '})[key.toLowerCase()];
    const n=key[1].toLowerCase()==='x'?parseInt(key.slice(2),16):Number(key.slice(1));
    return n>0 && n<=0x10ffff?String.fromCodePoint(n):entity;
  });
}
const wordStamp=/<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
function clean(text) { return decodeText(text.replace(wordStamp,'')).trim(); }
function stamped(raw) {
  const offset=Number(raw.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/im)?.[1] || 0);
  const groups=new Map();
  for (const line of raw.split(/\r\n?|\n/)) {
    let rest=line.trimStart();
    const times=[];
    for (let m; (m=/^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]\s*/.exec(rest));) {
      times.push(Math.max(0,(Number(m[1])*60+Number(m[2]))*1000+Number((m[3]||'').padEnd(3,'0'))-offset));
      rest=rest.slice(m[0].length);
    }
    if (!times.length) continue;
    const text=clean(rest);
    for (const time of times) {
      const line=groups.get(time);
      if (!line?.text) {
        groups.set(time,{at:time/1000,text,translation:''});
      } else if (text && text!==line.text && !line.translation.split(' / ').includes(text)) {
        line.translation=[line.translation,text].filter(Boolean).join(' / ');
      }
    }
  }
  return [...groups].sort((a,b)=>a[0]-b[0]).map(([,line])=>line);
}
export function captionLines(doc) {
  if (doc.kind==='plain') return doc.text.split(/\r\n?|\n/).filter(row=>!/^\s*\[[a-z][\w ]*:.*\]\s*$/i.test(row)).map(clean).filter(Boolean).map(text=>({at:null,text,translation:''}));
  if (doc.kind!=='synced') return [];
  const lines=stamped(doc.text);
  if (doc.translation) {
    const translated=stamped(doc.translation).filter(line=>line.text);
    let i=0;
    for (const line of lines) {
      if (!line.text) continue;
      while(i<translated.length && translated[i].at<line.at-.25) i++;
      if (i+1<translated.length && Math.abs(translated[i+1].at-line.at)<Math.abs(translated[i].at-line.at)) i++;
      const tr=translated[i];
      if (tr && Math.abs(tr.at-line.at)<=.25) {
        if (!line.translation && tr.text!==line.text) line.translation=tr.text;
        i++;
      }
    }
  }
  return lines;
}

export function firstCaptionAfter(lines,time) {
  let lo=0,hi=lines.length;
  while(lo<hi) {
    const mid=(lo+hi)>>>1;
    if (lines[mid].at<=time) lo=mid+1;
    else hi=mid;
  }
  return lo;
}
