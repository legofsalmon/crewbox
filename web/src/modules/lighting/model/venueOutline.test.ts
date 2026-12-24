import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { importVenue, type ImportedVenue } from '../venue/importVenue'
import { project, type Camera } from './geometry'
import {
  createPlotUndoManager,
  getPlotRoots,
  initPlot,
  placeVenue,
  removeVenue,
  setVenue,
  snapshotPlot,
} from './plotDoc'
import { inFrontOf, MAX_LINES, outlineOf, outlineSize, placeOutline } from './venueOutline'

const box = (x0: number, y0: number, x1: number, y1: number) => ({
  points: [x0, y0, x1, y0, x1, y1, x0, y1],
  closed: true,
})

/** A hall 20 m across and 30 m deep, drawn in millimetres, stage at the top. */
const hall = (over: Record<string, unknown> = {}) => ({
  format: 'letissier/venue',
  version: 1,
  venue: {
    id: 'ab12',
    name: 'Northbank Hall',
    kind: 'plan',
    metresPerUnit: 0.001,
    origin: [0, 0],
    layers: [
      { name: 'WALLS', use: 'walls', height: 5 },
      { name: 'STAGE', use: 'platform', height: 1.2 },
      { name: 'NOTES', use: 'hidden', height: 4 },
    ],
    ...over,
  },
  plan: [
    { name: 'WALLS', lines: [box(-10000, -15000, 10000, 15000)] },
    { name: 'STAGE', lines: [box(-6000, 7000, 6000, 15000)] },
    { name: 'NOTES', lines: [box(-90000, -90000, 90000, 90000)] },
  ],
})
const read = (file: unknown): Promise<ImportedVenue> =>
  importVenue('x.venue.json', new TextEncoder().encode(JSON.stringify(file)).buffer as ArrayBuffer)

/** A GLB of one box, each face with corners of its own, as exporters write them. */
function boxGlb(size: [number, number, number], node: Record<string, unknown> = {}): ArrayBuffer {
  const positions: number[] = []
  for (const axis of [0, 1, 2]) {
    for (const side of [0, 1]) {
      const corner = (a: number, b: number) => {
        const p = [0, 0, 0]
        p[axis] = side * size[axis]
        p[(axis + 1) % 3] = a * size[(axis + 1) % 3]
        p[(axis + 2) % 3] = b * size[(axis + 2) % 3]
        return p
      }
      const [a, b, c, d] = [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)]
      positions.push(...a, ...b, ...c, ...a, ...c, ...d)
    }
  }
  const bytes = new Uint8Array(new Float32Array(positions).buffer)
  let json = JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, ...node }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: positions.length / 3, type: 'VEC3' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bytes.length }],
    buffers: [{ byteLength: bytes.length }],
  })
  json += ' '.repeat((4 - (json.length % 4)) % 4)
  const out = new Uint8Array(28 + json.length + bytes.length)
  const view = new DataView(out.buffer)
  ;[0x46546c67, 2, out.length, json.length, 0x4e4f534a].forEach((w, i) =>
    view.setUint32(i * 4, w, true)
  )
  out.set(new TextEncoder().encode(json), 20)
  view.setUint32(20 + json.length, bytes.length, true)
  view.setUint32(24 + json.length, 0x004e4942, true)
  out.set(bytes, 28 + json.length)
  return out.buffer
}

describe('a venue as an outline', () => {
  it('stands a plan up at its real size, without its hidden layers', async () => {
    const { lines, dropped } = outlineOf(await read(hall()))
    expect(outlineSize(lines)).toEqual([20, 30, 5])
    // Four on the floor, four up and four along the top, for each of the two.
    expect(lines.length / 6).toBe(24)
    expect(dropped).toBe(0)
  })

  it('puts upstage where the top of the page is', async () => {
    const { lines } = outlineOf(await read(hall()))
    const tops: number[] = []
    for (let i = 0; i < lines.length; i += 3) if (lines[i + 2] === 120) tops.push(lines[i + 1])
    expect([Math.min(...tops), Math.max(...tops)]).toEqual([700, 1500])
  })

  it('draws the edges of a model and not the joins across its faces', async () => {
    const { lines } = outlineOf(await importVenue('hall.glb', boxGlb([20, 5, 30])))
    // y is up in a GLB, and its middle comes to the origin, on the floor.
    expect(outlineSize(lines)).toEqual([20, 30, 5])
    expect(lines.length / 6).toBe(12)
    expect(Math.min(...lines.filter((_, i) => i % 3 === 2))).toBe(0)
    expect(Math.min(...lines.filter((_, i) => i % 3 === 0))).toBe(-1000)
  })

  it('follows a model through its own turns and sizes', async () => {
    const half = Math.SQRT1_2
    const { lines } = outlineOf(
      await importVenue(
        'hall.glb',
        boxGlb([2, 5, 3], { scale: [10, 1, 10], rotation: [0, half, 0, half] })
      )
    )
    expect(outlineSize(lines)).toEqual([30, 20, 5])
  })

  it('refuses a model it cannot read, rather than reading past its end', async () => {
    const whole = boxGlb([1, 1, 1])
    const cut = await importVenue('x.glb', whole.slice(0, whole.byteLength - 200))
    expect(() => outlineOf(cut)).toThrow(/could not be read/)
  })

  it('leaves out the smallest shapes when there are too many, and says how many lines', async () => {
    const file = hall()
    // A thousand tables, and a thousand of something smaller standing between.
    const row = (size: number, up: number) =>
      Array.from({ length: 990 }, (_, i) => box(i * 1000, up, i * 1000 + size, up + size))
    file.plan.push({ name: 'SMALL', lines: row(400, 0) }, { name: 'TABLES', lines: row(900, 2000) })
    const { lines, dropped } = outlineOf(await read(file))
    // All of one and none of the other, though there was room for some.
    expect(lines.length / 6).toBe(990 * 4 + 24)
    expect(dropped).toBe(990 * 4)
    expect(lines.length / 6).toBeLessThanOrEqual(MAX_LINES)
  })

  it('still draws something when every shape is the same size', async () => {
    const file = hall()
    file.plan = [
      {
        name: 'X',
        lines: Array.from({ length: 5000 }, (_, i) => box(i * 1000, 0, i * 1000 + 400, 400)),
      },
    ]
    expect(outlineOf(await read(file)).lines.length / 6).toBe(MAX_LINES)
  })

  it('says so when there is nothing to draw', async () => {
    const hidden = hall({ layers: hall().venue.layers.map((l) => ({ ...l, use: 'hidden' })) })
    const imported = await read(hidden)
    expect(() => outlineOf(imported)).toThrow(/nothing to draw/)
  })

  it('stands where it is put, turned the way a position is', () => {
    const placed = placeOutline(Int32Array.from([0, 0, 0, 100, 0, 200]), {
      x: 5,
      y: 3,
      z: -1,
      rotation: 90,
    })
    ;[5, 3, -1, 5, 4, 1].forEach((v, i) => expect(placed[i]).toBeCloseTo(v, 5))
  })

  it('cuts what is behind the camera, at the edge of what can be seen', () => {
    const camera: Camera = { yaw: -35, pitch: 18, distance: 26 }
    const pivot = { x: 1, y: 4, z: 3 }
    const placed = Float32Array.from([
      ...[0, 200, 0, 0, -200, 0], // past the camera's shoulder
      ...[0, -300, 0, 5, -300, 0], // all of it behind
      ...[0, 5, 0, 3, 5, 0], // all of it in front
    ])
    const seen = inFrontOf(placed, camera, pivot)
    expect(seen.length).toBe(12)
    for (let i = 0; i < seen.length; i += 3) {
      const { depth } = project({ x: seen[i], y: seen[i + 1], z: seen[i + 2] }, camera, pivot)
      expect(depth + camera.distance).toBeGreaterThanOrEqual(0.999)
    }
  })
})

describe('the venue in a plot', () => {
  const plot = () => {
    const doc = new Y.Doc()
    initPlot(doc, { title: 'Main Stage' })
    return doc
  }

  it('reaches another device, and names the plot’s venue when nobody has', async () => {
    const [a, b] = [plot(), new Y.Doc()]
    const outline = outlineOf(await read(hall()))
    setVenue(a, 'Northbank Hall', outline)
    placeVenue(a, { y: 8, rotation: 180 })
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
    const { venue, meta } = snapshotPlot(b)
    expect(venue).toMatchObject({ name: 'Northbank Hall', x: 0, y: 8, rotation: 180 })
    expect([...venue!.lines]).toEqual([...outline.lines])
    expect(meta.venue).toBe('Northbank Hall')
  })

  it('stays put when the same venue comes in again, and not for another', async () => {
    const doc = plot()
    const outline = outlineOf(await read(hall()))
    setVenue(doc, 'Northbank Hall', outline)
    placeVenue(doc, { x: 4 })
    setVenue(doc, 'Northbank Hall', outline)
    expect(snapshotPlot(doc).venue?.x).toBe(4)
    setVenue(doc, 'The Shed', outline)
    expect(snapshotPlot(doc).venue?.x).toBe(0)
  })

  it('is taken out and undone like any edit', async () => {
    const doc = plot()
    const undo = createPlotUndoManager(doc)
    setVenue(doc, 'Northbank Hall', outlineOf(await read(hall())))
    undo.stopCapturing()
    removeVenue(doc)
    expect(snapshotPlot(doc).venue).toBeNull()
    undo.undo()
    expect(snapshotPlot(doc).venue?.name).toBe('Northbank Hall')
  })

  it('reads as no venue when the lines are not lines', () => {
    const doc = plot()
    getPlotRoots(doc).venue.set('lines', new Uint8Array(25))
    expect(snapshotPlot(doc).venue).toBeNull()
  })
})

it('the venue readers are as they were copied', () => {
  const dir = join(import.meta.dirname, '../venue')
  const source = JSON.parse(readFileSync(join(dir, 'SOURCE.json'), 'utf8')) as {
    files: string[]
    sha256: string
  }
  const hash = createHash('sha256')
  for (const name of source.files) hash.update(name).update(readFileSync(join(dir, name), 'utf8'))
  expect(hash.digest('hex')).toBe(source.sha256)
})
