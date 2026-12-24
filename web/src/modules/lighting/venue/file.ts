import type { LayerUse, PlanLayer, ShowVenue, VenueDef, VenueGeometry } from './types';

/**
 * The venue file: one venue, geometry and all, that any app can open.
 *
 * JSON, so it can be read without this code; a model's GLB rides inside it as
 * base64. The version goes up only when an older reader would get it wrong.
 */
export const VENUE_FORMAT = 'letissier/venue';
export const VENUE_VERSION = 1;

export interface VenueFile {
  format: typeof VENUE_FORMAT;
  version: number;
  venue: VenueDef;
  plan?: PlanLayer[];
  glb?: string;
}

const USES: LayerUse[] = ['lines', 'walls', 'platform', 'hidden'];
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim() ? v.slice(0, 200) : fallback);
const within = (v: unknown, fallback: number, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

/** A venue's settings made safe to draw from, or null when there is no saying which venue it is. */
export function normaliseVenueDef(raw: unknown): VenueDef | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || !raw.id) return null;
  const origin = Array.isArray(raw.origin) ? raw.origin : [];
  return {
    id: raw.id,
    name: text(raw.name, 'Venue'),
    kind: raw.kind === 'model' ? 'model' : 'plan',
    fileName: text(raw.fileName, ''),
    metresPerUnit: within(raw.metresPerUnit, 1, 1e-6, 1e4),
    origin: [within(origin[0], 0, -1e12, 1e12), within(origin[1], 0, -1e12, 1e12)],
    zUp: raw.zUp === true,
    layers: (Array.isArray(raw.layers) ? raw.layers : []).filter(isObject).map((l) => ({
      name: typeof l.name === 'string' ? l.name : '0',
      use: USES.includes(l.use as LayerUse) ? (l.use as LayerUse) : 'lines',
      height: within(l.height, 4, 0.01, 200),
    })),
  };
}

export function normaliseShowVenue(raw: unknown): ShowVenue | null {
  if (!isObject(raw)) return null;
  const def = normaliseVenueDef(raw.def);
  if (!def) return null;
  const p = isObject(raw.placement) ? raw.placement : {};
  return {
    def,
    placement: {
      x: within(p.x, 0, -5000, 5000),
      z: within(p.z, 0, -5000, 5000),
      elevation: within(p.elevation, 0, -200, 200),
      rotation: within(p.rotation, 0, -360, 360),
    },
    opacity: within(raw.opacity, 0.4, 0.05, 1),
  };
}

function toBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  return btoa(parts.join(''));
}

function fromBase64(encoded: string): ArrayBuffer {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export function packVenue(venue: VenueDef, geometry: VenueGeometry): VenueFile {
  return {
    format: VENUE_FORMAT,
    version: VENUE_VERSION,
    venue,
    ...(geometry.kind === 'plan' ? { plan: geometry.layers } : { glb: toBase64(geometry.glb) }),
  };
}

export function unpackVenue(raw: unknown): { def: VenueDef; geometry: VenueGeometry } {
  if (!isObject(raw) || raw.format !== VENUE_FORMAT) throw new Error('That file is not a venue.');
  if (typeof raw.version !== 'number' || raw.version > VENUE_VERSION) {
    throw new Error('That venue was saved by a newer version of the app. Reload this page to update, then try again.');
  }
  const def = normaliseVenueDef(raw.venue);
  if (!def) throw new Error('That venue file is damaged: it has no venue in it.');
  if (def.kind === 'model') {
    if (typeof raw.glb !== 'string') throw new Error('That venue file is damaged: its model is missing.');
    return { def, geometry: { kind: 'model', glb: fromBase64(raw.glb) } };
  }
  if (!Array.isArray(raw.plan)) throw new Error('That venue file is damaged: its drawing is missing.');
  const layers: PlanLayer[] = raw.plan.filter(isObject).map((l) => ({
    name: typeof l.name === 'string' ? l.name : '0',
    lines: (Array.isArray(l.lines) ? l.lines : [])
      .filter((x): x is { points: number[]; closed?: unknown } =>
        isObject(x) && Array.isArray(x.points) && x.points.length % 2 === 0 && x.points.every(Number.isFinite))
      .map((x) => ({ points: x.points, closed: x.closed === true })),
  }));
  return { def, geometry: { kind: 'plan', layers } };
}
