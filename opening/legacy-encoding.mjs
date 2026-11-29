// The first-level Han rows in GB2312, Big5 and JIS X 0208 are useful
// evidence across scripts, without a song-specific dictionary.
let commonHan;
function firstLevelHan() {
  if (commonHan) return commonHan;
  commonHan=new Set();
  const ranges=[
    ['gb18030',0xb0a1,0xd7f9,[[0xa1,0xfe]]],
    ['big5',0xa440,0xc67e,[[0x40,0x7e],[0xa1,0xfe]]],
    ['shift_jis',0x889f,0x9872,[[0x40,0x7e],[0x80,0xfc]]],
  ];
  for (const [encoding,first,last,trails] of ranges) {
    const bytes=[];
    for (let lead=first>>8; lead<=last>>8; lead++) {
      for (const [start,end] of trails) {
        for (let trail=start; trail<=end; trail++) {
          const pair=(lead<<8)+trail;
          if (pair>=first && pair<=last) bytes.push(lead,trail);
        }
      }
    }
    for (const char of new TextDecoder(encoding).decode(Uint8Array.from(bytes))) {
      if (/\p{Script=Han}/u.test(char)) commonHan.add(char);
    }
  }
  return commonHan;
}

function cjkScore(text) {
  const han=firstLevelHan();
  let common=0,particles=0,total=0;
  for (const char of text.slice(0,8192)) {
    if (/[\x00-\x7f\s\u3000-\u303f\uff01-\uff60]/u.test(char)) continue;
    total++;
    // Function words distinguish otherwise equally common Han readings of
    // short mixed-script phrases. Keep this as weak, per-character evidence.
    if ('的了在我你他她它们們和はのをにが'.includes(char)) particles++;
    if (han.has(char) || /[\u3041-\u3096\u30a1-\u30fa]/u.test(char)) common++;
  }
  return total ? (common+.12*particles)/total : 0;
}

// Separated accents or typographic punctuation in Latin prose are strong
// evidence. A cluster such as Äã at the end of an English word can instead
// be a single GBK/Big5 character, so compare its CJK readings.
function looksWestern(text) {
  const sample=text.slice(0,8192).replace(/\[[^\]\r\n]*\]/g,'');
  const marks=sample.match(/[^\x00-\x7f]/gu) || [];
  return marks.length>0 && /[a-z]{2}/iu.test(sample) &&
    !/[^\x00-\x7f]{2}/u.test(sample) &&
    !/[^\x00-\x7f\p{Script=Latin}\p{P}\p{Sc}\s°¼½¾]/u.test(sample) &&
    (sample.match(/[a-z]/gi)?.length || 0)>=2*marks.length;
}

export const legacyEncodings=['gb18030','big5','shift_jis'];
export function decodeLegacy(tryEncoding) {
  const western=tryEncoding('windows-1252');
  if (western && looksWestern(western.text)) return western;
  const candidates=legacyEncodings.map(tryEncoding).filter(Boolean);
  if (!candidates.length) return western;
  const assigned=candidates.filter(candidate=>!/[\ue000-\uf8ff]/u.test(candidate.text));
  const ranked=(assigned.length ? assigned : candidates)
    .map(candidate=>({...candidate,score:cjkScore(candidate.text)})).sort((a,b)=>b.score-a.score);
  const best=ranked[0],alternative=ranked.find(candidate=>candidate.text!==best.text);
  if (best.score>=0.5 && (!alternative || best.score-alternative.score>=0.05)) return best;
  // One syntactically valid East Asian decoding can still be a lone
  // halfwidth kana amongst otherwise Western text.
  if (!western && !alternative) return best;
  return {text:best.text,encoding:'ambiguous'};
}
