// @vitest-environment node
//
// In ALL the interface code and not only in the gesture table of the first batch: no text below
// 12 px (there were 10 and 11 px ones in the pressure bars, the sensitivity help, the «Juegos» chips and the editor
// plates), and none with the size fixed in pixels: a `text-[11px]` does not follow the root font (Windows large text),
// and `text-xs` does (0.75 rem = 12 px with normal font, and it grows with it). The same for line height: `leading-[14px]` with
// the font at 200 % would overlap the lines.
//
// Exceptions, belonging to other tracks (fixed on merge): `components/ChangesBar.tsx` (title of 15 px) and
// `components/Gamepad.tsx` (the plates of the controller drawing, of 11 px).
import { describe, expect, it } from 'vitest'
import { SOURCES, matches } from './source-files'

const FROM_OTHER_TRACKS: string[] = []

describe('G-14 batch 2: no text below 12 px or fixed in pixels', () => {
  it('there are files to read', () => {
    expect(SOURCES.some((f) => f.name === 'components/SensorBar.tsx')).toBe(true)
  })

  it('no `text-[…]` in pixels or below 12 px (0.75 rem)', () => {
    const FIXED = /(?<![\w-])text-\[([\d.]+)(px|rem)\]/g
    const bad: string[] = []
    for (const { name, text } of SOURCES) {
      if (FROM_OTHER_TRACKS.includes(name)) continue
      text.split('\n').forEach((line, i) => {
        for (const m of line.matchAll(FIXED)) {
          const px = m[2] === 'rem' ? Number(m[1]) * 16 : Number(m[1])
          if (m[2] === 'px' || px < 12) bad.push(`${name}:${i + 1}: ${m[0]}`)
        }
      })
    }
    expect(bad).toEqual([])
  })

  it('no fixed line height in pixels (`leading-[14px]`)', () => {
    expect(matches(/(?<![\w-])leading-\[[\d.]+px\]/g, FROM_OTHER_TRACKS)).toEqual([])
  })
})
