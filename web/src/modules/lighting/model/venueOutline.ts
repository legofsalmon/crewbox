import { closedShapes } from '../venue/plan'
import type { ImportedVenue } from '../venue/importVenue'
import type { PlanLayer, VenueDef } from '../venue/types'
import type { Camera, Point3 } from './geometry'

/**
 * A building, cut down to the lines that say what shape it is.
 *
 * The plot is what every phone on the box holds, so a venue goes into it as
 * an outline and not as the file it came from: that can be tens of megabytes,
 * and nothing here could draw it anyway (see Plot3D on why there is no 3D
 * library). One device with internet, or with the file, brings it in, and
 * everybody has it from then on with no internet at all.
 */

/**
 * The most lines kept. Each is redrawn on every frame of a drag round the 3D
 * view, and four thousand is still one path a phone can draw. When there are
 * more, the biggest shapes stay: the walls are big, and the chairs are not.
 */
export const MAX_LINES = 4000

/** Six numbers a line, x y z to x y z, in centimetres on the plot's axes. */
export type Outline = Int32Array

export interface VenueOutline {
  lines: Outline
  /** Lines, all of them in the smallest shapes, left out because there were more than `MAX_LINES`. */
  dropped: number
}

/** Collects lines in metres, once each, whichever way round they were drawn. */
class Lines {
  private seen = new Set<string>()
  private kept: Array<{ at: number[]; big: number }> = []

  /** `big` is the size of the shape the line is part of, or its own length. */
  add(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    big = Math.hypot(ax - bx, ay - by, az - bz)
  ): void {
    const at = [ax, ay, az, bx, by, bz].map((v) => Math.round(v * 100))
    // Ten kilometres off is a stray point in the drawing, not a building.
    if (!at.every((v) => Math.abs(v) <= 1_000_000)) return
    const [a, b] = [at.slice(0, 3).join(), at.slice(3).join()]
    if (a === b) return
    const key = a < b ? `${a}/${b}` : `${b}/${a}`
    if (this.seen.has(key)) return
    this.seen.add(key)
    this.kept.push({ at, big })
  }

  done(): VenueOutline {
    let kept = this.kept
    if (kept.length > MAX_LINES) {
      kept = [...kept].sort((a, b) => b.big - a.big)
      // Stop between shapes and not inside one: half the lines of a circle
      // are a scatter of dashes, and half a row of seats looks like a mistake.
      const cut = kept[MAX_LINES].big
      const whole = kept.findIndex((line) => line.big <= cut + 0.001)
      kept = kept.slice(0, whole || MAX_LINES)
    }
    return {
      lines: Int32Array.from(kept.flatMap((line) => line.at)),
      dropped: this.kept.length - kept.length,
    }
  }
}

/** Two ends of a platform nearer than this are the same corner, in metres. */
const JOIN_M = 0.01

function planLines(def: VenueDef, layers: PlanLayer[]): VenueOutline {
  const out = new Lines()
  const m = def.metresPerUnit
  // Up the page of a plan is upstage, which is what y is here too.
  const X = (x: number) => (x - def.origin[0]) * m
  const Y = (y: number) => (y - def.origin[1]) * m
  const settings = new Map(def.layers.map((l) => [l.name, l]))

  /** The longer side of a shape on the floor, in metres. */
  const sizeOf = (points: number[]) => {
    const [xs, ys] = [0, 1].map((k) => points.filter((_, i) => i % 2 === k))
    const span = (v: number[]) =>
      v.reduce((a, b) => Math.max(a, b), -Infinity) - v.reduce((a, b) => Math.min(a, b), Infinity)
    return Math.max(span(xs), span(ys)) * m
  }

  const standing = (points: number[], closed: boolean, height: number) => {
    const big = Math.max(sizeOf(points), height)
    const n = points.length / 2
    for (let i = 0; i < n; i++) {
      const [x, y] = [X(points[i * 2]), Y(points[i * 2 + 1])]
      out.add(x, y, 0, x, y, height, big)
      if (i === n - 1 && !closed) break
      const j = (i + 1) % n
      out.add(x, y, height, X(points[j * 2]), Y(points[j * 2 + 1]), height, big)
    }
  }

  for (const layer of layers) {
    const { use, height } = settings.get(layer.name) ?? { use: 'lines' as const, height: 0 }
    if (use === 'hidden') continue
    for (const { points, closed } of layer.lines) {
      const n = points.length / 2
      const big = sizeOf(points)
      for (let i = 0; i < (closed ? n : n - 1); i++) {
        const j = (i + 1) % n
        out.add(
          X(points[i * 2]),
          Y(points[i * 2 + 1]),
          0,
          X(points[j * 2]),
          Y(points[j * 2 + 1]),
          0,
          big
        )
      }
      if (use === 'walls') standing(points, closed, height)
    }
    if (use === 'platform') {
      for (const shape of closedShapes(layer.lines, JOIN_M / m)) standing(shape, true, height)
    }
  }
  return out.done()
}

// --- A model ----------------------------------------------------------------

/** What is read of a glTF file. The rest of it is materials and pictures. */
interface Gltf {
  scene?: number
  scenes?: Array<{ nodes?: number[] }>
  nodes?: Array<{
    mesh?: number
    children?: number[]
    matrix?: number[]
    translation?: number[]
    rotation?: number[]
    scale?: number[]
  }>
  meshes?: Array<{
    primitives?: Array<{ attributes?: Record<string, number>; indices?: number; mode?: number }>
  }>
  accessors?: Array<{
    bufferView?: number
    byteOffset?: number
    componentType?: number
    count?: number
    normalized?: boolean
    sparse?: unknown
  }>
  bufferViews?: Array<{ byteOffset?: number; byteLength?: number; byteStride?: number }>
  extensionsRequired?: string[]
}

const UNREADABLE = 'That model could not be read. Export it again as a GLB and try that.'

/** Column by column, as glTF writes them. */
type Matrix = number[]
const STILL: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

const times = (a: Matrix, b: Matrix): Matrix =>
  Array.from({ length: 16 }, (_, i) => {
    const [row, col] = [i % 4, Math.floor(i / 4) * 4]
    return (
      a[row] * b[col] + a[row + 4] * b[col + 1] + a[row + 8] * b[col + 2] + a[row + 12] * b[col + 3]
    )
  })

function matrixOf(node: NonNullable<Gltf['nodes']>[number]): Matrix {
  if (node.matrix?.length === 16) return node.matrix
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1]
  const [sx, sy, sz] = node.scale ?? [1, 1, 1]
  const [tx, ty, tz] = node.translation ?? [0, 0, 0]
  return [
    (1 - 2 * (y * y + z * z)) * sx,
    2 * (x * y + z * w) * sx,
    2 * (x * z - y * w) * sx,
    0,
    2 * (x * y - z * w) * sy,
    (1 - 2 * (x * x + z * z)) * sy,
    2 * (y * z + x * w) * sy,
    0,
    2 * (x * z + y * w) * sz,
    2 * (y * z - x * w) * sz,
    (1 - 2 * (x * x + y * y)) * sz,
    0,
    tx,
    ty,
    tz,
    1,
  ]
}

const SIZES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }

/** An accessor's numbers, `width` to an entry. Throws past the end of the file. */
function numbers(gltf: Gltf, bin: DataView, index: number, width: number): Float64Array {
  const accessor = gltf.accessors?.[index]
  const view = gltf.bufferViews?.[accessor?.bufferView ?? -1]
  const type = accessor?.componentType ?? 0
  const size = SIZES[type]
  // Compressed or patched-up geometry has no plain numbers to read.
  if (!accessor || !view || !size || accessor.sparse) throw new Error(UNREADABLE)
  const stride = view.byteStride || size * width
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
  const count = accessor.count ?? 0
  if (count > 0 && start + stride * (count - 1) + size * width > bin.byteLength) {
    throw new Error(UNREADABLE)
  }
  const whole: Record<number, number> = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }
  const scale = accessor.normalized ? 1 / (whole[type] ?? 1) : 1
  const out = new Float64Array(count * width)
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < width; k++) {
      const at = start + i * stride + k * size
      const value =
        type === 5126
          ? bin.getFloat32(at, true)
          : type === 5125
            ? bin.getUint32(at, true)
            : type === 5123
              ? bin.getUint16(at, true)
              : type === 5122
                ? bin.getInt16(at, true)
                : type === 5121
                  ? bin.getUint8(at)
                  : bin.getInt8(at)
      out[i * width + k] = value * scale
    }
  }
  return out
}

/** The angle two faces must meet at to show as an edge: a rounded column stays smooth. */
const EDGE_COS = Math.cos((25 * Math.PI) / 180)

/**
 * More triangles than this and a phone would sit still for too long working
 * out which of their edges matter.
 */
const MAX_TRIANGLES = 1_500_000

/**
 * The edges of a model: where a surface stops, or turns a corner.
 *
 * Triangles are met by where their corners are, not by the file's own
 * numbering, because an exporter gives each face of a box its own corners
 * and every edge would look like the end of a surface.
 */
function modelLines(def: VenueDef, glb: ArrayBuffer): VenueOutline {
  const file = new DataView(glb)
  if (glb.byteLength < 28) throw new Error(UNREADABLE)
  const jsonLength = file.getUint32(12, true)
  let gltf: Gltf
  try {
    gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonLength))) as Gltf
  } catch {
    throw new Error(UNREADABLE)
  }
  if (gltf.extensionsRequired?.some((e) => /draco|meshopt/i.test(e))) {
    throw new Error(
      'That model is compressed in a way this cannot open. Export the GLB again with compression switched off.'
    )
  }
  const binAt = 20 + jsonLength
  if (binAt + 8 > glb.byteLength) throw new Error(UNREADABLE)
  const bin = new DataView(
    glb,
    binAt + 8,
    Math.min(file.getUint32(binAt, true), glb.byteLength - binAt - 8)
  )

  /** Every triangle's corners, in stage metres: x right, y upstage, z up. */
  const corners: Float64Array[] = []
  let triangles = 0
  const m = def.metresPerUnit
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]

  const visit = (index: number, parent: Matrix, depth: number) => {
    const node = gltf.nodes?.[index]
    if (!node || depth > 64) return
    const world = times(parent, matrixOf(node))
    for (const primitive of gltf.meshes?.[node.mesh ?? -1]?.primitives ?? []) {
      const at = primitive.attributes?.POSITION
      if (at === undefined || (primitive.mode ?? 4) !== 4) continue
      const points = numbers(gltf, bin, at, 3)
      const order =
        primitive.indices === undefined
          ? Float64Array.from({ length: points.length / 3 }, (_, i) => i)
          : numbers(gltf, bin, primitive.indices, 1)
      const count = Math.floor(order.length / 3)
      triangles += count
      if (triangles > MAX_TRIANGLES) {
        throw new Error(
          'That model is too detailed to outline here. Export a simpler GLB and try that.'
        )
      }
      const placed = new Float64Array(count * 9)
      for (let i = 0; i < count * 3; i++) {
        const [x, y, z] = [0, 1, 2].map((k) => points[order[i] * 3 + k])
        const [wx, wy, wz] = [0, 1, 2].map(
          (k) => (world[k] * x + world[k + 4] * y + world[k + 8] * z + world[k + 12]) * m
        )
        // glTF is y up with z toward the audience; CAD's z up is as here.
        const p = def.zUp ? [wx, wy, wz] : [wx, -wz, wy]
        for (let k = 0; k < 3; k++) {
          placed[i * 3 + k] = p[k]
          if (p[k] < lo[k]) lo[k] = p[k]
          if (p[k] > hi[k]) hi[k] = p[k]
        }
      }
      corners.push(placed)
    }
    for (const child of node.children ?? []) visit(child, world, depth + 1)
  }
  for (const root of gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? []) visit(root, STILL, 0)

  // Its middle over the origin and its lowest point on the floor, as every
  // other app that opens a venue stands it.
  const shift = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]]
  /** Each edge, by its two ends to the centimetre, and the ways its faces look. */
  const edges = new Map<
    string,
    { ends: number[]; facing: number[]; show: boolean; faces: number }
  >()
  for (const placed of corners) {
    for (let t = 0; t < placed.length; t += 9) {
      const p = [0, 3, 6].map((c) => [0, 1, 2].map((k) => placed[t + c + k] - shift[k]))
      const u = [0, 1, 2].map((k) => p[1][k] - p[0][k])
      const v = [0, 1, 2].map((k) => p[2][k] - p[0][k])
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
      const long = Math.hypot(n[0], n[1], n[2])
      if (!(long > 1e-9)) continue
      const facing = n.map((value) => value / long)
      const names = p.map((corner) => corner.map((value) => Math.round(value * 100)).join())
      for (let e = 0; e < 3; e++) {
        const f = (e + 1) % 3
        if (names[e] === names[f]) continue
        const key = names[e] < names[f] ? `${names[e]}/${names[f]}` : `${names[f]}/${names[e]}`
        const known = edges.get(key)
        if (!known) {
          edges.set(key, { ends: [...p[e], ...p[f]], facing, show: false, faces: 1 })
          continue
        }
        known.faces++
        const [a, b] = [known.facing, facing]
        // Either way round: a CAD export's faces are not reliably wound.
        if (Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) < EDGE_COS) known.show = true
      }
    }
  }
  const out = new Lines()
  for (const { ends, show, faces } of edges.values()) {
    if (show || faces === 1) {
      out.add(ends[0], ends[1], ends[2], ends[3], ends[4], ends[5])
    }
  }
  return out.done()
}

export function outlineOf({ def, geometry }: ImportedVenue): VenueOutline {
  const outline =
    geometry.kind === 'plan' ? planLines(def, geometry.layers) : modelLines(def, geometry.glb)
  if (outline.lines.length === 0) {
    throw new Error('There is nothing to draw in that venue. Check its layers are not all hidden.')
  }
  return outline
}

// --- Where it stands --------------------------------------------------------

/** Where the venue's middle goes on the plot, in metres, and how it is turned. */
export interface VenuePlace {
  x: number
  /** Upstage, as everything on a plot is. */
  y: number
  z: number
  /** Degrees, turned the way a position is. */
  rotation: number
}

/** The outline where it was put, in metres, six numbers a line. */
export function placeOutline(lines: Outline, place: VenuePlace): Float32Array {
  const angle = (place.rotation * Math.PI) / 180
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
  const out = new Float32Array(lines.length)
  for (let i = 0; i + 2 < lines.length; i += 3) {
    const [x, y] = [lines[i] / 100, lines[i + 1] / 100]
    out[i] = x * cos - y * sin + place.x
    out[i + 1] = x * sin + y * cos + place.y
    out[i + 2] = lines[i + 2] / 100 + place.z
  }
  return out
}

/** Width, depth and height of an outline as it was drawn, in metres. */
export function outlineSize(lines: Outline): [number, number, number] {
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < lines.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3], lines[i])
    hi[i % 3] = Math.max(hi[i % 3], lines[i])
  }
  return [0, 1, 2].map((k) => (lines.length ? (hi[k] - lo[k]) / 100 : 0)) as [
    number,
    number,
    number,
  ]
}

/** All of an outline as one SVG path, given what puts a point on the screen. */
export function outlinePath(
  placed: Float32Array,
  to: (x: number, y: number, z: number) => [number, number]
): string {
  const parts: string[] = []
  for (let i = 0; i + 5 < placed.length; i += 6) {
    const [ax, ay] = to(placed[i], placed[i + 1], placed[i + 2])
    const [bx, by] = to(placed[i + 3], placed[i + 4], placed[i + 5])
    parts.push(`M${ax.toFixed(1)} ${ay.toFixed(1)}L${bx.toFixed(1)} ${by.toFixed(1)}`)
  }
  return parts.join('')
}

/** The nearest a line may come to the camera before it is cut, in metres. */
const NEAR = 1

/**
 * The outline with everything behind the camera cut away.
 *
 * The rig is small enough that the camera is always outside it, so `project`
 * only has to stop a stray point blowing up. A building is not: the camera
 * stands inside it, and a wall that runs past one's shoulder has to stop at
 * the edge of what can be seen, or it is drawn across the whole view.
 */
export function inFrontOf(placed: Float32Array, camera: Camera, pivot: Point3): Float32Array {
  const [yaw, pitch] = [(camera.yaw * Math.PI) / 180, (camera.pitch * Math.PI) / 180]
  // The same depth `project` works out, measured from the camera.
  const [dx, dy, dz] = [
    Math.sin(yaw) * Math.cos(pitch),
    Math.cos(yaw) * Math.cos(pitch),
    Math.sin(pitch),
  ]
  const away = (i: number) =>
    camera.distance +
    (placed[i] - pivot.x) * dx +
    (placed[i + 1] - pivot.y) * dy +
    (placed[i + 2] - pivot.z) * dz
  const out = new Float32Array(placed.length)
  let n = 0
  for (let i = 0; i + 5 < placed.length; i += 6) {
    const [a, b] = [away(i), away(i + 3)]
    if (a < NEAR && b < NEAR) continue
    out.set(placed.subarray(i, i + 6), n)
    if (a < NEAR || b < NEAR) {
      const t = (NEAR - a) / (b - a)
      const cut = a < NEAR ? 0 : 3
      for (let k = 0; k < 3; k++) {
        out[n + cut + k] = placed[i + k] + (placed[i + 3 + k] - placed[i + k]) * t
      }
    }
    n += 6
  }
  return out.slice(0, n)
}
