const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const {chromium} = require(process.env.PLAYWRIGHT_CORE || path.join(require('node:os').homedir(),
  '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright-core'));
const dist = path.resolve(process.argv[2] || path.join(__dirname, '../dist'));

async function check() {
  const tracks = [1080, 15].map((duration, i) => ({id:String(i+1).repeat(64), duration, index:i, list:'p1',
    title:'Track ' + i, artist:'Fixture', album:'Fixture', format:'PCM', analysable:true, locations:[{list:'p1',index:i}]}));
  const streams = new Set(), errors = [];
  let index = 0, playback = 'playing', peak = 100000, audioRequests = 0, subscriptions = 0, position = 5;
  const snapshot = () => ({track:tracks[index], duration:tracks[index].duration, position, playback, volume:50, order:0});
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const route = url.pathname.replace('/api/foobar/', '');
    const json = value => res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify(value));
    if (route === 'connect' || route === 'state') return json(snapshot());
    if (route === 'control') {
      if (url.searchParams.get('action') === 'seek') position = Number(url.searchParams.get('value'));
      return json(snapshot());
    }
    if (route === 'playback-meter') {
      assert.equal(req.headers['x-strata-bridge'], '1');
      subscriptions++;
      streams.add(res);
      res.writeHead(200, {'Content-Type':'text/plain'});
      const emit = () => res.write(peak + '\n');
      emit();
      const timer = setInterval(emit, 70);
      res.on('close', () => { clearInterval(timer); streams.delete(res); });
      return;
    }
    if (route === 'library') return json({songs:tracks,playlists:[{id:'p1',title:'Fixture'}]});
    if (route === 'captions') return json({kind:'missing',text:''});
    if (route === 'audio') audioRequests++;
    if (url.pathname.startsWith('/api/')) return res.writeHead(204).end();
    const file = path.resolve(dist, '.' + decodeURIComponent(url.pathname));
    if (!file.startsWith(dist + path.sep) || !fs.existsSync(file)) return res.writeHead(404).end();
    const types = {'.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.woff2':'font/woff2'};
    res.writeHead(200, {'Content-Type':types[path.extname(file)] || 'application/octet-stream'});
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  async function expectStreams(count) {
    for (let i=0; i<100 && streams.size!==count; i++) await delay(50);
    assert.equal(streams.size, count);
  }
  let browser;
  try {
    browser = await chromium.launch({channel:'msedge',headless:true});
    const page = await browser.newPage({viewport:{width:1440,height:930},serviceWorkers:'block'});
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      window.decodeCount = 0;
      BaseAudioContext.prototype.decodeAudioData = () => { window.decodeCount++; throw Error('Unexpected decode'); };
    });
    const origin = 'http://127.0.0.1:' + server.address().port;
    await page.goto(origin + '/music.html');
    await page.locator('#track-title').filter({hasText:tracks[0].title}).waitFor();
    const summary = page.locator('.meter-disclosure summary'), value = page.locator('.meter-reading');
    const chart = page.getByRole('meter');
    assert.equal(subscriptions, 0);
    await summary.click();
    await value.filter({hasText:'-20.0 dBFS'}).waitFor();
    // Several peak readings can arrive in one HTTP chunk.
    peak = '1000000\n10000\n1000';
    await value.filter({hasText:'-60.0 dBFS'}).waitFor();
    const columns = await chart.locator('span').evaluateAll(nodes =>
      nodes.slice(0, 3).map(node => ({height:node.getBoundingClientRect().height, x:node.getBoundingClientRect().x})));
    assert.equal(columns[0].height, 0);
    assert.ok(columns[1].height > 0 && columns[2].height > columns[1].height);
    assert.ok(columns[0].x > columns[1].x && columns[1].x > columns[2].x, 'newest column is on the right');
    peak = Array(60).fill('100000').join('\n');
    await value.filter({hasText:'-20.0 dBFS'}).waitFor();
    assert.equal(await chart.locator('span').count(), 48);
    peak = 0;
    await value.filter({hasText:'−∞ dBFS'}).waitFor();
    peak = -1;
    await value.filter({hasText:'当前输出无法读取电平'}).waitFor();
    assert.equal(await chart.locator('span').count(), 0);
    peak = 500000;
    await value.filter({hasText:'-6.0 dBFS'}).waitFor();
    playback = 'paused';
    await value.filter({hasText:'已暂停'}).waitFor();
    assert.equal(await chart.locator('span').count(), 0);
    await expectStreams(0);
    playback = 'playing';
    await expectStreams(1);
    await summary.click();
    await expectStreams(0);
    await summary.click();
    await expectStreams(1);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', {value:true, configurable:true});
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expectStreams(0);
    await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
    await expectStreams(1);
    await page.locator('.primary-pages [data-page="shelf"]').click();
    await expectStreams(0);
    index = 1;
    await delay(1200);
    await page.locator('.primary-pages [data-page="player"]').click();
    await page.locator('#track-title').filter({hasText:tracks[1].title}).waitFor();
    await summary.scrollIntoViewIfNeeded();
    await expectStreams(1);
    await page.locator('#seek-track').press('End');
    for (let i=0; i<40 && position!==15; i++) await delay(50);
    assert.equal(position, 15);
    assert.equal(await page.evaluate(() => window.decodeCount), 0);
    assert.equal(audioRequests, 0);
    assert.deepEqual(errors, []);
    await page.close();
    await expectStreams(0);
    console.log('Passed peak readings, silence, unavailable output, pause/resume, fold, visibility, page switching, seek, zero audio fetch/decode and final disconnect.');
  } finally {
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}
check().catch(error => { console.error(error); process.exitCode = 1; });
