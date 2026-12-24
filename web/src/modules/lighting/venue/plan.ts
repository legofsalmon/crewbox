import type { LayerUse, PlanLayer, PlanLine, VenueDef } from './types';

export interface Extent {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** The box round the layers that are shown, in the drawing's units, or null if nothing is. */
export function planExtent(layers: PlanLayer[], shown: (name: string) => boolean): Extent | null {
  const e: Extent = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const layer of layers) {
    if (!shown(layer.name)) continue;
    for (const { points } of layer.lines) {
      for (let i = 0; i < points.length; i += 2) {
        if (points[i] < e.minX) e.minX = points[i];
        if (points[i] > e.maxX) e.maxX = points[i];
        if (points[i + 1] < e.minY) e.minY = points[i + 1];
        if (points[i + 1] > e.maxY) e.maxY = points[i + 1];
      }
    }
  }
  return e.minX <= e.maxX ? e : null;
}

export const shownIn = (def: Pick<VenueDef, 'layers'>) => {
  const hidden = new Set(def.layers.filter((l) => l.use === 'hidden').map((l) => l.name));
  return (name: string) => !hidden.has(name);
};

export const middleOf = (e: Extent): [number, number] => [(e.minX + e.maxX) / 2, (e.minY + e.maxY) / 2];

/** A guess for a drawing that does not say its units: no building is a kilometre of metres. */
export const guessUnits = (e: Extent | null) => (e && Math.max(e.maxX - e.minX, e.maxY - e.minY) > 1000 ? 0.001 : 1);

/** What a layer's name says it is, so a well-kept drawing stands up by itself. */
export function guessUse(name: string): { use: LayerUse; height: number } {
  if (/dim|text|anno|title|note|hatch|defpoints|viewport|grid/i.test(name)) return { use: 'lines', height: 4 };
  if (/wall|mauer|wand|muro|\bmur\b|partition/i.test(name)) return { use: 'walls', height: 4 };
  if (/stage|b(ü|ue)hne|sc(è|e)ne|podium|platform/i.test(name)) return { use: 'platform', height: 1.2 };
  return { use: 'lines', height: 4 };
}

/**
 * The closed shapes on a layer, joining loose lines end to end first: a
 * stage is as often four separate lines as one closed polyline.
 */
export function closedShapes(lines: PlanLine[], tolerance: number): number[][] {
  const out: number[][] = [];
  const open: number[][] = [];
  const same = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by) <= tolerance;
  for (const { points, closed } of lines) {
    const n = points.length;
    if (n < 4) continue;
    if (closed || (n >= 8 && same(points[0], points[1], points[n - 2], points[n - 1]))) out.push(closed ? points : points.slice(0, -2));
    else open.push(points);
  }

  // Loose ends by where they are, so finding the next line is a look-up.
  const cell = (v: number) => Math.floor(v / tolerance);
  const ends = new Map<string, Array<{ line: number; atEnd: boolean }>>();
  open.forEach((p, line) => {
    for (const atEnd of [false, true]) {
      const i = atEnd ? p.length - 2 : 0;
      const key = `${cell(p[i])},${cell(p[i + 1])}`;
      const here = ends.get(key);
      if (here) here.push({ line, atEnd });
      else ends.set(key, [{ line, atEnd }]);
    }
  });
  const used = new Set<number>();
  const next = (x: number, y: number) => {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const end of ends.get(`${cell(x) + dx},${cell(y) + dy}`) ?? []) {
          const p = open[end.line];
          const i = end.atEnd ? p.length - 2 : 0;
          if (!used.has(end.line) && same(x, y, p[i], p[i + 1])) return end;
        }
      }
    }
    return null;
  };
  open.forEach((first, i) => {
    if (used.has(i)) return;
    used.add(i);
    const chain = [...first];
    for (;;) {
      const n = chain.length;
      if (n >= 8 && same(chain[0], chain[1], chain[n - 2], chain[n - 1])) {
        out.push(chain.slice(0, -2));
        return;
      }
      const end = next(chain[n - 2], chain[n - 1]);
      if (!end) return;
      used.add(end.line);
      const p = open[end.line];
      if (end.atEnd) for (let k = p.length - 4; k >= 0; k -= 2) chain.push(p[k], p[k + 1]);
      else for (let k = 2; k < p.length; k++) chain.push(p[k]);
    }
  });
  return out.filter((p) => p.length >= 6);
}
