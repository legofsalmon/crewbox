---
title: Plan, Front and 3D
section: Lighting
order: 20
blurb: The three drawings — reading them, moving positions, and what needs real data to appear.
---

# Plan, Front and 3D

Three drawings of the same rig, all live: change a trim in the Positions
dialog and every open device redraws. None of them needs a gaming laptop —
they're deliberately lightweight so a phone at the dimmer beach and a
years-old FOH machine both keep up.

## Plan

![The plan view: top-down in metres](shot:lighting-plan)

Top-down, in metres, with the centre line and the downstage edge marked.

- **Drag a position to move it** — it snaps to 0.25 m and syncs live to
  everyone.
- Zoom with the −/+ buttons, which keep the middle of the view where it is;
  unit numbers appear once you're in past 120%.
- On a phone or tablet, drag anywhere off a position to move around the
  plan, and pinch to zoom. A drag or pinch that starts on a fixture doesn't
  select it.
- Click any fixture to select it — the app flips to the Fixtures tab with
  that unit highlighted.

## Front

![The front elevation at trim height](shot:lighting-front)

The audience's view: width across, height up, everything drawn at its
position's trim. Upstage positions draw dimmer and slightly smaller so
depth stays readable in 2D. On a phone it pans and pinches like the plan.

## 3D

![The 3D view of the rig over the stage deck](shot:lighting-3d)

An orbitable view of the rig over a stage deck — **drag to orbit**, and
**Reset view** brings back the default angle. When the box is receiving
live DMX and a fixture's profile provides real pan/tilt ranges, moving
heads grow faint beam cones pointing where the desk is pointing them —
[the live page](/docs/lighting-live) covers switching that on.

![The plan on a phone](shot:lighting-plan-phone)

## The building round the rig

**Venue**, beside Positions, draws the building on all three views: its walls
and stage as faint lines behind the rig. One person brings it in, and it is
then part of the plot, so every device on the box has it with no internet.

There are two ways to bring one in:

- **From your company's venue library.** Press **Connect a venue library…** and
  paste the private link a director makes in Session Hire, under Admin,
  Connections, Venues in other apps. Then choose a venue. This needs internet,
  which the box's Wi-Fi often doesn't have, so do it before you leave or on
  mobile data. The link stays on that device and is never in the plot.
- **From a file.** **Open a venue file…** takes the DWG a venue sends, a DXF, a GLB or
  a Session Hire show pack, and needs no internet. A DWG can be from AutoCAD's
  1994 format on.

The middle of the drawing starts on the centre line at the downstage edge,
which is seldom where it belongs. Set **Across**, **Upstage**, **Floor height**
and **Angle** until the stage in the drawing is where the stage is. Undo works
on all of it, and **Remove** takes the building out again.

- A big drawing keeps its biggest shapes, up to 4,000 lines, so a phone can
  still turn it. The dialog says when something was left out.
- Plan and Front go a little way past the rig to take in the nearest walls. To
  see the whole building, open 3D and zoom out.

## What the drawings need from your data

The drawings are only as good as the plot's numbers:

| You see                      | Because                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------ |
| Fixtures in a neat line      | Their position has a length and they're spread along it                        |
| Sensible heights in Front/3D | Positions have real trim heights                                               |
| Beam cones in 3D             | Live levels are on **and** the fixture has a GDTF profile with pan/tilt ranges |
| A dot at stage centre        | The fixture has no position — it's parked in "No position"                     |

An MVR import fills nearly all of this in one go — positions, real
coordinates along the truss, profiles. A CSV import gives you the list but
not the geometry; see [the import comparison](/docs/lighting-import).
