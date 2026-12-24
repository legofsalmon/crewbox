/**
 * A venue: the building a show goes into, apart from any one show.
 *
 * Nothing in this folder imports from the rest of the app, so it can move
 * into a package that other apps load. Stage space is metres, x to the
 * audience's right, y up, z toward the audience.
 */

/** What a layer of a drawing is drawn as. */
export type LayerUse = 'lines' | 'walls' | 'platform' | 'hidden';

export interface VenueLayer {
  name: string;
  use: LayerUse;
  /** Metres: how tall its walls stand, or how high its platform is. */
  height: number;
}

/** Everything about a venue but its geometry, which is large and found by `id`. */
export interface VenueDef {
  /** Hash of the geometry, so the same drawing is the same venue wherever it is opened. */
  id: string;
  name: string;
  kind: 'plan' | 'model';
  fileName: string;
  /** Metres in one unit of the file. */
  metresPerUnit: number;
  /** The point of a plan, in its own units, that sits at the venue's middle. */
  origin: [number, number];
  /** A model drawn with z up, as CAD does, and so stood upright. */
  zUp: boolean;
  /** Layers of a plan; a model has none. */
  layers: VenueLayer[];
}

/** One run of points in the drawing's own units, x and y in turn. */
export interface PlanLine {
  points: number[];
  closed: boolean;
}

export interface PlanLayer {
  name: string;
  lines: PlanLine[];
}

export type VenueGeometry =
  | { kind: 'plan'; layers: PlanLayer[] }
  | { kind: 'model'; glb: ArrayBuffer };

export interface VenuePlacement {
  x: number;
  z: number;
  /** The venue floor against the one the screens are measured from; below zero when the rig is on a stage. */
  elevation: number;
  /** Degrees in plan. */
  rotation: number;
}

/** A venue as one show uses it. */
export interface ShowVenue {
  def: VenueDef;
  placement: VenuePlacement;
  /** 0 to 1; the walls would otherwise hide the rig inside them. */
  opacity: number;
}
