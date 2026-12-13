// The zones of the photo that receive the mouse (or finger) click, distinct from those that are seen and light up: an
// invisible zone per output, at least 24 × 24 screen px (WCAG 2.5.8) even if the button in the photo is smaller,
// and not overlapping the one beside it. They depend on the photo's scale, because what matters is screen pixels.
//
// - The round buttons (A, B, X, Y, Back, Start, Xbox) grow in a circle up to 24 px in diameter; a small button that is not
//   round (the DualSense's Create and Options), in the circle around it.
// - The triggers and bumpers, which are elongated shapes stuck together, are widened with an invisible stroke
//   by what they lack; where they touch, the one later in the reading order wins.
// - Each stick is a central disc (press) with four sectors around it (one direction each) that together
//   reach far enough for each sector to measure 24 px on its shortest side.
// - The d-pad, whose arms are stuck together and measure about 12 px, is split into four wedges coming out of its centre
//   (each at least 24 px): whatever is closest to an arm belongs to that arm.
//
// All in pixels of the controller's photo (the Xbox one's, 1536 × 1024, if no other is given), like its zones.

import { DPAD, RIGHT_STICK, LEFT_STICK, ZONES, type DpadReach, type Stick, type ZoneShape } from './map-zones'

/** The shortest side of what can be pressed, in screen pixels (WCAG 2.5.8). */
export const MIN_TARGET = 24

export type PressableShape =
  | { kind: 'circle'; cx: number; cy: number; r: number }
  /** A polygon (`M`, `L` and `Z`), with an invisible stroke `widening` photo px wide on the outside. */
  | { kind: 'path'; d: string; widening: number }
  /** A ring sector between `r0` and `r1` (with `r0` = 0, a wedge), from `a0` to `a1` degrees (clockwise, `y` pointing down). */
  | { kind: 'ring'; cx: number; cy: number; r0: number; r1: number; a0: number; a1: number }

/** What the press zones of a controller come from: its zones, its sticks and its d-pad. */
export interface PressModel {
  zones: Readonly<Record<string, readonly ZoneShape[]>>
  leftStick: Stick
  rightStick: Stick
  dpad: DpadReach
}

export const XBOX_PRESS: PressModel = { zones: ZONES, leftStick: LEFT_STICK, rightStick: RIGHT_STICK, dpad: DPAD }

/** A margin so the zone really measures 24 px and not 23.9. */
const SLACK = 0.5
/** What is added to the 24 px in what is widened or lengthened (triggers and bumpers, sticks, d-pad), in screen pixels: a subpixel placement does not leave the zone at 23.9. */
const SLACK_PX = 0.4

const SINGLE = ['A', 'B', 'X', 'Y', 'back', 'start', 'guide'] as const
const ELONGATED = ['left_trigger', 'right_trigger', 'left_bumper', 'right_bumper'] as const

const DEGREES = {
  up: [225, 315],
  right: [315, 405],
  down: [45, 135],
  left: [135, 225],
} as const

/** The points of a polygon `M x y L x y … Z`. */
export function pathPoints(d: string): [number, number][] {
  const n = d.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? []
  const points: [number, number][] = []
  for (let i = 0; i + 1 < n.length; i += 2) points.push([n[i], n[i + 1]])
  return points
}

/** The box a polygon occupies, without its widening. */
export function pathBox(d: string): { width: number; height: number } {
  const p = pathPoints(d)
  const xs = p.map((q) => q[0])
  const ys = p.map((q) => q[1])
  return { width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
}

/** The centre of a zone: a circle's, or that of the box of a polygon. */
export function zoneCenter(f: ZoneShape): [number, number] {
  if (f.kind === 'circle') return [f.cx, f.cy]
  if (f.kind !== 'path') throw new Error('a d-pad arm has no centre of its own')
  const p = pathPoints(f.d)
  const xs = p.map((q) => q[0])
  const ys = p.map((q) => q[1])
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]
}

/** The SVG path of a ring sector (with `r0` = 0, a wedge with its vertex at the centre). */
export function annulusPath(f: Extract<PressableShape, { kind: 'ring' }>): string {
  const rad = (g: number) => (g * Math.PI) / 180
  const p = (r: number, g: number) => `${(f.cx + r * Math.cos(rad(g))).toFixed(2)} ${(f.cy + r * Math.sin(rad(g))).toFixed(2)}`
  const large = f.a1 - f.a0 > 180 ? 1 : 0
  if (f.r0 <= 0) return `M${f.cx} ${f.cy} L${p(f.r1, f.a0)} A${f.r1} ${f.r1} 0 ${large} 1 ${p(f.r1, f.a1)} Z`
  return `M${p(f.r1, f.a0)} A${f.r1} ${f.r1} 0 ${large} 1 ${p(f.r1, f.a1)} L${p(f.r0, f.a1)} A${f.r0} ${f.r0} 0 ${large} 0 ${p(f.r0, f.a0)} Z`
}

function sectors(cx: number, cy: number, r0: number, r1: number) {
  return Object.fromEntries(
    (Object.keys(DEGREES) as (keyof typeof DEGREES)[]).map((k) => [k, { kind: 'ring', cx, cy, r0, r1, a0: DEGREES[k][0], a1: DEGREES[k][1] } as const]),
  ) as Record<keyof typeof DEGREES, Extract<PressableShape, { kind: 'ring' }>>
}

/** The press zones of each output with the photo at `scale` screen pixels per photo pixel. */
export function pressZones(scale: number, model: PressModel = XBOX_PRESS): Readonly<Record<string, readonly PressableShape[]>> {
  const half = MIN_TARGET / 2 / scale
  const zones: Record<string, readonly PressableShape[]> = {}

  for (const s of SINGLE) {
    const f = model.zones[s][0]
    if (f.kind === 'circle') {
      zones[s] = [{ kind: 'circle', cx: f.cx, cy: f.cy, r: Math.max(f.r, half + SLACK / scale) }]
      continue
    }
    if (f.kind !== 'path') throw new Error(`${s} is neither a circle nor a polygon`)
    // A small button that is not round: the circle around its box (a widening on each side would make it huge).
    const [cx, cy] = zoneCenter(f)
    const box = pathBox(f.d)
    zones[s] = [{ kind: 'circle', cx, cy, r: Math.max(Math.hypot(box.width, box.height) / 2, half + SLACK / scale) }]
  }

  for (const s of ELONGATED) {
    const f = model.zones[s][0]
    if (f.kind !== 'path') throw new Error(`${s} is not a path`)
    const box = pathBox(f.d)
    const missing = Math.max(0, MIN_TARGET + SLACK_PX - Math.min(box.width, box.height) * scale)
    // On the outside of the shape, what each side lacks (where they touch, the later one wins: that is why per side and not spread out).
    zones[s] = [{ kind: 'path', d: f.d, widening: (2 * missing) / scale }]
  }

  for (const [prefix, stick] of [['left', model.leftStick], ['right', model.rightStick]] as const) {
    const r0 = Math.max(stick.r * 0.42, half + SLACK / scale)
    const r0px = r0 * scale
    // A sector measures, on its shortest side, `r1 - r0 · sin 45°`: it is required to reach 24 px.
    const r1 = Math.max(stick.r, (MIN_TARGET + SLACK_PX + r0px * Math.SQRT1_2) / scale)
    zones[`${prefix}_stick`] = [{ kind: 'circle', cx: stick.cx, cy: stick.cy, r: r0 }]
    const bySector = sectors(stick.cx, stick.cy, r0, r1)
    zones[`${prefix}_joy_up`] = [bySector.up]
    zones[`${prefix}_joy_down`] = [bySector.down]
    zones[`${prefix}_joy_left`] = [bySector.left]
    zones[`${prefix}_joy_right`] = [bySector.right]
  }

  const reach = Math.max(model.dpad.reach, (MIN_TARGET + SLACK_PX) / scale)
  const wedges = sectors(model.dpad.cx, model.dpad.cy, 0, reach)
  zones.dpad_N = [wedges.up]
  zones.dpad_S = [wedges.down]
  zones.dpad_W = [wedges.left]
  zones.dpad_E = [wedges.right]
  return zones
}

// ------------------------------------------------------------------------------- what falls inside a zone

function insidePolygon(p: [number, number][], x: number, y: number): boolean {
  let inside = false
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i]
    const [xj, yj] = p[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

function distanceToSegment(x: number, y: number, a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const l2 = dx * dx + dy * dy
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2))
  return Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy))
}

/** The point (in photo pixels) falls inside the zone. It is what the browser does on click. */
export function pointInZone(f: PressableShape, x: number, y: number): boolean {
  if (f.kind === 'circle') return Math.hypot(x - f.cx, y - f.cy) <= f.r
  if (f.kind === 'ring') {
    const r = Math.hypot(x - f.cx, y - f.cy)
    if (r < f.r0 || r > f.r1) return false
    const g = (Math.atan2(y - f.cy, x - f.cx) * 180) / Math.PI
    // The angle from where the sector starts, between 0 and 360. With the modulo and not a +360 / −360 loop: right on the edge
    // between two sectors, the loop rounds (−135.00000000000006 + 360 + 360 − 360 = 225) and leaves the point in both.
    return (((g - f.a0) % 360) + 360) % 360 < f.a1 - f.a0
  }
  const p = pathPoints(f.d)
  if (insidePolygon(p, x, y)) return true
  if (f.widening <= 0) return false
  for (let i = 0; i < p.length; i++) if (distanceToSegment(x, y, p[i], p[(i + 1) % p.length]) <= f.widening / 2) return true
  return false
}
