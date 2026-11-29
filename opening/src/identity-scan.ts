import guides from './identity-guides.json';

const profileZoom = 1.2;

function registrationMarks() {
  const layer = document.getElementById('identity-guide-tracks')!;
  const marks = guides.tracks.map(track => {
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#registration-cross');
    use.setAttribute('x', String(track.x));
    use.setAttribute('y', String(track.y));
    layer.append(use);
    return {use, track};
  });
  return (time: number) => {
    const f = time * guides.rate % guides.length;
    for (const {use,track} of marks) {
      const span = track.spans.find(([on,off]) => f >= on && f < off);
      const opacity = span ? track.strength * Math.min(1, (f-span[0]+.4)/1.4, (span[1]-f)/1.4) : 0;
      use.style.opacity = opacity.toFixed(2);
    }
  };
}

function noise(seed: number) {
  const n = Math.sin(seed * 27.19 + .81) * 15731.743;
  return n - Math.floor(n);
}

function stripGrain(canvas: HTMLCanvasElement) {
  canvas.width = 330;
  canvas.height = 90;
  const ctx = canvas.getContext('2d');
  ctx?.scale(3, 3);
  const grains = Array.from({length: 420}, (_, i) => {
    const seed = i * 9;
    return {
      x: 45 + 62 * noise(seed), y: 18 * (noise(seed+1) - .5),
      reach: 20 + 46 * noise(seed+2), size: .4 + noise(seed+3) ** 2,
      phase: noise(seed+4), speed: .15 + .24 * noise(seed+5),
      opacity: .17 + .61 * noise(seed+6), curl: 6 * (noise(seed+7) - .5),
    };
  });
  return (time: number) => {
    if (!ctx) return;
    ctx.clearRect(0, 0, 110, 30);
    ctx.fillStyle = '#87202e';
    for (const g of grains) {
      const age = (g.phase + time * g.speed) % 1;
      const envelope = Math.sin(Math.PI * age);
      const x = g.x - age * g.reach;
      const y = 15 + g.y * (1 + .45 * age) + g.curl * envelope;
      ctx.globalAlpha = g.opacity * envelope;
      ctx.fillRect(x, y, g.size, g.size);
    }
  };
}

// Sample the clean exposure so the moving grains cluster in the actual face,
// neck and shoulders, including when the dispersed exposures trail off to the right.
function portraitGrain(tones: Uint8ClampedArray, width: number, height: number) {
  type Grain = {x: number; y: number; radius: number; phase: number; rate: number; travel: number};
  const layers: Grain[][] = [[], []];
  for (let i = 0; i < 24000; i++) {
    const seed = i * 9;
    const u = noise(seed), v = noise(seed+1);
    const tone = tones[4 * (Math.floor(v * 33) * 64 + Math.floor(u * 64))];
    if (noise(seed+2) >= (249 - tone) / 80) continue;
    layers[i % 2].push({
      x: u * width, y: v * height, radius: .42 + .72 * noise(seed+3),
      phase: Math.PI * 2 * noise(seed+4), rate: .65 + noise(seed+5),
      travel: 1.4 + 3.8 * noise(seed+6),
    });
  }
  return (ctx: CanvasRenderingContext2D, time: number) => {
    for (const [index, grains] of layers.entries()) {
      ctx.beginPath();
      ctx.fillStyle = index ? 'rgba(255,255,255,.62)' : 'rgba(49,51,54,.45)';
      for (const g of grains) {
        const phase = time * g.rate + g.phase;
        const x = g.x + g.travel * Math.cos(phase);
        const y = g.y + .65 * g.travel * Math.sin(phase + g.y * .018);
        const size = g.radius * (1.5 + .85 * Math.sin(phase * 1.3 + g.x * .027));
        ctx.rect(x, y, size, size);
      }
      ctx.fill();
    }
  };
}

// Independently redraw the forehead, eye sockets, cheeks and jaw in patches.
// Each batch samples neighbouring parts of this same portrait. Discard its
// old layout when its brief exposure ends; the other batches stay in place.
function faceTiles(ctx: CanvasRenderingContext2D, atlas: HTMLImageElement, tones: Uint8ClampedArray,
                   time: number, view: number, frameHeight: number) {
  for (let bank = 0; bank < 5; bank++) {
    const beat = time / (.81 + .21*bank) + bank*.29;
    const step = Math.floor(beat), fraction = beat-step;
    const exposure = Math.min(1, .32+fraction*8, .32+(1-fraction)*7);
    const originY = 120 + bank*60;
    for (let index = 0; index < 9; index++) {
      const seed = step*191 + bank*37 + index*11;
      const dx = 450 + 19 * Math.floor(noise(seed)*12);
      const dy = originY + 19 * Math.floor(noise(seed+1)*4);
      const width = 19 * (1 + Math.floor(noise(seed+2)*2.9));
      const height = 19 * (1 + Math.floor(noise(seed+3)*2));
      const sx = dx + Math.round((noise(seed+4)-.5)*63);
      const sy = dy + Math.round((noise(seed+5)-.5)*41);
      // The 64x33 tone plate covers the full 1280x660 exposure.
      const k = (Math.floor((sy+height/2)/20)*64 + Math.floor((sx+width/2)/20))*4;
      const tone = Math.round(Math.min(255, Math.max(135, tones[k] + (noise(seed+6)-.5)*20)));
      ctx.globalAlpha = exposure*(.41 + .38*noise(seed+7));
      ctx.fillStyle = 'rgb('+tone+' '+tone+' '+tone+')';
      ctx.fillRect(dx, dy, width, height);
      ctx.globalAlpha = .24*exposure;
      ctx.drawImage(atlas, sx, sy+view*frameHeight, width, height, dx,dy,width,height);
    }
  }
  ctx.globalAlpha = 1;
}

// Centres and side lengths in portrait coordinates, from the crown to the shoulders.
const slipBlocks = [
  {x: 545, y: 102, size: 104}, {x: 679, y: 169, size: 124},
  {x: 482, y: 243, size: 112}, {x: 619, y: 302, size: 147},
  {x: 532, y: 421, size: 108}, {x: 738, y: 441, size: 132},
  {x: 394, y: 524, size: 157},
];

function displacePortrait(ctx: CanvasRenderingContext2D, snapshot: CanvasRenderingContext2D,
                         time: number, x: number, y: number, ratio: number) {
  const cycle = Math.floor(time / 6);
  const age = time - cycle * 6;
  if (!cycle || age >= .48) return;

  // Sample one complete live exposure so overlapping blocks cannot copy one another.
  const frame = snapshot.canvas;
  if (frame.width !== ctx.canvas.width) frame.width = ctx.canvas.width;
  if (frame.height !== ctx.canvas.height) frame.height = ctx.canvas.height;
  snapshot.drawImage(ctx.canvas, 0, 0);
  for (const [i, block] of slipBlocks.entries()) {
    const seed = cycle * 97 + i * 7;
    const beat = age - (i % 3) * .025;
    if (beat < 0) continue;
    // Snap across, hold, then briefly kick back before the pieces register again.
    const kick = beat < .21 ? 1 : beat < .32 ? -.36 : .22 * Math.max(0, 1 - (beat - .32) / .11);
    if (!kick) continue;
    const size = Math.max(1, Math.round(block.size * ratio));
    const left = Math.round(x + (block.x - block.size / 2 + (noise(seed) - .5) * 46) * ratio);
    const top = Math.round(y + (block.y - block.size / 2 + (noise(seed + 1) - .5) * 36) * ratio);
    const direction = (i + cycle) % 2 ? 1 : -1;
    const dx = Math.round(direction * (42 + 38 * noise(seed + 2)) * kick * ratio);
    const dy = Math.round((noise(seed + 3) - .5) * 50 * kick * ratio);
    ctx.drawImage(frame, left + dx, top + dy, size, size, left, top, size, size);
  }
}

// The first three exposures are dispersed. The fourth holds the initial
// undisturbed portrait that precedes the horizontal scan in the recording.
export function identityScan(canvas: HTMLCanvasElement, reduced: MediaQueryList, sheet: HTMLFormElement) {
  const ctx = canvas.getContext('2d');
  const snapshot = document.createElement('canvas').getContext('2d');
  const atlas = new Image();
  const marks = registrationMarks();
  const drawStripGrain = stripGrain(sheet.querySelector<HTMLCanvasElement>('.strip-grain')!);
  const guideLayer = document.querySelector<SVGSVGElement>('.identity-guides')!;
  let tones: Uint8ClampedArray | undefined;
  let drawPortraitGrain: ReturnType<typeof portraitGrain> | undefined;
  let active = false, entering = false, timer = 0, elapsed = 0, last = 0;
  let eyeX = 0, eyeY = 0;

  function draw() {
    const scanTime = reduced.matches ? 5.8 : elapsed;
    marks(scanTime);
    drawStripGrain(scanTime);
    if (!ctx || !atlas.naturalWidth || !canvas.width || !canvas.height) return;
    const w = canvas.width, h = canvas.height;
    const sw = atlas.naturalWidth, sh = atlas.naturalHeight / 4;
    // Uniform magnification with a shoulder-width cap on narrow displays.
    const ratio = profileZoom * Math.min(h / sh, 2.02 * w / sw);
    const dw = sw * ratio, dh = sh * ratio;
    const driftX = reduced.matches ? 0 : 4.3 * Math.sin(elapsed * .82) + 1.6 * Math.sin(elapsed * 1.31);
    const driftY = reduced.matches ? 0 : 3.2 * Math.sin(elapsed * .67) - 1.3 * Math.sin(elapsed * 1.18);
    const x = eyeX * (w / canvas.clientWidth) - .449 * dw + driftX * ratio;
    const y = eyeY * (h / canvas.clientHeight) - dh*.39 + driftY * ratio;
    const phase = reduced.matches ? 1 : 1 + .96 * Math.sin(elapsed * .31);
    const view = Math.min(1, Math.floor(phase));
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(atlas, 0, sh * view, sw, sh, x, y, dw, dh);
    ctx.globalAlpha = phase - view;
    ctx.drawImage(atlas, 0, sh * (view + 1), sw, sh, x, y, dw, dh);
    ctx.globalAlpha = 1;
    if (entering && !reduced.matches && elapsed < 1.2) {
      ctx.globalAlpha = Math.max(0, Math.min(1,(1.2-elapsed)/.6));
      ctx.drawImage(atlas, 0, sh*3, sw, sh, x, y, dw, dh);
      ctx.globalAlpha = 1;
    }
    if (tones) {
      ctx.save();
      ctx.translate(x,y);
      ctx.scale(ratio,ratio);
      faceTiles(ctx,atlas,tones,scanTime,Math.round(phase),sh);
      drawPortraitGrain?.(ctx,scanTime);
      ctx.restore();
    }
    for (let band = 0; !reduced.matches && band < 9; band++) {
      const position = (elapsed * (.063 + band * .0017) + band * .319) % 1;
      const sy = Math.floor(position * (sh - 7));
      const span = 1 + (band % 3) * 2;
      const shift = (6 + 18 * Math.sin(band + elapsed * .67) ** 2) * ratio;
      ctx.globalAlpha = .34;
      ctx.drawImage(atlas, 0, sh * Math.round(phase) + sy, sw, span,
        x + shift, y + sy * ratio, dw, span * ratio);
    }
    ctx.globalAlpha = 1;
    if (y+dh < h-1) {
      const start = y+dh*.81, end = y+dh;
      const dissolve = ctx.createLinearGradient(0,start,0,end);
      dissolve.addColorStop(0,'rgba(255,255,255,0)');
      dissolve.addColorStop(1,'#fff');
      ctx.fillStyle = dissolve;
      ctx.fillRect(0,start,w,end-start+1);
    }
    if (!reduced.matches && snapshot) displacePortrait(ctx, snapshot, elapsed, x, y, ratio);
  }
  function tick() {
    window.clearTimeout(timer);
    if (!active || document.hidden) { last = 0; return; }
    const now = performance.now();
    if (last) elapsed += (now - last) / 1000;
    last = now;
    draw();
    if (!reduced.matches && atlas.naturalWidth) timer = window.setTimeout(tick, 50);
  }
  function resize() {
    if (!active) return;
    const dpr = Math.min(devicePixelRatio, 1.25);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    eyeX = (w < h ? .545 : .449) * w;
    // In the 1120×550 active picture the label origin is 153 px left of
    // the eye centre. One scale governs every text row and the 312×18 strip.
    const scale = Math.min(profileZoom * Math.min(h / 550, Math.max(.96, w / 530)), (w - 24) / 312);
    const left = Math.max(12, Math.min(eyeX - 153 * scale, w - 12 - 312 * scale));
    const detailWidth = Math.min(530, (w - 12 - left) / scale);
    sheet.style.setProperty('--detail-width', detailWidth + 'px');
    sheet.style.setProperty('--record-line-width', (w - Math.max(16, w * .07) - left) / scale + 'px');
    sheet.toggleAttribute('data-wide-details', detailWidth >= 450);
    // Lift the shared eye line only when the last row needs room above the footer.
    eyeY = Math.min((w <= 660 ? .366 : .402) * h, h - 12 - (sheet.offsetHeight - 9) * scale);
    guideLayer.style.transformOrigin = eyeX + 'px ' + eyeY + 'px';
    guideLayer.style.transform = 'scale(' + profileZoom + ')';
    sheet.style.left = left + 'px';
    sheet.style.top = (eyeY - 9 * scale) + 'px';
    sheet.style.transform = 'scale(' + scale + ')';
    sheet.style.setProperty('--input-size', Math.max(16, 16/scale) + 'px');
    tick();
  }
  atlas.onload = () => {
    const sample = document.createElement('canvas');
    sample.width = 64; sample.height = 33;
    const tiny = sample.getContext('2d')!;
    const sh = atlas.naturalHeight/4;
    tiny.imageSmoothingQuality = 'high';
    tiny.drawImage(atlas,0,3*sh,atlas.naturalWidth,sh,0,0,64,33);
    tones = tiny.getImageData(0,0,64,33).data;
    drawPortraitGrain = portraitGrain(tones,atlas.naturalWidth,sh);
    tick();
  };
  new ResizeObserver(resize).observe(canvas);
  reduced.addEventListener('change', tick);
  document.addEventListener('visibilitychange', tick);
  return (visible: boolean, reveal = false) => {
    active = visible;
    entering = reveal;
    if (visible) {
      elapsed = last = 0;
      if (!atlas.src) {
        atlas.src = import.meta.env.BASE_URL + 'instrument/identity-scan.webp';
      }
      resize();
    } else tick();
  };
}
