// Each atlas pass uses the same 32 heights and the same ground anchor.
const tileW = 136,
  tileH = 180,
  columns = 8,
  levels = 32;
const atlasPass = { opal: 0, shadow: 1, charcoal: 2, red: 3 } as const;
export type Prism = {
  material: 'opal' | 'charcoal' | 'red';
  x: number;
  y: number;
  width: number;
  depth: number;
  base: number;
  phase: number;
  frequency: number;
  detail: number;
  opacity: number;
};


export function makePrismBanks() {
  let seed = 0x51a79;
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const prisms: Prism[] = [];
  const groups: Prism[][] = [];
  // Large foreground banks frame the instrument. Shallower connecting banks
  // keep the interior responsive without burying the grid and status text.
  const banks = [
    [-24, 112, 5.3, 0.77, 16],
    [151, 250, 6.2, 1.14, 20],
    [297, 37, 5.4, 0.94, 18],
    [456, -12, 4.5, 0.79, 15],
    [749, 56, 5.4, 0.76, 16],
    [934, 198, 4.6, 0.83, 17],
    [550, 542, 5, 0.84, 18],
    [951, 532, 5.8, 0.97, 18],
    [-51, 478, 4.8, 0.83, 18],
    [75, 385, 4.8, 0.76, 15],
    [289, 405, 4, 0.66, 15],
    [350, 157, 3.8, 0.67, 15],
    [505, 101, 3.4, 0.64, 14],
    [481, 389, 3.9, 0.65, 15],
    [665, 466, 4.1, 0.76, 16],
    [817, 350, 4.4, 0.69, 15],
    [1003, 370, 4.4, 0.76, 17],
    [180, 581, 4.8, 0.82, 18],
    [588, 271, 2.8, 0.62, 14],
    [725, 207, 2.9, 0.63, 14],
  ];
  for (const [cx, cy, radius, depth, pitch] of banks) {
    const start = prisms.length;
    const groupPhase = random() * Math.PI * 2,
      extent = Math.ceil(radius * 1.15);
    for (let i = -extent; i <= extent; i++)
      for (let j = -extent; j <= extent; j++) {
        const r2 = (i / radius) ** 2 + (j / (radius * 0.8)) ** 2;
        if (r2 > 1.2 || random() > 0.98 - 0.44 * r2) continue;
        const x = cx + pitch * (0.88 * i + 0.48 * j),
          y = cy + pitch * (-0.46 * i + 0.75 * j);
        prisms.push({
          material: 'opal',
          x,
          y,
          width: pitch * (0.54 + 0.37 * random()),
          depth,
          base: 0.13 + 0.32 * random(),
          phase: groupPhase + i * 0.39 + j * 0.54,
          frequency: 0.76 + random() * 0.38,
          detail: random() * 6.28,
          opacity: (0.37 + random() * 0.35) * Math.min(1, depth ** 1.7),
        });
      }
    groups.push(prisms.slice(start).sort((a,b) => a.y-b.y));
  }
  // Space the accents across the field and give each to a wide, legible face.
  for (let start = 15, n = 0; start < prisms.length; start += 43, n++) {
    const candidates = prisms.slice(start, start + 9);
    const widest = candidates.reduce((a, b) => a.width * a.depth >= b.width * b.depth ? a : b);
    widest.material = n % 2 === 0 ? 'charcoal' : 'red';
  }
  return groups;
}

export function makePrisms() {
  return makePrismBanks().flat().sort((a,b) => a.y-b.y);
}


// The opening and the navigable field sample the same bevels and height poses.
export function prismPose(p: Prism, t: number, result: {crest:number; lift:number; width:number}) {
  result.crest = .5 + .5 * Math.cos(t * p.frequency + p.phase);
  result.lift = p.base + .59 * result.crest ** 1.75 + .085 * Math.sin(t * .93 + p.detail);
  result.width = p.width * p.depth * (.74 + .33 * result.crest + .13 * result.lift);
}

export interface PrismSprite {
  x: number; y: number; scale: number; level: number; opacity: number;
}

export function paintPrism(ctx: CanvasRenderingContext2D, atlas: HTMLImageElement,
  o: PrismSprite, material: Prism['material'], shadow: boolean) {
  const level = Math.min(levels - 2, Math.floor(o.level)), u = o.level - level;
  const opacity = shadow ? o.opacity * .8 : material === 'opal' ? o.opacity : .84 + .15 * o.opacity;
  const pass = shadow ? atlasPass.shadow : atlasPass[material];
  const row = pass * (levels / columns);
  const left = o.x - 76 * o.scale, top = o.y - 125 * o.scale;
  function stamp(index: number, weight: number) {
    ctx.globalAlpha = weight * opacity;
    ctx.drawImage(atlas, index % columns * tileW, (Math.floor(index / columns) + row) * tileH,
      tileW, tileH, left, top, tileW * o.scale, tileH * o.scale);
  }
  const lowerWeight = (1 - u) / (1 - u * opacity);
  if (lowerWeight >= .012) stamp(level, lowerWeight);
  if (u >= .012) stamp(level + 1, u);
}
