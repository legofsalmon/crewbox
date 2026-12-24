import type { PlanLayer, PlanLine } from './types';

/**
 * Reads the linework of a DXF drawing.
 *
 * Only what draws a line in plan: lines, polylines, arcs, circles, ellipses,
 * splines, faces' edges, and blocks made of them. Text, dimensions and
 * hatching are left out. Solids are ACIS data that only CAD can open, so they
 * are counted and reported, never silently lost.
 */
export interface DxfPlan {
  layers: Array<PlanLayer & { off: boolean }>;
  /** Metres in a drawing unit, or null when the file does not say. */
  metresPerUnit: number | null;
  /** 3D objects that could not be read. */
  solids: number;
  /** There was more than this will draw, so the rest was left out. */
  truncated: boolean;
}

/** $INSUNITS codes worth knowing. */
const UNITS: Record<number, number> = {
  1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1, 7: 1000, 10: 0.9144, 14: 0.1, 21: 1200 / 3937,
};

const MAX_POINTS = 600_000;
/** Blocks inside blocks repeated by arrays can multiply without end. */
const MAX_STEPS = 2_000_000;
const MAX_DEPTH = 16;

type Pair = [code: number, value: string];
interface Entity {
  type: string;
  pairs: Pair[];
  vertices?: Entity[];
}
interface Block {
  base: [number, number];
  entities: Entity[];
}

/** x' = a·x + c·y + e, y' = b·x + d·y + f */
type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const FLIPPED: Matrix = [-1, 0, 0, 1, 0, 0];
const times = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

const str = (e: Entity, code: number) => e.pairs.find((p) => p[0] === code)?.[1];
const num = (e: Entity, code: number, fallback = 0) => {
  const n = Number.parseFloat(str(e, code) ?? '');
  return Number.isFinite(n) ? n : fallback;
};
const all = (e: Entity, code: number) => e.pairs.filter((p) => p[0] === code).map((p) => Number.parseFloat(p[1]) || 0);

/** Layer names outside ASCII are written as \U+00E9 in older files. */
const unescapeName = (s: string) => s.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16)));

/** Points round an arc, a point every 7.5 degrees or so. */
function sweep(from: number, turn: number, at: (angle: number) => [number, number]): number[] {
  const steps = Math.max(2, Math.ceil(Math.abs(turn) / (Math.PI / 24)));
  const out: number[] = [];
  for (let i = 0; i <= steps; i++) out.push(...at(from + (turn * i) / steps));
  return out;
}

/** Vertices with bulges, as a run of points; a bulge is the tangent of a quarter of its arc's angle. */
function bulged(vertices: Array<[number, number, number]>, closed: boolean): number[] {
  const out: number[] = [];
  const count = vertices.length;
  for (let i = 0; i < count; i++) {
    const [x1, y1, b] = vertices[i];
    out.push(x1, y1);
    if (!b || (i === count - 1 && !closed)) continue;
    const [x2, y2] = vertices[(i + 1) % count];
    const k = (1 - b * b) / (4 * b);
    const cx = (x1 + x2) / 2 - (y2 - y1) * k;
    const cy = (y1 + y2) / 2 + (x2 - x1) * k;
    const r = Math.hypot(x1 - cx, y1 - cy);
    const arc = sweep(Math.atan2(y1 - cy, x1 - cx), 4 * Math.atan(b), (a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    // Its ends are the vertices themselves.
    out.push(...arc.slice(2, -2));
  }
  return out;
}

function spline(e: Entity): number[] {
  const degree = num(e, 71, 3);
  const knots = all(e, 40);
  const xs = all(e, 10);
  const ys = all(e, 20);
  const weights = all(e, 41);
  const n = xs.length;
  if (degree < 1 || degree > 10 || n <= degree || knots.length < n + degree + 1) {
    const fx = all(e, 11);
    const fy = all(e, 21);
    return fx.flatMap((x, i) => [x, fy[i] ?? 0]);
  }
  const start = knots[degree];
  const end = knots[n];
  const steps = Math.min(400, (n - degree) * 8);
  const out: number[] = [];
  let span = degree;
  for (let s = 0; s <= steps; s++) {
    const t = start + ((end - start) * s) / steps;
    while (span < n - 1 && t >= knots[span + 1]) span++;
    const d: number[][] = [];
    for (let j = 0; j <= degree; j++) {
      const i = span - degree + j;
      const w = weights[i] || 1;
      d.push([xs[i] * w, ys[i] * w, w]);
    }
    for (let r = 1; r <= degree; r++) {
      for (let j = degree; j >= r; j--) {
        const i = span - degree + j;
        const gap = knots[i + degree - r + 1] - knots[i];
        const a = gap ? (t - knots[i]) / gap : 0;
        d[j] = d[j].map((v, k) => (1 - a) * d[j - 1][k] + a * v);
      }
    }
    const [x, y, w] = d[degree];
    out.push(x / w, y / w);
  }
  return out;
}

/** One entity's own linework, before the block it is in places it. */
function linesOf(e: Entity): PlanLine[] {
  const one = (points: number[], closed = false): PlanLine[] => (points.length >= 4 ? [{ points, closed }] : []);
  switch (e.type) {
    case 'LINE':
      return one([num(e, 10), num(e, 20), num(e, 11), num(e, 21)]);
    case 'LWPOLYLINE': {
      const vertices: Array<[number, number, number]> = [];
      for (const [code, value] of e.pairs) {
        const v = Number.parseFloat(value) || 0;
        if (code === 10) vertices.push([v, 0, 0]);
        else if (code === 20 && vertices.length) vertices[vertices.length - 1][1] = v;
        else if (code === 42 && vertices.length) vertices[vertices.length - 1][2] = v;
      }
      const closed = (num(e, 70) & 1) === 1;
      return one(bulged(vertices, closed), closed);
    }
    case 'POLYLINE': {
      const closed = (num(e, 70) & 1) === 1;
      const vertices = (e.vertices ?? [])
        // The frame a smoothed polyline was pulled from is not part of the line.
        .filter((v) => !(num(v, 70) & 16))
        .map((v): [number, number, number] => [num(v, 10), num(v, 20), num(v, 42)]);
      return one(bulged(vertices, closed), closed);
    }
    case 'CIRCLE':
    case 'ARC': {
      const [x, y, r] = [num(e, 10), num(e, 20), num(e, 40)];
      const at = (a: number): [number, number] => [x + r * Math.cos(a), y + r * Math.sin(a)];
      if (e.type === 'CIRCLE') return one(sweep(0, Math.PI * 2, at).slice(0, -2), true);
      const from = (num(e, 50) * Math.PI) / 180;
      let turn = (num(e, 51) * Math.PI) / 180 - from;
      while (turn <= 0) turn += Math.PI * 2;
      return one(sweep(from, turn, at));
    }
    case 'ELLIPSE': {
      const [cx, cy, mx, my, ratio] = [num(e, 10), num(e, 20), num(e, 11), num(e, 21), num(e, 40, 1)];
      const side = num(e, 230, 1) < 0 ? -1 : 1;
      const from = num(e, 41);
      let turn = num(e, 42, Math.PI * 2) - from;
      while (turn <= 0) turn += Math.PI * 2;
      const whole = turn > Math.PI * 2 - 1e-6;
      const points = sweep(from, turn, (a) => [
        cx + mx * Math.cos(a) - side * my * ratio * Math.sin(a),
        cy + my * Math.cos(a) + side * mx * ratio * Math.sin(a),
      ]);
      return one(whole ? points.slice(0, -2) : points, whole);
    }
    case 'SPLINE':
      return one(spline(e), (num(e, 70) & 1) === 1);
    case '3DFACE':
    case 'SOLID':
    case 'TRACE': {
      const p = [0, 1, 2, 3].map((i) => [num(e, 10 + i, num(e, 12)), num(e, 20 + i, num(e, 22))]);
      // A SOLID's corners are written in a Z, not round the edge.
      const order = e.type === '3DFACE' ? [0, 1, 2, 3] : [0, 1, 3, 2];
      return one(order.flatMap((i) => p[i]), true);
    }
    default:
      return [];
  }
}

const SOLIDS = new Set(['3DSOLID', 'BODY', 'REGION', 'SURFACE', 'EXTRUDEDSURFACE', 'LOFTEDSURFACE', 'REVOLVEDSURFACE', 'SWEPTSURFACE', 'PLANESURFACE', 'NURBSURFACE', 'MESH', 'ACAD_PROXY_ENTITY']);
/** These are written in their own plane, which a negative z axis turns over. */
const OWN_PLANE = new Set(['LWPOLYLINE', 'POLYLINE', 'CIRCLE', 'ARC', 'INSERT', 'SOLID', 'TRACE']);

/** Text of a DXF, whichever way its letters are stored. */
export function decodeDxf(bytes: ArrayBuffer): string {
  const head = new TextDecoder('latin1').decode(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 32)));
  if (head.startsWith('AutoCAD Binary DXF')) {
    throw new Error('This is a binary DXF. Save it again as an ASCII (text) DXF and import that.');
  }
  if (/^AC10\d\d/.test(head)) throw new Error('This is a DWG inside. Save it as a DXF from your CAD software and import that.');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export function parseDxf(text: string): DxfPlan {
  const rows = text.split(/\r\n|\r|\n/);
  let at = 0;
  const peek = (): Pair | null => (at + 1 < rows.length ? [Number.parseInt(rows[at], 10), rows[at + 1].trim()] : null);
  const take = () => {
    const pair = peek();
    at += 2;
    return pair;
  };
  /** The codes that follow a 0, up to the next 0. */
  const body = (type: string): Entity => {
    const pairs: Pair[] = [];
    for (let p = peek(); p && p[0] !== 0; p = peek()) {
      pairs.push(p);
      at += 2;
    }
    return { type, pairs };
  };
  /** Entities up to whatever ends the list. */
  const entities = (end: string): Entity[] => {
    const out: Entity[] = [];
    for (let p = peek(); p; p = peek()) {
      if (p[0] === 0 && (p[1] === end || p[1] === 'EOF')) break;
      at += 2;
      if (p[0] !== 0) continue;
      const e = body(p[1]);
      if (e.type === 'VERTEX') out[out.length - 1]?.vertices?.push(e);
      else if (e.type !== 'SEQEND') {
        if (e.type === 'POLYLINE') e.vertices = [];
        out.push(e);
      }
    }
    return out;
  };

  let metresPerUnit: number | null = null;
  const off = new Set<string>();
  const blocks = new Map<string, Block>();
  let drawn: Entity[] = [];
  let sections = 0;

  for (let p = take(); p; p = take()) {
    if (p[0] !== 0 || p[1] !== 'SECTION') continue;
    const name = take()?.[1];
    sections++;
    if (name === 'HEADER') {
      for (let h = peek(); h && !(h[0] === 0 && h[1] === 'ENDSEC'); h = peek()) {
        at += 2;
        if (h[0] === 9 && h[1] === '$INSUNITS') metresPerUnit = UNITS[Number.parseInt(peek()?.[1] ?? '', 10)] ?? null;
      }
    } else if (name === 'TABLES') {
      for (const e of entities('ENDSEC')) {
        // Frozen, or switched off, which is written as a negative colour.
        if (e.type === 'LAYER' && ((num(e, 70) & 1) === 1 || num(e, 62, 7) < 0)) off.add(unescapeName(str(e, 2) ?? ''));
      }
    } else if (name === 'BLOCKS') {
      for (let b = peek(); b && !(b[0] === 0 && (b[1] === 'ENDSEC' || b[1] === 'EOF')); b = peek()) {
        at += 2;
        if (b[0] !== 0 || b[1] !== 'BLOCK') continue;
        const head = body('BLOCK');
        blocks.set((str(head, 2) ?? '').toUpperCase(), { base: [num(head, 10), num(head, 20)], entities: entities('ENDBLK') });
      }
    } else if (name === 'ENTITIES') {
      drawn = entities('ENDSEC');
    }
  }
  if (!sections) throw new Error('That file does not read as a DXF drawing.');

  const layers = new Map<string, PlanLine[]>();
  let solids = 0;
  let points = 0;
  let steps = 0;
  let truncated = false;

  const place = (list: Entity[], m: Matrix, inherited: string | null, depth: number) => {
    for (const e of list) {
      if (points > MAX_POINTS || ++steps > MAX_STEPS) {
        truncated = true;
        return;
      }
      // Paper space is the printed sheet, not the building; 60 is "invisible".
      if (num(e, 67) === 1 || num(e, 60) === 1) continue;
      const own = unescapeName(str(e, 8) ?? '0');
      // Layer 0 in a block means whichever layer the block was put on.
      const layer = own === '0' && inherited !== null ? inherited : own;
      if (SOLIDS.has(e.type) || (e.type === 'POLYLINE' && num(e, 70) & (16 | 64))) {
        solids++;
        continue;
      }
      const turned = OWN_PLANE.has(e.type) && num(e, 230, 1) < 0 ? times(m, FLIPPED) : m;

      if (e.type === 'INSERT') {
        const block = blocks.get((str(e, 2) ?? '').toUpperCase());
        if (!block || depth >= MAX_DEPTH) continue;
        const a = (num(e, 50) * Math.PI) / 180;
        const [cos, sin, sx, sy] = [Math.cos(a), Math.sin(a), num(e, 41, 1), num(e, 42, 1)];
        const cols = Math.max(1, num(e, 70, 1));
        const lines = Math.max(1, num(e, 71, 1));
        for (let r = 0; r < lines && !truncated; r++) {
          for (let c = 0; c < cols && !truncated; c++) {
            const dx = c * num(e, 44);
            const dy = r * num(e, 45);
            const put: Matrix = [cos * sx, sin * sx, -sin * sy, cos * sy, num(e, 10) + dx * cos - dy * sin, num(e, 20) + dx * sin + dy * cos];
            place(block.entities, times(times(turned, put), [1, 0, 0, 1, -block.base[0], -block.base[1]]), layer, depth + 1);
            if (++steps > MAX_STEPS) truncated = true;
          }
        }
        continue;
      }

      for (const line of linesOf(e)) {
        const out: number[] = new Array(line.points.length);
        for (let i = 0; i < line.points.length; i += 2) {
          const [x, y] = [line.points[i], line.points[i + 1]];
          out[i] = Math.round((turned[0] * x + turned[2] * y + turned[4]) * 1e4) / 1e4;
          out[i + 1] = Math.round((turned[1] * x + turned[3] * y + turned[5]) * 1e4) / 1e4;
        }
        if (!out.every(Number.isFinite)) continue;
        points += out.length / 2;
        const into = layers.get(layer);
        if (into) into.push({ points: out, closed: line.closed });
        else layers.set(layer, [{ points: out, closed: line.closed }]);
      }
    }
  };
  place(drawn, IDENTITY, null, 0);

  return {
    layers: [...layers].map(([name, lines]) => ({ name, lines, off: off.has(name) })).sort((a, b) => a.name.localeCompare(b.name)),
    metresPerUnit,
    solids,
    truncated,
  };
}
