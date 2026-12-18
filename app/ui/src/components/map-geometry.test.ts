// The controller map's layout: at any window width (900 to 1600 px, which leaves the card between about 570 and 900 px;
// with zoom, quite a bit less) and with any profile (empty, full with the longest labels
// that can come up, mixed, with different top ones, or with the longest behaviour lines under every pill), with the
// system text at its size or up to double: nothing
// leaves the canvas, no label overlaps another, the lines neither cross each other nor pass through someone else's label, and
// the photo does not go below 300 px (or, if the card is so narrow that the labels do not fit at the sides, the labels go below).
// On the three controllers the map can show (Xbox, DualSense and Switch 2 Pro); the DualSense and the Switch photo do not
// go below their own minimum (390 and 340 px), at which their press zones still fit.
import { describe, expect, it } from 'vitest'
import { OUTPUTS } from '@/logic/capabilities'
import {
  intoBands,
  CONTROLS,
  layOutMap,
  EXTRA_FONT_SIZE,
  NAME_FONT_SIZE,
  PILL_FONT_SIZE,
  measureApprox,
  splitByWords,
  type LaidOutControl,
  type ControlEntry,
  type RowEntry,
  type MapLayout,
  type Rect,
} from './map-geometry'
import { ZONES, PHOTO_HEIGHT, PHOTO_WIDTH, stickSector, LEFT_STICK, ARM } from './map-zones'
import { CONTROLLERS, type ControllerModel } from './map-controllers'
import { pathBox, zoneCenter } from './map-press'
import { ca } from '@/i18n/catalogs/ca'
import { en } from '@/i18n/catalogs/en'
import { es } from '@/i18n/catalogs/es'

const NAMES: Record<string, string> = { LS: 'Stick izquierdo', RS: 'Stick derecho', dpad: 'Cruceta', guide: 'Xbox', back: 'Atrás', start: 'Inicio' }
const nameOf = (id: string) => NAMES[id] ?? id

const LONG = '↑ PS2 ▼ Sorbo fuerte +12'
const row = (output: string, text = LONG, extra: string | null = 'proporcional'): RowEntry => ({ output, text, extra })

/**
 * The widest line a pill can carry below it with a behaviour, in any language: the longest short name of a behaviour
 * and the longest note («no s’executa»), joined as `Gamepad.tsx` joins them. On a stick or the d-pad it comes after
 * what that direction does in the game, which can be 40 characters long.
 */
const widest = (texts: readonly string[]) => texts.reduce((a, b) => (measureApprox(b, 1) > measureApprox(a, 1) ? b : a))
const BEHAVIOR_LINE = widest(
  [en, es, ca].map((c) => {
    const x = c.xboxController
    return x.actionBelow(widest(Object.values(c.functions.short)), widest([x.notMounted, x.doesNotRun, x.proportional]))
  }),
)
const ACTION_40 = 'Reload the secondary weapon and aim now!'

type Profile = 'empty' | 'full' | 'mixed' | 'top' | 'behaviour'
function inputs(profile: Profile, controls: readonly (typeof CONTROLS)[number][] = CONTROLS): ControlEntry[] {
  return controls.map((d) => ({
    id: d.id,
    name: nameOf(d.id),
    unassigned: 'Sin asignar',
    rows:
      profile === 'empty'
        ? []
        : profile === 'full'
          ? d.outputs.map((s) => row(s))
          : profile === 'behaviour'
            ? d.outputs.map((s) => row(s, LONG, d.outputs.length > 1 ? `${ACTION_40} · ${BEHAVIOR_LINE}` : BEHAVIOR_LINE))
          : profile === 'top'
            ? // The top ones, very different: Back without a gesture, Xbox short and Start long.
              d.id === 'guide'
              ? [row('guide', 'Labio', null)]
              : d.id === 'start'
                ? [row('start', 'PS4 ▼ Sorbo fuerte +12', null)]
                : []
            : d.outputs.length > 1
              ? d.outputs.slice(0, 2).map((s) => row(s, 'PS1 ▲ Soplo suave', null))
              : d.id === 'A' || d.id === 'LB'
                ? [row(d.outputs[0], 'PS3 ▼ Sorbo suave', null)]
                : [],
  }))
}

/** From the narrowest card seen (a 600 px window) to a 2000 px window; with the mode change in between. */
const WIDTHS = [308, 408, 540, 551, 552, 567, 568, 611, 700, 800, 900, 1000, 1300, 1600, 2000]
/** The system text size divided by 16 px: normal, 125 %, 150 % and 200 %. */
const TEXTS = [1, 1.25, 1.5, 2]
const PROFILES: Profile[] = ['empty', 'full', 'mixed', 'top', 'behaviour']

const inside = (r: Rect, a: number, h: number) => r.x >= -0.01 && r.y >= -0.01 && r.x + r.width <= a + 0.01 && r.y + r.height <= h + 0.01
const overwrites = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

type P = readonly [number, number]
/** Two segments cross (really: touching at a common endpoint does not count). */
function cross(a: P, b: P, c: P, d: P): boolean {
  const orient = (p: P, q: P, r: P) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
  const o1 = orient(a, b, c)
  const o2 = orient(a, b, d)
  const o3 = orient(c, d, a)
  const o4 = orient(c, d, b)
  return o1 * o2 < -1e-9 && o3 * o4 < -1e-9
}
function crossingLines(m: MapLayout): string[] {
  const found: string[] = []
  for (let i = 0; i < m.controls.length; i++) {
    for (let j = i + 1; j < m.controls.length; j++) {
      const a = m.controls[i].line
      const b = m.controls[j].line
      for (let p = 0; p + 1 < a.length; p++) {
        for (let q = 0; q + 1 < b.length; q++) {
          if (cross(a[p], a[p + 1], b[q], b[q + 1])) found.push(`${m.controls[i].def.id} × ${m.controls[j].def.id}`)
        }
      }
    }
  }
  return found
}

/** All the boxes that occupy something: the whole label, and separately each pill and each «proporcional» line. */
function boxesOf(c: LaidOutControl): Rect[] {
  return [c.box, ...c.rows.map((f) => f.box)]
}

/** Some point of the segment falls inside another label's box, or within `margin` px of it. */
function segmentNear(a: P, b: P, r: Rect, margin: number): boolean {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1])
  const steps = Math.max(1, Math.ceil(length * 2))
  for (let k = 0; k <= steps; k++) {
    const x = a[0] + ((b[0] - a[0]) * k) / steps
    const y = a[1] + ((b[1] - a[1]) * k) / steps
    if (x > r.x - margin && x < r.x + r.width + margin && y > r.y - margin && y < r.y + r.height + margin) return true
  }
  return false
}

/** The lines that pass inside a label that is not theirs or within 4 px of it. */
function linesUnderForeignLabels(m: MapLayout): string[] {
  const found: string[] = []
  for (const c of m.controls) {
    for (const other of m.controls) {
      if (other === c) continue
      for (let k = 0; k + 1 < c.line.length; k++) {
        if (segmentNear(c.line[k], c.line[k + 1], other.box, 4)) found.push(`${c.def.id} passes close to ${other.def.id}`)
      }
    }
  }
  return found
}

type Obstacles = Record<string, { cx: number; cy: number; r: number }>

/**
 * A controller's buttons, as circles in photo pixels: the lettered and round ones (a small one that is not round, the
 * circle around it), the sticks and the d-pad.
 */
function obstaclesOf(model: ControllerModel): Obstacles {
  const all: Obstacles = {}
  for (const k of ['A', 'B', 'X', 'Y', 'back', 'start', 'guide']) {
    const z = model.zones[k][0]
    if (z.kind === 'circle') all[k] = z
    else if (z.kind === 'path') {
      const [cx, cy] = zoneCenter(z)
      const box = pathBox(z.d)
      all[k] = { cx, cy, r: Math.hypot(box.width, box.height) / 2 }
    }
  }
  all.LS = model.leftStick
  all.RS = model.rightStick
  if (model.kind === 'xbox') {
    // The d-pad, as far as the tip of an arm reaches (the cap of the upper one, which is not rotated, moved 40 px down).
    const [u, v] = CONTROLS.find((c) => c.id === 'dpad')!.point
    const tip = Math.min(...[...ARM.cap.d.matchAll(/[\d.]+,([\d.]+)/g)].map((x) => Number(x[1]))) + 40
    all.dpad = { cx: u * PHOTO_WIDTH, cy: v * PHOTO_HEIGHT, r: v * PHOTO_HEIGHT - tip }
  } else all.dpad = { cx: model.dpad.cx, cy: model.dpad.cy, r: model.dpad.reach }
  return all
}

/** How far a segment passes from a point. */
function distance(a: P, b: P, cx: number, cy: number): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const l = dx * dx + dy * dy
  const t = l === 0 ? 0 : Math.max(0, Math.min(1, ((cx - a[0]) * dx + (cy - a[1]) * dy) / l))
  return Math.hypot(cx - (a[0] + t * dx), cy - (a[1] + t * dy))
}

/** The lines of the sides that pass over a button that is not theirs. */
function linesOverButtons(m: MapLayout, obstacles: Obstacles): string[] {
  const found: string[] = []
  for (const c of m.controls.filter((x) => x.def.side !== 'top')) {
    for (const [id, o] of Object.entries(obstacles)) {
      if (id === c.def.id) continue
      const cx = m.photo.x + o.cx * m.scale
      const cy = m.photo.y + o.cy * m.scale
      for (let k = 0; k + 1 < c.line.length; k++) if (distance(c.line[k], c.line[k + 1], cx, cy) <= o.r * m.scale) found.push(`${c.def.id} over ${id}`)
    }
  }
  return found
}

for (const model of Object.values(CONTROLLERS)) {
  const obstacles = obstaclesOf(model)
  for (const profile of PROFILES) {
  for (const text of TEXTS) {
    for (const width of WIDTHS) {
      describe(`${model.kind}: with the drawing at ${width} px, the text at ${text * 100} % and the ${profile} profile`, () => {
        const m = layOutMap(inputs(profile, model.controls), width, measureApprox, { text, frame: model })
        const lateral = m.mode === 'side'

        it('the canvas measures what the screen measures, and everything fits inside', () => {
          expect(m.width).toBe(width)
          expect(inside(m.photo, m.width, m.height)).toBe(true)
          for (const c of m.controls) for (const r of boxesOf(c)) expect(inside(r, m.width, m.height), `${c.def.id}: ${JSON.stringify(r)}`).toBe(true)
        })

        it('the photo: with the labels at the sides it does not go below its minimum; if they do not fit, it goes on top and at full width; it never exceeds 520', () => {
          expect(m.mode).toBe(width - 8 >= model.minPhoto + 2 * (100 * text + 30) ? 'side' : 'stacked')
          if (lateral) expect(m.photo.width).toBeGreaterThanOrEqual(model.minPhoto - 0.01)
          else expect(m.photo.width).toBeCloseTo(Math.max(100, Math.min(520, width - 8)), 5)
          expect(m.photo.width).toBeLessThanOrEqual(520 + 0.01)
          expect(m.photo.height / m.photo.width).toBeCloseTo(model.height / model.width, 4)
          expect(m.photo.x + m.photo.width / 2).toBeCloseTo(m.width / 2, 1)
          expect(m.scale).toBeCloseTo(m.photo.width / model.width, 6)
        })

        it('the font size is that of the system text, and everything is in reading order', () => {
          expect(m.fontSizes).toEqual({ name: NAME_FONT_SIZE * text, pill: PILL_FONT_SIZE * text, extra: EXTRA_FONT_SIZE * text })
          expect(m.controls.map((c) => c.def.id)).toEqual(model.controls.map((c) => c.id))
        })

        it('no label overlaps another or the photo', () => {
          const all = m.controls
          for (let i = 0; i < all.length; i++) {
            expect(overwrites(all[i].box, m.photo), `${all[i].def.id} and the photo`).toBe(false)
            for (let j = i + 1; j < all.length; j++) {
              expect(overwrites(all[i].box, all[j].box), `${all[i].def.id} and ${all[j].def.id}`).toBe(false)
            }
          }
        })

        it('the pills of a label are inside it, one below another, and the texts inside their pill', () => {
          for (const c of m.controls) {
            c.rows.forEach((f, i) => {
              expect(f.box.y).toBeGreaterThanOrEqual(c.box.y + 20 * text - 0.01)
              expect(f.box.y + f.box.height + f.extra.length * 14 * text).toBeLessThanOrEqual(c.box.y + c.box.height + 0.01)
              if (i > 0) expect(f.box.y).toBeGreaterThan(c.rows[i - 1].box.y + c.rows[i - 1].box.height - 0.01)
              for (const l of f.lines) {
                expect(l.y).toBeGreaterThan(f.box.y)
                expect(l.y).toBeLessThan(f.box.y + f.box.height)
                expect(measureApprox(l.text, m.fontSizes.pill)).toBeLessThanOrEqual(f.box.width - 14 * text + 0.01)
              }
              // The lines below the pill (the note, the behaviour, the action) stay inside their label too, by its alignment.
              for (const l of f.extra) {
                const w = measureApprox(l.text, m.fontSizes.extra)
                const left = c.alignment === 'end' ? l.x - w : c.alignment === 'middle' ? l.x - w / 2 : l.x
                expect(left, `${c.def.id}: ${l.text}`).toBeGreaterThanOrEqual(c.box.x - 0.01)
                expect(left + w, `${c.def.id}: ${l.text}`).toBeLessThanOrEqual(c.box.x + c.box.width + 0.01)
              }
            })
          }
        })

        if (lateral) {
          it('the lines start from the photo, do not cross, end beside their label without entering it and do not pass through the label of another', () => {
            expect(crossingLines(m)).toEqual([])
            expect(linesUnderForeignLabels(m)).toEqual([])
            for (const c of m.controls) {
              const [ix, iy] = c.line[0]
              expect(ix, `${c.def.id} starts from the photo`).toBeGreaterThan(m.photo.x)
              expect(ix).toBeLessThan(m.photo.x + m.photo.width)
              expect(iy).toBeGreaterThan(m.photo.y)
              expect(iy).toBeLessThan(m.photo.y + m.photo.height)
              const [fx, fy] = c.line[c.line.length - 1]
              if (c.def.side !== 'top') {
                if (c.def.side === 'left') expect(fx).toBeGreaterThan(c.box.x + c.box.width)
                else expect(fx).toBeLessThan(c.box.x)
                // It enters the label between the top of its name and the bottom of its first pill.
                expect(fy, c.def.id).toBeGreaterThanOrEqual(c.box.y + 2 * text - 1e-6)
                expect(fy, c.def.id).toBeLessThanOrEqual(c.box.y + 36 * text + 1e-6)
              } else {
                expect(fy).toBeGreaterThan(c.box.y + c.box.height)
                expect(fx).toBeCloseTo(c.box.x + c.box.width / 2, 5)
              }
            }
          })

          it('no line of the sides passes over a button that is not its own', () => {
            expect(linesOverButtons(m, obstacles)).toEqual([])
          })

          it('each line of the sides is a diagonal at its angle and a horizontal inside its band; only if its label did not fit does it bend outside the photo', () => {
            for (const c of m.controls.filter((x) => x.def.side !== 'top')) {
              const id = c.def.id
              const edge = c.def.side === 'left' ? m.photo.x : m.photo.x + m.photo.width
              const end = c.line[c.line.length - 1]
              expect(end[0], id).toBeCloseTo(edge + (c.def.side === 'left' ? -14 : 14), 5)
              const bent = Math.abs(end[1] - c.line[c.line.length - 2][1]) > 1e-6
              // Without the bend: the diagonal (if there is one) and the horizontal.
              const route = bent ? c.line.slice(0, -1) : c.line
              if (bent) expect(route[route.length - 1][0], id).toBeCloseTo(edge, 5)
              expect(route.length, id).toBeLessThanOrEqual(3)
              const [, turn] = route[route.length - 1]
              expect(route[route.length - 2][1], id).toBeCloseTo(turn, 9)
              if (route.length === 3) {
                const [[x0, y0], [x1, y1]] = route
                expect((Math.atan2(Math.abs(y1 - y0), Math.abs(x1 - x0)) * 180) / Math.PI, id).toBeCloseTo(c.def.angle ?? 45, 5)
              }
              const [low, high] = c.def.band!
              expect(turn, id).toBeGreaterThanOrEqual(m.photo.y + low * m.photo.height - 1e-6)
              expect(turn, id).toBeLessThanOrEqual(m.photo.y + high * m.photo.height + 1e-6)
            }
          })

          it('the left from top to bottom, the centre from left to right, and the right from top to bottom', () => {
            for (const side of ['left', 'right'] as const) {
              const ys = m.controls.filter((c) => c.def.side === side).map((c) => c.box.y)
              expect(ys).toEqual([...ys].sort((a, b) => a - b))
            }
            const xs = m.controls.filter((c) => c.def.side === 'top').map((c) => c.box.x)
            expect(xs).toEqual([...xs].sort((a, b) => a - b))
          })
        } else {
          it('stacked: no lines, the labels below the photo, in two columns', () => {
            for (const c of m.controls) {
              expect(c.line, c.def.id).toEqual([])
              expect(c.box.y, c.def.id).toBeGreaterThan(m.photo.y + m.photo.height)
            }
            // Those on the left and the centre, in the left column, and those on the right, in the other; each from top to bottom.
            const left = m.controls.filter((c) => c.def.side !== 'right')
            const right = m.controls.filter((c) => c.def.side === 'right')
            expect(new Set(left.map((c) => Math.round(c.box.x))).size).toBe(1)
            expect(new Set(right.map((c) => Math.round(c.box.x))).size).toBe(1)
            expect(right[0].box.x).toBeGreaterThan(left[0].box.x + left[0].box.width - 0.01)
            for (const col of [left, right]) {
              const ys = col.map((c) => c.box.y)
              expect(ys).toEqual([...ys].sort((a, b) => a - b))
            }
          })
        }
      })
    }
  }
  }
}

describe('the map with the data of the proposal of the owner', () => {
  it('at 960 px and with one label per button, the photo measures 480 px or more and the labels fit at the sides without splitting', () => {
    const simple: ControlEntry[] = CONTROLS.map((d) => ({
      id: d.id,
      name: nameOf(d.id),
      unassigned: 'Sin asignar',
      rows: [{ output: d.outputs[0], text: 'PS3 ▲ Soplo fuerte', extra: null }],
    }))
    const m = layOutMap(simple, 960)
    expect(m.photo.width).toBeGreaterThanOrEqual(480)
    for (const c of m.controls) for (const f of c.rows) expect(f.lines).toHaveLength(1)
  })
})

describe('long labels split into two lines instead of being cut off', () => {
  it('with little width, a long pill wraps to a second line; with a lot, it does not', () => {
    const one: ControlEntry[] = [{ id: 'A', name: 'A', unassigned: 'Sin asignar', rows: [{ output: 'A', text: '↑ PS2 ▼ Sorbo fuerte +12', extra: null }] }]
    const narrow = layOutMap(one, 611)
    const width = layOutMap(one, 1600)
    expect(width.controls[0].rows[0].lines).toHaveLength(1)
    // All the text is still there.
    expect(narrow.controls[0].rows[0].lines.map((l) => l.text).join(' ')).toBe('↑ PS2 ▼ Sorbo fuerte +12')
  })
  it('splitByWords: whole if it fits; if not, by words; a word longer than the line stays whole', () => {
    const measure = (t: string) => t.length * 10
    expect(splitByWords('PS2 ▲ Soplo', 200, measure)).toEqual(['PS2 ▲ Soplo'])
    expect(splitByWords('PS2 ▲ Soplo fuerte', 100, measure)).toEqual(['PS2 ▲', 'Soplo', 'fuerte'])
    expect(splitByWords('proporcionalísimo', 50, measure)).toEqual(['proporcionalísimo'])
  })
})

describe('the font sizes', () => {
  it('the name comes out at 14 px and the labels at 12.5 px: they never shrink with the window', () => {
    expect(NAME_FONT_SIZE).toBeGreaterThanOrEqual(14)
    expect(PILL_FONT_SIZE).toBeGreaterThanOrEqual(12.5)
  })
})

describe('the zones of the photo', () => {
  it('each output of the controller has its zone (to light it up and to press it)', () => {
    expect(OUTPUTS.filter((s) => !(s in ZONES))).toEqual([])
    expect(Object.keys(ZONES).filter((s) => !(OUTPUTS as readonly string[]).includes(s))).toEqual([])
  })
  it('each control shows outputs that exist, and between them all 25 are there exactly once', () => {
    const all = CONTROLS.flatMap((c) => c.outputs)
    expect(new Set(all).size).toBe(all.length)
    expect([...all].sort()).toEqual([...OUTPUTS].sort())
  })
  it('the four sectors of a stick do not touch: each takes a quarter of the ring, with a gap between them', () => {
    const sectors = (['up', 'down', 'left', 'right'] as const).map((d) => stickSector(LEFT_STICK, d))
    expect(new Set(sectors).size).toBe(4)
    // The top one starts to the right of the axis and ends to its left, above the stick's centre.
    const nums = (d: string) => [...d.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]))
    const up = nums(sectors[0])
    expect(up[1]).toBeLessThan(LEFT_STICK.cy)
    const down = nums(sectors[1])
    expect(down[1]).toBeGreaterThan(LEFT_STICK.cy)
  })
})

describe('intoBands: each label where its line arrives, inside the band of its line', () => {
  const m = { landTop: 2, landBottom: 36, endY: 18 }
  it('if they fit, each one lands at its preferred height, 18 px below its top', () => {
    expect(intoBands([[0, 100], [150, 250]], [50, 200], [40, 40], 4, -1000, m)).toEqual([32, 182])
  })
  it('if they do not fit at their preferred height, the upper one rises inside its band so that the lower one still lands in its own', () => {
    const heads = intoBands([[50, 60], [55, 80]], [60, 70], [40, 40], 4, -1000, m)
    expect(heads[1] - heads[0]).toBeGreaterThanOrEqual(44 - 1e-9)
    // The first one's line enters at the bottom of its pill, at the top of its band…
    expect(heads[0]).toBeCloseTo(50 - 36, 9)
    // …and the second one's, inside its band.
    expect(heads[1] + 2).toBeLessThanOrEqual(80)
  })
  it('never above the minimum; what does not fit goes down, even out of its band', () => {
    expect(intoBands([[0, 10], [0, 10]], [5, 5], [40, 40], 4, 0, m)).toEqual([0, 44])
  })
  it('with no labels, nothing', () => {
    expect(intoBands([], [], [], 4, 0, m)).toEqual([])
  })
})

describe('the bands of the lines', () => {
  it('on each side they go down in reading order without touching, and each preferred height is inside its band', () => {
    for (const side of ['left', 'right'] as const) {
      const defs = CONTROLS.filter((c) => c.side === side)
      for (const [i, d] of defs.entries()) {
        const [low, high] = d.band!
        expect(low, d.id).toBeLessThan(high)
        expect(d.anchor!, d.id).toBeGreaterThanOrEqual(low)
        expect(d.anchor!, d.id).toBeLessThanOrEqual(high)
        if (i > 0) expect(low, d.id).toBeGreaterThan(defs[i - 1].band![1])
      }
    }
  })
})

describe('the point of the line on the lettered buttons', () => {
  it('it is on the edge of the button, towards where the line leaves, and on the others at their centre', () => {
    const m = layOutMap(inputs('mixed'), 1000)
    const of = (id: string) => m.controls.find((c) => c.def.id === id)!
    const center = (id: string): [number, number] => {
      const [u, v] = CONTROLS.find((c) => c.id === id)!.point
      return [m.photo.x + u * m.photo.width, m.photo.y + v * m.photo.height]
    }
    const [yx, yy] = center('Y')
    const [px, py] = of('Y').line[0]
    expect(Math.hypot(px - yx, py - yy)).toBeCloseTo(0.0344 * m.photo.width, 3)
    expect(px).toBeGreaterThan(yx)
    expect(of('LT').line[0]).toEqual(center('LT'))
    expect(of('LS').line[0]).toEqual(center('LS'))
  })
})

describe('the photo does not shrink because of the labels: they split first', () => {
  it('with the longest labels, the photo measures half the width (at least 300 and up to 400 px) as long as there is room for the columns', () => {
    for (const [width, minimum] of [[552, 300], [611, 300], [700, 346], [800, 396], [1000, 400], [1600, 400]] as const) {
      const m = layOutMap(inputs('full'), width)
      expect(m.photo.width, `at ${width}`).toBeGreaterThanOrEqual(minimum - 0.01)
    }
  })
  it('with short labels, the photo grows up to 520 px', () => {
    const short: ControlEntry[] = CONTROLS.map((d) => ({ id: d.id, name: d.id, unassigned: 'Sin asignar', rows: [] }))
    expect(layOutMap(short, 1600).photo.width).toBe(520)
    expect(layOutMap(short, 800).photo.width).toBeGreaterThan(400)
  })
  it('over the whole window range (a 900 to 1600 px window: a 570 to 1340 px card) and with everything assigned, the photo does not go below 300 px', () => {
    for (let width = 552; width <= 1500; width += 4) {
      for (const profile of ['full', 'mixed', 'empty'] as const) {
        expect(layOutMap(inputs(profile), width).photo.width, `${profile} at ${width}`).toBeGreaterThanOrEqual(300 - 0.01)
      }
    }
  })
})

describe('the column measures what the widest label does', () => {
  it('the «proporcional» line also counts if it is wider than its pill', () => {
    const short = (extra: string | null): ControlEntry[] => [
      { id: 'LT', name: 'LT', unassigned: 'Sin asignar', rows: [{ output: 'left_trigger', text: 'PS1', extra }] },
    ]
    const without = layOutMap(short(null), 1000).controls[0].box.width
    const withIt = layOutMap(short('proporcional'), 1000).controls[0].box.width
    expect(withIt).toBeGreaterThan(without)
    expect(withIt).toBeCloseTo(measureApprox('proporcional', 11.5), 5)
  })
})

describe('the route of each line', () => {
  const m = layOutMap(inputs('mixed'), 1000)
  const of = (id: string) => m.controls.find((c) => c.def.id === id)!

  it('those at the sides are a diagonal and a horizontal, or a single horizontal', () => {
    for (const c of m.controls.filter((x) => x.def.side !== 'top')) {
      const line = c.line
      expect(line.length, c.def.id).toBeLessThanOrEqual(3)
      expect(line[line.length - 1][1], c.def.id).toBeCloseTo(line[line.length - 2][1], 9)
    }
  })
  it('the buttons already at the height of their label go straight to it; the d-pad goes down at 45° between its left and lower arms', () => {
    for (const id of ['LB', 'LS', 'RB', 'Y', 'B']) expect(of(id).line, id).toHaveLength(2)
    const [[x0, y0], [x1, y1]] = of('dpad').line
    expect(x1).toBeLessThan(x0)
    expect(y1 - y0).toBeCloseTo(x0 - x1, 6)
  })
  it('Xbox goes straight up from its button to its label; Back and Start go up to the leg, run below all the labels and go up to the centre of their own', () => {
    const bottomOfAll = Math.max(...m.controls.filter((c) => c.def.side === 'top').map((c) => c.box.y + c.box.height))
    for (const id of ['back', 'guide', 'start']) {
      const c = of(id)
      const button = CONTROLS.find((d) => d.id === id)!.point[0] * m.photo.width + m.photo.x
      const center = c.box.x + c.box.width / 2
      const line = c.line
      expect(line[line.length - 1][0]).toBeCloseTo(center, 5)
      expect(line[line.length - 1][1]).toBeCloseTo(c.box.y + c.box.height + 3, 5)
      if (id === 'guide') {
        expect(line).toHaveLength(2)
        expect(center).toBeCloseTo(m.width / 2, 5)
      } else {
        expect(line).toHaveLength(4)
        // From the button (shifted outwards by the edge) up to the height of the leg, always straight up.
        expect(line[1][0]).toBeCloseTo(button, 5)
        expect(line[1][1]).toBeCloseTo(bottomOfAll + 10, 5)
        expect(line[2][0]).toBeCloseTo(center, 5)
        expect(line[2][1]).toBeCloseTo(bottomOfAll + 10, 5)
      }
    }
  })
})

describe('the top row (Back, Xbox, Start) with the real texts, combined in every way', () => {
  const texts = [null, 'Labio', 'PS1 ▼ Sorbo suave', 'PS2 ▲ Soplo fuerte +1', 'PS4 ▼ Sorbo fuerte +12']
  const combos = texts.flatMap((a) => texts.flatMap((b) => texts.map((c) => [a, b, c] as const)))

  function withUp(a: string | null, b: string | null, c: string | null): ControlEntry[] {
    const text = { back: a, guide: b, start: c }
    return CONTROLS.map((d) => {
      const t = (text as Record<string, string | null>)[d.id]
      return { id: d.id, name: nameOf(d.id), unassigned: 'Sin asignar', rows: t ? [row(d.outputs[0], t, null)] : [] }
    })
  }

  for (const [width, text] of [[552, 1], [611, 1], [800, 1], [1100, 1], [1600, 1], [800, 1.5], [1100, 2]] as const) {
    it(`at ${width} px and the text at ${text * 100} %: ${combos.length} combinations with no crossings or lines under the label of another`, () => {
      const bad: string[] = []
      for (const [a, b, c] of combos) {
        const m = layOutMap(withUp(a, b, c), width, measureApprox, { text })
        if (m.mode !== 'side') continue
        const problems = [...crossingLines(m), ...linesUnderForeignLabels(m)]
        const boxes = m.controls.map((x) => x.box)
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (overwrites(boxes[i], boxes[j])) problems.push('they overlap')
        if (problems.length) bad.push(`${a ?? '–'} | ${b ?? '–'} | ${c ?? '–'}: ${problems[0]}`)
      }
      expect(bad).toEqual([])
    })
  }
})

describe('measurements that are not changed by accident', () => {
  const m = layOutMap(inputs('mixed'), 1000)
  it('the text at the sides stays 30 px from the photo and the line ends at 14 px (so there are 16 px between the two)', () => {
    for (const c of m.controls.filter((x) => x.def.side === 'left')) expect(m.photo.x - (c.box.x + c.box.width)).toBeCloseTo(30, 5)
    for (const c of m.controls.filter((x) => x.def.side === 'right')) expect(c.box.x - (m.photo.x + m.photo.width)).toBeCloseTo(30, 5)
  })
  it('between the lowest point of the top labels and the photo there are 18 px, through which their lines pass', () => {
    const down = Math.max(...m.controls.filter((c) => c.def.side === 'top').map((c) => c.box.y + c.box.height))
    expect(m.photo.y - down).toBeCloseTo(18, 5)
  })
  it('the top labels do not split before 160 px: «PS1 ▼ Sorbo suave» fits on one line even if the side columns are narrower', () => {
    const up: ControlEntry[] = CONTROLS.map((d) => ({
      id: d.id,
      name: nameOf(d.id),
      unassigned: 'Sin asignar',
      rows: d.id === 'back' ? [row('back', 'PS1 ▼ Sorbo suave', null)] : [],
    }))
    // At 568 px the side columns measure about 108 px; the pill, 131.
    const narrow = layOutMap(up, 568)
    expect(narrow.mode).toBe('side')
    const sides = narrow.controls.filter((c) => c.def.side !== 'top').map((c) => c.box.width)
    expect(Math.max(...sides)).toBeLessThan(120)
    expect(narrow.controls.find((c) => c.def.id === 'back')!.rows[0].lines).toHaveLength(1)
    // But no more than what fits either: with a 24-character text it does split.
    const length = up.map((c) => (c.id === 'back' ? { ...c, rows: [row('back', 'PS4 ▼ Sorbo fuerte +12 y más', null)] } : c))
    expect(layOutMap(length, 568).controls.find((c) => c.def.id === 'back')!.rows[0].lines.length).toBeGreaterThan(1)
  })
})

describe('the measurements of a label', () => {
  const one = (text: number) =>
    layOutMap([{ id: 'A', name: 'A', unassigned: 'Sin asignar', rows: [{ output: 'A', text: 'PS1 ▲ Soplo', extra: 'proporcional' }] }], 1000, measureApprox, { text }).controls[0]
  it('the pill measures what its text does plus 7 px of padding on each side and 2.5 above and below; the name goes in the centre of its 18 px', () => {
    for (const text of [1, 1.5]) {
      const c = one(text)
      const f = c.rows[0]
      expect(f.box.width).toBeCloseTo(measureApprox('PS1 ▲ Soplo', PILL_FONT_SIZE * text) + 14 * text, 5)
      expect(f.box.height).toBeCloseTo(15 * text + 5 * text, 5)
      expect(c.name[0].y - c.box.y).toBeCloseTo(9 * text, 5)
      expect(f.box.y - c.box.y).toBeCloseTo(20 * text, 5)
      expect(f.extra[0].y - (f.box.y + f.box.height)).toBeCloseTo(7 * text, 5)
    }
  })
  it('a name or a line below a pill that does not fit in the column splits into lines, and what comes below moves down', () => {
    const long = 'Y - Jump with the double boost of the rocket'
    const below = 'Walk slowly along the edge · proportional'
    const entries: ControlEntry[] = CONTROLS.map((d) => ({
      id: d.id,
      name: d.id === 'Y' ? long : d.id === 'LS' ? 'Stick izquierdo' : d.id,
      unassigned: 'Sin asignar',
      rows: d.id === 'Y' ? [row('Y', 'PS1 ▲ Soplo', null)] : d.id === 'LS' ? [row('left_joy_up', '↑ PS1 ▲ Soplo', below)] : [],
    }))
    const m = layOutMap(entries, 800)
    const y = m.controls.find((c) => c.def.id === 'Y')!
    expect(y.name.length).toBeGreaterThan(1)
    expect(y.name.map((l) => l.text).join(' ')).toBe(long)
    for (const l of y.name) expect(measureApprox(l.text, NAME_FONT_SIZE)).toBeLessThanOrEqual(y.box.width + 0.01)
    expect(y.rows[0].box.y).toBeCloseTo(y.box.y + 20 + (y.name.length - 1) * 18, 5)
    const ls = m.controls.find((c) => c.def.id === 'LS')!
    expect(ls.rows[0].extra.length).toBeGreaterThan(1)
    expect(ls.rows[0].extra.map((l) => l.text).join(' ')).toBe(below)
    expect(ls.box.y + ls.box.height).toBeGreaterThanOrEqual(ls.rows[0].box.y + ls.rows[0].box.height + ls.rows[0].extra.length * 14 - 0.01)
  })
})

describe('the system text size', () => {
  it('everything the label measures grows with it: the font size, the heights and the column width', () => {
    const normal = layOutMap(inputs('mixed'), 1300)
    const large = layOutMap(inputs('mixed'), 1300, measureApprox, { text: 1.5 })
    expect(large.fontSizes.pill).toBeCloseTo(normal.fontSizes.pill * 1.5, 5)
    const a = normal.controls.find((c) => c.def.id === 'LS')!
    const b = large.controls.find((c) => c.def.id === 'LS')!
    // The heights of the letters and of the lines (not the gap between pills) are multiplied by 1.5.
    expect(b.box.height).toBeGreaterThan(a.box.height * 1.4)
    expect(b.box.height).toBeLessThanOrEqual(a.box.height * 1.5 + 0.01)
    expect(b.box.width).toBeGreaterThan(a.box.width * 1.3)
    expect(b.rows[0].box.height).toBeCloseTo(a.rows[0].box.height * 1.5, 5)
  })
  it('with larger text the map switches to stacked sooner (the columns need more room)', () => {
    expect(layOutMap(inputs('empty'), 568).mode).toBe('side')
    expect(layOutMap(inputs('empty'), 568, measureApprox, { text: 1.5 }).mode).toBe('stacked')
  })
})

describe('what each character measures', () => {
  it('the direction arrows take up a whole letter', () => {
    expect(measureApprox('▲', 10)).toBe(10)
    expect(measureApprox('▼', 10)).toBe(10)
    expect(measureApprox('←', 10)).toBe(10)
  })
})

describe('in a normal window, every line of the sides is a diagonal and a horizontal at most', () => {
  it('from 800 px with the text at 100 %, with any profile but the one with the longest labels everywhere', () => {
    const bent: string[] = []
    for (const profile of ['empty', 'mixed', 'top'] as const) {
      for (const width of [800, 900, 1000, 1300, 1600, 2000]) {
        const m = layOutMap(inputs(profile), width)
        for (const c of m.controls.filter((x) => x.def.side !== 'top')) if (c.line.length > 3) bent.push(`${profile} ${width} ${c.def.id}`)
      }
    }
    expect(bent).toEqual([])
  })
})

describe('the DualSense and the Switch 2 Pro maps, like the Xbox one', () => {
  for (const model of [CONTROLLERS.dualsense, CONTROLLERS.switch]) {
    describe(model.kind, () => {
      it('each output has its zone, and each control shows outputs that exist: all 25, each once', () => {
        expect(OUTPUTS.filter((s) => !(s in model.zones))).toEqual([])
        expect(Object.keys(model.zones).filter((s) => !(OUTPUTS as readonly string[]).includes(s))).toEqual([])
        const all = model.controls.flatMap((c) => c.outputs)
        expect(new Set(all).size).toBe(all.length)
        expect([...all].sort()).toEqual([...OUTPUTS].sort())
      })

      it('the bands of the lines go down in reading order on each side without touching, each with its preferred height inside', () => {
        for (const side of ['left', 'right'] as const) {
          const defs = model.controls.filter((c) => c.side === side)
          for (const [i, d] of defs.entries()) {
            const [low, high] = d.band!
            expect(low, d.id).toBeLessThan(high)
            expect(d.anchor!, d.id).toBeGreaterThanOrEqual(low)
            expect(d.anchor!, d.id).toBeLessThanOrEqual(high)
            if (i > 0) expect(low, d.id).toBeGreaterThan(defs[i - 1].band![1])
          }
        }
      })

      it('each line starts on its own button: the point of each control is inside the zone of one of its outputs', () => {
        for (const d of model.controls) {
          const [u, v] = d.point
          const [x, y] = [u * model.width, v * model.height]
          const inside = d.outputs.some((o) =>
            model.zones[o].some((z) => {
              if (z.kind === 'circle') return Math.hypot(x - z.cx, y - z.cy) <= z.r + 1
              if (z.kind !== 'path') return false
              const box = pathBox(z.d)
              const [cx, cy] = zoneCenter(z)
              return Math.abs(x - cx) <= box.width / 2 + 1 && Math.abs(y - cy) <= box.height / 2 + 1
            }),
          )
          // The sticks and the d-pad point at their centre, which is the centre of their disc or between their arms.
          const center =
            d.id === 'LS' ? Math.hypot(x - model.leftStick.cx, y - model.leftStick.cy) < 1
            : d.id === 'RS' ? Math.hypot(x - model.rightStick.cx, y - model.rightStick.cy) < 1
            : d.id === 'dpad' ? Math.hypot(x - model.dpad.cx, y - model.dpad.cy) <= model.dpad.reach
            : false
          expect(inside || center, d.id).toBe(true)
        }
      })

      it('over the whole window range and with everything assigned, the photo at the sides does not go below its minimum', () => {
        for (let width = 552; width <= 1500; width += 8) {
          for (const profile of ['full', 'mixed', 'empty'] as const) {
            const m = layOutMap(inputs(profile, model.controls), width, measureApprox, { frame: model })
            if (m.mode === 'side') expect(m.photo.width, `${profile} at ${width}`).toBeGreaterThanOrEqual(model.minPhoto - 0.01)
          }
        }
      })

      it('in a normal window, every line of the sides is a diagonal and a horizontal at most', () => {
        const bent: string[] = []
        for (const profile of ['empty', 'mixed', 'top'] as const) {
          for (const width of [800, 900, 1000, 1300, 1600, 2000]) {
            const m = layOutMap(inputs(profile, model.controls), width, measureApprox, { frame: model })
            for (const c of m.controls.filter((x) => x.def.side !== 'top')) if (c.line.length > 3) bent.push(`${profile} ${width} ${c.def.id}`)
          }
        }
        expect(bent).toEqual([])
      })

      it('the top row with the real texts, combined in every way: no crossings, no lines under the label of another', () => {
        const texts = [null, 'Labio', 'PS1 ▼ Sorbo suave', 'PS2 ▲ Soplo fuerte +1', 'PS4 ▼ Sorbo fuerte +12']
        const bad: string[] = []
        for (const [width, text] of [[611, 1], [800, 1], [1100, 1], [1600, 1], [800, 1.5], [1100, 2]] as const) {
          for (const a of texts) for (const b of texts) for (const c of texts) {
            const up = { back: a, guide: b, start: c } as Record<string, string | null>
            const entries = model.controls.map((d) => ({
              id: d.id,
              name: nameOf(d.id),
              unassigned: 'Sin asignar',
              rows: up[d.id] ? [row(d.outputs[0], up[d.id]!, null)] : [],
            }))
            const m = layOutMap(entries, width, measureApprox, { text, frame: model })
            if (m.mode !== 'side') continue
            const problems = [...crossingLines(m), ...linesUnderForeignLabels(m)]
            if (problems.length) bad.push(`${width} ${text} ${a ?? '–'} | ${b ?? '–'} | ${c ?? '–'}: ${problems[0]}`)
          }
        }
        expect(bad).toEqual([])
      })
    })
  }
})
