import { logoSettledFrame, welcomeCompleteFrame } from './opening-cues.json';

type Tile = readonly [
  x: number, y: number, width: number, height: number,
  shiftX: number, shiftY: number, zoom: number, tint: number,
];
const suffixLetters = ['c', 'o', 'm', 'e'] as const;
type Letter = typeof suffixLetters[number];
type Cut = { first: number; last: number; letter: Letter; tiles: Tile[] };

// Destination rectangles share edges. The pixels inside come from a different
// part of the stage, with occasional magnification like the map in the film.
const cuts: Cut[] = [
  { first: 1, last: 11, letter: 'm', tiles: [
    [147, 250, 68, 51, -17, 10, 1.12, .08],
    [215, 273, 57, 65, 19, -15, 1, .035],
    [272, 242, 54, 31, 12, 8, 1, .04],
  ] },
  { first: 12, last: 20, letter: 'c', tiles: [
    [178, 235, 64, 54, 15, 17, 1, .05],
    [242, 263, 98, 49, -24, -12, 1.15, .10],
    [319, 312, 46, 47, 18, 22, 1.28, .035],
  ] },
  { first: 21, last: 33, letter: 'e', tiles: [
    [211, 263, 46, 43, 15, -13, 1, .04],
    [257, 239, 125, 57, -22, 12, 1.08, .12],
    [382, 273, 62, 69, 23, -16, 1.22, .045],
    [444, 248, 32, 40, -9, 8, 1, .05],
  ] },
  { first: 34, last: 45, letter: 'o', tiles: [
    [342, 263, 76, 51, -17, -13, 1, .05],
    [418, 238, 104, 62, 21, 14, 1.13, .10],
    [522, 272, 59, 59, -19, -12, 1.24, .045],
  ] },
];

// Measure the four strokes after the AS mark has settled. Express the crop
// in the same SVG space as the source artwork, at any viewport size.
function measureSuffix(root: SVGSVGElement) {
  const paths = Array.from(root.querySelectorAll<SVGPathElement>('#cs-welcome path')).slice(-4);
  const toStage = root.getScreenCTM()!.inverse();
  return suffixLetters.map((letter, i) => {
    const path = paths[i], box = path.getBBox();
    const local = toStage.multiply(path.getScreenCTM()!);
    const top = new DOMPoint(box.x, box.y).matrixTransform(local);
    const bottom = new DOMPoint(box.x + box.width, box.y + box.height).matrixTransform(local);
    const tile: Tile = [top.x - 4, top.y + (i % 2 ? 6 : -2),
      bottom.x - top.x + 9, (bottom.y - top.y) * .73 + 4,
      i % 2 ? 9 : -10, i % 2 ? -5 : 6, 1.07, .055];
    return { letter, path, tile };
  });
}

function makeTile(group: SVGGElement, echo = false) {
  // The nested SVG viewport clips both the raster field and the live vector
  // artwork at exactly the same hard edge.
  group.insertAdjacentHTML('beforeend',
    '<svg overflow="hidden"><foreignObject x="0" y="0"><canvas xmlns="http://www.w3.org/1999/xhtml" style="display:block;width:100%;height:100%"></canvas></foreignObject>' +
    '<g><use href="#cs-guide"/>' +
    (echo ? '<use href="#cs-logo" x="-3.5" filter="url(#cs-echo-cyan)"/><use href="#cs-logo" x="3" y="1.5" filter="url(#cs-echo-red)"/>' : '') +
    '<use href="#cs-logo"/></g><rect fill="#923344" pointer-events="none"/></svg>');
  const viewport = group.lastElementChild as SVGSVGElement;
  const field = viewport.querySelector('foreignObject')!;
  const canvas = field.querySelector('canvas')!;
  const ctx = canvas.getContext('2d')!;
  const detail = viewport.querySelector('g')!;
  const tint = viewport.querySelector('rect')!;
  return {
    viewport,
    draw(tile: Tile, back: HTMLCanvasElement, css: DOMRect, matrix: DOMMatrix, backingOpacity: number) {
      const [x, y, w, h, dx, dy, zoom, color] = tile;
      const sourceX = x - dx, sourceY = y - dy;
      const left = matrix.e - css.x + sourceX * matrix.a;
      const top = matrix.f - css.y + sourceY * matrix.d;
      const sw = w * matrix.a / zoom, sh = h * matrix.d / zoom;
      const sx = back.width / css.width, sy = back.height / css.height;
      const bitmapW = Math.max(1, Math.round(w * matrix.a * sx));
      const bitmapH = Math.max(1, Math.round(h * matrix.d * sy));
      if (canvas.width !== bitmapW || canvas.height !== bitmapH) {
        canvas.width = bitmapW;
        canvas.height = bitmapH;
      }
      viewport.setAttribute('x', String(x));
      viewport.setAttribute('y', String(y));
      for (const node of [viewport, field, tint]) {
        node.setAttribute('width', String(w));
        node.setAttribute('height', String(h));
      }
      // Align the CSS surface under the tile with the region sampled from the stage.
      canvas.style.backgroundSize = `${css.width * w / sw}px ${css.height * h / sh}px`;
      canvas.style.backgroundPosition = `${-left * w / sw}px ${-top * h / sh}px`;
      ctx.clearRect(0, 0, bitmapW, bitmapH);
      ctx.globalAlpha = backingOpacity;
      ctx.drawImage(back, left * sx, top * sy, sw * sx, sh * sy, 0, 0, bitmapW, bitmapH);
      detail.setAttribute('transform', 'scale(' + zoom + ') translate(' + -sourceX + ' ' + -sourceY + ')');
      tint.setAttribute('opacity', String(color));
    },
  };
}

// A couple of stale macroblocks survive the cut. A displaced chroma channel
// and sparse quantized pixels stay clipped to these remnants.
function blockEcho(parent: SVGGElement) {
  parent.insertAdjacentHTML('beforeend',
    '<defs><filter id="cs-echo-cyan" color-interpolation-filters="sRGB"><feFlood flood-color="#387d83"/><feComposite in2="SourceAlpha" operator="in"/></filter>' +
    '<filter id="cs-echo-red" color-interpolation-filters="sRGB"><feFlood flood-color="#a82e45"/><feComposite in2="SourceAlpha" operator="in"/></filter></defs>' +
    '<g id="cs-block-echo" display="none"></g>');
  const group = parent.querySelector<SVGGElement>('#cs-block-echo')!;
  const remnants = [makeTile(group, true), makeTile(group, true)];
  const specks = remnants.map(({viewport}) => {
    viewport.insertAdjacentHTML('beforeend', '<path fill="#283746" opacity=".40"/><path fill="#fff" opacity=".72"/>');
    return viewport.querySelectorAll('path');
  });
  return (cut: Cut, step: number, duration: number, letters: Tile[], back: HTMLCanvasElement, bounds: DOMRect, matrix: DOMMatrix, opacity: number) => {
    if (step < 0 || step >= duration) {
      group.setAttribute('display', 'none');
      return;
    }
    group.removeAttribute('display');
    group.style.opacity = String(step === 0 ? .60 : 1 - .72 * (step - 1) / Math.max(1, duration - 2));
    const previousCut = cuts[(cuts.indexOf(cut) + cuts.length - 1) % cuts.length];
    const jitter = [0, 4, 4, -3, -3, 2, 0][step];
    const sources = letters.length ? letters : [previousCut.tiles[1], cut.tiles[1]];
    remnants.forEach(({viewport}, i) => { viewport.style.display = i < sources.length ? '' : 'none'; });
    sources.forEach(([x, y, w, h, dx, dy, zoom], i) => {
      const width = letters.length ? w : i ? 34 : Math.min(74, w);
      const height = letters.length ? h * .84 : i ? 28 : Math.min(52, h);
      const tile: Tile = letters.length ? [
        x + 1, y + (i ? 4 : 0), width, height, -dx + jitter, -dy, 1.12, .08,
      ] : [
        x + (i ? w - 12 : 8), y + (i ? -11 : 4), width, height,
        dx - 15 + jitter, dy + 10, zoom * 1.09, .08,
      ];
      remnants[i].draw(tile, back, bounds, matrix, opacity);
      const bits = ['', ''];
      for (let n = 0; n < 16; n++) {
        const px = 2 * ((n * 17 + step * 5 + i * 3) % Math.floor(width / 2));
        const py = 2 * ((n * n + n * 5 + step * 3) % Math.floor(height / 2));
        const size = n % 5 === 0 ? 4 : 2;
        bits[n % 2] += 'M' + px + ' ' + py + 'h' + size + 'v2h-' + size + 'Z';
      }
      specks[i].forEach((path, j) => path.setAttribute('d', bits[j]));
    });
  };
}

export function welcomeInterference(root: SVGSVGElement, back: HTMLCanvasElement) {
  const group = document.createElementNS(root.namespaceURI, 'g') as SVGGElement;
  group.id = 'cs-welcome-fault';
  group.setAttribute('display', 'none');
  group.setAttribute('aria-hidden', 'true');
  group.setAttribute('pointer-events', 'none');
  root.append(group);
  const base = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  base.id = 'cs-block-shift';
  group.append(base);
  const pieces = Array.from({ length: Math.max(...cuts.map(c => c.tiles.length)) }, () => makeTile(base));
  const suffixPiece = makeTile(base);
  let suffix: ReturnType<typeof measureSuffix> | undefined;
  const echo = blockEcho(group);
  const span = welcomeCompleteFrame - logoSettledFrame;
  let previous: Cut | undefined;
  return (frame: number, reduced: boolean, refresh = true) => {
    const holding = frame > welcomeCompleteFrame;
    const age = holding ? 1 + Math.floor((frame - welcomeCompleteFrame - 1) / 2) % span : frame - logoSettledFrame;
    const cut = !reduced && cuts.find(c => age >= c.first && age <= c.last);
    if (!cut) {
      group.setAttribute('display', 'none');
      previous = undefined;
      return;
    }
    group.removeAttribute('display');
    // Hold the shifted picture for a few frames, then let the clean image
    // show through, as the translucent warning does in the reference.
    const step = holding ? (frame - welcomeCompleteFrame - 1) % (2 * span) - (cut.first - 1) * 2 : age - cut.first;
    const length = (cut.last - cut.first + 1) * (holding ? 2 : 1);
    const remaining = 1 - step / (length - 1);
    base.style.opacity = String(holding ? .32 + .52 * remaining : .22 + .78 * remaining);
    // Two short echoes in the gaps after each cut. Leave one clear frame
    // before the next burst and before the next large block displacement.
    const firstPulse = Math.max(2, Math.round(length * .23));
    const secondPulse = Math.round(length * .64);
    const delay = step < secondPulse ? firstPulse : secondPulse;
    const boundary = step < secondPulse ? secondPulse : length;
    const duration = Math.min(holding ? 5 : 3, boundary - delay - 1);
    const matrix = root.getScreenCTM(), css = back.getBoundingClientRect();
    if (!matrix || !css.width || !css.height) return;
    const opacity = Number(back.style.opacity || 1);
    suffix ??= measureSuffix(root);
    const visible = suffix.filter(glyph => glyph.path.style.visibility === 'visible');
    const target = holding ? visible.find(glyph => glyph.letter === cut.letter) : visible.at(-1);
    if (refresh || previous !== cut) {
      pieces.forEach((piece, i) => {
        const tile = cut.tiles[i];
        piece.viewport.style.display = tile ? '' : 'none';
        if (tile) piece.draw(tile, back, css, matrix, opacity);
      });
      suffixPiece.viewport.style.display = target ? '' : 'none';
      if (target) suffixPiece.draw(target.tile, back, css, matrix, opacity);
    }
    previous = cut;
    // The first echo visits the previous displacement. The second pulse
    // strikes the actual foreground strokes of c/o or m/e.
    const partner = { c: 'o', o: 'c', m: 'e', e: 'm' } as const;
    const rightPair = step >= secondPulse && target
      ? visible.filter(glyph => glyph === target || glyph.letter === partner[target.letter]).map(glyph => glyph.tile)
      : [];
    echo(cut, step - delay, duration, rightPair, back, css, matrix, opacity);
  };
}
