import { useLayoutEffect, useSyncExternalStore } from 'react'
import { useStore } from '../store.ts'

/*
 * Where it sits: at the top of the pane, just under its header (Colly,
 * 2026-12-24). The header says where you are; this says who is live, and
 * the tab bar keeps the bottom of the screen for getting about. Each pane
 * puts an <OnAirSlot /> after its header. A pane that has none (an error
 * screen, a view added later) still gets the bar, at the top of the pane,
 * from <OnAirFallback />: a tally that silently goes missing is worse than
 * one in the wrong place.
 */
let slots = 0
const listeners = new Set<() => void>()
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
const slotCount = () => slots
const changed = (by: number) => {
  slots += by
  for (const fn of listeners) fn()
}

/** The bar, under this pane's header. */
export function OnAirSlot() {
  // Layout, not passive: the fallback has to stand down before the first
  // paint, or the bar draws twice for a frame.
  useLayoutEffect(() => {
    changed(1)
    return () => changed(-1)
  }, [])
  return <OnAirBar />
}

/** The bar at the top of the pane, only when the pane has no slot. */
export function OnAirFallback() {
  const count = useSyncExternalStore(subscribe, slotCount)
  return count === 0 ? <OnAirBar /> : null
}

/**
 * Who is live on camera.
 *
 * Two audiences, one bar. If it is you, this is the only thing on your screen
 * that matters and it says so in the loudest way the app has — you are about
 * to be looked at, and you should not have to read anything to find that out.
 * If it is somebody else, it is worth knowing quietly, because "don't call
 * Dev, he's live" is exactly the sort of thing crews get wrong over comms.
 *
 * Raised from a vision desk through the control API, never from inside the
 * app: the person on camera is the last person who should be tapping a phone,
 * and the mixer already knows before anybody else does.
 */
export default function OnAirBar() {
  const onAir = useStore((s) => s.onAir)
  const users = useStore((s) => s.users)
  const me = useStore((s) => s.me)

  if (!onAir) return null

  const mine = onAir === me?.id
  const who = users[onAir]?.name ?? 'Someone'

  return (
    <div className={`on-air ${mine ? 'on-air-me' : ''}`} role="status" aria-live="assertive">
      <span className="on-air-dot" aria-hidden />
      {mine ? 'ON AIR — you are live' : `On air: ${who}`}
    </div>
  )
}
