const {pipeline} = require('node:stream/promises')

const stallMs = 500
const continuityBytes = 32

function validRange(response, from, end, size) {
    const length = response.headers['content-length']
    return response.statusCode === 206 &&
        response.headers['content-range']?.toLowerCase() === `bytes ${from}-${end}/${size}` &&
        (length === undefined || Number(length) === end-from+1)
}

async function payload(reader) {
    const part = await reader.next()
    if (part.done) throw Error('Incomplete CDN body')
    return part.value
}

// Ask for a short overlap before the first missing byte. Only a valid range from
// the same granted file can continue the stream, even when a CDN ignores Range.
async function resume(open, url, position, end, size, tail, signal) {
    const from = position-tail.length
    const response = await open(url, `bytes=${from}-${end}`, signal)
    response.on('error', () => {})
    try {
        const complete = response.statusCode === 200 && from===0 && end===size-1 && Number(response.headers['content-length'])===size
        if (!complete && !validRange(response,from,end,size)) throw Error('Incorrect mirror range')
        const reader = response[Symbol.asyncIterator]()
        let matched = 0
        for (;;) {
            const bytes = await payload(reader)
            const count = Math.min(tail.length-matched,bytes.length)
            if (!bytes.subarray(0,count).equals(tail.subarray(matched,matched+count))) throw Error('Mirror bytes differ')
            matched += count
            if (bytes.length>count) {
                if (bytes.length-count>end-position+1) throw Error('Mirror body exceeds its range')
                return {response,reader,bytes:bytes.subarray(count)}
            }
        }
    } catch (error) { response.destroy(); throw error }
}

// The deadline measures an outstanding audio read, never time spent waiting
// for foobar to consume buffered output. Keep the primary alive while racing.
async function relayWithMirror(primary, res, {open, backup, position, end, size, prefix, signal, selected}) {
    let response = primary, reader = primary[Symbol.asyncIterator]()
    const mirror = new AbortController()
    const mirrorSignal = AbortSignal.any([signal,mirror.signal])
    let tail = prefix || Buffer.alloc(0), attempted = false
    async function* chunks() {
        while (position<=end) {
            const next = payload(reader)
            let bytes
            if (attempted) bytes = await next
            else {
                let timer
                try { bytes = await Promise.race([next,new Promise(resolve => { timer=setTimeout(resolve,stallMs) })]) }
                catch { /* An early disconnect can try the mirror immediately. */ }
                finally { clearTimeout(timer) }
                if (!bytes) {
                    signal.throwIfAborted()
                    attempted = true
                    const other = resume(open,backup,position,end,size,tail,mirrorSignal)
                    // A denied or corrupt mirror cannot displace a healthy primary.
                    const winner = await Promise.any([next.then(bytes=>({bytes})),other])
                    bytes = winner.bytes
                    if (winner.response) {
                        response.destroy()
                        response = winner.response; reader = winner.reader
                        selected()
                    } else mirror.abort()
                }
            }
            if (bytes.length>end-position+1) throw Error('CDN body exceeds its range')
            position += bytes.length
            if (!attempted) tail = bytes.length>=continuityBytes ? bytes.subarray(-continuityBytes) :
                Buffer.concat([tail,bytes]).subarray(-continuityBytes)
            yield bytes
        }
    }
    try { await pipeline(chunks(), res, {signal}) }
    finally { response.destroy(); mirror.abort() }
}

module.exports = {validRange, relayWithMirror}
