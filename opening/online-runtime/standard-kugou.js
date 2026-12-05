// Each edition's SDK reads its platform on first import. Keep the standard SDK in its own worker.
const {Worker, parentPort, isMainThread} = require('node:worker_threads')
if (!isMainThread) {
    const api=require('kugoumusicapi')
    parentPort.on('message',async ({id,method,params})=>{
        try {const {body}=await api[method](params);parentPort.postMessage({id,body})}
        catch {parentPort.postMessage({id,error:true})}
    })
} else {
    let current, timer, sequence=0
    const pending=new Map()
    module.exports=function standardRequest(method,params){
        clearTimeout(timer)
        if(!current){
            const worker=new Worker(__filename,{env:{...process.env,platform:'standard'}})
            current=worker
            const stopped=()=>{
                if(current!==worker)return
                current=undefined
                for(const job of pending.values())job.reject(Error('KuGou service stopped'))
                pending.clear()
            }
            worker.on('error',stopped).on('exit',stopped)
            worker.on('message',({id,body,error})=>{
                const job=pending.get(id)
                if(!job || current!==worker)return
                pending.delete(id)
                if(error)job.reject(Error('KuGou unavailable'))
                else job.resolve({body})
                if(!pending.size)timer=setTimeout(()=>{current=undefined;void worker.terminate()},20000).unref()
            })
        }
        const id=++sequence
        return new Promise((resolve,reject)=>{
            pending.set(id,{resolve,reject})
            current.postMessage({id,method,params})
        })
    }
}
