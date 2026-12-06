const assert = require('node:assert/strict');
const path = require('node:path');
const {homedir} = require('node:os');
const {chromium} = require(process.env.PLAYWRIGHT_CORE || path.join(homedir(),
  '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core'));

const dist = path.resolve(process.argv[2] || path.join(__dirname, '../dist'));
const origin = 'http://strata.invalid';
const songs = ['First album','Second album'].map((album,index)=>({
  id:String(index+1).repeat(64), title:'Track '+(index+1), artist:'Artist', album, duration:180,
  list:'p1', index, locations:[{list:'p1',index}],
}));

async function check() {
  const browser = await chromium.launch({channel:'msedge',headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1360,height:860},deviceScaleFactor:1.25,serviceWorkers:'block'});
    const errors=[], commands=[];
    page.on('pageerror',error=>errors.push(error.message));
    const start=Date.now();
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname.startsWith('/api/foobar/')){
        const name=url.pathname.split('/').at(-1);
        if(name==='state'||name==='connect')return route.fulfill({json:{
          track:songs[0],playback:'playing',position:20+(Date.now()-start)/1000,duration:180,volume:60,order:0,
        }});
        if(route.request().method()!=='GET')commands.push(name);
        if(name==='library')return route.fulfill({json:{songs,playlists:[{id:'p1',title:'Albums'}]}});
        if(name==='captions')return route.fulfill({json:{kind:'synced',text:'[00:00]First line\n[00:10]Current lyric'}});
        return route.fulfill({status:204});
      }
      const file=path.resolve(dist,'.'+decodeURIComponent(url.pathname));
      return file.startsWith(dist+path.sep)?route.fulfill({path:file}):route.abort();
    });
    await page.goto(origin+'/library.html?view=flat');
    const toggle=page.locator('#shelf-view-switch');
    const canvas=page.locator('canvas.solid-room');
    const current=page.locator('.flat-case[aria-current="true"]');
    await current.waitFor();
    // Keyboard navigation may focus the switch without ever activating it.
    await toggle.focus();
    const anticipated=page.locator('canvas.solid-room');
    await anticipated.waitFor({state:'attached'});
    const unused=await anticipated.evaluateHandle(e=>e.getContext('webgl2'));
    await current.focus();
    await page.waitForFunction(g=>!g.canvas.isConnected&&g.isContextLost(),unused,{timeout:20_000});
    assert.equal(await current.isVisible(),true);
    await page.locator('.gallery-browse button').last().click();
    const album=await current.getAttribute('data-album');
    await toggle.click();
    await canvas.waitFor();
    const title=await page.locator('#album-title').innerText();
    const ctx=await canvas.evaluateHandle(e=>e.getContext('webgl2'));
    await toggle.click();
    await current.waitFor();
    await toggle.click();
    await canvas.waitFor();
    assert.equal(await ctx.evaluate(g=>!g.isContextLost()&&g.canvas===document.querySelector('.solid-room')),true);
    // The release deadline from the brief trip to the gallery must be cancelled.
    await page.waitForTimeout(9_000);
    assert.equal(await ctx.evaluate(g=>!g.isContextLost()&&g.canvas.isConnected),true);
    const still=page.locator('canvas.rack-still');
    await still.waitFor();
    assert.equal(await ctx.evaluate(g=>g.drawingBufferWidth),1);
    assert.equal(await still.evaluate(e=>e.width===Math.floor(e.clientWidth*devicePixelRatio)),true);

    await toggle.click();
    await current.waitFor();
    await page.waitForFunction(g=>!g.canvas.isConnected&&g.isContextLost(),ctx,{timeout:20_000});
    assert.equal(await current.getAttribute('data-album'),album);
    await toggle.click();
    await page.waitForFunction(()=>document.querySelector('.solid-room')?.getContext('webgl2')?.drawingBufferWidth>100);
    assert.equal(await page.locator('#album-title').innerText(),title);
    assert.equal(await page.locator('#gallery-lyrics strong').innerText(),'Current lyric');
    assert.equal(await page.locator('.bar-title').innerText(),songs[0].title);
    const seconds=await page.locator('.bar-seek').evaluate(el=>el.valueAsNumber);
    assert.ok(Math.abs(seconds-(20+(Date.now()-start)/1000))<2,'playback clock follows the same track');
    const sizes=await canvas.evaluate(async canvas=>{
      const stage=canvas.parentElement, width=stage.clientWidth, height=stage.clientHeight;
      const gl=canvas.getContext('webgl2');
      const viewportWidth=()=>gl.getParameter(gl.VIEWPORT)[2];
      const initial=viewportWidth(), buffers=new Set();
      document.querySelector('#shelf-next').click();
      const start=performance.now();
      while(performance.now()-start<1500) {
        await new Promise(requestAnimationFrame);
        if(stage.clientWidth!==width || stage.clientHeight!==height) throw Error('stage resized during navigation');
        buffers.add(viewportWidth());
      }
      return {initial,final:viewportWidth(),minimum:Math.min(...buffers)};
    });
    assert.ok(sizes.minimum<sizes.initial,'large moving stage uses fewer samples');
    assert.equal(sizes.final,sizes.initial,'settled stage restores full resolution');
    await still.waitFor();
    await page.setViewportSize({width:700,height:900});
    await page.waitForFunction(()=>{
      const e=document.querySelector('.solid-room'),stage=e.parentElement;
      return e.width===Math.floor(stage.clientWidth*devicePixelRatio)
        && e.height===Math.floor(stage.clientHeight*devicePixelRatio) && !e.style.getPropertyValue('object-view-box');
    });
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.locator('#shelf-next').evaluate(e=>e.click());
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await canvas.evaluate(e=>e.style.getPropertyValue('object-view-box')),'');
    // Background playback can keep this document alive for hours.
    const background=async hidden=>page.evaluate(hidden=>{
      Object.defineProperty(document,'hidden',{value:hidden,configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
    },hidden);
    const retainedTitle=await page.locator('#album-title').innerText();
    await background(true);
    await page.waitForFunction(g=>g.isContextLost()&&!g.canvas.isConnected,await canvas.evaluateHandle(e=>e.getContext('webgl2')),{timeout:20_000});
    await background(false);
    await page.waitForFunction(()=>document.querySelector('.solid-room')?.getContext('webgl2')?.drawingBufferWidth>100);
    assert.equal(await page.locator('#album-title').innerText(),retainedTitle);
    assert.deepEqual(commands,[]);
    assert.deepEqual(errors,[]);
    console.log('Rack still frame, wake on resize, background release/restore, selection, lyrics, playback clock and reduced motion verified.');
  } finally {await browser.close();}
}
check().catch(error=>{console.error(error);process.exitCode=1;});
