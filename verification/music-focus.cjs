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

// Edge contrast in a real screenshot catches a lens which moves behind the text.
async function textSharpness(page, crop, x, y) {
  await page.mouse.move(x, y);
  await page.locator('.deck-lens').evaluate(async lens => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.allSettled(lens.getAnimations().map(animation => animation.finished));
  });
  const shot = await page.screenshot({clip:crop});
  return page.evaluate(async base64 => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + base64;
    await image.decode();
    const {width, height} = image;
    const ctx = new OffscreenCanvas(width, height).getContext('2d');
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    let energy = 0;
    for (let row = 1; row < height - 1; row++) {
      for (let col = 1; col < width - 1; col++) {
        const i = 4 * (row * width + col);
        const edge = 4*pixels[i] - pixels[i-4] - pixels[i+4] - pixels[i-4*width] - pixels[i+4*width];
        energy += edge * edge;
      }
    }
    return Math.sqrt(energy / ((width - 2) * (height - 2)));
  }, shot.toString('base64'));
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
      if (url.pathname === '/api/foobar/captions') return route.fulfill({json:{kind:'missing',text:''}});
      if (url.pathname.startsWith('/api/')) return route.fulfill({status:204});
      const file = path.resolve(dist, '.' + decodeURIComponent(url.pathname));
      if (!file.startsWith(dist + path.sep)) return route.abort();
      return route.fulfill({path:file});
    });
    await page.goto(origin + '/music.html');
    await page.locator('#track-title').filter({hasText:snapshot.track.title}).waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.locator('.desk').evaluate(desk => Promise.allSettled(desk.getAnimations().map(a => a.finished)));
    const crop = await page.locator('#level').boundingBox();
    assert.ok(crop && crop.width > 10 && crop.height > 10, 'expected visible volume digits');
    const near = await textSharpness(page, crop, crop.x + crop.width/2, crop.y + crop.height/2);
    const far = await textSharpness(page, crop, 20, 805);
    console.log('Volume text sharpness: near %s, far %s', near.toFixed(2), far.toFixed(2));
    assert.ok(near > 10 && far < near * 0.65, 'the volume digits must become visibly softer when focus moves away');
  } finally { await browser.close(); }
}

check().catch(error => { console.error(error); process.exitCode = 1; });
