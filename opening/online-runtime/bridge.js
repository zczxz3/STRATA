// Adapted from RhinE's MIT-licensed online bridge (see LICENSE). STRATA starts it
// with a private key in the environment and receives its loopback port over IPC.
// QR images stay in memory. The account session is encrypted with Windows DPAPI.
const http = require('http')
const path = require('path')
const fs = require('fs')
const { createHash, randomUUID } = require('node:crypto')
const { pipeline, Transform } = require('node:stream')
const { validRange, relayWithMirror } = require('./cdn-body.js')
const {musicProviders,validId} = require('../music-providers.mjs')
const {commentPageSize, readCommentQuery, nextCommentOffset, commentPage} = require('../online-comments.mjs')
const { execFileSync } = require('child_process')

const arg = name => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : null }
const DATA = arg('data'), KEY = process.env.STRATA_CHILD_KEY, PORT = +(arg('port') || 38517)
if (!DATA || !KEY) { console.error('Missing online bridge configuration'); process.exit(2) }
fs.mkdirSync(path.join(DATA, 'tmp'), { recursive: true })
// the library keeps its own state (anonymous token, keys) in the temp folder: ours
process.env.TMP = process.env.TEMP = path.join(DATA, 'tmp')

// One device to NetEase, always the same (its id kept), with the cookies it was given kept and sent back (a jar): a
// login code is bound to the device that asked for it, so a code asked for by one and checked by another (no cookies,
// a new id each time) never sees the scan.
const DEVICE = path.join(DATA, 'netease.device')
let device = null
const keepCookies = list => {
    let changed = false
    for (const c of list || []) {
        const [kv] = String(c).split(';'), i = kv.indexOf('=')
        if (i <= 0) continue
        const k = kv.slice(0, i).trim(), v = kv.slice(i + 1).trim()
        // (the account's own cookies go to the session, not the device's jar)
        if (k === 'MUSIC_U' || k === '__csrf' || device.jar[k] === v) continue
        device.jar[k] = v; changed = true
    }
    if (changed) fs.writeFileSync(DEVICE, JSON.stringify(device))
}

// ---- the session, encrypted for this Windows user ----
const SESSION = path.join(DATA, 'netease.session')
function dpapi(op, text) {
    const ps = op === 'protect'
        ? '$s = [Console]::In.ReadToEnd(); ConvertTo-SecureString $s -AsPlainText -Force | ConvertFrom-SecureString'
        : '$s = ConvertTo-SecureString ([Console]::In.ReadToEnd().Trim()); [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s))'
    // (without PSModulePath: started from foobar2000 it can name PowerShell 7's modules, which Windows PowerShell's
    // ConvertTo-SecureString then fails on)
    const env = { ...process.env }; delete env.PSModulePath
    const encoding = '[Console]::InputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); '
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', encoding + ps], { input: text, encoding: 'utf8', windowsHide: true, env }).trim()
}
let ne = { cookie: '', user: null }
if (fs.existsSync(SESSION)) try { ne = JSON.parse(dpapi('unprotect', fs.readFileSync(SESSION, 'utf8'))) } catch (e) { console.log('session not read:', String(e).slice(0, 200)) }
const saveSession = () => {
    if (ne.cookie) fs.writeFileSync(SESSION, dpapi('protect', JSON.stringify(ne)))
    else if (fs.existsSync(SESSION)) fs.unlinkSync(SESSION)
}

// ---- what the theme gets: only what it draws, in one shape for every service ----
const pic = (u, px = 300) => u ? `${u}?param=${px}y${px}` : ''
function albumArtists(album) {
    const artists = album.artists?.length ? album.artists : [album.artist]
    return artists.map(artist => artist?.name).filter(name => typeof name === 'string' && name.length)
}
// (every song handed out is kept by id: its stream's tag says what it is)
const known = new Map()   // id (QQ Music's: qq:<mid>) -> { title, artists, album, pic (the cover for the tag) }
const song = s => {
    const al = s.al || s.album || {}
    const o = {
        id: String(s.id), title: s.name, artists: (s.ar || s.artists || []).map(a => a.name),
        album: al.name || '', cover: pic(al.picUrl), ms: s.dt || s.duration || 0,
        // fee 1 / 4: the account must have bought it or be VIP; st < 0 or no privilege: not in this region
        vip: s.fee === 1 || s.fee === 4,
    }
    known.set(o.id, { title: o.title, artists: o.artists, album: o.album, pic: al.picUrl ? `${al.picUrl}?param=600y600` : '' })
    if (known.size > 20000) known.delete(known.keys().next().value)
    return o
}
const playlist = p => ({ id: String(p.id), title: p.name, cover: pic(p.coverImgUrl || p.picUrl), count: p.trackCount || 0,
                         owner: (p.creator || {}).nickname || '', own: !!(ne.user && p.creator && p.creator.userId === ne.user.uid),
                         liked: p.specialType === 5 })   // (the account's liked songs)
const playable = (s, priv) => {
    const p = priv || s.privilege || {}
    return p.st == null ? true : p.st >= 0 && p.pl > 0   // pl: the highest bitrate this account may play now
}

// What the library needs before its first request, kept in our temp folder: an anonymous token (asked for only without an
// account), the xeapi public key (the stream addresses are asked for with it; renewed when it says) and the neapi key.
// The library's own generateConfig does these but under a new device id each time; ours keeps the one device.
const TMP = process.env.TMP
let ready = null
const prepare = () => ready || (ready = (async () => {
    // Loading the NetEase SDK scans every API module. Other sources can start independently.
    const api = require('@neteasecloudmusicapienhanced/api')
    const { cookieToJson, generateDeviceId } = require('@neteasecloudmusicapienhanced/api/util')
    try { device = JSON.parse(fs.readFileSync(DEVICE, 'utf8')) } catch (e) { /* first run */ }
    if (!device || !device.id) { device = { id: generateDeviceId(), jar: {} }; fs.writeFileSync(DEVICE, JSON.stringify(device)) }
    global.deviceId = device.id
    const anon = path.join(TMP, 'anonymous_token')
    if (!ne.cookie && !(fs.existsSync(anon) && fs.readFileSync(anon, 'utf8'))) try {
        const r = await api.register_anonimous({})
        const c = cookieToJson((r.body && r.body.cookie) || '')
        if (c.MUSIC_A) fs.writeFileSync(anon, c.MUSIC_A)
    } catch (e) { console.log('anonymous token:', e && e.body ? JSON.stringify(e.body).slice(0, 120) : e) }
    global.deviceId = device.id   // (register_anonimous sets its own)
    try {
        const file = path.join(TMP, 'xeapi_public_key')
        let cur = {}
        try { cur = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) { /* none yet */ }
        const next = Number(cur.nextUpdateTime) || 0, at = next < 1e12 ? next * 1000 : next
        if (!cur.publicKey || !cur.sk || (at && Date.now() >= at)) {
            const { getXeapiPublicKey } = require('@neteasecloudmusicapienhanced/api/util/xeapiKey')
            fs.writeFileSync(file, JSON.stringify(await getXeapiPublicKey(cur, device.id)))
        }
    } catch (e) { console.log('xeapi key:', e) }
    try {
        const { loadNeapiKey } = require('@neteasecloudmusicapienhanced/api/util/neapiKey')
        const cur = loadNeapiKey()
        await require('@neteasecloudmusicapienhanced/api/module/register_neapikey')({ version: cur ? cur.version : 0, behavior: cur ? 'update' : 'open' }, null)
    } catch (e) { console.log('neapi key:', e) }
    return api
})())

const call = async (fn, q = {}) => {
    const api = await prepare()
    const { cookieToJson } = require('@neteasecloudmusicapienhanced/api/util')
    const r = await api[fn]({ ...q, cookie: { ...device.jar, ...cookieToJson(ne.cookie || '') }, timestamp: Date.now() })
    keepCookies(r.cookie)
    return r.body
}

async function neComments(q) {
    const query = readCommentQuery('ne', q)
    if (!query) throw Error('Invalid NetEase comment query')
    const {id, sort, offset} = query, limit = commentPageSize, hot = sort === 'hot'
    const data = hot
        ? await call('comment_hot', {id, type: 0, limit, offset})
        : await call('comment_music', {id, limit, offset})
    const items = hot ? data?.hotComments : data?.comments
    return commentPage(items, item=>({
        id:item.commentId, author:item.user?.nickname, text:item.content, time:item.time, likes:item.likedCount,
    }), nextCommentOffset(offset, hot ? data?.hasMore : data?.more))
}

const lists = new Map()   // playlist id -> { body, until }: the last answer for it

const qq = require('./qq.js')({ DATA, dpapi, known })
const kugou = require('./kugou.js')({ DATA, dpapi })
let standard, kuwo
const standardAccount = () => standard ??= require('./kugou.js')({ DATA, dpapi, standard:true })
const kuwoAccount = () => kuwo ??= require('./kuwo-account.js')({ DATA, dpapi })
const adapters = {
    ne: {status:()=>({login:!!ne.cookie,user:ne.user}), stream, meta:neMeta},
    qq,
    kg: kugou,
}

const routes = {
    '/kgs/account':()=>standardAccount().status(),
    ...Object.fromEntries(['qr','qr/check','logout','playlists','playlist/:id','search'].map(op=>
        ['/kgs/'+op,(...args)=>standardAccount().routes['/kg/'+op](...args)])),
    '/kuwo/account':()=>kuwoAccount().status(),
    '/kuwo/open':q=>kuwoAccount().open(q),
    '/kuwo/logout':()=>kuwoAccount().logout(),
    async '/status'() {
        return {ok:true,...Object.fromEntries(Object.entries(adapters).map(([id,adapter])=>[musicProviders[id].account,adapter.status()]))}
    },

    async '/ne/qr'() {
        const key = (await call('login_qr_key')).data.unikey
        // (the app confirms a login for this kind of link; scanned, the library's login?codekey= link only logged
        // the app's own web page in)
        const url = `https://music.163.com/st/platform/scanlogin?codekey=${key}`
        return { key, image: await require('qrcode').toDataURL(url, { margin: 2, scale: 6 }) }
    },
    async '/ne/qr/check'(q) {
        const r = await call('login_qr_check', { key: q.get('id') })
        const code = r.code
        if (code === 803) {
            if (!r.cookie) return { state: 'error' }
            lists.clear(); streams.clear()
            ne.cookie = r.cookie
            const a = await call('user_account')
            ne.user = a.profile ? { uid: a.profile.userId, name: a.profile.nickname, avatar: pic(a.profile.avatarUrl, 120), vip: (a.account || {}).vipType || 0 } : null
            saveSession()
        }
        return { state: { 800: 'expired', 801: 'wait', 802: 'scanned', 803: 'ok' }[code] || 'error', code, message: r.message || undefined }
    },
    async '/ne/logout'() { if (ne.cookie) try { await call('logout') } catch (e) { /* gone */ } ne = { cookie: '', user: null }; lists.clear(); streams.clear(); saveSession(); return { ok: true } },
    async '/ne/me'() { return ne.user },

    async '/ne/playlists'() {
        if (!ne.user) return []
        return ((await call('user_playlist', { uid: ne.user.uid, limit: 1000 })).playlist || []).map(playlist)
    },
    // A playlist and all its songs (a liked-songs list runs to thousands): its song ids once, then the songs a thousand
    // at a time, four of those at once (the library's playlist_track_all asks for the whole list again for each
    // thousand: 60 s for 8000 songs). Kept 10 minutes (?fresh=1: asked anew).
    async '/ne/playlist/:id'(q, id) {
        const kept = lists.get(id)
        if (kept && Date.now() < kept.until && !q.get('fresh')) return kept.body
        const d = await call('playlist_detail', { id, s: 0 })
        const ids = (((d.playlist || {}).trackIds) || []).map(t => t.id)
        const chunks = []; for (let i = 0; i < ids.length; i += 1000) chunks.push(ids.slice(i, i + 1000))
        const got = new Array(chunks.length)
        let next = 0
        const worker = async () => {
            while (next < chunks.length) {
                const k = next++
                got[k] = await call('song_detail', { ids: chunks[k].join(',') })
            }
        }
        await Promise.all([worker(), worker(), worker(), worker()])
        const byId = new Map(), priv = new Map()
        for (const g of got) {
            for (const s of g.songs || []) byId.set(s.id, s)
            for (const p of g.privileges || []) priv.set(p.id, p)
        }
        const tracks = ids.map(i => byId.get(i)).filter(Boolean).map(s => ({ ...song(s), ok: playable(s, priv.get(s.id)) }))
        const body = { ...playlist(d.playlist || {}), tracks, complete: !!d.playlist && tracks.length === ids.length && tracks.length >= (d.playlist.trackCount || 0) }
        lists.set(id, { body, until: Date.now() + 10 * 60 * 1000 })
        if (lists.size > 40) lists.delete(lists.keys().next().value)
        return body
    },
    async '/ne/likes'() { return ne.user ? ((await call('likelist', { uid: ne.user.uid })).ids || []).map(String) : [] },
    async '/ne/daily'() {
        const needsLogin = () => Object.assign(new Error('NetEase login required'), {status:401})
        if (!ne.cookie) throw needsLogin()
        let d
        try {
            d = await call('recommend_songs')
        } catch (error) {
            if ([301, 401].includes(Number(error.body?.code ?? error.status))) throw needsLogin()
            throw error
        }
        if (Number(d.code) === 301 || Number(d.code) === 401)
            throw needsLogin()
        if (!Array.isArray(d?.data?.dailySongs)) throw new Error('Unexpected NetEase recommendations')
        return d.data.dailySongs.map(s => ({ ...song(s), ok: playable(s) }))
    },
    async '/ne/picks'() { return ((await call('personalized', { limit: 30 })).result || []).map(playlist) },
    async '/ne/search'(q) {
        const type = { song: 1, album: 10, artist: 100, playlist: 1000 }[q.get('type') || 'song'] || 1
        const r = (await call('cloudsearch', { keywords: q.get('q') || '', type, limit: 30, offset: +(q.get('offset') || 0) })).result || {}
        if (type === 1) return (r.songs || []).map(s => ({ ...song(s), ok: playable(s) }))
        if (type === 1000) return (r.playlists || []).map(playlist)
        if (type === 10) return (r.albums || []).map(a => ({ id: String(a.id), title: a.name, artists: albumArtists(a), cover: pic(a.picUrl), count: a.size || 0 }))
        return (r.artists || []).map(a => ({ id: String(a.id), title: a.name, cover: pic(a.picUrl || a.img1v1Url) }))
    },
    '/ne/comments': neComments,
    async '/ne/album/:id'(_q, id) {
        if (!validId('ne', id)) throw Error('Invalid NetEase album ID')
        const data = await call('album', { id })
        const album = data?.album
        if (String(album?.id) !== id || !album.name || !Array.isArray(data.songs))
            throw Error('Invalid NetEase album response')
        const tracks = data.songs.map(track => {
            if (!validId('ne', String(track?.id))) throw Error('Invalid NetEase album track')
            const trackAlbum = track.al || track.album
            const al = { name: trackAlbum?.name || album.name, picUrl: trackAlbum?.picUrl || album.picUrl }
            return { ...song({ ...track, al }), ok: playable(track) }
        })
        return { id, title: album.name, artists: albumArtists(album), tracks }
    },
}


// what the stream would be (for the view: its level, size, a trial's span)
routes['/ne/url/:id'] = async (q, id) => {
    const d = ((await call('song_url_v1', { id, level: q.get('level') || 'lossless' })).data || [])[0] || {}
    return { id: String(d.id), ok: !!d.url, code: d.code, level: d.level, type: d.type, br: d.br, size: d.size, ms: d.time, trial: d.freeTrialInfo || null, fee: d.fee, expires: d.expi }
}

// ---- the stream ----
// The best the reader allowed (setting later) that the account may play here. foobar2000 opens a stream several times
// (its start, its end for the tags, back), so an address is kept while it lasts (expi seconds, less a margin), and
// asked for once.
async function neRelease(id) {
    if (!id || !/^\d+$/.test(String(id))) return {}
    const a = (await call('album', { id })).album
    if (!a) return {}
    const date=a.publishTime>0?new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(a.publishTime):''
    return { text:a.description || a.briefDesc || '', date, label:a.company || '', count:a.size || 0, source:'网易云音乐', url:'https://music.163.com/album?id='+id }
}
routes['/ne/release/:id'] = (_q, id) => neRelease(id)
routes['/ne/record/:id'] = async (_q, id) => neRelease((await call('song_detail',{ids:id})).songs?.[0]?.al?.id)
routes['/qq/record/:id'] = async (_q, id) => {
    const m = await qq.meta(id)
    if (!m.albumMid || !/^[a-z0-9]+$/i.test(m.albumMid)) return {}
    const data = (await qq.ask('/getAlbumInfo', {albummid:m.albumMid})).response?.data
    if (!data) return {}
    return { text:data.desc || '', date:data.aDate || '', label:data.company || '', count:data.total || data.list?.length || 0, source:'QQ 音乐', url:'https://y.qq.com/n/ryqq/albumDetail/'+m.albumMid }
}
routes['/ne/captions/:id'] = async (_q, id) => {
    const data = await call('lyric', { id })
    return { text: data.lrc?.lyric || '', translation: data.tlyric?.lyric || '' }
}
routes['/qq/captions/:id'] = async (_q, id) => {
    const data = (await qq.ask('/getLyric', { songmid:id, trans:'1' })).response || {}
    const trans = data.trans || ''
    return { text:data.lyric || '', translation:trans.startsWith('[') ? trans : Buffer.from(trans, 'base64').toString('utf8') }
}
routes['/ne/lyrics/:id'] = async (_q, id) => (await call('lyric', { id })).lrc?.lyric || ''
routes['/qq/lyrics/:id'] = async (_q, id) => (await qq.ask('/getLyric', { songmid: id })).response?.lyric || ''
for (const [provider,adapter] of Object.entries(adapters)) {
    routes['/'+provider+'/available/:id'] = async (params,id) => {
        if (!validId(provider,id)) return 'unavailable'
        const source = await adapter.stream(id,params)
        if (source.trial) return 'trial'
        return source.url ? 'full' : 'unavailable'
    }
}

const streams = new Map()
async function stream(id) {
    let s = streams.get(id)
    if (!s || Date.now() > s.until) {
        const d = ((await call('song_url_v1', { id, level: 'lossless', timeout:5500 })).data || [])[0]
        if (!d || String(d.id) !== String(id)) throw Error('Invalid NetEase stream response')
        if (Number(d.code) >= 500) throw Error('NetEase stream service unavailable')
        const url = d.freeTrialInfo ? '' : d.url
        s = { url, trial: !!d.freeTrialInfo, code: d.code, until: Date.now() + (url ? Math.max(15, Math.min(900, (d.expi || 1200) - 120)) * 1000 : 30000) }
        streams.set(id, s)
        if (streams.size > 500) streams.delete(streams.keys().next().value)
    }
    return s
}
const fetchRange = (url, range, signal) => new Promise((ok, fail) => {
    const req = (url.startsWith('https') ? require('https') : http).get(url, { headers: range ? { Range: range } : {}, signal }, ok)
    req.on('error', fail)
    req.setTimeout(15000, () => req.destroy(new Error('timeout')))
})
function readAudioPrefix(up) {
    return new Promise((resolve, reject) => {
        function done(error, bytes) {
            up.off('readable', read); up.off('end', end); up.off('error', done)
            if (error) reject(error)
            else resolve(bytes)
        }
        function read() {
            const bytes = up.read(4)
            if (bytes) done(null, bytes)
        }
        function end() { done(null, Buffer.alloc(0)) }
        up.on('readable', read); up.once('end', end); up.once('error', done)
        if (up.errored) done(up.errored)
        else if (up.readableEnded) end()
        else read()
    })
}

function relayAudio(up, res, remaining) {
    if (up.headers['content-length']) { up.pipe(res); return }
    // A chunked 206 still promises exactly the byte count in Content-Range.
    const check = new Transform({
        transform(chunk, encoding, done) {
            remaining -= chunk.length
            if (remaining < 0) done(Error('CDN exceeded the requested range'))
            else done(null, chunk)
        },
        flush(done) { done(remaining ? Error('Incomplete CDN range') : null) },
    })
    pipeline(up, check, res, () => {}) // pipeline closes both peers on a partial transfer.
}
const maxArtworkBytes = 5 * 1024 * 1024
const maxInlineArtwork = 512 * 1024
const fetchArtwork = async url => {
    const r = await fetchRange(url)
    if (r.statusCode !== 200 || Number(r.headers['content-length']) > maxArtworkBytes) {
        r.destroy(); throw Error('Artwork unavailable')
    }
    const parts = []
    let size = 0
    for await (const chunk of r) {
        size += chunk.length
        if (size > maxArtworkBytes) throw Error('Artwork too large')
        parts.push(chunk)
    }
    return Buffer.concat(parts)
}

// The native player reads the title, artists and album from ID3. Its theme can
// display the separate artwork file as soon as it arrives.
const ART = path.join(DATA, 'art')
const tags = new Map()
async function neMeta(id) {
    let m = known.get(id)
    if (!m) try { const d = await call('song_detail', { ids: id }); if (d.songs && d.songs[0]) { song(d.songs[0]); m = known.get(id) } } catch (e) { /* nameless */ }
    return m || { title: '', artists: [], album: '', pic: '' }
}
function makeTag(m, jpg) {
    const syncsafe = (buf, at, n) => { for (let i = 0; i < 4; i++) buf[at + 3 - i] = (n >> (7 * i)) & 0x7f }
    const frame = (name, data) => { const h = Buffer.alloc(10); h.write(name, 0, 'latin1'); syncsafe(h, 4, data.length); return Buffer.concat([h, data]) }
    // (UTF-8; several values apart by a zero byte)
    const text = (name, values) => (values = [].concat(values).filter(Boolean)).length ? frame(name, Buffer.concat([Buffer.from([3]), Buffer.from(values.join('\0'), 'utf8')])) : Buffer.alloc(0)
    const frames = [text('TIT2', m.title), text('TPE1', m.artists), text('TALB', m.album)]
    if (jpg?.length) {
        const mime = jpg[0] === 0x89 && jpg[1] === 0x50 ? 'image/png' : 'image/jpeg'   // (the services' "jpg" may be a PNG)
        frames.push(frame('APIC', Buffer.concat([Buffer.from([0]), Buffer.from(mime + '\0\x03\0', 'latin1'), jpg])))
    }
    const body = Buffer.concat(frames), head = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0])
    syncsafe(head, 6, body.length)
    return Buffer.concat([head, body])
}

async function readSmallFile(file, limit) {
    try {
        const stat = await fs.promises.stat(file)
        if (stat.isFile() && stat.size > 0 && stat.size <= limit) return await fs.promises.readFile(file)
    } catch { /* Cache miss. */ }
}

// A seek can arrive from another helper, after a restart, or after the cover
// arrived. Pin the prefix for these catalog fields so all see identical bytes.
async function getTag(name, key, meta, fields) {
    const directory = path.join(DATA, 'mp3-tags'), file = path.join(directory, key+'.id3')
    const tagLimit = maxInlineArtwork + 64 * 1024
    const saved = await readSmallFile(file, tagLimit)
    if (saved) return saved
    const [title, artist, album] = fields
    const jpg = await readSmallFile(path.join(ART, name+'.jpg'), maxInlineArtwork)
    const catalog = {title, artists:artist.split(' / '), album}
    let tag = makeTag({title:title || meta.title, artists:artist ? catalog.artists : meta.artists, album:album || meta.album}, jpg)
    const temporary = file+'.'+randomUUID()+'.tmp'
    try {
        await fs.promises.mkdir(directory, {recursive:true})
        await fs.promises.writeFile(temporary, tag, {flag:'wx'})
        // Only the winner publishes. Readers never see a partially written tag.
        await fs.promises.link(temporary, file)
    } catch (e) {
        const winner = e.code === 'EEXIST' && await readSmallFile(file, tagLimit)
        tag = winner || makeTag(catalog)
    } finally { await fs.promises.rm(temporary, {force:true}).catch(()=>{}) }
    return tag
}

function playbackTag(name, src, id, params) {
    const fields = ['title', 'artist', 'album'].map(key => params.get(key) || '')
    // This adapter already had a deterministic text-only representation.
    // Build those exact bytes directly, without touching artwork or disk.
    if (!adapters[src].meta) return makeTag({title:fields[0], artists:fields[1], album:fields[2]})
    const key = name+'-'+createHash('sha256').update(JSON.stringify(fields)).digest('hex')
    if (!tags.has(key)) {
        const meta = known.get(src === 'ne' ? id : src+':'+id) || {}
        tags.set(key, getTag(name, key, meta, fields))
        if (tags.size > 64) tags.delete(tags.keys().next().value)
    }
    return tags.get(key)
}

const artworkJobs = new Set()
async function cacheArtwork(name, getMeta) {
    const file = path.join(ART, name+'.jpg')
    if (artworkJobs.has(name)) return
    artworkJobs.add(name)
    const temporary = file+'.'+randomUUID()+'.tmp'
    try {
        if (await fs.promises.stat(file).catch(()=>null)) return
        const {pic} = await getMeta()
        if (!pic) return
        const jpg = await fetchArtwork(pic)
        await fs.promises.mkdir(ART, {recursive:true})
        await fs.promises.writeFile(temporary, jpg, {flag:'wx'})
        await fs.promises.rename(temporary, file)
    } catch { /* Artwork is optional for the native theme. */ }
    finally {
        artworkJobs.delete(name)
        await fs.promises.rm(temporary, {force:true}).catch(()=>{})
    }
}

class CDNUnavailable extends Error {}
function connectionFailed(cause) { throw new CDNUnavailable('CDN connection failed', {cause}) }

// Keep the first body when possible so recognizing the format costs no extra round trip.
async function probeAudio(url, full, signal) {
    signal.throwIfAborted()
    const open = async range => {
        const response = await fetchRange(url, range, signal).catch(connectionFailed)
        response.on('error', () => {}) // A discarded candidate can be aborted at any point.
        return response
    }
    let probe = await open(full ? 'bytes=0-' : 'bytes=0-3')
    let keep = false
    try {
        if (full && [400, 416].includes(probe.statusCode)) {
            probe.destroy(); full = false
            probe = await open('bytes=0-3')
        }
        if (probe.statusCode >= 500 && probe.statusCode < 600) throw new CDNUnavailable('CDN unavailable')
        if (probe.statusCode !== 206 && probe.statusCode !== 200) throw Error('CDN refused the audio probe')
        if (!full && probe.statusCode === 200) return {url, kind:'', size:0}
        const range = /^bytes 0-(\d+)\/(\d+)$/i.exec(probe.headers['content-range'] || '')
        const length = Number(probe.headers['content-length'])
        const size = probe.statusCode === 200 ? length : range ? Number(range[2]) : 0
        if (range && (+range[1] >= size || Number.isFinite(length) && length !== +range[1]+1))
            throw Error('Unexpected CDN range')
        const head = await readAudioPrefix(probe).catch(connectionFailed)
        const kind = head.toString('latin1') === 'fLaC' ? 'flac'
            : head.subarray(0, 3).toString('latin1') === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) ? 'mp3' : ''
        // An origin returning 200 to an open range must still support bounded seeks.
        if (kind && Number.isSafeInteger(size) && size>0 && probe.statusCode === 200) {
            const end = Math.min(3,size-1)
            const bounded = await open(`bytes=0-${end}`)
            try {
                if (bounded.statusCode === 200) return {url,kind:'',size}
                if (bounded.statusCode >= 500 && bounded.statusCode < 600) throw new CDNUnavailable('CDN unavailable')
                if (bounded.statusCode !== 206 || bounded.headers['content-range']?.toLowerCase() !== `bytes 0-${end}/${size}` ||
                    !(await readAudioPrefix(bounded).catch(connectionFailed)).equals(head)) throw Error('Unexpected CDN probe bytes')
            } finally { bounded.destroy() }
        }
        keep = full && kind && Number.isSafeInteger(size) && size > 0 && (probe.statusCode === 200 || +range[1]+1 === size)
        return {url, kind, size:Number.isSafeInteger(size) ? size : 0, up:keep ? probe : undefined, prefix:keep ? head : undefined}
    } finally { if (!keep) probe.destroy() }
}

async function selectAudioRoute(source, full, initial, signal) {
    const primary = source.url
    if (!source.backupUrl || source.cdnSelected) return probeAudio(primary, full, signal)
    if (!initial) {
        source.cdnSelected = true
        return probeAudio(primary, full, signal)
    }
    const backup = source.backupUrl
    const a = new AbortController(), b = new AbortController()
    let timer, winner
    try {
        const first = probeAudio(primary, full, AbortSignal.any([signal,a.signal]))
        const slow = new Promise(resolve => { timer = setTimeout(resolve, 450) })
        try { winner = await Promise.race([first,slow]) }
        catch (error) { if (!(error instanceof CDNUnavailable)) throw error }
        if (!winner) {
            signal.throwIfAborted()
            const second = probeAudio(backup, full, AbortSignal.any([signal,b.signal])).then(probe => {
                if (!probe.kind || !probe.size) throw Error('CDN mirror has no seekable audio')
                return probe
            })
            winner = await Promise.race([
                first.catch(error => { if (error instanceof CDNUnavailable) return second; throw error }),
                second.catch(() => first),
            ])
        }
        // Concurrent native probes must agree on a single byte representation.
        if (source.cdnSelected && source.url !== winner.url) {
            winner.up?.destroy()
            return probeAudio(source.url, full, signal)
        }
        if (winner.url !== primary) source.backupUrl = primary
        source.url = winner.url
        source.cdnSelected = true
        return winner
    } finally {
        clearTimeout(timer)
        if (winner?.url !== primary) a.abort()
        if (winner?.url !== backup) b.abort()
    }
}

// /ne/play/<id>, /qq/play/<mid>: an MP3 is relayed with the tag before it, its byte ranges moved by the tag's length (so
// seeking works); a FLAC is relayed as it is, as audio/flac; anything else is sent on to the service's address. What a
// stream is comes from its first bytes: the services' own types and names are not to be trusted (NetEase has sent FLACs
// as audio/mpeg, which foobar2000 then opens with its MP3 decoder; QQ Music may call an MP3
// application/x-www-form-urlencoded).
async function play(src, id, req, res, params) {
    const adapter = adapters[src]
    const s = await adapter.stream(id,params)
    if (s.trial || !s.url) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end(s.trial ? 'preview only' : 'no full stream'); return }
    if (res.destroyed) return
    const client = new AbortController()
    res.once('close', () => client.abort())
    // The analyser needs the recording itself, without the artwork and tags added for foobar.
    if (params.get('analysis') === '1') {
        let up
        try { up = await fetchRange(s.url, undefined, client.signal) }
        catch (error) { if (client.signal.aborted) return; throw error }
        if (res.destroyed) { up.destroy(); return }
        if (up.statusCode !== 200) { s.until = 0; up.destroy(); res.writeHead(502).end(); return }
        const headers = { 'Content-Type': 'application/octet-stream' }
        if (up.headers['content-length']) headers['Content-Length'] = up.headers['content-length']
        res.writeHead(200, headers)
        up.on('error', () => res.destroy())
        up.pipe(res)
        return
    }
    let up, prefix, route
    if (!s.size) {
        const initial = !req.headers.range || /^bytes=0-/i.test(req.headers.range)
        const full = req.method === 'GET' && (!req.headers.range || /^bytes=0-$/i.test(req.headers.range))
        let result
        try { result = await selectAudioRoute(s, full, initial, client.signal) }
        catch (error) { if (!client.signal.aborted) s.until = 0; throw error }
        s.kind = result.kind; s.size = result.size; prefix = result.prefix
        if (result.up) { up = result.up; route = result.url }
    }
    if (!s.kind || !s.size) { res.writeHead(302, { Location: s.url }); res.end(); return }
    let tag = Buffer.alloc(0)
    const name = src === 'ne' ? id : src+'-'+id
    if (s.kind === 'mp3') tag = await playbackTag(name, src, id, params)
    const T = tag.length, N = T + s.size
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '')
    let a = 0, b = N - 1
    if (m) { if (m[1] === '') a = Math.max(0, N - +m[2]); else { a = +m[1]; if (m[2]) b = Math.min(+m[2], N - 1) } }
    if (a > b || a >= N) { res.writeHead(416, { 'Content-Range': `bytes */${N}` }); res.end(); return }
    // Check the requested audio range before committing headers or the local ID3
    // tag. The caller can still select another source if the CDN rejects it.
    if (!up && req.method !== 'HEAD' && b >= T) {
        const start = Math.max(a, T) - T, end = b - T
        route = s.url
        up = await fetchRange(route, `bytes=${start}-${end}`, client.signal)
        up.on('error', () => {})
        const complete = up.statusCode === 200 && start === 0 && end === s.size-1 && Number(up.headers['content-length']) === s.size
        const partial = validRange(up,start,end,s.size)
        if (!complete && !partial) { up.destroy(); s.until = 0; res.writeHead(502).end(); return }
    }
    if (res.destroyed) { up?.destroy(); return }
    if (up?.errored) { s.until = 0; res.writeHead(502).end(); return }
    res.writeHead(m ? 206 : 200, { 'Content-Type': s.kind === 'mp3' ? 'audio/mpeg' : 'audio/flac', 'Accept-Ranges': 'bytes',
        'X-Strata-Audio-Representation': s.bufferId ??= randomUUID(), 'Content-Length': b - a + 1,
        ...(m ? { 'Content-Range': `bytes ${a}-${b}/${N}` } : {}) })
    if (req.method === 'HEAD') { res.end(); return }
    if (a < T) res.write(tag.subarray(a, Math.min(b + 1, T)))
    if (prefix) res.write(prefix)
    if (s.kind === 'mp3' && adapter.meta && !s.artRequested) {
        s.artRequested = true
        void cacheArtwork(name, () => adapter.meta(id))
    }
    if (!up) { res.end(); return }
    const backup = src==='kg' && [s.url,s.backupUrl].find(url => url && url!==route)
    if (backup) {
        try {
            await relayWithMirror(up,res,{open:fetchRange,backup,position:Math.max(a,T)-T+(prefix?.length || 0),
                end:b-T,size:s.size,prefix,signal:client.signal,selected() {
                    if (s.url===route) { s.url=backup; s.backupUrl=route; s.cdnSelected=true }
                }})
        } catch { if (!client.signal.aborted) s.until=0; res.destroy() }
    } else {
        up.on('error', () => { if (!client.signal.aborted) s.until=0; res.destroy() })
        relayAudio(up, res, b-Math.max(a,T)+1-(prefix?.length || 0))
    }
}

const exactRoutes = new Map(), itemRoutes = new Map()
for (const table of [routes, ...Object.values(adapters).map(adapter=>adapter.routes || {})]) {
    for (const [route,handler] of Object.entries(table)) {
        const parameterized=route.endsWith('/:id'), targets=parameterized?itemRoutes:exactRoutes
        const key=parameterized?route.slice(0,-4):route
        if (targets.has(key)) throw Error('Duplicate online route: '+route)
        targets.set(key,handler)
    }
}
let activeRequests = 0
let openResponses = 0
let qrValidUntil = 0
process.on('message', msg => {
    if (!Number.isSafeInteger(msg?.checkIdle) || !process.connected) return
    const canExit = !activeRequests && !openResponses && !artworkJobs.size && Date.now() >= qrValidUntil && !kuwo?.status().window
    process.send({ idleTicket:msg.checkIdle, canExit }, () => {})
})
const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1'), q = u.searchParams
    if (q.get('k') !== KEY) { res.writeHead(403); res.end(); return }
    activeRequests++
    openResponses++
    res.once('close', () => { openResponses-- })
    try {
        const m = /^\/([^/]+)\/play\/([^/]+)$/.exec(u.pathname)
        if (m && Object.hasOwn(adapters,m[1]) && validId(m[1],m[2])) { await play(m[1], m[2], req, res, q); return }
        let fn=exactRoutes.get(u.pathname), id=null
        if (!fn) {
            const lastSlash=u.pathname.lastIndexOf('/')
            id=u.pathname.slice(lastSlash+1)
            if (id) fn=itemRoutes.get(u.pathname.slice(0,lastSlash))
        }
        if (!fn) { res.writeHead(404); res.end(); return }
        const result = await fn(q, id)
        // The desktop accepts this code for five minutes, even if polling pauses.
        if (u.pathname.endsWith('/qr') && result?.key) qrValidUntil = Date.now() + 5 * 60_000
        const body = JSON.stringify(result)
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(body)
    } catch (e) {
        if (res.headersSent) { res.destroy(); return }
        if (e?.status === 428 || (e?.status === 401 && u.pathname.endsWith('/daily'))) {
            res.writeHead(e.status).end()
            return
        }
        const msg = e && e.body ? (e.body.message || e.body.msg || JSON.stringify(e.body).slice(0, 200)) : String(e)
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ error: msg }))
    } finally { activeRequests-- }
}).listen(PORT, '127.0.0.1', () => process.send?.({ port: server.address().port }))
process.on('disconnect', () => process.exit(0))

// gone with foobar2000: the process that started it, looked for every second (a foobar2000 started again at once must
// not find this one still answering and keep it)
const parent = process.ppid
setInterval(() => { try { process.kill(parent, 0) } catch (e) { process.exit(0) } }, 1000).unref()
