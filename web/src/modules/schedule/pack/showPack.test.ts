import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import type { Act } from '@crewbox/shared'
import { planActs, readShowPack, type PackAct } from './showPack.ts'

const HEAD = 'id,name,stage,date,start,end,changeover,phase_id'
const pack = (files: Record<string, string> = {}, manifest: object = {}) =>
  zipSync(
    Object.fromEntries(
      Object.entries({
        'manifest.json': JSON.stringify({
          format: 'session-hire/show-pack',
          formatVersion: 1,
          job: { name: 'Harbour Lights' },
          files: [{ path: 'venue-1.venue.json', kind: 'venue-3d', venue: 'Pier Hall' }],
          ...manifest,
        }),
        'running-order.csv': `\uFEFF${HEAD}\r\n`,
        'patch.csv': '\uFEFFChannel,Source\r\n',
        ...files,
      }).map(([name, text]) => [name, strToU8(text)])
    )
  )

describe('reading a show pack', () => {
  it('reads the acts as they were typed, and leaves a blank changeover unsaid', () => {
    const { name, acts } = readShowPack(
      pack({
        'running-order.csv': `\uFEFF${HEAD}\r\np-1,'@nite,"Main, left",2026-10-22,18:00,19:00,,p\r\np-2,Headliner,,2026-10-22,21:00,,15,p\r\n,,,,,,,\r\n`,
      })
    )
    expect(name).toBe('Harbour Lights')
    expect(acts).toEqual([
      {
        name: '@nite',
        stage: 'Main, left',
        date: '2026-10-22',
        start: '18:00',
        end: '19:00',
        changeover: null,
      },
      { name: 'Headliner', stage: '', date: '2026-10-22', start: '21:00', end: '', changeover: 15 },
    ])
  })

  it('names a venue from the manifest, and offers a list only when it is filled in', () => {
    const read = readShowPack(
      pack({ 'venue-1.venue.json': '{}', 'lighting.csv': 'Channel\r\n1\r\n' })
    )
    expect(read.venues.map((v) => [v.name, v.bytes.byteLength])).toEqual([['Pier Hall', 2]])
    expect(read.patchCsv).toBeNull()
    expect(read.lightingCsv).toContain('1')
  })

  it('never reads the crew, and refuses what is not a pack or is a newer one', () => {
    const read = readShowPack(pack({ 'crew.csv': 'name,phone\r\nAoife,+44 7700 900105\r\n' }))
    expect(JSON.stringify(read)).not.toContain('7700')
    expect(() => readShowPack(pack({}, { format: 'other' }))).toThrow(/not a Session Hire/)
    expect(() => readShowPack(zipSync({ 'a.txt': strToU8('hi') }))).toThrow(/not a Session Hire/)
    expect(() => readShowPack(pack({}, { formatVersion: 2 }))).toThrow(/Update the box/)
    expect(() => readShowPack(strToU8('not a zip'))).toThrow(/could not be read/)
  })
})

describe('what a pack does to the running order', () => {
  const act = (name: string, start: string, over: Partial<PackAct> = {}): PackAct => ({
    name,
    stage: 'Main',
    date: '2026-10-22',
    start,
    end: '',
    changeover: null,
    ...over,
  })
  const here = (id: string, from: PackAct): Act => ({
    ...from,
    id,
    changeover: from.changeover ?? 0,
  })

  it('adds what is not here, and says which times differ without choosing', () => {
    const plan = planActs(
      [here('a', act('OPENER', '18:00', { end: '18:30' })), here('b', act('Headliner', '21:15'))],
      [act('Opener', '18:00'), act('New one', '19:00'), act('Headliner', '21:00')]
    )
    expect(plan.add.map((a) => a.name)).toEqual(['New one'])
    expect(plan.differ).toEqual([{ id: 'b', fields: { start: '21:00' } }])
    expect(plan.same).toBe(1)
  })

  it('keeps an act on twice in a day as two slots, whichever order they are in', () => {
    const twice = [here('late', act('DJ', '23:00')), here('early', act('DJ', '17:00'))]
    expect(planActs(twice, [act('DJ', '17:00'), act('DJ', '23:00')])).toMatchObject({
      add: [],
      differ: [],
      same: 2,
    })
    expect(planActs([twice[0]!], [act('DJ', '17:00'), act('DJ', '23:00')]).add).toHaveLength(1)
  })
})
