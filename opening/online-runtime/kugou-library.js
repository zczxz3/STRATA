const isHash = id => typeof id === 'string' && /^[a-f\d]{32}$/i.test(id)

function krcCaptions(raw) {
    const lines = []
    for (const match of raw.matchAll(/^\[(\d+),\d+\]([^\r\n]*)/gm)) {
        const ms = Number(match[1])
        const stamp = '[' + Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0') + '.' + String(ms % 1000).padStart(3, '0') + ']'
        lines.push({ stamp, text: match[2].replace(/<\d+,\d+,-?\d+>/g, '').trim() })
    }
    if (!lines.some(line => line.text)) return null
    const offset = raw.match(/^\[offset:\s*[+-]?\d+\s*\]/im)?.[0]
    const text = [offset, ...lines.map(line => line.stamp + line.text)].filter(Boolean).join('\n')
    const encoded = raw.match(/^\[language:([^\]]+)\]/m)?.[1]
    if (!encoded) return { text }
    let languages
    try { languages = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')).content }
    catch { return { text } }
    if (!Array.isArray(languages)) return { text }
    // Type 1 is the translation. Type 0 can contain phonetic guides for the same lines.
    const translations = languages.filter(item => item?.type === 1 && Array.isArray(item.lyricContent))
    const words = (translations.find(item => item.language === 0) || translations[0])?.lyricContent
    if (!words) return { text }
    const aligned = words.length === lines.length ? lines : lines.filter(line => line.text)
    if (words.length !== aligned.length) return { text }
    const translation = []
    for (const [i, parts] of words.entries()) {
        if (!Array.isArray(parts)) continue
        const verse = parts.filter(part => typeof part === 'string').join('').trim()
        if (verse) translation.push(aligned[i].stamp + verse)
    }
    return translation.length ? { text, translation: [offset, ...translation].filter(Boolean).join('\n') } : { text }
}

function song(row) {
    const hash = row.FileHash || row.hash
    if (!isHash(hash)) return null
    const artists = (row.Singers || row.singerinfo || []).map(s => s.name).filter(Boolean)
    if (!artists.length && row.SingerName) artists.push(row.SingerName)
    // Playlist rows carry a display filename, while search returns a separate title.
    const filename = row.name || ''
    const split = filename.indexOf(' - ')
    if (!artists.length && split > 0) artists.push(filename.slice(0, split))
    const cover = (row.AlbumImage || row.Image || row.cover || '').replace('{size}', '400')
    return {
        id: hash.toLowerCase(), title: row.SongName || (split > 0 ? filename.slice(split + 3) : filename) || hash,
        artists, album: row.AlbumName || row.albuminfo?.name || '', cover,
        albumId: String(row.AlbumID || row.album_id || row.albuminfo?.id || 0),
        audioId: String(row.MixSongID || row.mixsongid || 0),
        ms: Number(row.timelen || (row.Duration || 0) * 1000),
        vip: Number(row.PayType || row.media_pay_type || 0) > 0,
    }
}

module.exports = function kugouLibrary(call) {
    const streams = new Map()
    let generation = 0
    async function playlists() {
        const lists = new Map(), size = 100
        for (let page = 1; ; page++) {
            const { data } = await call('user_playlist', { page, pagesize: size })
            const before = lists.size
            const rows = data.info == null && Number(data.list_count) === 0 ? [] : data.info
            for (const row of rows) {
                const id = String(row.listid)
                if (!row.is_del && /^\d+$/.test(id)) lists.set(id, { id, title: row.name, count: Number(row.count) || 0 })
            }
            if (rows.length < size || before === lists.size) break
        }
        return [...lists.values()]
    }

    async function playlist(_query, id) {
        const tracks = [], size = 100
        let received = 0, total, version
        for (let page = 1; ; page++) {
            const { data } = await call('playlist_track_all_new', { listid: id, page, pagesize: size })
            const rows = Number(data.count) === 0 && data.info == null ? [] : data.info
            if (String(data.listid) !== id || Number(data.page) !== page || !Array.isArray(rows)) throw Error('Unexpected KuGou playlist page')
            if (page === 1) { total = Number(data.count); version = data.list_ver }
            if (!Number.isSafeInteger(total) || total < 0) throw Error('Invalid KuGou track count')
            if (data.list_ver !== version || Number(data.count) !== total) break
            for (const row of rows) {
                const track = song(row)
                if (track) tracks.push(track)
            }
            received += rows.length
            if (!rows.length || received >= total) break
        }
        return { id, tracks, complete: received === total && tracks.length === total }
    }

    async function daily() {
        const result = await call('recommend_songs', {})
        const rows = result.data?.song_list
        if (Number(result.status) !== 1 || !Array.isArray(rows)) throw new Error('Unexpected KuGou recommendations')
        return rows.map(row => song({
            hash: row.hash,
            singerinfo: row.singerinfo,
            SingerName: row.author_name,
            SongName: row.songname,
            name: row.filename,
            album_id: row.album_id,
            AlbumName: row.album_name,
            mixsongid: row.album_audio_id || row.mixsongid,
            cover: row.sizable_cover,
            Duration: row.time_length,
            PayType: row.pay_type,
        })).filter(Boolean)
    }

    async function stream(id, params) {
        if (!isHash(id)) return {}
        const accountVersion = generation
        const key = JSON.stringify([id, params.get('audioId'), params.get('albumId'), params.get('ms')])
        const cached = streams.get(key)
        if (cached?.until > Date.now()) return cached
        let result
        try {
            result = await call('song_url', {hash:id, album_id:params.get('albumId'), album_audio_id:params.get('audioId'), quality:128})
        } catch (error) {
            // The SDK retains the verification header even if processing the response body fails.
            if (error.headers?.['ssa-code'] || Number(error.body?.error_code) === 20028)
                throw Object.assign(Error('KuGou verification required'), {status:428})
            if (error.status >= 500 || error.status === 408 || error.code === 'ECONNRESET' || error.code === 'ETIMEDOUT') throw error
            if (error.body?.status === 0 && Number(error.body.error_code) > 0) return {}
            throw error
        }
        if (result.ssaCode || Number(result.error_code) === 20028)
            throw Object.assign(Error('KuGou verification required'), {status:428})
        if (accountVersion !== generation) return {}
        const url = result.url?.[0]
        const expected = Number(params.get('ms')) / 1000
        const short = expected > 0 && result.timeLength > 0 && result.timeLength + 3 < expected
        if (Number(result.is_free_part) || Number(result.IsFreePart) || short) return {trial:true}
        if (!url || Number(result.status) !== 1) return {}
        const media = new URL(url)
        if (!['http:', 'https:'].includes(media.protocol)) return {}
        // All URLs in this response belong to the same authorized file hash and quality.
        const routes = [media.href]
        for (const raw of result.url.slice(1)) {
            try {
                const backup = new URL(raw)
                if (['http:', 'https:'].includes(backup.protocol) && !routes.includes(backup.href)) routes.push(backup.href)
            } catch { /* Ignore an invalid mirror. */ }
        }
        // Renew signed URLs on the previously selected CDN when it is still offered.
        const previous = cached?.cdnSelected && cached.until !== 0 && new URL(cached.url)
        const sameOrigin = previous ? routes.filter(url => new URL(url).origin === previous.origin) : []
        const pinned = sameOrigin.find(url => new URL(url).pathname === previous.pathname) || sameOrigin[0]
        const urlToUse = pinned || media.href
        const entry = { url:urlToUse, backupUrl:routes.find(url=>url!==urlToUse),
            cdnSelected:!!pinned, until:Date.now() + 60000 }
        if (streams.size >= 256) streams.delete(streams.keys().next().value)
        streams.set(key, entry)
        return entry
    }

    async function captions(_params, hash) {
        const result = await call('search_lyric', { hash })
        const candidate = result.candidates?.find(c => c.id && c.accesskey)
        if (!candidate) return { text:'' }
        const params = { id:candidate.id, accesskey:candidate.accesskey, decode:true }
        if (Number(candidate.contenttype) !== 1) {
            try {
                const raw = (await call('lyric', { ...params, fmt:'krc' })).decodeContent || ''
                const doc = krcCaptions(raw)
                if (doc) return doc
                if (/^\s*\[\d+:\d+[.:\]]/m.test(raw)) return { text:raw }
            } catch { /* Some recordings are only available as ordinary LRC. */ }
        }
        const lyrics = await call('lyric', { ...params, fmt:'lrc' })
        return { text:lyrics.decodeContent || '' }
    }
    async function record(params) {
        const id = params.get('albumId')
        if (!id || !/^\d+$/.test(id) || id === '0') return {}
        const result = await call('album_detail', {id})
        const album = result.data?.find(a => String(a.album_id) === id)
        if (!album) return {}
        return { text:album.intro || '', date:String(album.publish_date || '').slice(0,10), source:'酷狗概念版' }
    }
    return {
        stream, daily, clear() { generation++; streams.clear() },
        routes:{
            '/kg/playlists':playlists, '/kg/playlist/:id':playlist,
            '/kg/search':async query => {
                const result = await call('search', { keywords:query.get('q'), type:'song', pagesize:30 })
                return result.data.lists.map(song).filter(Boolean)
            },
            '/kg/captions/:id':captions, '/kg/record/:id':record,
        },
    }
}
