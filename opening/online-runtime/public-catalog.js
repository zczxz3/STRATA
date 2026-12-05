const {catalogPage,catalogSites} = require('../catalog-sites.mjs')
const {parseHTML} = require('linkedom')
const JSON5 = require('json5')

function publicSong(title, url, artist='', metadata={}) { return {title, url, artist, ...metadata} }
function plain(input) {
    return parseHTML('<html><body>'+String(input || '')+'</body></html>').document.body.textContent.trim()
}
function endpoint(base, params) { return base+'?'+new URLSearchParams(params) }

const catalogs = {
    kuwo: {
        url: q => endpoint('https://search.kuwo.cn/r.s',{all:q,ft:'music',itemset:'web_2013',pn:'0',rn:'16',rformat:'json',encoding:'utf8',client:'kt'}),
        parse: t => JSON5.parse(t).abslist.map(row => publicSong(
            plain(row.SONGNAME || row.NAME).replace(/\\+u0026/gi,'&'),
            'https://www.kuwo.cn/play_detail/'+row.MUSICRID.replace(/^MUSIC_/,''),
            plain(row.ARTIST).replace(/\\+u0026/gi,' / '),
            {album:plain(row.ALBUM).replace(/\\+u0026/gi,'&'),ms:Number(row.DURATION)*1000})),
    },
    migu: {
        url: q => endpoint('https://c.musicapp.migu.cn/v1.0/content/search_all.do',{text:q,pageNo:'1',pageSize:'16',isCopyright:'1',sort:'1',searchSwitch:"{'song':1,'album':0,'singer':0}"}),
        parse: t => JSON.parse(t).songResultData.result.map(r=>publicSong(r.name,'https://music.migu.cn/v3/music/song/'+encodeURIComponent(r.copyrightId),(r.singers||[]).map(s=>s.name).join(' / '),{album:r.albums?.[0]?.name})),
    },
    jio: {
        url:q=>endpoint('https://www.jiosaavn.com/api.php',{__call:'search.getResults',_format:'json',api_version:'4',ctx:'web6dot0',q,n:'16',p:'1'}),
        parse:t=>JSON.parse(t).results.map(r=>publicSong(plain(r.title),r.perma_url,plain(r.more_info?.artistMap?.primary_artists?.map(a=>a.name).join(' / ') || r.subtitle))),
    },
    audius: {
        url:q=>endpoint('https://api.audius.co/v1/tracks/search',{query:q,limit:'16',app_name:'STRATA'}),
        parse:t=>JSON.parse(t).data.map(r=>publicSong(r.title,r.permalink,r.user?.name,{audioId:r.is_streamable && !r.is_stream_gated ? String(r.id) : undefined,ms:r.duration*1000})),
    },
    bili: {
        url:q=>'https://search.bilibili.com/all?keyword='+encodeURIComponent(q+' 音乐'),html:true, marker:'.bili-video-card, .search-nodata, .search-page',
        parse:doc=>Array.from(doc.querySelectorAll('.bili-video-card h3'),h=>publicSong(h.textContent,h.closest('a')?.getAttribute('href'),h.closest('.bili-video-card')?.querySelector('.bili-video-card__info--author')?.textContent)),
    },
    commons: {
        url:q=>'https://api.wikimedia.org/core/v1/commons/search/page?q='+encodeURIComponent('filetype:audio '+q)+'&limit=10',
        parse:t=>JSON.parse(t).pages.filter(r=>r.key.startsWith('File:')).map(r=>publicSong(r.title.replace(/^File:/,''),'https://commons.wikimedia.org/wiki/'+encodeURIComponent(r.key),'',{audioId:String(r.id)})),
    },
    ccmixter: {
        url:q=>endpoint('https://ccmixter.org/api/query',{f:'json',t:'search_uploads',search_type:'any',search:q,limit:'6'}),
        parse:t=>JSON.parse(t).map(r=>publicSong(r.upload_name,r.file_page_url,r.user_real_name || r.user_name,{audioId:String(r.upload_id)})),
    },
    fivesing: {
        url:q=>endpoint('https://search.5sing.kugou.com/home/json',{keyword:q,page:'1',sort:'1',filter:'0',type:'0'}),
        parse:t=>JSON.parse(t).list.filter(r=>/^(yc|fc|bz)$/.test(r.typeEname)&&/^\d+$/.test(r.songId)).map(r=>publicSong(plain(r.songName),'https://5sing.kugou.com/'+r.typeEname+'/'+r.songId+'.html',plain(r.singer))),
    },
    streetvoice: {
        html:true, marker:'link[rel="canonical"][href*="streetvoice.com/search"]',
        parse:doc=>Array.from(doc.querySelectorAll('a[href*="/songs/"]')).filter(a=>/^\/[^/]+\/songs\/\d+\/$/.test(a.getAttribute('href'))).map(a=>publicSong(a.textContent.trim(),a.getAttribute('href'),a.getAttribute('href').split('/')[1])),
    },
    oga: {
        html:true, marker:'form[action*="/art-search"], .view-art, .art-preview-title, .view-empty',
        parse:doc=>Array.from(doc.querySelectorAll('.art-preview-title a[href]'),a=>publicSong(a.textContent.trim(),a.getAttribute('href'))),
    },
    qianqian: {
        html:true, marker:'.song-box, .search-content, .search-container, .search-wrap',
        parse:doc=>Array.from(doc.querySelectorAll('.song-box a[href^="/song/"]'),a=>publicSong(a.textContent.trim(),a.getAttribute('href'),a.closest('li, tr, .songlist-item')?.querySelector('[href^="/artist/"]')?.textContent)),
    },
    fma: {
        html:true, marker:'[data-track-info], form[action*="/search"], link[rel="canonical"][href*="/search"]',
        parse:doc=>Array.from(doc.querySelectorAll('[data-track-info]'),el=>{const r=JSON.parse(el.getAttribute('data-track-info'));return publicSong(r.title,r.url,r.artistName)}),
    },
}
const baseHosts={bili:'www.bilibili.com',ccmixter:'ccmixter.org'}
async function searchCatalog(id, query, signal) {
    if(!Object.hasOwn(catalogSites,id))throw Error('Unknown catalog')
    const site=catalogs[id], page=catalogPage(id,query)
    if(!site)return {mode:'website',page,rows:[]}
    const upstream=await fetch(site.url?site.url(query):page,{signal,headers:{'User-Agent':'STRATA/1.0 (public music catalog search)',Accept:site.html?'text/html':'application/json, text/plain, */*'}})
    if(!upstream.ok){await upstream.body?.cancel();throw Error('Catalog unavailable')}
    const chunks=[]
    let size=0
    for await(const chunk of upstream.body){
        size+=chunk.length
        if(size>2*1024*1024)throw Error('Catalog response too large')
        chunks.push(chunk)
    }
    const text=Buffer.concat(chunks).toString('utf8')
    const data=site.html?parseHTML(text).document:text
    if(site.html && !data.querySelector(site.marker))throw Error('Unrecognized catalog page')
    const host=baseHosts[id] || new URL(page).hostname
    const rows=[], seen=new Set()
    for(const song of site.parse(data)){
        if(!song.title || !song.url)continue
        let url
        try{url=new URL(song.url,'https://'+host)}catch{continue}
        if(url.protocol==='http:')url.protocol='https:'
        if(url.origin!=='https://'+host || url.username || url.password || seen.has(url.href))continue
        seen.add(url.href)
        const audioId=id==='streetvoice'?url.pathname.match(/\/songs\/(\d+)\/$/)?.[1]:song.audioId
        rows.push({title:String(song.title).slice(0,300),artist:String(song.artist||'').slice(0,300),url:url.href,
            album:song.album?String(song.album).slice(0,300):undefined,ms:Number(song.ms)||undefined,audioId})
        if(rows.length===16)break
    }
    return {mode:'results',rows,page}
}
module.exports={searchCatalog}
