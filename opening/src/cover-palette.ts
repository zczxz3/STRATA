type Swatch = { r: number; g: number; b: number; weight: number };

function swatchColor({r, g, b}: Swatch) {
  // Keep nearly white or black covers visible against either field.
  const midpoint = (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
  const shift = Math.max(68, Math.min(195, midpoint)) - midpoint;
  return `rgb(${Math.round(r + shift)} ${Math.round(g + shift)} ${Math.round(b + shift)})`;
}

export function coverPalette(image: HTMLImageElement) {
  const sample = document.createElement('canvas');
  sample.width = sample.height = 32;
  const ctx = sample.getContext('2d');
  if (!ctx) return;
  let pixels: Uint8ClampedArray;
  try {
    ctx.drawImage(image, 0, 0, sample.width, sample.height);
    pixels = ctx.getImageData(0, 0, sample.width, sample.height).data;
  } catch { return; }

  const buckets = new Map<number, Swatch>();
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2], alpha = pixels[i + 3];
    if (alpha < 32) continue;
    const key = (r >> 6) * 16 + (g >> 6) * 4 + (b >> 6);
    // Let ink and paper contribute without drowning out colored areas of the cover.
    const weight = alpha / 255 * (0.35 + (Math.max(r, g, b) - Math.min(r, g, b)) / 255);
    const bucket = buckets.get(key) ?? {r: 0, g: 0, b: 0, weight: 0};
    bucket.r += r * weight;
    bucket.g += g * weight;
    bucket.b += b * weight;
    bucket.weight += weight;
    buckets.set(key, bucket);
  }
  const swatches = [...buckets.values()].sort((a, b) => b.weight - a.weight);
  if (!swatches.length) return;
  for (const color of swatches) {
    color.r /= color.weight;
    color.g /= color.weight;
    color.b /= color.weight;
  }
  const main = swatches[0];
  let accent = main, bestScore = 0;
  for (const color of swatches.slice(1)) {
    if (color.weight < main.weight * 0.08) break;
    const score = color.weight * ((main.r - color.r) ** 2 + (main.g - color.g) ** 2 + (main.b - color.b) ** 2);
    if (score > bestScore) { accent = color; bestScore = score; }
  }
  return {main: swatchColor(main), accent: swatchColor(accent)};
}
