import { unzipSync } from 'fflate'
import type { Act } from '@crewbox/shared'
import { isBlankRow, parseCsv } from '../../_shared/csv.ts'

/**
 * A Session Hire show pack: one zip the office makes for a job, with the
 * running order, the venue's 3D plan and the paperwork in it. Its layout is
 * written down in Session Hire's docs/crewbox-show-pack.md.
 *
 * This reads the parts Crewbox has somewhere to put. The crew's names and
 * numbers, the contacts and the kit are for whoever holds the pack: this
 * never reads them, so opening one cannot put phone numbers on the box.
 */
export const SHOW_PACK_FORMAT = 'session-hire/show-pack'
export const SHOW_PACK_VERSION = 1

/** A pack is a few files of text and a drawing or two. */
const MAX_PACK_BYTES = 200 * 1024 * 1024
const MAX_TEXT_BYTES = 5 * 1024 * 1024
/** What importVenue takes, and the most a pack may unzip to. */
const MAX_VENUE_BYTES = 120 * 1024 * 1024

export type PackAct = Omit<Act, 'id' | 'changeover'> & { changeover: number | null }

export interface ShowPack {
  name: string
  acts: PackAct[]
  venues: { name: string; bytes: ArrayBuffer }[]
  /** The patch and rig CSVs, when somebody filled them in. */
  patchCsv: string | null
  lightingCsv: string | null
}

export const isShowPack = (file: { name: string }): boolean => /\.zip$/i.test(file.name)

interface Manifest {
  format?: unknown
  formatVersion?: unknown
  job?: { name?: unknown }
  files?: unknown
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** A spreadsheet-safe cell as it was typed: the pack puts a ' before = + - @. */
const cell = (value: string | undefined): string =>
  (value ?? '').replace(/^'(?=[=+\-@])/, '').trim()

function actsFrom(csv: string): PackAct[] {
  const [head, ...rows] = parseCsv(csv)
  if (!head) return []
  const at = (row: string[], column: string) => cell(row[head.indexOf(column)])
  const clock = (value: string) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : '')
  return rows
    .filter((row) => !isBlankRow(row))
    .map((row) => {
      const date = at(row, 'date')
      const changeover = at(row, 'changeover')
      return {
        name: at(row, 'name'),
        stage: at(row, 'stage'),
        date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '',
        start: clock(at(row, 'start')),
        end: clock(at(row, 'end')),
        changeover: /^\d{1,4}$/.test(changeover) ? Number(changeover) : null,
      }
    })
    .filter((act) => act.name)
}

/** A CSV with at least one row under its headings, or null. */
const filledIn = (csv: string | null): string | null =>
  csv !== null && parseCsv(csv).filter((row) => !isBlankRow(row)).length > 1 ? csv : null

export function readShowPack(data: Uint8Array): ShowPack {
  const notOne = 'That zip is not a Session Hire show pack.'
  if (data.byteLength > MAX_PACK_BYTES) throw new Error(notOne)
  let budget = MAX_VENUE_BYTES
  let tooBig = false
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(data, {
      filter: ({ name, originalSize }) => {
        if (/^(manifest\.json|(running-order|patch|lighting)\.csv)$/.test(name)) {
          return originalSize <= MAX_TEXT_BYTES
        }
        if (!/^venue-\d+\.venue\.json$/.test(name)) return false
        if (originalSize > budget) {
          tooBig = true
          return false
        }
        budget -= originalSize
        return true
      },
    })
  } catch {
    throw new Error('That zip could not be read. Download the show pack again.')
  }
  const read = (path: string): string | null =>
    Object.hasOwn(files, path) ? new TextDecoder().decode(files[path]) : null

  let manifest: Manifest | null
  try {
    manifest = JSON.parse(read('manifest.json') ?? 'null') as Manifest | null
  } catch {
    manifest = null
  }
  if (manifest?.format !== SHOW_PACK_FORMAT) throw new Error(notOne)
  if (manifest.formatVersion !== SHOW_PACK_VERSION) {
    throw new Error('That show pack is a newer kind than this box can read. Update the box.')
  }
  if (tooBig) throw new Error('The venue in that show pack is too big for this to open.')

  const venueNames = new Map(
    (Array.isArray(manifest.files) ? (manifest.files as Record<string, unknown>[]) : []).map(
      (file) => [text(file?.path), text(file?.venue)]
    )
  )
  return {
    name: text(manifest.job?.name).slice(0, 200) || 'Show pack',
    acts: actsFrom(read('running-order.csv') ?? ''),
    venues: Object.keys(files)
      .filter((path) => path.startsWith('venue-'))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
      .map((path) => ({
        name: venueNames.get(path)?.slice(0, 200) || 'Venue',
        bytes: files[path]!.slice().buffer as ArrayBuffer,
      })),
    patchCsv: filledIn(read('patch.csv')),
    lightingCsv: filledIn(read('lighting.csv')),
  }
}

/** What a pack's running order would do to the one on the box. */
export interface ActPlan {
  add: Omit<Act, 'id'>[]
  /** Here already with other times: whose are right is the crew's to say. */
  differ: { id: string; fields: Partial<Omit<Act, 'id'>> }[]
  same: number
}

const key = (act: Pick<Act, 'name' | 'stage' | 'date'>) =>
  JSON.stringify([act.name.trim().toLowerCase(), act.stage.trim().toLowerCase(), act.date])

/**
 * Same name, same stage, same day is the same act, as everywhere else in the
 * app. The pack's own ids are not used: they count down the page, so an act
 * put in at the top would make every one after it look like another.
 */
export function planActs(here: readonly Act[], pack: readonly PackAct[]): ActPlan {
  const spare = new Map<string, Act[]>()
  for (const act of here) spare.set(key(act), [...(spare.get(key(act)) ?? []), act])
  const plan: ActPlan = { add: [], differ: [], same: 0 }
  // An act on twice in a day is two slots: those whose times agree pair first.
  const paired = new Map<PackAct, Act>()
  const pair = (match: (act: Act, from: PackAct) => boolean) => {
    for (const from of pack) {
      if (paired.has(from)) continue
      const list = spare.get(key(from)) ?? []
      const found = list.findIndex((act) => match(act, from))
      if (found >= 0) paired.set(from, list.splice(found, 1)[0]!)
    }
  }
  pair((act, from) => act.start === from.start)
  pair(() => true)
  for (const from of pack) {
    const act = paired.get(from)
    if (!act) {
      plan.add.push({ ...from, changeover: from.changeover ?? 0 })
      continue
    }
    const fields: Partial<Omit<Act, 'id'>> = {}
    // What the pack leaves blank it has nothing to say about.
    if (from.start && from.start !== act.start) fields.start = from.start
    if (from.end && from.end !== act.end) fields.end = from.end
    if (from.changeover !== null && from.changeover !== act.changeover) {
      fields.changeover = from.changeover
    }
    if (Object.keys(fields).length > 0) plan.differ.push({ id: act.id, fields })
    else plan.same++
  }
  return plan
}
