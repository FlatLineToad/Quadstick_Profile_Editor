// The map's press zones: each output has an invisible zone of at least 24 × 24 screen px
// (WCAG 2.5.8) at any photo size the side map draws (the controller's minimum to 520 px), without overlapping the one
// beside it. On the three controllers: the Xbox one from 300 px, the DualSense from 390 and the Switch 2 Pro from 340.
import { describe, expect, it } from 'vitest'
import { OUTPUTS } from '@/logic/capabilities'
import { CONTROLLERS, type ControllerModel } from './map-controllers'
import { pathBox, MIN_TARGET, pointInZone, annulusPath, pressZones, zoneCenter, type PressableShape } from './map-press'
import { PHOTO_WIDTH, LEFT_STICK, ZONES } from './map-zones'

// 306 and 334 are where a trigger's or a bumper's zone measured exactly 24.00 px (the re-review of round 1, Xbox).
const PHOTOS = [300, 306, 334, 340, 400, 520]
/** The photo sizes checked on `model`: its minimum and the ones of the list above it. */
const photosOf = (model: ControllerModel) => [model.minPhoto, ...PHOTOS.filter((p) => p > model.minPhoto)]
const scaleOf = (photo: number) => photo / PHOTO_WIDTH

const contains = (shapes: readonly PressableShape[], x: number, y: number) => shapes.some((f) => pointInZone(f, x, y))

/** The order in which a controller's outputs are read (and painted: the later one wins where they touch). */
const orderOf = (model: ControllerModel) => model.controls.flatMap((c) => c.outputs)

/** The points (at 1 screen px) of the zone, with who claims them. */
function distribute(model: ControllerModel, photo: number) {
  const ORDER = orderOf(model)
  const e = photo / model.width
  const zones = pressZones(e, model)
  // At half a screen pixel: what is measured overshoots by half a pixel at most.
  const step = 0.5 / e
  const own = new Map<string, { x0: number; x1: number; y0: number; y1: number; n: number }>()
  const overlaps = new Map<string, number>()
  for (const s of ORDER) {
    // The box where points of this zone can be.
    let x0 = Infinity
    let x1 = -Infinity
    let y0 = Infinity
    let y1 = -Infinity
    for (const f of zones[s]) {
      const r = f.kind === 'circle' ? { ax: f.cx - f.r, bx: f.cx + f.r, ay: f.cy - f.r, by: f.cy + f.r } : f.kind === 'ring' ? { ax: f.cx - f.r1, bx: f.cx + f.r1, ay: f.cy - f.r1, by: f.cy + f.r1 } : absPathBox(f.d, f.widening)
      x0 = Math.min(x0, r.ax)
      x1 = Math.max(x1, r.bx)
      y0 = Math.min(y0, r.ay)
      y1 = Math.max(y1, r.by)
    }
    const idx = ORDER.indexOf(s)
    for (let y = y0; y <= y1; y += step) {
      for (let x = x0; x <= x1; x += step) {
        if (!contains(zones[s], x, y)) continue
        // Who else claims it? The last one in the reading order wins.
        let owner = s
        for (let k = idx + 1; k < ORDER.length; k++) if (contains(zones[ORDER[k]], x, y)) owner = ORDER[k]
        for (let k = 0; k < ORDER.length; k++) {
          if (k !== idx && contains(zones[ORDER[k]], x, y) && k < idx) overlaps.set(`${ORDER[k]}|${s}`, (overlaps.get(`${ORDER[k]}|${s}`) ?? 0) + 1)
        }
        if (owner !== s) continue
        const p = own.get(s) ?? { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, n: 0 }
        p.x0 = Math.min(p.x0, x)
        p.x1 = Math.max(p.x1, x)
        p.y0 = Math.min(p.y0, y)
        p.y1 = Math.max(p.y1, y)
        p.n++
        own.set(s, p)
      }
    }
  }
  return { e, zones, own, overlaps }
}

function absPathBox(d: string, widening: number) {
  const nums = d.match(/-?\d+(?:\.\d+)?/g)!.map(Number)
  const xs = nums.filter((_, i) => i % 2 === 0)
  const ys = nums.filter((_, i) => i % 2 === 1)
  const m = widening / 2
  return { ax: Math.min(...xs) - m, bx: Math.max(...xs) + m, ay: Math.min(...ys) - m, by: Math.max(...ys) + m }
}

for (const model of Object.values(CONTROLLERS)) {
describe(`the ${model.kind} controller`, () => {
const ORDER = orderOf(model)
const { leftStick: LEFT, rightStick: RIGHT, dpad: DPAD } = model

describe('each output has its press zone', () => {
  it('all 25, and none extra', () => {
    const zones = pressZones(0.2, model)
    expect(OUTPUTS.filter((s) => !(s in zones))).toEqual([])
    expect(Object.keys(zones).filter((s) => !(OUTPUTS as readonly string[]).includes(s))).toEqual([])
    expect([...ORDER].sort()).toEqual([...OUTPUTS].sort())
  })
})

for (const photo of photosOf(model)) {
  describe(`with the photo at ${photo} px`, () => {
    const { e, zones, own, overlaps } = distribute(model, photo)

    it('what can really be pressed of each output measures at least 24 × 24 px (minus what the one beside it takes away)', () => {
      const short = ORDER.flatMap((s) => {
        const p = own.get(s)!
        const width = (p.x1 - p.x0) * e + 0.5
        const height = (p.y1 - p.y0) * e + 0.5
        return width >= MIN_TARGET - 0.05 && height >= MIN_TARGET - 0.05 ? [] : [`${s}: ${width.toFixed(1)} × ${height.toFixed(1)} px`]
      })
      expect(short).toEqual([])
    })

    it('no zone overlaps another, except a trigger and the bumper next to it (where they touch the later one wins)', () => {
      const odd = [...overlaps.keys()].filter((k) => !['left_trigger|left_bumper', 'right_trigger|right_bumper'].includes(k))
      expect(odd).toEqual([])
    })

    it('each zone contains the centre of the button that is seen, and not that of another', () => {
      const centers: [string, number, number][] = []
      for (const s of ['A', 'B', 'X', 'Y', 'back', 'start', 'guide'] as const) centers.push([s, ...zoneCenter(model.zones[s][0])])
      centers.push(['left_stick', LEFT.cx, LEFT.cy], ['right_stick', RIGHT.cx, RIGHT.cy])
      for (const [s, x, y] of centers) {
        const who = ORDER.filter((o) => contains(zones[o], x, y))
        expect(who, s).toEqual([s])
      }
    })

    it('a sector of each stick is on its side and the D-pad is shared out over its four sides', () => {
      for (const [prefix, stick] of [['left', LEFT], ['right', RIGHT]] as const) {
        const r = stick.r * 0.8
        const sides = { up: [0, -r], down: [0, r], left: [-r, 0], right: [r, 0] } as const
        for (const [side, [dx, dy]] of Object.entries(sides)) {
          const who = ORDER.filter((o) => contains(zones[o], stick.cx + dx, stick.cy + dy))
          expect(who, `${prefix} ${side}`).toEqual([`${prefix}_joy_${side}`])
        }
      }
      // The d-pad: a point on each visible arm, under half-way from the centre to its tip.
      const a = DPAD.reach * 0.45
      const arms = { dpad_N: [0, -a], dpad_S: [0, a], dpad_W: [-a, 0], dpad_E: [a, 0] } as const
      for (const [s, [dx, dy]] of Object.entries(arms)) {
        expect(ORDER.filter((o) => contains(zones[o], DPAD.cx + dx, DPAD.cy + dy)), s).toEqual([s])
      }
      // And in the corners between arms, where nothing is visible, the closest wins (there is never a gap or a double).
      const [cx, cy] = [DPAD.reach * 0.26, DPAD.reach * 0.35]
      for (const [dx, dy] of [[cx, -cy], [-cx, -cy], [cx, cy], [-cx, cy]]) {
        expect(ORDER.filter((o) => o.startsWith('dpad') && contains(zones[o], DPAD.cx + dx, DPAD.cy + dy)).length).toBe(1)
      }
    })
  })
}

describe('the triggers and the bumpers have the same 0.4 px of slack as the sticks and the D-pad (N-1)', () => {
  const ELONGATED = ['left_trigger', 'left_bumper', 'right_trigger', 'right_bumper']
  it('the invisible stroke on each side covers what is missing up to 24.4 px, and no more; if the shape already measures 24.4, it is not widened', () => {
    for (let photo = model.minPhoto; photo <= 520; photo++) {
      const e = photo / model.width
      const z = pressZones(e, model)
      for (const s of ELONGATED) {
        const f = z[s][0]
        if (f.kind !== 'path') throw new Error(`${s} is not a path`)
        const box = pathBox(f.d)
        const lower = Math.min(box.width, box.height) * e
        // The stroke is centred on the edge: half its thickness sticks out on each side.
        const side = (f.widening * e) / 2
        const missing = Math.max(0, 24.4 - lower)
        expect(side, `${s} with the photo at ${photo} px: widens too little`).toBeGreaterThanOrEqual(missing - 1e-9)
        expect(side, `${s} with the photo at ${photo} px: widens too much`).toBeLessThanOrEqual(missing + 1e-9)
      }
    }
  })
})
})
}

describe('a small button that is not round (the DualSense Create and Options) is pressed in the circle around it', () => {
  it('its zone is a circle centred on its box, as big as its diagonal or 24 px, whichever is more', () => {
    const model = CONTROLLERS.dualsense
    for (const photo of [model.minPhoto, 520]) {
      const e = photo / model.width
      const z = pressZones(e, model)
      for (const s of ['back', 'start'] as const) {
        const seen = model.zones[s][0]
        if (seen.kind !== 'path') throw new Error(`${s} is not a polygon on the DualSense`)
        const box = pathBox(seen.d)
        const f = z[s][0]
        if (f.kind !== 'circle') throw new Error(`${s} is pressed in a ${f.kind}`)
        expect([f.cx, f.cy]).toEqual(zoneCenter(seen))
        expect(f.r).toBeGreaterThanOrEqual(Math.hypot(box.width, box.height) / 2)
        expect(f.r * e * 2).toBeGreaterThanOrEqual(MIN_TARGET)
      }
    }
  })
})

describe('when the photo is large, what already measures enough is not enlarged', () => {
  it('at 520 px the buttons, the sticks and the D-pad have the shape of what is seen', () => {
    const z = pressZones(scaleOf(520))
    const a = ZONES.A[0]
    expect(z.A[0]).toMatchObject({ kind: 'circle', r: a.kind === 'circle' ? a.r : -1 })
    const disk = z.left_stick[0]
    expect(disk).toMatchObject({ kind: 'circle', r: LEFT_STICK.r * 0.42 })
    const up = z.left_joy_up[0]
    expect(up).toMatchObject({ kind: 'ring', r0: LEFT_STICK.r * 0.42, a0: 225, a1: 315 })
    if (up.kind === 'ring') expect(up.r1).toBeCloseTo(LEFT_STICK.r, 5)
  })
  it('and at 300 px they do grow: a button 18 px in diameter becomes 24, the disk of a stick too', () => {
    const e = scaleOf(300)
    const z = pressZones(e)
    const a = z.A[0]
    expect(a.kind === 'circle' ? a.r * e * 2 : 0).toBeGreaterThanOrEqual(MIN_TARGET)
    const disk = z.right_stick[0]
    expect(disk.kind === 'circle' ? disk.r * e * 2 : 0).toBeGreaterThanOrEqual(MIN_TARGET)
  })
  it('the triggers and the bumpers are only widened by what they lack, with an invisible stroke', () => {
    const e = scaleOf(300)
    const z = pressZones(e)
    for (const s of ['left_trigger', 'left_bumper', 'right_trigger', 'right_bumper']) {
      const f = z[s][0]
      expect(f.kind).toBe('path')
      if (f.kind !== 'path') continue
      const box = pathBox(f.d)
      const lower = Math.min(box.width, box.height) * e
      expect(lower + f.widening * e).toBeGreaterThanOrEqual(MIN_TARGET)
      expect(f.widening * e).toBeLessThan(12)
    }
    // At 520 px the bumper is more than big enough: it is not widened.
    const large = pressZones(scaleOf(520)).left_bumper[0]
    expect(large.kind === 'path' ? large.widening : -1).toBe(0)
  })
})

describe('the path of the wedges and the rings', () => {
  it('a wedge starts from the centre and a ring does not', () => {
    const wedge = pressZones(0.2).dpad_N[0]
    const annulus = pressZones(0.2).left_joy_up[0]
    if (wedge.kind !== 'ring' || annulus.kind !== 'ring') throw new Error('they are not rings')
    expect(annulusPath(wedge)).toMatch(/^M565 598 L/)
    expect(annulusPath(annulus)).toMatch(/^M[\d.]+ [\d.]+ A/)
    expect(annulusPath(annulus).match(/A/g)).toHaveLength(2)
  })
  it('a point in a ring: its radius and its angle (with the wrap-around)', () => {
    const f: PressableShape = { kind: 'ring', cx: 0, cy: 0, r0: 10, r1: 20, a0: 315, a1: 405 }
    expect(pointInZone(f, 15, 0)).toBe(true)
    expect(pointInZone(f, 15, -10)).toBe(true)
    expect(pointInZone(f, 15, 10)).toBe(true)
    expect(pointInZone(f, 15, 20)).toBe(false)
    expect(pointInZone(f, 5, 0)).toBe(false)
    expect(pointInZone(f, 25, 0)).toBe(false)
    expect(pointInZone(f, -15, 0)).toBe(false)
  })
  it('a point exactly on the edge between two sectors belongs to only one (even if the angle comes out with a rounding error)', () => {
    const sides = { up: [225, 315], left: [135, 225] } as const
    const sector = (a: readonly [number, number]): PressableShape => ({ kind: 'ring', cx: 382.2, cy: 364.5, r0: 57.5, r1: 152.9, a0: a[0], a1: a[1] })
    // With the photo at 334 px the test grid falls on the top-left diagonal: the angle comes out as −135.00000000000006.
    const [x, y] = [275.32919102161145, 257.6291910216117]
    const owners = Object.entries(sides).filter(([, a]) => pointInZone(sector(a), x, y))
    expect(owners.map(([k]) => k)).toHaveLength(1)
    // And a sweep of angles around the four edges (multiples of 90° plus 45°): each point belongs to one and only one.
    const four = [[225, 315], [315, 405], [45, 135], [135, 225]] as const
    for (const edge of [45, 135, 225, 315]) {
      for (const d of [-1e-9, -1e-12, -1e-14, 0, 1e-14, 1e-12, 1e-9]) {
        const rad = ((edge + d) * Math.PI) / 180
        const px = 382.2 + 100 * Math.cos(rad)
        const py = 364.5 + 100 * Math.sin(rad)
        const who = four.filter((a) => pointInZone(sector(a), px, py))
        expect(who.length, `edge ${edge}° ${d >= 0 ? '+' : ''}${d}`).toBe(1)
      }
    }
  })
  it('a point in a polygon and in its widening', () => {
    const f: PressableShape = { kind: 'path', d: 'M0 0 L10 0 L10 10 L0 10 Z', widening: 4 }
    expect(pointInZone(f, 5, 5)).toBe(true)
    expect(pointInZone(f, 11.5, 5)).toBe(true)
    expect(pointInZone(f, 12.5, 5)).toBe(false)
    expect(pointInZone({ ...f, widening: 0 }, 11.5, 5)).toBe(false)
  })
})
