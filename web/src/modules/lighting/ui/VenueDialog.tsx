import { useCallback, useEffect, useState, type FormEvent } from 'react'
import type * as Y from 'yjs'
import { useDraft } from '../../_shared/ui/useDraft'
import { placeVenue, removeVenue, setVenue } from '../model/plotDoc'
import type { PlotVenue } from '../model/types'
import { outlineOf, outlineSize } from '../model/venueOutline'
import {
  feedLabel,
  fetchFeedVenue,
  listFeed,
  readFeedLink,
  saveFeed,
  savedFeed,
  type VenueFeed,
} from '../venue/feed'
import { importVenue, VENUE_ACCEPT, type ImportedVenue } from '../venue/importVenue'
import { isShowPack, readShowPack } from '../../schedule/pack/showPack.ts'
import styles from './VenueDialog.module.scss'

const said = (error: unknown) =>
  error instanceof Error ? error.message : 'That venue could not be read.'

/** A venue file, or the one inside a show pack: the zip is what a chief is sent. */
async function openVenueFile(file: File): Promise<ImportedVenue> {
  if (!isShowPack(file)) return importVenue(file.name, await file.arrayBuffer())
  const { venues } = readShowPack(new Uint8Array(await file.arrayBuffer()))
  if (venues.length === 0) throw new Error('There is no 3D plan of the venue in that show pack.')
  if (venues.length > 1) {
    throw new Error(
      `That show pack has ${venues.length} venues in it. Open it from Running order, Edit, to choose where each goes.`
    )
  }
  return importVenue('pack.venue.json', venues[0]!.bytes)
}

/**
 * The building the rig hangs in: bring one in, and say where it stands.
 *
 * It comes from the company's own library by a private link, or from a file,
 * which is how one arrives on a site with no internet. Either way it is for
 * one person to do once. What they bring in is part of the plot, so everybody
 * else already has it.
 */
export default function VenueDialog({
  doc,
  venue,
  onClose,
}: {
  doc: Y.Doc
  venue: PlotVenue | null
  onClose: () => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notes, setNotes] = useState<string[]>([])

  const bringIn = async (get: () => Promise<ImportedVenue>, name?: string) => {
    setBusy('Reading the venue…')
    setError(null)
    setNotes([])
    try {
      const imported = await get()
      const outline = outlineOf(imported)
      setVenue(doc, name ?? imported.def.name, outline)
      setNotes([
        ...imported.notes,
        ...(outline.dropped > 0
          ? [
              `Its smallest shapes were left out to keep it quick: ${outline.dropped.toLocaleString()} lines of them.`,
            ]
          : []),
      ])
    } catch (cause) {
      setError(said(cause))
    } finally {
      setBusy(null)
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
        aria-label="Venue"
        onClick={(e) => e.stopPropagation()}
      >
        <header className={styles.head}>
          <h2>Venue</h2>
          <button type="button" className={styles.close} onClick={onClose} aria-label="Close">
            ×
          </button>
        </header>

        <div className={styles.body}>
          {venue ? (
            <Placed doc={doc} venue={venue} />
          ) : (
            <p className={styles.note}>
              Draw the building round the rig, on the plan, the front and the 3D view. Bring it in
              once and everyone on the box has it.
            </p>
          )}

          <Library busy={busy !== null} onPick={(get, name) => void bringIn(get, name)} />

          <div className={styles.row}>
            <label className={`${styles.button} ${busy ? styles.busy : ''}`}>
              Open a venue file…
              <input
                type="file"
                className={styles.fileInput}
                accept={`${VENUE_ACCEPT},.zip`}
                disabled={busy !== null}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) void bringIn(() => openVenueFile(file))
                }}
              />
            </label>
            <span className={styles.note}>
              A DWG, a DXF, a GLB or a Session Hire show pack. This needs no internet.
            </span>
          </div>

          {busy && (
            <p className={styles.note} role="status">
              {busy}
            </p>
          )}
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          {notes.map((note) => (
            <p key={note} className={styles.note}>
              {note}
            </p>
          ))}
        </div>
      </div>
    </div>
  )
}

/** The building that is there: how big it is, and where its middle goes. */
function Placed({ doc, venue }: { doc: Y.Doc; venue: PlotVenue }) {
  const [width, depth, height] = outlineSize(venue.lines)
  return (
    <section className={styles.placed} aria-label="This venue">
      <div className={styles.row}>
        <strong className={styles.name}>{venue.name}</strong>
        <span className={styles.note}>
          {width.toFixed(1)} × {depth.toFixed(1)} m, {height.toFixed(1)} m high
        </span>
        <button type="button" className={styles.button} onClick={() => removeVenue(doc)}>
          Remove
        </button>
      </div>
      <p className={styles.note}>
        Its middle starts on the centre line at the downstage edge. Move it until the stage in the
        drawing is where the stage is.
      </p>
      <div className={styles.row}>
        <Field label="Across m" value={venue.x} onSet={(x) => placeVenue(doc, { x })} />
        <Field label="Upstage m" value={venue.y} onSet={(y) => placeVenue(doc, { y })} />
        <Field label="Floor height m" value={venue.z} onSet={(z) => placeVenue(doc, { z })} />
        <Field
          label="Angle °"
          value={venue.rotation}
          onSet={(rotation) => placeVenue(doc, { rotation })}
        />
      </div>
    </section>
  )
}

/** No `inputMode`: a phone's number pad has no minus sign, and these need one. */
function Field({
  label,
  value,
  onSet,
}: {
  label: string
  value: number
  onSet: (value: number) => void
}) {
  const draft = useDraft(String(value), (next) => {
    const number = Number(next.replace(',', '.'))
    if (next.trim() && Number.isFinite(number) && Math.abs(number) <= 5000) onSet(number)
  })
  return (
    <label className={styles.field}>
      <span>{label}</span>
      <input className={styles.number} {...draft.inputProps} />
    </label>
  )
}

function Library({
  busy,
  onPick,
}: {
  busy: boolean
  onPick: (get: () => Promise<ImportedVenue>, name: string) => void
}) {
  const [link, setLink] = useState(savedFeed)
  const [feed, setFeed] = useState<VenueFeed | null>(null)
  const [asking, setAsking] = useState(false)
  const [text, setText] = useState('')
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (from: string) => {
    setChecking(true)
    setError(null)
    try {
      setFeed(await listFeed(from))
      return true
    } catch (cause) {
      setError(said(cause))
      return false
    } finally {
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    const kept = savedFeed()
    if (kept) void load(kept)
  }, [load])

  const connect = async (e: FormEvent) => {
    e.preventDefault()
    let next: string
    try {
      next = readFeedLink(text)
    } catch (cause) {
      setError(said(cause))
      return
    }
    if (!(await load(next))) return
    setLink(next)
    setText('')
    setAsking(false)
    if (!saveFeed(next)) {
      setError('This device would not remember the link, so it will need pasting again next time.')
    }
  }

  // A site's Wi-Fi is the box and nothing behind it, so this is the likely
  // reason, and what to do about it is not obvious.
  const problem = error && (
    <p className={styles.error} role="alert">
      {error}
      {/reached/.test(error) &&
        ' The box’s Wi-Fi often has no internet: use mobile data for this, or a venue file.'}
    </p>
  )

  if (!link) {
    return (
      <section className={styles.library}>
        {asking ? (
          <form className={styles.row} onSubmit={(e) => void connect(e)}>
            <input
              className={styles.link}
              type="url"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              aria-label="Venue library link"
              placeholder="Private link from Session Hire"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <button type="submit" className={styles.primary} disabled={checking || !text.trim()}>
              {checking ? 'Connecting…' : 'Connect'}
            </button>
            <p className={styles.note}>
              A director makes it under Admin, Connections, Venues in other apps. It stays on this
              device and is never in the plot.
            </p>
          </form>
        ) : (
          <button type="button" className={styles.button} onClick={() => setAsking(true)}>
            Connect a venue library…
          </button>
        )}
        {problem}
      </section>
    )
  }

  return (
    <section className={styles.library}>
      {feed && feed.venues.length > 0 && (
        <label className={styles.pick}>
          <span>From {feed.from}</span>
          <select
            value=""
            disabled={busy}
            onChange={(e) => {
              const entry = feed.venues.find((v) => v.id === e.target.value)
              if (entry) onPick(() => fetchFeedVenue(link, entry.id), feedLabel(entry, feed.venues))
            }}
          >
            <option value="">Choose a venue…</option>
            {feed.venues.map((v) => (
              <option key={v.id} value={v.id}>
                {feedLabel(v, feed.venues)}
              </option>
            ))}
          </select>
        </label>
      )}
      {feed && feed.venues.length === 0 && (
        <p className={styles.note}>
          There are no 3D plans in {feed.from} yet. Add one on a venue’s page there.
        </p>
      )}
      {problem}
      <div className={styles.row}>
        <button
          type="button"
          className={styles.button}
          disabled={checking}
          onClick={() => void load(link)}
        >
          {checking ? 'Checking…' : 'Check for new venues'}
        </button>
        <button
          type="button"
          className={styles.button}
          onClick={() => {
            saveFeed(null)
            setLink(null)
            setFeed(null)
            setError(null)
          }}
        >
          Disconnect
        </button>
      </div>
    </section>
  )
}
