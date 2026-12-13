// @vitest-environment node
//
// Windows high contrast (`forced-colors: active`): the controller map has a rule for everything it paints, using
// system colors (never the theme's), and outside the Tailwind layers (otherwise its `fill-s1` utilities and the like
// would win). Jsdom knows nothing about this mode and Windows' cannot be forced from here: what is tested is that the
// rules exist and are well formed; the smoke test (`highContrastTest`) checks that they match and what color they compute.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const HERE = dirname(fileURLToPath(import.meta.url))
const css = readFileSync(join(HERE, '..', 'index.css'), 'utf8')
const component = readFileSync(join(HERE, '..', 'components', 'Gamepad.tsx'), 'utf8')

/** The `@mean (forced-colors: active)` block and its brace depth at the start (0 = outside every layer). */
function block() {
  const i = css.indexOf('@media (forced-colors: active)')
  expect(i, '@media (forced-colors: active) is missing').toBeGreaterThan(-1)
  let depth = 0
  for (const c of css.slice(0, i)) depth += c === '{' ? 1 : c === '}' ? -1 : 0
  let end = css.indexOf('{', i)
  let open = 0
  for (let k = end; k < css.length; k++) {
    if (css[k] === '{') open++
    if (css[k] === '}' && --open === 0) {
      end = k
      break
    }
  }
  return { text: css.slice(i, end + 1), depth }
}

describe('high contrast (forced-colors)', () => {
  it('the block is outside the layers, to win over the Tailwind utilities', () => {
    expect(block().depth).toBe(0)
  })

  it('each `map-*` class the component paints has its rule', () => {
    // Without the names of the modules it imports or cites (`./map-geometry`, `map-press.ts`…).
    const used = [...new Set([...component.matchAll(/(?<![./\w-])(map-[a-z-]+)(?![\w-]|\.ts)/g)].map((m) => m[1]))]
    expect(used.length).toBeGreaterThan(10)
    const { text } = block()
    expect(used.filter((c) => !new RegExp(`\\.${c}(?![\\w-])`).test(text))).toEqual([])
  })

  it('it only uses system colors (nothing from the theme, no hex values), and leaves the photo plate as it is', () => {
    const { text } = block()
    expect(text).not.toMatch(/var\(--|#[0-9a-f]{3,8}\b|rgb\(/i)
    for (const [, value] of text.matchAll(/(?:fill|stroke):\s*([A-Za-z]+);/g)) {
      expect(['Canvas', 'CanvasText', 'ButtonText', 'GrayText', 'Highlight', 'none']).toContain(value)
    }
    expect(text).toMatch(/\.map-plate\s*\{[^}]*forced-color-adjust:\s*none/)
  })

  it('the text and its pill do not end up the same color; what is lit, chosen and focused goes in `Highlight`', () => {
    const { text } = block()
    const of = (c: string, prop: string) => new RegExp(`\\.${c}(?![\\w-])[^{]*\\{[^}]*${prop}:\\s*(\\w+);`).exec(text)?.[1]
    expect(of('map-pill', 'fill')).toBe('Canvas')
    expect(of('map-pill-text', 'fill')).toBe('CanvasText')
    expect(of('map-pill-text', 'fill')).not.toBe(of('map-pill', 'fill'))
    expect(of('map-line', 'stroke')).toBe('CanvasText')
    expect(of('map-halo', 'stroke')).toBe('Canvas')
    for (const c of ['map-line-lit', 'map-line-chosen', 'map-ring', 'map-light-ring']) expect(of(c, 'stroke'), c).toBe('Highlight')
    for (const c of ['map-light', 'map-ring-fill', 'map-dot-lit']) expect(of(c, 'fill'), c).toBe('Highlight')
  })
})
