// @vitest-environment node
//
// In Windows high contrast (`forced-colors: active`) the «Presión en vivo» bars
// were left empty: Windows changes every `background-color` to `Canvas`, and the zones (soft, hard, maximum), the threshold marks, the zero
// line and the triangle that points at the pressure are color fills. Only the kPa number and the level text were left.
//
// Fix (stylesheet only, inside the `forced-colors` block that already exists, with system colors and never the theme's): the children of
// `[role=meter]` leave the forced adjustment and are painted with what each thing says:
//   - marks, zero line and triangle (the `aria-hidden` children): `CanvasText`;
//   - zones: the TYPE is told apart by the drawing (wide hatching = soft, tight hatching = hard, solid = maximum), so color is never alone;
//     the zone of the current level (`opacity-90` in the component) goes in `Highlight` and the others in `GrayText`.
// Jsdom knows nothing about this mode: what is tested is that the rules exist, that they only use system colors and that the hooks they use (classes and attributes
// of `SensorBar.tsx`) still exist. What the browser really computes is measured by `tools/size-matrix.mjs` with the window.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const HERE = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(join(HERE, '..', 'index.css'), 'utf8')
const bar = readFileSync(join(HERE, '..', 'components', 'SensorBar.tsx'), 'utf8')

/** The `@media (forced-colors: active)` block (the first one, the one `forced-colors.test.ts` checks). */
function block(): string {
  const i = css.indexOf('@media (forced-colors: active)')
  expect(i, '@media (forced-colors: active) is missing').toBeGreaterThan(-1)
  const ini = css.indexOf('{', i)
  let open = 0
  for (let k = ini; k < css.length; k++) {
    if (css[k] === '{') open++
    if (css[k] === '}' && --open === 0) return css.slice(i, k + 1)
  }
  throw new Error('unclosed block')
}

/** The declarations of the block's rule whose selector (one of those separated by commas) is exactly `selector`. */
function declarations(selector: string): Map<string, string> {
  const text = block().replace(/\/\*[\s\S]*?\*\//g, '')
  const output = new Map<string, string>()
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!m[1].split(',').some((s) => s.trim() === selector)) continue
    for (const d of m[2].split(';')) {
      const i = d.indexOf(':')
      if (i > 0) output.set(d.slice(0, i).trim(), d.slice(i + 1).trim())
    }
  }
  return output
}

const GAUGE = "[role='meter']"

describe('G-08: the bars of «Live pressure» in high contrast', () => {
  it('the children of the meter leave the forced adjustment, to be painted with the system colors they are given', () => {
    expect(declarations(`${GAUGE} > div`).get('forced-color-adjust')).toBe('none')
  })

  it('marks, zero line and triangle (the `aria-hidden` children) go in `CanvasText`', () => {
    expect(declarations(`${GAUGE} > div[aria-hidden='true']`).get('background-color')).toBe('CanvasText')
  })

  it('the three zones stop being color fills: no background and no transparency, each with a different drawing', () => {
    const drawings = new Set<string>()
    for (const kind of ['soft', 'hard', 'maximum']) {
      for (const active of [false, true]) {
        const selector = `${GAUGE} > .bg-zone-${kind}${active ? '.opacity-90' : ''}`
        const d = declarations(selector)
        const who = `${kind}${active ? ' (active)' : ''}`
        // The color is set by the drawing (hatching or solid): a system `background-image` or `background-color`, never the theme's.
        const paints = d.get('background-image') ?? d.get('background-color')
        expect(paints, who).toBeTruthy()
        expect(paints, who).toMatch(active ? /Highlight/ : /GrayText/)
        expect(paints, who).not.toMatch(/var\(|#[0-9a-f]{3,8}\b|rgb/i)
        drawings.add((paints as string).replace(/Highlight|GrayText/g, 'X'))
      }
    }
    // Three different drawings, one per type (the active and the inactive share a drawing and only change color).
    expect(drawings.size).toBe(3)
    const base = declarations(`${GAUGE} > .bg-zone-soft`)
    expect(base.get('opacity')).toBe('1')
  })

  it('the hatching of «soft» is wider than that of «hard», and «maximum» is solid', () => {
    const step = (kind: string) => {
      const v = declarations(`${GAUGE} > .bg-zone-${kind}`).get('background-image') ?? ''
      return /(\d+)px\)/.exec(v)?.[1]
    }
    expect(Number(step('soft'))).toBeGreaterThan(Number(step('hard')))
    const maximum = declarations(`${GAUGE} > .bg-zone-maximum`)
    expect(maximum.get('background-color')).toBe('GrayText')
    expect(declarations(`${GAUGE} > .bg-zone-maximum.opacity-90`).get('background-color')).toBe('Highlight')
  })

  it('the whole block still uses only system colors (not the theme, not hexadecimal, not rgb)', () => {
    const t = block()
    expect(t).not.toMatch(/var\(--|#[0-9a-f]{3,8}\b|rgb\(/i)
    // Every color word that appears in the meter's rules is a system one (or `transparent`).
    const mine = [...t.matchAll(/\[role='meter'\][^{]*\{([^}]*)\}/g)].map((m) => m[1]).join(';')
    for (const [, c] of mine.matchAll(/\b(Canvas|CanvasText|ButtonText|GrayText|Highlight|HighlightText|LinkText|transparent)\b/g)) {
      expect(['Canvas', 'CanvasText', 'ButtonText', 'GrayText', 'Highlight', 'HighlightText', 'LinkText', 'transparent']).toContain(c)
    }
  })

  it('the hooks the rules use still exist in `SensorBar.tsx` (if they are changed there, they have to be changed here)', () => {
    expect(bar).toContain('role="meter"')
    for (const cls of ['bg-zone-soft', 'bg-zone-hard', 'bg-zone-maximum', 'opacity-90']) expect(bar, cls).toContain(cls)
    // The marks, the zero line and the triangle: direct children of the meter with `aria-hidden="true"`.
    expect([...bar.matchAll(/aria-hidden="true"/g)].length).toBeGreaterThanOrEqual(3)
    expect(bar).toContain('[clip-path:polygon(')
  })
})
