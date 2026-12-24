import { useMemo, useState } from 'react'
import type * as Y from 'yjs'
import { useStore } from '../../../store.ts'
import { addAct, updateAct } from '../../../shell/timetable/model.ts'
import { timetable, useTimetable } from '../../../shell/timetable/store.ts'
import { importPlotFile } from '../../lighting/store/importFile.ts'
import { createPlot, deletePlot, openPlot } from '../../lighting/store/docManager.ts'
import { usePlotIndex } from '../../lighting/store/hooks.ts'
import { snapshotPlot, setVenue } from '../../lighting/model/plotDoc.ts'
import { outlineOf } from '../../lighting/model/venueOutline.ts'
import { importVenue } from '../../lighting/venue/importVenue.ts'
import { createSheetFromImport } from '../../patch/store/docManager.ts'
import { useSheetIndex } from '../../patch/store/hooks.ts'
import { parseCsv } from '../../_shared/csv.ts'
import { sheetFromCsv } from '../../patch/model/importCsv.ts'
import { planActs, readShowPack, type ShowPack } from './showPack.ts'
import styles from './ShowPackDialog.module.css'

const NEW = 'new'
const NONE = ''
const said = (error: unknown) => (error instanceof Error ? error.message : 'It could not be read.')
/** "Sat 26", as the same call at seven comes round each day. */
const dayOf = (date: string) =>
  date &&
  new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

/**
 * A show pack from the office, put where each part of it belongs.
 *
 * Nothing goes on the box until it says what would, because everyone on the
 * box gets it. And where the crew have changed a time on site, theirs stays
 * unless somebody asks for the pack's: the pack is the older of the two.
 */
export default function ShowPackDialog({ onClose }: { onClose: () => void }) {
  const [pack, setPack] = useState<ShowPack | null>(null)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string[] | null>(null)

  const open = async (file: File) => {
    setReading(true)
    setError(null)
    try {
      setPack(readShowPack(new Uint8Array(await file.arrayBuffer())))
    } catch (cause) {
      setError(said(cause))
    } finally {
      setReading(false)
    }
  }

  return (
    <div
      className={styles.overlay}
      onClick={onClose}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <div
        className={styles.panel}
        role="dialog"
        aria-label="Show pack"
        onClick={(e) => e.stopPropagation()}
      >
        <header className={styles.head}>
          <h2>{pack && !done ? pack.name : 'Show pack'}</h2>
          <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>
        <div className={styles.body}>
          {done ? (
            <>
              <ul className={styles.done} role="status">
                {done.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <div className={styles.row}>
                <button type="button" className={styles.primary} autoFocus onClick={onClose}>
                  Done
                </button>
              </div>
            </>
          ) : pack ? (
            <Contents pack={pack} onDone={setDone} />
          ) : (
            <>
              <p className={styles.note}>
                Session Hire makes a show pack for a job: one zip with the running order and the
                venue in it. This puts them on the box for everyone. It needs no internet.
              </p>
              <div className={styles.row}>
                <label className={styles.primary}>
                  {reading ? 'Reading…' : 'Choose the zip…'}
                  <input
                    type="file"
                    className={styles.fileInput}
                    accept=".zip,application/zip"
                    autoFocus
                    disabled={reading}
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (file) void open(file)
                    }}
                  />
                </label>
              </div>
            </>
          )}
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

function Contents({ pack, onDone }: { pack: ShowPack; onDone: (lines: string[]) => void }) {
  const modules = useStore((s) => s.config.modules)
  const { snapshot, loaded } = useTimetable()
  const { entries } = usePlotIndex()
  const { entries: sheets } = useSheetIndex()
  const plan = useMemo(() => planActs(snapshot.acts, pack.acts), [snapshot.acts, pack.acts])
  const days = new Set(plan.add.map((act) => act.date)).size
  const lighting = modules.includes('lighting')
  const patch = modules.includes('patch')

  const [acts, setActs] = useState(true)
  const [theirs, setTheirs] = useState(false)
  // Opened before, by the look of it: what it made then has been worked on
  // since, so nothing goes over it or beside it unless it is asked for.
  const before = entries.find((plot) => plot.title === pack.name)
  const sheetBefore = sheets.some((s) => s.title === pack.name)
  const [rigSaid, setRig] = useState<boolean | null>(null)
  const [sheetSaid, setSheet] = useState<boolean | null>(null)
  const rig = rigSaid ?? !before
  const sheet = sheetSaid ?? !sheetBefore
  const [chosen, setChosen] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)

  // One building to a plot, so only the first of several has one chosen for it.
  const plotFor = (i: number) => chosen[i] ?? (i === 0 && !before ? NEW : NONE)

  const venues = lighting ? pack.venues : []
  const rigCsv = lighting ? pack.lightingCsv : null
  const patchCsv = patch ? pack.patchCsv : null
  const doingActs = acts && (plan.add.length > 0 || (theirs && plan.differ.length > 0))
  const nothing = !(
    doingActs ||
    venues.some((_, i) => plotFor(i) !== NONE) ||
    (rigCsv && rig) ||
    (patchCsv && sheet)
  )

  const put = async () => {
    setBusy(true)
    const lines: string[] = []
    const attempt = async (what: string, work: () => Promise<string> | string) => {
      try {
        lines.push(await work())
      } catch (cause) {
        lines.push(`${what} did not go in: ${said(cause)}`)
      }
    }
    if (doingActs) {
      const { doc } = timetable()
      doc.transact(() => {
        for (const act of plan.add) addAct(doc, act)
        if (theirs) for (const { id, fields } of plan.differ) updateAct(doc, id, fields)
      })
      lines.push(
        [
          plan.add.length > 0 && `${many(plan.add.length, 'act')} added to the running order`,
          theirs && plan.differ.length > 0 && `${many(plan.differ.length, 'act')} changed to match`,
        ]
          .filter(Boolean)
          .join(', ') + '.'
      )
    }
    // The first new plot takes the rig as well, so the two are drawn together.
    let made: { title: string; doc: Y.Doc } | null = null
    for (const [i, venue] of venues.entries()) {
      const to = plotFor(i)
      if (to === NONE) continue
      await attempt(venue.name, async () => {
        const imported = await importVenue('pack.venue.json', venue.bytes)
        const outline = outlineOf(imported)
        const title = i === 0 ? pack.name : `${pack.name}: ${venue.name}`
        const plot = to === NEW ? createPlot(title, venue.name).handle : openPlot(to)
        await plot.whenLoaded
        setVenue(plot.doc, venue.name, outline)
        if (to === NEW) made ??= { title, doc: plot.doc }
        const { meta } = snapshotPlot(plot.doc)
        return `${venue.name} is in the lighting plot “${meta.title}”. Open its Venue button to line it up with the stage.`
      })
    }
    if (rigCsv && rig) {
      await attempt('The lighting rig', async () => {
        const file = new File([rigCsv], 'lighting.csv', { type: 'text/csv' })
        if (made) return `Lighting plot “${made.title}”: ${await importPlotFile(made.doc, file)}`
        const { plotId, handle } = createPlot(pack.name)
        try {
          return `Lighting plot “${pack.name}”: ${await importPlotFile(handle.doc, file)}`
        } catch (cause) {
          void deletePlot(plotId)
          throw cause
        }
      })
    }
    if (patchCsv && sheet) {
      await attempt('The patch sheet', () => {
        const { data } = sheetFromCsv(parseCsv(patchCsv))
        if (data.channels.length === 0) throw new Error('no channels were found in it.')
        createSheetFromImport(pack.name, data)
        return `Patch sheet “${pack.name}” made, with ${many(data.channels.length, 'channel')}.`
      })
    }
    onDone(lines)
  }

  return (
    <>
      <section className={styles.part}>
        <h3>Running order</h3>
        {pack.acts.length === 0 ? (
          <p className={styles.note}>There are no acts in this pack.</p>
        ) : (
          <>
            {plan.add.length > 0 && (
              <>
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={acts}
                    onChange={(e) => setActs(e.target.checked)}
                  />
                  Add {many(plan.add.length, 'act')}
                </label>
                <ul className={styles.acts}>
                  {plan.add.slice(0, 6).map((act, i) => (
                    <li key={i}>
                      {[days > 1 && dayOf(act.date), act.start, act.name, act.stage]
                        .filter(Boolean)
                        .join(' · ')}
                    </li>
                  ))}
                  {plan.add.length > 6 && <li>and {plan.add.length - 6} more</li>}
                </ul>
              </>
            )}
            {plan.differ.length > 0 && (
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={theirs}
                  onChange={(e) => {
                    setTheirs(e.target.checked)
                    if (e.target.checked) setActs(true)
                  }}
                />
                Change {many(plan.differ.length, 'act')} already here to the pack’s times
              </label>
            )}
            {plan.same > 0 && (
              <p className={styles.note}>
                {many(plan.same, 'act is', 'acts are')} here already, with the same times.
              </p>
            )}
          </>
        )}
      </section>

      <section className={styles.part}>
        <h3>Venue</h3>
        {pack.venues.length === 0 ? (
          <p className={styles.note}>There is no 3D plan of the venue in this pack.</p>
        ) : !lighting ? (
          <p className={styles.note}>
            The building is drawn in Lighting, which is turned off on this box.
          </p>
        ) : (
          venues.map((venue, i) => (
            <label key={i} className={styles.pick}>
              <span>{venue.name}, drawn in</span>
              <select
                value={plotFor(i)}
                onChange={(e) => setChosen({ ...chosen, [i]: e.target.value })}
              >
                <option value={NEW}>A new lighting plot</option>
                {entries.map((plot) => (
                  <option key={plot.plotId} value={plot.plotId}>
                    {plot.title}
                  </option>
                ))}
                <option value={NONE}>Leave it out</option>
              </select>
              {plotFor(i) !== NEW && plotFor(i) !== NONE && (
                <span>This takes the place of any building already in that plot.</span>
              )}
              {i === 0 && before && plotFor(i) === NONE && (
                <span>There is a plot called “{before.title}” already, so this is left out.</span>
              )}
            </label>
          ))
        )}
      </section>

      {(rigCsv || patchCsv) && (
        <section className={styles.part}>
          <h3>Paperwork</h3>
          {rigCsv && (
            <label className={styles.check}>
              <input type="checkbox" checked={rig} onChange={(e) => setRig(e.target.checked)} />
              Make a lighting plot from the rig list
            </label>
          )}
          {patchCsv && (
            <label className={styles.check}>
              <input type="checkbox" checked={sheet} onChange={(e) => setSheet(e.target.checked)} />
              Make a patch sheet from the patch list
            </label>
          )}
        </section>
      )}

      <p className={styles.note}>
        Crew, phone numbers, contacts and kit are left in the zip. They don’t go on the box.
      </p>
      <div className={styles.row}>
        <button
          type="button"
          className={styles.primary}
          disabled={busy || nothing || !loaded}
          onClick={() => void put()}
        >
          {busy ? 'Putting it on the box…' : 'Put it on the box'}
        </button>
        {nothing && <span className={styles.note}>Nothing here is new to the box.</span>}
      </div>
    </>
  )
}
