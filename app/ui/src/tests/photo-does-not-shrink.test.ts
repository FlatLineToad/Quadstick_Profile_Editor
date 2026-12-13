// @vitest-environment node
//
// The comparison «the map photo does not shrink when the window widens» from `tools/smoke.mjs`.
// It used to be alive only through the data of each smoke run: here it is seen to fail and to pass.
import { describe, expect, it } from 'vitest'
// @ts-expect-error JavaScript module from tools, no types
import { comparePhoto, PHOTO_TOLERANCE } from '../../tools/photo-does-not-shrink.mjs'

type Mode = 'stacked' | 'side'
interface Measurement {
  width: number
  text: string
  mode: Mode
  photo: number
  sidebar?: 'folded' | 'unfolded'
  panel?: 'below' | 'beside'
}
const compares = comparePhoto as (rows: Measurement[], texts: string[]) => { shrunk: string[]; excluded: string[] }

const T = 'text 100 %'
const G = 'text 150 %'
const m = (width: number, mode: Mode, photo: number, text = T): Measurement => ({ width: width, text: text, mode: mode, photo: photo })

describe('the photo does not shrink when the window widens (the smoke test comparison)', () => {
  it('if the photo grows or stays the same, it passes; also from one mode to another when it does not drop', () => {
    const r = compares([m(900, 'stacked', 400), m(1100, 'stacked', 420), m(1280, 'stacked', 420), m(1366, 'side', 440), m(1440, 'side', 520)], [T])
    expect(r.shrunk).toEqual([])
    // The stacked → side step is in the list of those left out even if it does not drop.
    expect(r.excluded).toHaveLength(1)
  })

  it('if the photo shrinks within a mode, it fails: in the side one and in the stacked one', () => {
    expect(compares([m(1100, 'side', 500), m(1280, 'side', 480)], [T]).shrunk).toEqual([`${T}: 1100 → 1280 px (side → side), photo 500 → 480 px`])
    expect(compares([m(900, 'stacked', 400), m(1100, 'stacked', 380)], [T]).shrunk).toEqual([`${T}: 900 → 1100 px (stacked → stacked), photo 400 → 380 px`])
  })

  it('the stacked → side step is left out even if the photo shrinks, and it is written down; only that one', () => {
    const r = compares([m(1100, 'stacked', 520), m(1280, 'side', 400), m(1366, 'side', 450)], [T])
    expect(r.shrunk).toEqual([])
    expect(r.excluded).toEqual([`${T}: 1100 → 1280 px, photo 520 → 400 px`])
    // What comes after in side mode is still compared: another drop, this one, fails.
    const after = compares([m(1100, 'stacked', 520), m(1280, 'side', 400), m(1366, 'side', 380)], [T])
    expect(after.excluded).toHaveLength(1)
    expect(after.shrunk).toEqual([`${T}: 1280 → 1366 px (side → side), photo 400 → 380 px`])
  })

  it('the side → stacked step on widening is compared: if the photo shrinks, it fails; if it grows, it passes', () => {
    const shrinks = compares([m(1280, 'side', 480), m(1366, 'stacked', 440)], [T])
    expect(shrinks.shrunk).toEqual([`${T}: 1280 → 1366 px (side → stacked), photo 480 → 440 px`])
    expect(shrinks.excluded).toEqual([])
    expect(compares([m(1280, 'side', 400), m(1366, 'stacked', 520)], [T])).toEqual({ shrunk: [], excluded: [] })
  })

  it('the tolerance is 2 px: dropping 2 px passes and dropping 3 px fails (the same in both modes)', () => {
    expect(PHOTO_TOLERANCE).toBe(2)
    for (const mode of ['side', 'stacked'] as const) {
      expect(compares([m(1100, mode, 400), m(1280, mode, 398)], [T]).shrunk, `${mode}: 2 px`).toEqual([])
      expect(compares([m(1100, mode, 400), m(1280, mode, 397)], [T]).shrunk, `${mode}: 3 px`).toHaveLength(1)
    }
    // And the tolerance does not accumulate between steps: each measurement is compared with the previous one.
    expect(compares([m(1100, 'side', 400), m(1280, 'side', 398), m(1366, 'side', 396)], [T]).shrunk).toEqual([])
  })

  it('each text size is compared with itself, even if the measurements arrive mixed (one of each, per width)', () => {
    // The photo with text at 150 % is smaller than with normal text at the same width: that is not shrinking.
    const rows = [m(900, 'stacked', 400, T), m(900, 'stacked', 330, G), m(1100, 'stacked', 420, T), m(1100, 'stacked', 340, G), m(1280, 'side', 520, T), m(1280, 'side', 300, G)]
    const r = compares(rows, [T, G])
    expect(r.shrunk).toEqual([])
    // Each text has its own stacked → side step.
    expect(r.excluded).toHaveLength(2)
    // A drop only in the large text counts as its own.
    const low = compares([m(1280, 'side', 520, T), m(1280, 'side', 400, G), m(1366, 'side', 520, T), m(1366, 'side', 350, G)], [T, G])
    expect(low.shrunk).toEqual([`${G}: 1280 → 1366 px (side → side), photo 400 → 350 px`])
  })

  it('compares from the narrowest to the widest window even if the measurements come unsorted', () => {
    const r = compares([m(1280, 'side', 480), m(1100, 'side', 500)], [T])
    expect(r.shrunk).toEqual([`${T}: 1100 → 1280 px (side → side), photo 500 → 480 px`])
    expect(compares([m(1100, 'side', 480), m(1280, 'side', 500)], [T]).shrunk).toEqual([])
  })

  it('with a single measurement, or none for the text, there is nothing to compare', () => {
    expect(compares([m(1100, 'side', 500)], [T])).toEqual({ shrunk: [], excluded: [] })
    expect(compares([m(1100, 'side', 500, G), m(1280, 'side', 400, G)], [T])).toEqual({ shrunk: [], excluded: [] })
  })
  it('the step where the output panel moves beside the map is left out and written down; only that one', () => {
    const r = compares([{ ...m(1366, 'side', 520), panel: 'below' }, { ...m(1440, 'side', 413), panel: 'beside' }], [T])
    expect(r.shrunk).toEqual([])
    expect(r.excluded).toEqual([`${T}: 1366 → 1440 px, the output panel moves beside the map, photo 520 → 413 px`])
    // With the panel in the same place in both measurements, a drop still fails; so does one when it goes back below.
    for (const panel of ['below', 'beside'] as const) {
      expect(compares([{ ...m(1366, 'side', 520), panel }, { ...m(1440, 'side', 413), panel }], [T]).shrunk, panel).toHaveLength(1)
    }
    expect(compares([{ ...m(1366, 'side', 520), panel: 'beside' }, { ...m(1440, 'side', 413), panel: 'below' }], [T]).shrunk).toHaveLength(1)
  })

  it('the step where the sidebar unfolds is left out even if the photo shrinks, and it is written down; only that one', () => {
    const r = compares([{ ...m(900, 'side', 459, G), sidebar: 'folded' }, { ...m(1100, 'side', 425, G), sidebar: 'unfolded' }, { ...m(1280, 'side', 520, G), sidebar: 'unfolded' }], [G])
    expect(r.shrunk).toEqual([])
    expect(r.excluded).toEqual([`${G}: 900 → 1100 px, the sidebar unfolds, photo 459 → 425 px`])
    // With the sidebar the same in both measurements, a drop still fails (folded and unfolded alike).
    for (const sidebar of ['folded', 'unfolded'] as const) {
      expect(compares([{ ...m(900, 'side', 459, G), sidebar }, { ...m(1100, 'side', 425, G), sidebar }], [G]).shrunk, sidebar).toHaveLength(1)
    }
    // Folding when widening is not left out: it gives the content more room, and a drop there is shrinking.
    expect(compares([{ ...m(900, 'side', 459), sidebar: 'unfolded' }, { ...m(1100, 'side', 425), sidebar: 'folded' }], [T]).shrunk).toHaveLength(1)
  })
})
