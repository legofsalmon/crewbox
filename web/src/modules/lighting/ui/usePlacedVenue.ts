import { useMemo } from 'react'
import type { PlotVenue } from '../model/types'
import { placeOutline } from '../model/venueOutline'

/**
 * The building's lines where they stand, in metres, for a drawing to use.
 *
 * By the values rather than the venue itself, because a snapshot is a new
 * object on every change to the plot and the building is hardly ever what
 * changed.
 */
export function usePlacedVenue(venue: PlotVenue | null): Float32Array | null {
  const lines = venue?.lines
  const { x = 0, y = 0, z = 0, rotation = 0 } = venue ?? {}
  return useMemo(
    () => (lines ? placeOutline(lines, { x, y, z, rotation }) : null),
    [lines, x, y, z, rotation]
  )
}

/**
 * How much further than the rig a flat drawing goes to take in the building,
 * in metres, one way along one axis. Only up to `most`: these drawings are to
 * read the rig by, and one made to fit an arena would open on empty floor.
 * The 3D view is where the whole of it can be seen.
 */
export function venueRoom(
  placed: Float32Array,
  axis: 0 | 1 | 2,
  way: 1 | -1,
  edge: number,
  most: number
): number {
  let room = 0
  for (let i = axis; i < placed.length; i += 3) {
    const past = (placed[i] - edge) * way
    if (past > room) room = past
  }
  // With a little air, so a wall is not drawn along the very edge.
  return room > 0 ? Math.min(most, room + 1) : 0
}
