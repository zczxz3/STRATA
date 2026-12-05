const fs=require('node:fs')
const path=require('node:path')
const {randomUUID}=require('node:crypto')
const official='https://www.kuwo.cn'
module.exports=function kuwoAccount({DATA,dpapi,launchBrowser=()=>require('playwright-core').chromium.launch({channel:'msedge',headless:false})}){
    const file=path.join(DATA,'kuwo-web.session')
    let saved, browser, opening=Promise.resolve(), revision=0, verified=false
    if(fs.existsSync(file))try{saved=JSON.parse(dpapi('unprotect',fs.readFileSync(file,'utf8')))}catch{}
    function forget(){
        fs.rmSync(file,{force:true})
        saved=undefined
        verified=false
    }
    async function launch(target, edition){
        const instance=await launchBrowser()
        if(edition!==revision){await instance.close();return}
        browser=instance
        instance.once('disconnected',()=>{if(browser===instance){browser=undefined;verified=false}})
        try{
            const context=await instance.newContext({storageState:saved,viewport:null,acceptDownloads:false})
            const page=await context.newPage()
            await page.goto(target,{waitUntil:'domcontentloaded',timeout:20000})
            let checking=false
            const monitor=async()=>{
                if(edition!==revision || !instance.isConnected() || page.isClosed())return
                if(checking || new URL(page.url()).origin!==official)return
                checking=true
                try{
                    const account=await page.locator('.user_img_out').isVisible()
                    if(account && !verified){
                        const state=await context.storageState()
                        // Save only this site's session established in the dedicated STRATA window.
                        const clean={cookies:state.cookies.filter(c=>/^(?:[\w-]+\.)*kuwo\.cn$/i.test(c.domain.replace(/^\./,''))),
                            origins:state.origins.filter(o=>o.origin===official)}
                        if(!clean.cookies.length || edition!==revision || !instance.isConnected())return
                        const temp=file+'.'+randomUUID()+'.tmp'
                        try{fs.writeFileSync(temp,dpapi('protect',JSON.stringify(clean)),{mode:0o600,flag:'wx'});fs.renameSync(temp,file)}
                        finally{fs.rmSync(temp,{force:true})}
                        saved=clean;verified=true
                    }else if(!account && saved && await page.locator('.reg_text').isVisible() && edition===revision){
                        // Check after site hydration; server-rendered guest markup can appear briefly.
                        if(await page.evaluate(()=>Boolean(window.$nuxt?._isMounted)) && edition===revision && browser===instance)forget()
                    }
                }catch{/* Navigation can replace the page while reading the account indicator. */}
                finally{checking=false}
            }
            const timer=setInterval(()=>void monitor(),1500)
            timer.unref()
            instance.once('disconnected',()=>clearInterval(timer))
            page.once('close',()=>void instance.close().catch(()=>{}))
            if(target===official+'/'){
                await page.waitForFunction(()=>Boolean(window.$nuxt?._isMounted),{},{timeout:10000}).catch(()=>{})
                if(await page.locator('.reg_text').isVisible())await page.locator('.reg_text').click({timeout:3500}).catch(()=>{})
            }
        }catch(e){await instance.close();throw e}
    }
    async function showWindow(id,edition){
        const target=id?official+'/play_detail/'+id:official+'/'
        if(browser?.isConnected()){
            const page=browser.contexts()[0]?.pages()[0]
            if(page){
                if(id)await page.goto(target,{waitUntil:'domcontentloaded',timeout:20000})
                else if(new URL(page.url()).origin===official && await page.locator('.reg_text').isVisible()){
                    if(!(await page.getByText('帐号登录',{exact:true}).first().isVisible()))await page.locator('.reg_text').click({timeout:3500})
                }
                await page.bringToFront()
                return
            }
        }
        await launch(target,edition)
    }
    async function open(q){
        const id=q.get('id'), edition=revision
        if(id && !/^\d{1,20}$/.test(id))throw Error('Invalid song')
        const task=opening.then(async()=>{
            if(edition!==revision)return {opened:false}
            try{await showWindow(id,edition)}
            catch(error){if(edition===revision)throw error}
            return {opened:edition===revision}
        })
        opening=task.catch(()=>{})
        return task
    }
    return {
        status:()=>({login:!!saved,verified,window:!!browser?.isConnected()}),
        open,
        async logout(){++revision;opening=Promise.resolve();const instance=browser;browser=undefined;forget();await instance?.close();return {ok:true}},
    }
}
