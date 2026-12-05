const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const {commentPage, commentPageSize, nextCommentOffset, readCommentQuery, validKuGouAudioId} = require('../online-comments.mjs')

// The SDK chooses the Concept client when its modules are first loaded.
function conceptRequest(method, params) {
    const previous = process.env.platform
    process.env.platform = 'lite'
    try { return require('kugoumusicapi')[method](params) }
    finally {
        if (previous === undefined) delete process.env.platform
        else process.env.platform = previous
    }
}

module.exports = function kugouAccount({ DATA, dpapi, standard=false }) {
    const request = standard ? require('./standard-kugou.js') : conceptRequest
    const file = path.join(DATA, standard ? 'kugou-standard.session' : 'kugou-concept.session')
    let account = null, pending = null
    if (fs.existsSync(file)) {
        try {
            const saved = JSON.parse(dpapi('unprotect', fs.readFileSync(file, 'utf8')))
            if (saved.token && saved.userid && saved.device) account = saved
        } catch { /* A new QR login can replace an unreadable session. */ }
    }
    const device = account?.device || randomUUID().toUpperCase()
    const cookie = { KUGOU_API_DEV: device }
    const commentCookie = { KUGOU_API_DEV: randomUUID().toUpperCase() }
    const library = require('./kugou-library.js')(async (method, params) => {
        const session = account ? { ...cookie, userid:account.userid, token:account.token } : cookie
        return (await request(method, { ...params, cookie:session })).body
    })

    async function comments(params) {
        const query = readCommentQuery('kg', params), audioId = params.get('audioId')
        if (!query || !validKuGouAudioId(audioId)) throw Error('Invalid KuGou comment query')
        const page = query.offset / commentPageSize + 1
        const {body} = await conceptRequest('comment_music', {
            mixsongid:audioId, page, pagesize:commentPageSize, cookie:commentCookie,
        })
        if (body?.status !== 1 || body.err_code !== 0 || body.current_page !== page || body.captcha)
            throw Error('Unexpected KuGou comment page')
        const rows = body.list ?? []
        return commentPage(rows, row => {
            if (String(row.album_audio_id) !== audioId) return {}
            const date = typeof row.addtime === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(row.addtime)
            return {
                id:row.id, author:row.user_name, text:row.content,
                time:date ? Date.parse(row.addtime.replace(' ','T') + '+08:00') : 0,
                likes:row.like?.count,
            }
        }, nextCommentOffset(query.offset, Number(body.maxPage) > page))
    }

    async function issue() {
        const attempt = {}
        pending = attempt
        const { body } = await request('login_qr_key', { cookie })
        const key = body?.data?.qrcode, image = body?.data?.qrcode_img
        if (pending !== attempt || !key || !image) throw Error('KuGou QR unavailable')
        attempt.key = key
        return { key, image }
    }

    async function check(query) {
        const key = query.get('id'), attempt = pending
        if (!key || key !== attempt?.key) return { state: 'expired' }
        const { body } = await request('login_qr_check', { key, cookie })
        if (pending !== attempt) return { state: 'expired' }
        const data = body?.data
        switch (Number(data?.status)) {
            case 0: pending = null; return { state: 'expired' }
            case 1: return { state: 'wait' }
            case 2: return { state: 'scanned' }
            case 4: {
                if (!data.token || !data.userid) return { state: 'error' }
                const next = { device, token: data.token, userid: String(data.userid), name: String(data.nickname || '') }
                const temporary = file + '.' + randomUUID() + '.tmp'
                try {
                    fs.writeFileSync(temporary, dpapi('protect', JSON.stringify(next)), { flag: 'wx', mode: 0o600 })
                    fs.renameSync(temporary, file)
                } finally { fs.rmSync(temporary, { force: true }) }
                account = next
                library.clear()
                pending = null
                return { state: 'ok' }
            }
            default: return { state: 'error' }
        }
    }
    function logout() {
        pending = null
        fs.rmSync(file, { force: true })
        account = null
        library.clear()
        return { ok: true }
    }
    return {
        status: () => ({ login: !!account, user: account ? { name: account.name } : null }),
        stream: library.stream,
        routes: {
            ...library.routes, '/kg/qr': issue, '/kg/qr/check': check, '/kg/logout': logout, '/kg/comments':comments,
            async '/kg/daily'() {
                if (!account) throw Object.assign(new Error('KuGou login required'), {status:401})
                return library.daily()
            },
        },
    }
}
