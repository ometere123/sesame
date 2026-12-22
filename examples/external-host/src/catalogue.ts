/**
 * What the library says about its shelf in public: titles, a line about each and a cover drawn
 * here. The texts themselves are not in this application. They are held by the gate service and
 * come only against an access grant.
 */
export interface Publication {
  /** The resource identifier in the gate's policy. */
  id: string;
  title: string;
  category: string;
  blurb: string;
  minutes: number;
  tone: 'ink' | 'moss' | 'sea' | 'dusk';
}

export const PUBLICATIONS: readonly Publication[] = [
  { id: 'field-notes', title: 'Field notes for members', category: 'From the desk', blurb: 'A short letter about what this library knows of you, which is very little.', minutes: 1, tone: 'ink' },
  { id: 'hedgerow-year', title: 'A year along one hedge', category: 'Natural history', blurb: 'Two hundred paces of hawthorn and ivy, visited through four seasons.', minutes: 3, tone: 'moss' },
  { id: 'tide-line', title: 'Reading the tide line', category: 'Coast', blurb: 'What the sea leaves behind, sorted by the way each thing floats.', minutes: 3, tone: 'sea' },
  { id: 'night-walking', title: 'After dark: a night-walking notebook', category: 'Night', blurb: 'How to see with the torch in your pocket, and what you hear first.', minutes: 3, tone: 'dusk' }
];

const NS = 'http://www.w3.org/2000/svg';
function shape(tag: string, attributes: Record<string, string | number>): SVGElement {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

const line = (d: string, width = 1.5, opacity = 0.85) => shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': width, 'stroke-linecap': 'round', opacity });
const dot = (cx: number, cy: number, r: number, opacity = 0.9) => shape('circle', { cx, cy, r, fill: 'currentColor', opacity });

/** One drawn motif per publication. Decorative: the title beside it says what it is. */
function motif(id: string): SVGElement[] {
  if (id === 'hedgerow-year') {
    const stems = [34, 62, 90, 118].flatMap((x, i) => [
      line(`M${x} 188 C${x - 6} 150 ${x + 10} 132 ${x + (i % 2 ? -4 : 8)} 82`),
      line(`M${x + 2} 148 q${i % 2 ? -18 : 18} -10 ${i % 2 ? -22 : 24} -30`, 1.2),
      line(`M${x + 1} 122 q${i % 2 ? 16 : -16} -6 ${i % 2 ? 20 : -22} -24`, 1.2)
    ]);
    const berries = [[52, 112], [44, 120], [104, 98], [112, 104], [82, 78], [126, 120], [22, 126]].map(([x, y]) => dot(x!, y!, 3.4));
    return [...stems, ...berries];
  }
  if (id === 'tide-line') {
    const waves = [92, 108, 124, 140, 156, 172].map((y, i) => line(`M8 ${y} q18 ${i % 2 ? 9 : -9} 36 0 t36 0 t36 0 t36 0`, 1.4, 0.35 + i * 0.11));
    return [shape('circle', { cx: 108, cy: 62, r: 17, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5 }), ...waves, dot(36, 150, 3), dot(94, 166, 2.2)];
  }
  if (id === 'night-walking') {
    const stars = [[26, 68], [48, 96], [70, 58], [112, 112], [128, 66], [34, 128], [90, 132], [58, 150]].map(([x, y], i) => dot(x!, y!, i % 3 === 0 ? 2.4 : 1.4));
    return [line('M98 52 a26 26 0 1 0 22 38 a20 20 0 1 1 -22 -38 Z'), ...stars, line('M6 186 q34 -34 72 -12 t72 -10', 1.6)];
  }
  return [
    line('M75 188 C74 150 74 110 76 62', 1.6),
    line('M76 70 C52 78 42 104 56 128 C72 118 80 96 76 70 Z'),
    line('M76 70 C100 80 110 108 95 134 C80 122 72 96 76 70 Z'),
    ...[92, 106, 120].flatMap((y) => [line(`M75 ${y} l-13 -10`, 1, 0.6), line(`M75 ${y + 6} l14 -10`, 1, 0.6)])
  ];
}

export function cover(publication: Publication): SVGSVGElement {
  const svg = shape('svg', { viewBox: '0 0 150 200', 'aria-hidden': 'true', focusable: 'false', class: `cover cover--${publication.tone}` }) as SVGSVGElement;
  svg.append(shape('rect', { width: 150, height: 200, rx: 3, class: 'cover__ground' }), shape('rect', { x: 9, y: 9, width: 132, height: 182, fill: 'none', stroke: 'currentColor', 'stroke-width': 0.6, opacity: 0.45 }));
  const category = shape('text', { x: 75, y: 31, 'text-anchor': 'middle', class: 'cover__category', fill: 'currentColor' });
  category.textContent = publication.category.toUpperCase();
  svg.append(category, ...motif(publication.id));
  return svg;
}
