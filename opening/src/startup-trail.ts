import { fps, lastFrame, logoSettledFrame } from './opening-cues.json';

type Prism = { x: number; y: number; width: number; depth: number };
const rows = 112, cols = 152;
const tail = .34; // Separation of the two ends, in screen heights.
const lean = .53; // Horizontal run of a projected prism's side per unit of height.
const driftAt = (progress: number) =>
  Math.min(logoSettledFrame, Math.max(0, progress) * lastFrame) / fps - 6.5;

// Trace a monotone path through the projected prisms. On each scanline, avoid
// the area swept from the arrival of the tip until the tail leaves that row.
function route(prisms: Prism[], width: number, height: number, left: number, top: number) {
  const dx = width / (cols - 1), dy = height / (rows - 1);
  const occupied = new Uint8Array(cols * rows);
  const parent = new Int16Array(cols * rows);
  let previous = new Float64Array(cols), current = new Float64Array(cols);
  for (let row = 0; row < rows; row++) {
    const u = row / (rows - 1), y = row * dy + top;
    const first = driftAt((u - 1 / rows) / (1 + tail));
    const last = driftAt((u + 1 / rows + tail) / (1 + tail));
    for (const p of prisms) {
      const vx = 4.1 + 2.2 * p.depth, vy = 2.7 + 1.8 * p.depth;
      // Maximum cap, sides and ground footprint in the 136 × 180 sprite,
      // relative to its (76,125) ground anchor. Allow for pointer displacement.
      const scale = p.width * p.depth * 1.28 / 27;
      const gap = 3 + 3 * p.depth;
      if (y < p.y - last * vy - 83 * scale - gap || y > p.y - first * vy + 16 * scale + gap) continue;
      const axis = p.x + lean * (y - p.y) - left;
      const speed = vx - lean * vy;
      const radius = 19 * scale + gap;
      const a = Math.max(0, Math.ceil((axis - last * speed - radius) / dx));
      const b = Math.min(cols - 1, Math.floor((axis - first * speed + radius) / dx));
      if (a <= b) occupied.fill(1, row * cols + a, row * cols + b + 1);
    }
    const guide = (.94 - .88 * u - .14 * Math.sin(Math.PI * u)) * (cols - 1);
    for (let col = 0; col < cols; col++) {
      const slot = row * cols + col;
      const offset = (col - guide) / cols;
      const cost = offset * offset * (row === 0 || row === rows - 1 ? 250000 : 420);
      // A finite penalty keeps a route on very narrow screens even if a
      // whole projected row is occupied. The renderer occludes those spans.
      if (!row) { current[col] = cost + occupied[slot] * 18; continue; }
      let best = Infinity;
      for (let from = Math.max(0, col - 5); from <= Math.min(cols - 1, col + 5); from++) {
        const mid = Math.round((from + col) / 2);
        const blocked = occupied[slot] + occupied[row * cols + mid] + occupied[(row - 1) * cols + mid];
        const score = previous[from] + .3 * (col - from) ** 2 + 30 * blocked;
        if (score < best) { best = score; parent[slot] = from; }
      }
      current[col] = best + cost;
    }
    [previous, current] = [current, previous];
  }
  const centers = new Float64Array(rows);
  let col = previous.indexOf(Math.min(...previous));
  for (let r = rows - 1; r >= 0; r--) {
    centers[r] = col;
    col = parent[r * cols + col];
  }
  // Round the detours without smoothing back through the blocked cells.
  for (let pass = 0; pass < 36; pass++) {
    for (let r = 1; r < rows - 1; r++) {
      const x = .5 * centers[r] + .25 * (centers[r - 1] + centers[r + 1]);
      if (!occupied[r * cols + Math.round(x)]) centers[r] = x;
    }
  }
  const path = new Path2D();
  path.moveTo(centers[0] * dx, -2);
  for (let r = 1; r < rows - 1; r++) {
    path.quadraticCurveTo(centers[r] * dx, r * dy, (centers[r] + centers[r + 1]) * dx / 2, (r + .5) * dy);
  }
  path.lineTo(centers[rows - 1] * dx, height + 2);
  return path;
}

type Pose = { x: number; y: number; scale: number; level: number };

export function startupTrail(canvas: HTMLCanvasElement, prisms: Prism[]) {
  const ctx = canvas.getContext('2d')!;
  let path: Path2D | undefined, oldWidth = 0, oldHeight = 0;
  return (frame: number, w: number, h: number, scale: number, offsetX: number, offsetY: number, poses: Pose[]) => {
    canvas.hidden = frame <= 0 || frame >= lastFrame;
    if (canvas.hidden) return;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    ctx.clearRect(0, 0, w, h);
    const width = w / scale, height = h / scale;
    const left = -offsetX / scale, top = -offsetY / scale;
    if (!path || width !== oldWidth || height !== oldHeight) {
      path = route(prisms, width, height, left, top);
      oldWidth = width;
      oldHeight = height;
    }
    const tip = frame / lastFrame * (1 + tail) * height;
    ctx.save();
    ctx.scale(scale, scale);
    ctx.beginPath();
    ctx.rect(0, tip - tail * height, width, tail * height);
    ctx.clip();
    ctx.strokeStyle = '#923247';
    ctx.lineWidth = 1.35;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.stroke(path);
    // A cursor or click can push a prism outside its usual swept footprint.
    // Keep the ink behind its current silhouette even during the welcome fade.
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    for (const p of poses) {
      const level = p.level / 31;
      const x = p.x - left, y = p.y - top;
      const high = y - (17 + 66 * level) * p.scale, low = y + 15 * p.scale;
      if (high > tip || low < tip - tail * height) continue;
      const cap = x + lean * (high - y), foot = x + lean * (low - y);
      const radius = 18 * p.scale;
      ctx.moveTo(cap - radius, high);
      ctx.lineTo(cap + radius, high);
      ctx.lineTo(foot + radius, low);
      ctx.lineTo(foot - radius, low);
      ctx.closePath();
    }
    ctx.fill();
    ctx.restore();
  };
}
