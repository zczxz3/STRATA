import { ramp } from './frame-easing';
import { logoSettledFrame, welcomeCompleteFrame } from './opening-cues.json';

// Open centreline paths let the letters follow the same pen as the AS mark.
const e = 'M2 -14H26C26 -23 22 -29 15 -29C7 -29 2 -22 2 -14C2 -5 8 1 16 1Q23 1 27 -4';
const letters: [number, string][] = [
  [0, 'M1 -29L9 0L18 -24L27 0L35 -29'],
  [41, e],
  [76, 'M3 -45V-6Q3 0 9 0'],
  [93, 'M26 -25Q22 -29 16 -29C8 -29 2 -23 2 -14C2 -5 8 1 16 1Q23 1 27 -4'],
  [128, 'M16 -29C8 -29 2 -23 2 -14C2 -5 8 1 16 1C24 1 30 -5 30 -14C30 -23 24 -29 16 -29Z'],
  [166, 'M2 0V-28M2 -16C3 -32 22 -34 22 -18V0M22 -16C23 -32 42 -34 42 -18V0'],
  [216, e],
];

export function welcomeLettering(logo: SVGElement) {
  logo.insertAdjacentHTML('beforeend',
    '<defs><filter id="cs-welcome-shadow" filterUnits="userSpaceOnUse" x="-14" y="-60" width="276" height="82" color-interpolation-filters="sRGB">' +
    '<feDropShadow dx="1.3" dy="3.3" stdDeviation="2.1" flood-color="#263849" flood-opacity=".42"/></filter></defs>' +
    '<g id="cs-welcome" transform="translate(76 18) scale(1.25)" filter="url(#cs-welcome-shadow)" fill="none" stroke="#12171d" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" visibility="hidden"><title>welcome</title>' +
    letters.map(([x, path]) =>
      '<path transform="translate(' + x + ' 0)" pathLength="1" stroke-dasharray="1" d="' + path + '"/>'
    ).join('') + '</g>');
  const word = logo.querySelector<SVGGElement>('#cs-welcome')!;
  let total = 0;
  const strokes = Array.from(word.querySelectorAll('path'), path => {
    const start = total, length = path.getTotalLength();
    total += length;
    return { path, start, length };
  });
  return (frame: number) => {
    const written = ramp(frame, logoSettledFrame, welcomeCompleteFrame);
    const distance = total * written;
    word.setAttribute('visibility', distance > 0 ? 'visible' : 'hidden');
    for (const {path, start, length} of strokes) {
      const progress = Math.min(1, Math.max(0, (distance - start) / length));
      path.style.visibility = progress > 0 ? 'visible' : 'hidden';
      path.style.strokeDashoffset = String(1 - progress);
    }
  };
}
