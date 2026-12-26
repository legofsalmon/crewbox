import { DwgReader } from '@node-projects/acad-ts';
import { UNITS, layOut, type Block, type DxfPlan, type Entity, type Pair } from './dxf';

/**
 * Reads the linework of a DWG, on this device: nothing is sent anywhere.
 *
 * The library takes the file apart; its objects are handed over as the DXF
 * entities they would be saved as, so a drawing comes out the same whichever
 * of the two it arrives as. Going by way of DXF text would do it too, but a
 * 6 MB drawing then needs 2 GB of memory.
 *
 * Plain JavaScript on purpose: the readers built on LibreDWG are GPL, and need
 * WebAssembly, which Session Hire's page does not allow.
 */

/** Only what is read here; the library's own classes are far wider. */
interface Point {
  x: number;
  y: number;
}
interface CadVertex {
  location: Point;
  bulge?: number;
  flags?: number;
}
interface CadBlock {
  handle: number;
  entities: Iterable<CadEntity>;
  blockEntity: { basePoint: Point };
}
interface CadEntity {
  objectName: string;
  layer: { name: string };
  isInvisible: boolean;
  normal?: Point & { z: number };
  flags?: number;
}

const point = (code: number, p: Point): Pair[] => [[code, String(p.x)], [code + 10, String(p.y)]];
const value = (code: number, n: number): Pair => [code, String(n)];
const DEGREES = 180 / Math.PI;

/** Writing, dimensions, shading and pictures: left out of a DXF too, so not worth a warning. */
const LEFT_OUT = new Set([
  'TEXT', 'MTEXT', 'ATTRIB', 'ATTDEF', 'DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'LEADER', 'MULTILEADER', 'TOLERANCE', 'ACAD_TABLE', 'HATCH', 'POINT',
  'SHAPE', 'RAY', 'XLINE', 'VIEWPORT', 'IMAGE', 'WIPEOUT', 'PDFUNDERLAY', 'DWFUNDERLAY', 'DGNUNDERLAY', 'OLE2FRAME', 'OLEFRAME', 'LIGHT', 'SUN', 'SEQEND', 'BLOCK', 'ENDBLK',
]);

/** What a DXF would say about it, or null for something with no lines of its own. */
function codesOf(e: CadEntity): Pair[] | null {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- which fields it has goes by its name, not its class
  const o = e as any;
  switch (e.objectName) {
    case 'LINE':
      return [...point(10, o.startPoint), ...point(11, o.endPoint)];
    case 'LWPOLYLINE':
      return [value(70, o.flags), ...(o.vertices as CadVertex[]).flatMap((v) => [...point(10, v.location), value(42, v.bulge ?? 0)])];
    case 'POLYLINE':
      return [value(70, o.flags)];
    case 'CIRCLE':
      return [...point(10, o.center), value(40, o.radius)];
    case 'ARC':
      return [...point(10, o.center), value(40, o.radius), value(50, o.startAngle * DEGREES), value(51, o.endAngle * DEGREES)];
    case 'ELLIPSE':
      return [...point(10, o.center), ...point(11, o.majorAxisEndPoint), value(40, o.radiusRatio), value(41, o.startParameter), value(42, o.endParameter)];
    case 'SPLINE': {
      // Drawn through points, it may be kept as those alone, and the curve has to be worked out.
      if (!o.controlPoints.length && o.fitPoints.length > 1) {
        try {
          o.updateFromFitPoints();
        } catch {
          // Straight lines between them, then.
        }
      }
      return [
        value(70, o.flags),
        value(71, o.degree),
        ...(o.knots as number[]).map((k) => value(40, k)),
        ...(o.controlPoints as Point[]).flatMap((p) => point(10, p)),
        ...(o.weights as number[]).map((w) => value(41, w)),
        ...(o.fitPoints as Point[]).flatMap((p) => point(11, p)),
      ];
    }
    case '3DFACE':
    case 'SOLID':
    case 'TRACE':
      return [o.firstCorner, o.secondCorner, o.thirdCorner, o.fourthCorner].flatMap((p: Point, i) => point(10 + i, p));
    case 'MLINE':
      return [
        value(71, o.flags),
        ...(o.vertices as Array<{ position: Point; miter: Point; segments: Array<{ parameters: number[] }> }>).flatMap((v) => [
          ...point(11, v.position),
          ...point(13, v.miter),
          ...v.segments.flatMap((s): Pair[] => [value(74, s.parameters.length), ...(s.parameters.length ? [value(41, s.parameters[0])] : [])]),
        ]),
      ];
    case 'INSERT':
      return [
        [2, String(o.block?.handle ?? '')],
        ...point(10, o.insertPoint),
        value(41, o.xScale),
        value(42, o.yScale),
        value(50, o.rotation * DEGREES),
        value(70, o.columnCount),
        value(71, o.rowCount),
        value(44, o.columnSpacing),
        value(45, o.rowSpacing),
      ];
    default:
      return null;
  }
}

function* entitiesOf(list: Iterable<CadEntity>): Generator<Entity> {
  for (const e of list) {
    const codes = codesOf(e);
    if (!codes && LEFT_OUT.has(e.objectName)) continue;
    const pairs: Pair[] = [[8, e.layer?.name ?? '0'], ...(codes ?? [])];
    if (e.normal) pairs.push(value(230, e.normal.z));
    if (e.isInvisible) pairs.push([60, '1']);
    // Anything else is a solid, or a wall or door from an add-on to AutoCAD: counted, so it is never lost without a word.
    const entity: Entity = { type: codes ? e.objectName : '3DSOLID', pairs };
    if (e.objectName === 'POLYLINE') {
      entity.vertices = [...(e as CadEntity & { vertices: Iterable<CadVertex> }).vertices].map((v) => ({
        type: 'VERTEX',
        pairs: [...point(10, v.location), value(42, v.bulge ?? 0), value(70, v.flags ?? 0)],
      }));
    }
    yield entity;
  }
}

/**
 * R13, of 1994, on. The library reads older ones too, but by the names of its
 * classes, which are shortened when an app is built, and then its arcs come
 * out wrong. Better to say so than to draw them wrong.
 */
const OLDEST = 1012;

export function parseDwg(bytes: ArrayBuffer): DxfPlan {
  const version = /^AC(\d{4})/.exec(new TextDecoder('latin1').decode(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 6))))?.[1];
  if (!version || Number(version) < OLDEST) {
    throw new Error('That DWG is in a format from before 1994, too old to read here. Open it in your CAD software, save it as a DXF, and import that.');
  }
  try {
    const doc = DwgReader.readFromStream(bytes, () => {});
    const records = new Map<string, CadBlock>();
    for (const b of (doc.blockRecords ?? []) as unknown as Iterable<CadBlock>) records.set(String(b.handle), b);
    const blocks = new Map<string, Block>();
    return layOut({
      metresPerUnit: UNITS[Number(doc.header?.insUnits)] ?? null,
      off: new Set([...(doc.layers ?? [])].filter((l) => !l.isOn || (l.layerFlags & 1) === 1).map((l) => l.name)),
      // Taken apart when first used, as most drawings carry blocks nothing in them does.
      block: (handle) => {
        const record = records.get(handle);
        if (!record) return undefined;
        let block = blocks.get(handle);
        if (!block) {
          const { x, y } = record.blockEntity.basePoint;
          blocks.set(handle, (block = { base: [x, y], entities: [...entitiesOf(record.entities)] }));
        }
        return block;
      },
      drawn: () => entitiesOf((doc.modelSpace?.entities ?? []) as unknown as Iterable<CadEntity>),
    });
  } catch {
    // What the library says is about bits and sections, no help to whoever has the file.
    throw new Error('That DWG could not be read: it may be damaged or locked with a password. Save it as a DXF from your CAD software and import that.');
  }
}
