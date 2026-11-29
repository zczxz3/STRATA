import prismAtlasUrl from './startup-prisms.webp';
import { fps, logoSettledFrame } from './opening-cues.json';
import { startupTrail } from './startup-trail';

import { makePrisms, paintPrism, prismPose } from './prism-field';

type Point = { x: number; y: number };
const levels = 32;

export function startupColumns(canvas: HTMLCanvasElement, trailCanvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!;
  const prisms = makePrisms();
  const wavePose = { crest: 0, lift: 0, width: 0 };
  const drawTrail = startupTrail(trailCanvas, prisms);
  const poses = prisms.map(() => ({
    x: 0,
    y: 0,
    scale: 0,
    level: 0,
    opacity: 0,
    pushX: 0,
    pushY: 0,
    energy: 0,
  }));
  let pointer: Point | undefined,
    previousTime = 0,
    settling = false;
  const ripples: (Point & { start: number })[] = [];
  let atlas: HTMLImageElement | undefined;
  const image = new Image();
  image.src = prismAtlasUrl;
  const ready = image.decode().then(() => {
    atlas = image;
  });
  function draw(frame: number) {
    const w = Math.max(
      2,
      Math.min(
        1680,
        Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 1.4)),
      ),
    );
    const h = Math.max(
      2,
      Math.round((w * canvas.clientHeight) / Math.max(1, canvas.clientWidth)),
    );
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, w, h);
    if (!atlas) return;
    const t = Math.min(frame, logoSettledFrame) / fps,
      now = performance.now() / 1000;
    const dt = previousTime
      ? Math.min(0.08, Math.max(0, now - previousTime))
      : 1 / 30;
    previousTime = now;
    const rise = 1 - Math.exp(-dt * 17),
      fall = 1 - Math.exp(-dt * 5.8);
    const s = Math.max(w / 1000, h / 705);
    const left = (w - 1000 * s) / 2,
      top = (h - 563 * s) / 2;
    ctx.setTransform(s, 0, 0, s, left, top);
    const drift = t - 6.5;
    const px = pointer ? (pointer.x * w - left) / s : -9999,
      py = pointer ? (pointer.y * h - top) / s : -9999;
    while (ripples.length && now - ripples[0].start >= 1.1) ripples.shift();
    const waves = ripples.map((p) => ({
      x: (p.x * w - left) / s,
      y: (p.y * h - top) / s,
      age: now - p.start,
    }));
    settling = waves.length > 0;
    for (let i = 0; i < prisms.length; i++) {
      const p = prisms[i],
        o = poses[i];
      prismPose(p, t, wavePose);
      const { crest, lift, width: initialWidth } = wavePose;
      const homeX = p.x - drift * (4.1 + 2.2 * p.depth),
        homeY = p.y - drift * (2.7 + 1.8 * p.depth);
      // Pick the visible cap, not just the foot of a tall prism.
      const capX = homeX - 0.92 * lift * initialWidth,
        capY = homeY - 2.1 * lift * initialWidth;
      const dx = capX - px,
        dy = capY - py,
        distance = Math.hypot(dx, dy);
      const influence = Math.max(0, 1 - distance / (112 + 34 * p.depth));
      let energy = influence * influence * (3 - 2 * influence);
      let pushX = (dx / Math.max(10, distance)) * energy * 22 * p.depth;
      let pushY = (dy / Math.max(10, distance)) * energy * 15 * p.depth;
      for (const wave of waves) {
        const wx = capX - wave.x,
          wy = capY - wave.y,
          r = Math.hypot(wx, wy);
        const band = Math.max(0, 1 - Math.abs(r - wave.age * 295) / 45);
        const kick = band * band * (1 - wave.age / 1.1);
        energy += kick * 0.94;
        pushX += (wx / Math.max(10, r)) * kick * 23;
        pushY += (wy / Math.max(10, r)) * kick * 18;
      }
      energy = Math.min(1.35, energy);
      const follow = energy > o.energy ? rise : fall;
      o.energy += (energy - o.energy) * follow;
      o.pushX += (pushX - o.pushX) * follow;
      o.pushY += (pushY - o.pushY) * follow;
      if (
        Math.abs(energy - o.energy) > 0.002 ||
        Math.abs(pushX - o.pushX) + Math.abs(pushY - o.pushY) > 0.09
      )
        settling = true;
      else {
        o.energy = energy;
        o.pushX = pushX;
        o.pushY = pushY;
      }
      o.scale = (initialWidth * (1 + 0.31 * o.energy)) / 27;
      o.level = Math.max(
        0,
        Math.min(levels - 1, (lift + 0.61 * o.energy) * (levels - 1)),
      );
      o.x = homeX + o.pushX;
      o.y = homeY + o.pushY;
      o.opacity = Math.min(
        0.94,
        p.opacity * (0.76 + 0.24 * crest) + 0.27 * o.energy,
      );
    }
    drawTrail(frame, w, h, s, left, top, poses);
    for (const shadow of [true, false])
      for (let i = 0; i < poses.length; i++) {
        const o = poses[i];
        if (
          o.x < -left / s - 60 ||
          o.x > (w - left) / s + 60 ||
          o.y < -top / s - 70 ||
          o.y > (h - top) / s + 110
        )
          continue;
        paintPrism(ctx, atlas, o, prisms[i].material, shadow);
      }
    ctx.globalAlpha = 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  return {
    ready,
    draw,
    point(x: number, y: number) {
      pointer = { x, y };
    },
    press(x: number, y: number) {
      pointer = { x, y };
      if (ripples.length >= 3) ripples.shift();
      ripples.push({ x, y, start: performance.now() / 1000 });
    },
    leave() {
      pointer = undefined;
    },
    reset() {
      pointer = undefined;
      ripples.length = 0;
      previousTime = 0;
      settling = false;
      for (const o of poses) {
        o.energy = 0;
        o.pushX = 0;
        o.pushY = 0;
      }
    },
    get settling() {
      return settling;
    },
  };
}
