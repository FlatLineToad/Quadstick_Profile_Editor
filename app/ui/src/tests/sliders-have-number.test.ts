// Every slider of the app comes with a field to type the number in (owner, 2026-12-16): someone who cannot drag a slider
// precisely, or prefers the keyboard, types the value. The check is by source file: a component that draws an
// `<input type="range">` draws a `NumberField` too.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const COMPONENTS = join(__dirname, '..', 'components')

/** Every `.tsx` under `components/`, with its source. */
function sources(dir: string): { file: string; text: string }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name)
    if (e.isDirectory()) return sources(path)
    return e.name.endsWith('.tsx') && !e.name.includes('.test.') ? [{ file: path, text: readFileSync(path, 'utf8') }] : []
  })
}

describe('sliders', () => {
  it('every component with a slider also has a field to type the number', () => {
    const withSlider = sources(COMPONENTS).filter((s) => /<input\b[^>]*\btype="range"/s.test(s.text))
    expect(withSlider.length).toBeGreaterThan(0)
    const missing = withSlider.filter((s) => !/<NumberField\b/.test(s.text)).map((s) => s.file)
    expect(missing).toEqual([])
  })
})
