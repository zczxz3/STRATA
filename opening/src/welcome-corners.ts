import { fps, logoSettledFrame } from './opening-cues.json';
import { ramp } from './frame-easing';

const spriteWidth = 144, spriteHeight = 176;

export function welcomeCorners(layer: HTMLElement) {
  const atlas = new Image();
  const corners = [...layer.querySelectorAll('canvas')].map((canvas, index) => {
    let seed = 831 + 227 * index;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    const fragments = Array.from({length: 32}, (_, i) => {
      // Stratify the anchors, but vary the mix of bright caps and graphite cuts at each edge.
      const light = random() < [.8, .53, .62, .19][index];
      return {
        x: ((i % 8) + random()) / 8, y: (Math.floor(i / 8) + random()) / 4,
        sprite: (light ? 0 : 3) + Math.floor(random() * 3),
        size: .5 + random() ** 1.5 * .95, phase: random() * Math.PI * 2,
        rate: .85 + random() * .95, strength: .55 + .45 * random(),
      };
    });
    return {canvas, ctx: canvas.getContext('2d')!, fragments};
  });
  let lastFrame = 0, still = false;
  function draw(frame: number, reduced: boolean) {
    lastFrame = frame;
    still = reduced;
    layer.hidden = frame <= logoSettledFrame;
    if (layer.hidden || !atlas.naturalWidth) return;
    const seconds = reduced ? 1.6 : (frame - logoSettledFrame) / fps;
    layer.style.opacity = String(reduced ? 1 : ramp(frame, logoSettledFrame, logoSettledFrame + 17));
    for (const {canvas, ctx, fragments} of corners) {
      const width = canvas.clientWidth, height = canvas.clientHeight;
      if (!width || !height) continue;
      const dpr = Math.min(devicePixelRatio, 2);
      const w = Math.round(width * dpr), h = Math.round(height * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
      ctx.clearRect(0, 0, width, height);
      const scale = Math.min(1.25, Math.max(.35, Math.min(width / 410, height / 215)));
      for (const f of fragments) {
        const phase = seconds * f.rate + f.phase;
        const drift = scale * (7 * Math.sin(phase * .62) + 2 * Math.sin(phase * 1.45));
        const sw = spriteWidth * f.size * scale * .68, sh = sw * spriteHeight / spriteWidth;
        const x = f.x * width - sw * .45 + drift * .44;
        const y = f.y * height - sh * .55 + drift;
        const faceOpacity = f.sprite < 3 ? .66 : .94;
        ctx.globalAlpha = faceOpacity * f.strength * (.75 + .18 * Math.cos(phase * .8));
        ctx.drawImage(atlas, f.sprite * spriteWidth, 0, spriteWidth, spriteHeight, x, y, sw, sh);
        const glint = .5 + .5 * Math.cos(phase * 1.7);
        const slip = sh * .12 * Math.sin(phase * 1.7);
        ctx.globalAlpha = f.strength * (.12 + .88 * glint ** 1.6);
        ctx.drawImage(atlas, f.sprite * spriteWidth, spriteHeight, spriteWidth, spriteHeight,
          x + slip * .4, y + slip, sw, sh);
      }
    }
  }
  atlas.onload = () => draw(lastFrame, still);
  atlas.src = import.meta.env.BASE_URL + 'instrument/welcome-fragments.webp';
  return draw;
}
