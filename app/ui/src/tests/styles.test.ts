// @vitest-environment node
//
// index.css settings that no other test sees.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(fileURLToPath(new URL('..', import.meta.url)), 'index.css'), 'utf8')

/** A rule of the stylesheet (also the one inside an `@layer` or an `@media`): where it is, whom it applies to and what it sets. */
interface Rule {
  context: string[]
  selector: string
  declarations: Map<string, string>
}

/** The declarations of a block (`fill: transparent; stroke: none`), lowercased and without `!important`. */
function declarationsOf(body: string): Map<string, string> {
  const d = new Map<string, string>()
  for (const part of body.split(';')) {
    const i = part.indexOf(':')
    if (i < 0) continue
    d.set(part.slice(0, i).trim().toLowerCase(), part.slice(i + 1).replace(/!important/i, '').trim().toLowerCase())
  }
  return d
}

/**
 * All the rules of a stylesheet with their selectors separated, also those inside `@layer`, `@media (forced-colors…)` or
 * any other `@` rule. Without CSS nesting (the sheet does not use it) and without reading the `@theme` blocks as rules.
 */
function rulesOf(sheet: string): Rule[] {
  const text = sheet.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules: Rule[] = []
  const walk = (t: string, context: string[]) => {
    let i = 0
    while (i < t.length) {
      const opens = t.indexOf('{', i)
      if (opens < 0) break
      const end = t.indexOf(';', i)
      // A statement without a block (`@import "tailwindcss";`) before the next block.
      if (end >= 0 && end < opens) {
        i = end + 1
        continue
      }
      let level = 1
      let j = opens + 1
      while (j < t.length && level > 0) {
        if (t[j] === '{') level++
        else if (t[j] === '}') level--
        j++
      }
      const header = t.slice(i, opens).trim()
      const body = t.slice(opens + 1, j - 1)
      if (header.startsWith('@')) {
        if (!header.startsWith('@theme')) walk(body, [...context, header])
      } else {
        for (const selector of header.split(',')) rules.push({ context, selector: selector.trim(), declarations: declarationsOf(body) })
      }
      i = j
    }
  }
  walk(text, [])
  return rules
}

/** The `pointer-events` values that leave the stroke (or the fill) of what is widened with an invisible stroke without a target. */
const NO_TARGET = /^(?:none|fill|stroke|visiblefill|visiblestroke)$/
/** The values that remove or change the color of what has to be painted, even if it is transparent. */
const UNPAINTED = /^(?:none|inherit|unset|initial|revert|revert-layer)$/

/**
 * What a stylesheet does to the click area of the map photo (`.press-zone`): what, set by any rule that
 * names it, would leave it unresponsive to the mouse. It looks at all the rules (the base, the mouse-over one, the `forced-colors` one, a
 * second one with another selector…), not only the first, and also those that set `pointer-events` on everything carrying `.controller-button`.
 */
function zoneProblems(sheet: string): string[] {
  const problems: string[] = []
  for (const r of rulesOf(sheet)) {
    const namesZone = /\.press-zone\b/.test(r.selector)
    if (!namesZone && !/\.controller-button\b/.test(r.selector)) continue
    const where = `${r.context.length ? `${r.context.join(' ')} → ` : ''}${r.selector}`
    const events = r.declarations.get('pointer-events')
    if (events !== undefined && NO_TARGET.test(events)) problems.push(`${where}: pointer-events: ${events}`)
    if (!namesZone) continue
    for (const property of ['fill', 'stroke']) {
      const v = r.declarations.get(property)
      if (v !== undefined && UNPAINTED.test(v)) problems.push(`${where}: ${property}: ${v}`)
    }
    // The stroke width is set by each path's `strokeWidth` attribute (the computation in `map-press.ts`): a rule in the sheet
    // would cover it.
    if (r.declarations.has('stroke-width')) problems.push(`${where}: stroke-width (each path sets it with its attribute)`)
    if (r.declarations.get('display') === 'none') problems.push(`${where}: display: none`)
    const visibility = r.declarations.get('visibility') ?? ''
    if (visibility === 'hidden' || visibility === 'collapse') problems.push(`${where}: visibility: ${visibility}`)
  }
  return problems
}

describe('index.css', () => {
  it('the body asks for the arrows (↑ ↓) as text and not as color emoji', () => {
    const body = /(?:^|\n)\s*body \{([^}]*)\}/.exec(css)
    expect(body, 'the body rule is not found').not.toBeNull()
    expect(body![1]).toMatch(/font-variant-emoji:\s*text\s*;/)
  })

  it('the zone that receives the click on the map photo is not seen but is painted: transparent fill and stroke, not «none»', () => {
    // In SVG, `pointer-events: visiblePainted` (the usual one) only gives a target to the fill or the stroke if the value of `fill` or
    // of `stroke` is not `none`. Without the `stroke`, the triggers and the bumpers, which are widened with a stroke, stop
    // responding outside their shape (24 px below, as seen in the real window); without the `fill`, their interior does not
    // respond.
    const base = rulesOf(css).filter((r) => r.selector === '.press-zone' && r.context.every((c) => !c.startsWith('@media')))
    expect(base, 'the .press-zone rule is missing (or there is more than one)').toHaveLength(1)
    expect(base[0].declarations.get('fill')).toBe('transparent')
    expect(base[0].declarations.get('stroke')).toBe('transparent')
  })

  it('no rule of the sheet, whichever it is and wherever it is, leaves the click zone without a target', () => {
    const rules = rulesOf(css).filter((r) => /\.press-zone\b/.test(r.selector))
    // The base, the mouse-over and the high-contrast (`forced-colors`) ones: if the analyzer does not see them, this test is worthless.
    expect(rules.length, 'rules that name .press-zone').toBeGreaterThanOrEqual(3)
    expect(rules.some((r) => r.context.some((c) => c.includes('forced-colors'))), 'the forced-colors rule').toBe(true)
    expect(zoneProblems(css)).toEqual([])
  })

  describe('the click zone analyzer sees each defect, added to the real sheet', () => {
    const withDefect = (defect: string) => zoneProblems(`${css}\n${defect}\n`)

    it.each([
      ['a `stroke: none` in high contrast', '@media (forced-colors: active) {\n  .press-zone { stroke: none; }\n}'],
      ['a `fill: none` in high contrast', '@media (forced-colors: active) { .press-zone { fill: none } }'],
      ['a second rule `svg .press-zone { pointer-events: none }`', 'svg .press-zone { pointer-events: none }'],
      ['`pointer-events: stroke` with the mouse over it', '.controller-button:hover .press-zone { pointer-events: stroke }'],
      ['`pointer-events: visibleFill` inside an @layer', '@layer components {\n  .press-zone { pointer-events: visibleFill; }\n}'],
      ['`pointer-events: none` on the whole button', '.controller-button * { pointer-events: none }'],
      ['`stroke: unset` among several selectors', '.other, .press-zone { stroke: unset }'],
      ['`stroke-width: 0` (covers the attribute of each path)', '.press-zone { stroke-width: 0 }'],
      ['`display: none`', '.press-zone { display: none }'],
      ['`visibility: hidden`', '.press-zone { visibility: hidden }'],
      ['an `!important` does not hide it either', '.press-zone { stroke: none !important }'],
    ])('%s', (_name, defect) => {
      expect(withDefect(defect)).not.toEqual([])
    })

    it.each([
      ['another `pointer-events` that does give a target', '.press-zone { pointer-events: visiblePainted }'],
      ['a different color for the mouse over it', '.controller-button:hover .press-zone { fill: Highlight; stroke: Highlight }'],
      ['a rule for something else with `stroke: none`', '.something-else { stroke: none; pointer-events: none }'],
    ])('and %s is not a defect', (_name, rule) => {
      expect(withDefect(rule)).toEqual([])
    })
  })
})
