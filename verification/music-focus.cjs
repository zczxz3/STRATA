const assert = require('node:assert/strict');
const {access} = require('node:fs/promises');
const path = require('node:path');
function findPlaywright() {
  if (process.env.PLAYWRIGHT_CORE) return process.env.PLAYWRIGHT_CORE;
  try { return require.resolve('playwright-core'); }
  catch { return path.join(require('node:os').homedir(),
    '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core'); }
}
const {chromium} = require(findPlaywright());
const dist = path.resolve(process.argv[2] || path.join(__dirname, '../dist'));
const origin = 'http://strata.invalid';
const snapshot = {
  track: {id:'a'.repeat(64), title:'Focus fixture', artist:'Fixture', album:'Fixture', analysable:false},
  playback:'paused', position:30, duration:180, volume:72, muted:false,
  orders:{normal:0, repeatPlaylist:1, repeatTrack:2, shuffle:4}, order:0, repeatIndex:2,
};

async function tabTo(page, selector) {
  for (let i = 0; i < 50; i++) {
    await page.keyboard.press('Tab');
    if (await page.locator(selector).evaluate(el => el.matches(':focus-visible'))) return;
  }
  assert.fail('Could not reach ' + selector + ' with Tab');
}

async function check() {
  await access(path.join(dist, 'music.html'));
  const browser = await chromium.launch({channel:'msedge', headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:930}, reducedMotion:'no-preference', serviceWorkers:'block'});
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (['/api/foobar/state','/api/foobar/connect'].includes(url.pathname)) return route.fulfill({json:snapshot});
      if (url.pathname === '/api/foobar/control') {
        const action = url.searchParams.get('action');
        if (action === 'seek') snapshot.position = Number(url.searchParams.get('value'));
        if (action === 'volume') snapshot.volume = Number(url.searchParams.get('value'));
        return route.fulfill({json:snapshot});
      }
      if (url.pathname === '/api/foobar/captions') return route.fulfill({json:{
        kind:'synced', source:'本地', text:'[00:05]Between the notes\n[00:25]Into the blue', translation:'[00:25]走进蓝色'
      }});
      if (url.pathname === '/api/foobar/artwork') return route.fulfill({
        contentType:'image/svg+xml',
        body:'<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#5697ac"/><circle cx="80" cy="50" r="30" fill="#dfbb83"/></svg>'
      });
      if (url.pathname.startsWith('/api/')) return route.fulfill({status:204});
      const file = path.resolve(dist, '.' + decodeURIComponent(url.pathname));
      if (!file.startsWith(dist + path.sep)) return route.abort();
      return route.fulfill({path:file});
    });
    await page.goto(origin + '/music.html');
    const lyric = '.caption-row[aria-current] .caption-verse';
    const surface = page.locator('.record-soft-focus');
    const slider = page.getByRole('slider', {name:'唱片柔焦强度'});
    const settings = page.getByRole('button', {name:'设置', exact:true});
    const settle = () => surface.evaluate(async el => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await Promise.all(el.getAnimations().map(a => a.finished));
    });
    await page.locator(lyric + ' small').waitFor();
    await page.locator('.sleeve-insert img').waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => document.querySelector('.music-deck').style.getPropertyValue('--record-tone'));
    await page.locator('.music-deck').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));

    const disc = page.locator('.sleeve-print');
    const screenshots = [];
    for (const percent of [0,50,100]) {
      await settings.click();
      await slider.press('Home');
      for (let value = 0; value < percent; value += 5) await slider.press('ArrowRight');
      assert.equal(await slider.inputValue(), String(percent));
      await page.keyboard.press('Escape');
      await page.mouse.move(12, 700);
      await settle();
      const details = [];
      for (const sel of ['#track-title', lyric, '.track-timeline', '.level']) {
        details.push(await page.locator(sel).screenshot());
      }
      screenshots.push({details, disc:await disc.screenshot()});
    }
    for (const frame of screenshots.slice(1)) {
      frame.details.forEach((crop, i) => assert.ok(crop.equals(screenshots[0].details[i]), 'text or controls softened at region ' + i));
    }
    assert.ok(!screenshots[0].disc.equals(screenshots[1].disc) && !screenshots[1].disc.equals(screenshots[2].disc),
      'all three strengths must visibly change the vinyl');
    await disc.hover();
    await settle();
    assert.ok((await disc.screenshot()).equals(screenshots[0].disc), 'hover must restore the original grooves');
    await page.mouse.move(12, 700);
    await tabTo(page, '#player-album');
    await settle();
    assert.equal(await surface.evaluate(el => getComputedStyle(el).opacity), '0');
    await tabTo(page, '#seek-track');
    assert.notEqual(await page.locator('.track-rail').evaluate(el => getComputedStyle(el).outlineStyle), 'none');
    const seekRequest = page.waitForRequest(req => new URL(req.url()).searchParams.get('action') === 'seek');
    await page.keyboard.press('ArrowRight');
    assert.ok(Number(new URL((await seekRequest).url()).searchParams.get('value')) > 30);
    await tabTo(page, '#volume');
    const volumeRequest = page.waitForRequest(req => new URL(req.url()).searchParams.get('action') === 'volume');
    await page.keyboard.press('ArrowLeft');
    assert.equal(new URL((await volumeRequest).url()).searchParams.get('value'), '71');
    await tabTo(page, '.caption-row[aria-current] .caption-stamp');
    const lyricRequest = page.waitForRequest(req => new URL(req.url()).searchParams.get('action') === 'seek');
    await page.keyboard.press('Enter');
    assert.equal(new URL((await lyricRequest).url()).searchParams.get('value'), '25');

    await settings.click();
    await slider.press('Home');
    await slider.press('ArrowRight');
    snapshot.playback = 'playing';
    await page.reload();
    await page.locator('.music-deck[data-playing] .sleeve-insert img').waitFor();
    assert.equal(await page.locator('.sleeve-insert').evaluate(el => getComputedStyle(el).animationName), 'record-turn');
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await page.locator('.sleeve-insert').evaluate(el => getComputedStyle(el).animationName), 'none');
    assert.equal(await surface.evaluate(el => getComputedStyle(el).transitionDuration), '0s');
    await settings.click();
    assert.equal(await slider.inputValue(), '5', 'saved strength after reload');
    console.log('Passed three visual strengths, hover, keyboard playback controls, restored preference, cover rotation and reduced motion.');
  } finally { await browser.close(); }
}

check().catch(error => { console.error(error); process.exitCode = 1; });
