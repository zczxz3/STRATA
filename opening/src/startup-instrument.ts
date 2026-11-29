import { ramp, windowAt } from './frame-easing';
import { startupColumns } from './startup-columns';
import { welcomeInterference } from './welcome-interference';
import { welcomeLettering } from './welcome';
import { logoSettledFrame } from './opening-cues.json';
export function startupInstrument(
  root: SVGSVGElement,
  back: HTMLCanvasElement,
  trail: HTMLCanvasElement,
) {
  const grid = Array.from(
    { length: 9 },
    (_, i) =>
      '<rect x="' +
      (((i % 3) - 1) * 27 - 10) +
      '" y="' +
      ((Math.floor(i / 3) - 1) * 27 - 10) +
      '" width="20" height="20"/>',
  ).join('');
  const ticks = Array.from(
    { length: 16 },
    (_, i) =>
      '<path d="M0 -63v' +
      (i % 4 ? 4 : 7) +
      '" transform="rotate(' +
      i * 22.5 +
      ')" />',
  ).join('');
  const sensors = [
    'VOLUME GROUP|NORTH / 24',
    'TERMINAL ID|A7.318 / LOCAL',
    'CHANNEL|READ / WRITE',
    'CATALOGUE|INDEX ONLINE',
  ];
  root.innerHTML =
    '<g id="cs-guide" class="guide" stroke="#8394a0" opacity=".18" fill="none" stroke-width=".6"><path d="M10 83H284m-51-69v125m123 74h173m-85-83v171m244-201h211m-89-93v147M93 395h240m-83-72v194m270-325h274m-122-74v226"/></g>' +
    '<g id="cs-login"><text x="500" y="278" text-anchor="middle" font-size="19" font-weight="800">LOCAL SESSION REQUEST</text><text x="500" y="297" text-anchor="middle" font-size="12">/// VOLUME A7.318 ///</text><rect id="cs-wipe" x="375" y="262" width="250" height="18"/></g>' +
    '<g transform="translate(500 281)"><g id="cs-cells">' +
    grid +
    '</g><g id="cs-ring" fill="none" stroke="currentColor"><g id="cs-ticks" stroke-width="2">' +
    ticks +
    '</g><circle id="cs-orbit" r="29" stroke-width="2" stroke-dasharray="55 8 66 15 31 9"/><circle id="cs-arc" r="50" stroke-width="2.3"/></g><rect id="cs-core" x="-10" y="-10" width="20" height="20"/></g>' +
    '<g id="cs-init" transform="translate(617 279)"><text font-size="19" font-weight="800">VERIFYING DATA…</text><text y="18" font-size="13" font-weight="700">LOCAL I/O</text><text id="cs-count" y="101" font-size="34" font-weight="800"></text><text id="cs-frac" x="68" y="101" font-size="18" font-weight="700"></text><text y="116" font-size="10">VERIFICATION PROGRESS</text></g>' +
    '<g id="cs-check" transform="translate(617 280)"><text id="cs-check-title" font-size="19" font-weight="800"></text><text y="18" font-size="13">LOCAL ARCHIVE UNIT</text><text id="cs-dots" y="53" font-size="18">▪　▪　▪</text></g>' +
    '<g id="cs-sensors">' +
    sensors
      .map(
        (s, i) =>
          '<g transform="translate(500 ' +
          [91, 161, 389, 459][i] +
          ')"><g class="channel"><text y="-5" text-anchor="middle" font-size="9">' +
          s.split('|')[0] +
          '</text><text y="11" text-anchor="middle" font-size="12" font-weight="700">' +
          s.split('|')[1] +
          '</text><path d="M-42 15h84" stroke="currentColor" stroke-width=".6"/></g><g class="seal" fill="none" stroke="currentColor"><path d="M-19 0h11m16 0h11 M-5 0l5-5 5 5-5 5z"/></g></g>',
      )
      .join('') +
    '</g>' +
    '<g id="cs-note" transform="translate(648 428)"><rect width="324" height="59" fill="#f9fcff" stroke="#b8c3cd"/><text x="12" y="17" font-size="10" font-weight="700">▣　VOLUME NOTIFICATION</text><text x="13" y="47" font-size="20" font-weight="700">Local index mounted.</text></g>' +
    '<g id="cs-logo"><g transform="translate(-62 -54)" fill="none" stroke-linecap="square" stroke-linejoin="round"><path id="cs-logo-line" pathLength="1" stroke-dasharray="1" stroke="#12171d" stroke-width="3.5" d="M9 73 42 15h5l30 58M25 53h42M104 28c-4-12-21-17-34-9-12 8-10 19 4 26l18 8c19 9 12 29-8 30-12 0-21-5-27-14"/><path id="cs-logo-accent" pathLength="1" stroke-dasharray="1" stroke="#8e1026" stroke-width="4" d="m38 81-35-9 93-42-45 77"/></g></g>';
  const $ = (id: string) => root.querySelector<SVGElement>('#cs-' + id)!;
  const children = (id: string) => [...$(id).children] as SVGElement[];
  const opacity = (node: SVGElement, n: number) =>
    (node.style.opacity = String(n));
  const columns = startupColumns(back, trail);
  const writeWelcome = welcomeLettering($('logo'));
  const drawBlocks = welcomeInterference(root, back);
  const cells = children('cells'),
    sensorsG = children('sensors');
  const counts = [
    [136, 0],
    [153, 58.1],
    [165, 73.6],
    [180, 84.7],
    [195, 91.5],
    [210, 96.0],
    [225, 98.6],
    [239, 100],
  ];
  return {
    ready: columns.ready,
    columns,
    drawBlocks,
    draw(frame: number) {
      const f = Math.min(frame, logoSettledFrame);
      writeWelcome(frame);
      const t = f / 30,
        field = 1 - 0.82 * ramp(f, 610, 655);
      columns.draw(frame);
      back.style.opacity = String(field * (1 - ramp(f, 764, 797)));
      opacity(
        root.querySelector('.guide')!,
        (0.24 + 0.07 * Math.sin(t * 0.62)) * (1 - ramp(f, 768, 806)),
      );
      opacity($('login'), windowAt(f, 50, 65, 122, 134));
      $('wipe').setAttribute(
        'width',
        String(250 * (1 - ramp(f, 74, 86) + windowAt(f, 110, 118, 123, 132))),
      );
      opacity($('cells'), windowAt(f, 135, 143, 246, 264));
      cells.forEach((c, i) => {
        const k = (t * 1.23 - [0, 1, 2, 7, 8, 3, 6, 5, 4][i] / 8 + 30) % 1;
        opacity(
          c,
          (i === 4 ? 0 : 0.11) +
            (i === 4 ? 0 : 0.85 * Math.max((1 - k) ** 2.7, ramp(f, 232, 241))),
        );
        const s =
            (0.89 + 0.13 * (1 - k) ** 2) *
            (1 - 0.86 * ramp(f, 244 + i * 0.85, 258 + i * 0.85)),
          x = ((i % 3) - 1) * 27,
          y = (Math.floor(i / 3) - 1) * 27;
        c.setAttribute(
          'transform',
          'translate(' +
            x +
            ' ' +
            y +
            ') scale(' +
            s +
            ') translate(' +
            -x +
            ' ' +
            -y +
            ')',
        );
      });
      opacity($('init'), windowAt(f, 136, 144, 249, 260));
      let n = counts.findIndex((v) => v[0] > f);
      let v =
        n < 0
          ? 100
          : n === 0
            ? 0
            : counts[n - 1][1] +
              ((counts[n][1] - counts[n - 1][1]) * (f - counts[n - 1][0])) /
                (counts[n][0] - counts[n - 1][0]);
      const [a, b] = v.toFixed(4).split('.');
      $('count').textContent = a;
      $('frac').textContent = '.' + b;
      opacity($('core'), windowAt(f, 248, 266, 603, 616));
      $('core').setAttribute(
        'transform',
        'rotate(' + 45 * ramp(f, 252, 272) + ')',
      );
      opacity($('ring'), windowAt(f, 260, 282, 561, 579));
      const r = t - 8.9;
      $('ticks').setAttribute('transform', 'rotate(' + r * 42 + ')');
      $('orbit').setAttribute('transform', 'rotate(' + -r * 61 + ')');
      $('arc').setAttribute('transform', 'rotate(' + r * 53 + ')');
      $('arc').setAttribute(
        'stroke-dasharray',
        3 + 65 * (0.5 - 0.5 * Math.cos(r * 2.38)) ** 2 + ' 156',
      );
      opacity($('check'), windowAt(f, 250, 261, 583, 603));
      const passed = f >= 451,
        str = passed ? 'DATA VERIFIED' : 'PREPARING SYSTEM';
      $('check-title').textContent = str.slice(
        0,
        Math.ceil(str.length * ramp(f, passed ? 451 : 250, passed ? 466 : 265)),
      );
      opacity($('dots'), passed ? 0 : 0.35 + 0.35 * Math.sin(t * 3));
      sensorsG.forEach((g, i) => {
        opacity(
          g,
          windowAt(f, 274 + i * 8, 282 + i * 8, 582 + i * 3, 595 + i * 2),
        );
        const s = ramp(f, 433 + i * 5, 449 + i * 5);
        opacity(g.children[0] as SVGElement, 1 - s);
        opacity(g.children[1] as SVGElement, s);
      });
      opacity($('note'), windowAt(f, 367, 377, 450, 480));
      opacity($('logo'), windowAt(f, 622, 647, 779, 803));
      $('logo').setAttribute(
        'transform',
        'translate(' + (500 - 295 * ramp(f, 696, logoSettledFrame)) + ' 281)',
      );
      $('logo-line').style.strokeDashoffset = String(1 - ramp(f, 623, 678));
      $('logo-accent').style.strokeDashoffset = String(1 - ramp(f, 677, 714));
    },
  };
}
