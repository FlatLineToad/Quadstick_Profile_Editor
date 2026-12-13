// The step the smoke test was missing: the check found that `reviewLayout` DOES see the warning
// of an out-of-range value typed and mounted over the label and the slider (2 and 3 overlaps with the provoked error), but the smoke test did not
// detect it because it never typed a bad value into a field: the layout was always measured with the warnings off.
//
// `typedValueError` (`tools/smoke.mjs`) provokes that state, at 900, 1100 and 1400 px: it types «999» in the soft-sip threshold field,
// waits for the warning and measures that it overlaps nothing, that it fits in the control's box and that the slider of that setting is still 120 px or more.
// The smoke test does not run without a window and its module runs the whole test on import: here the TEXT of the step is checked (that it exists, that it is called
// from the Editor layout and that it measures what was said) and that the selectors it uses really find what they look for in the app.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanup, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { openTree, mountApp } from './helpers'
// @ts-expect-error JavaScript module from tools, no types
import { errorBoxes } from '../../tools/size-matrix.mjs'

afterEach(() => cleanup())

const smoke = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../tools/smoke.mjs'), 'utf8')

/** The body of an `async function name(...) {` of the smoke test, up to its first-column `}`. */
function bodyOf(name: string): string {
  const i = smoke.indexOf(`async function ${name}(`)
  expect(i, `the function ${name} is missing`).toBeGreaterThan(-1)
  const end = smoke.indexOf('\n}\n', i)
  return smoke.slice(i, end + 3)
}

describe('G-03: the smoke test triggers the error of a typed value and measures that it overlaps nothing', () => {
  it('`typedValueError` exists and the Editor layout calls it', () => {
    expect(bodyOf('editorLayout')).toContain('await typedValueError(u, full)')
  })

  it('types «999» in the field of the soft sip threshold at 900, 1100 and 1400 px and waits for the notice', () => {
    const step = bodyOf('typedValueError')
    expect(step).toContain("const PREF = 'sip_threshold_soft'")
    expect(step).toContain('input:not([type=range])')
    expect(step).toContain('[900, 1100, 1400]')
    expect(step).toContain("type('999')")
    expect(step).toContain('[role=alert]')
    // Types again what was there before and waits for the warning to go away: the profile is not left changed.
    expect(step).toContain('await type(before)')
    expect(step).toMatch(/!document\.querySelector\(`\[data-sensitivity="\$\{p\}"\] \[role=alert\]`\)/)
    expect(step).toContain('await removeSize(u)')
  })

  it('measures what had to be seen: nothing overlaps or sticks out, the notice fits in the control and the slider measures 120 px or more', () => {
    const step = bodyOf('typedValueError')
    expect(step).toContain('measureNow(u, SENSITIVITY_BLOCK)')
    expect(step).toContain('f.overlaps + f.overflows + f.outside > 0')
    expect(step).toContain('!f.inside')
    expect(step).toContain('f.slider < 120')
    expect(step).toContain('bad.length === 0')
    expect(step).toContain("full['Editor typed value error'] = rows")
  })

  it('the selectors of the step find the field, the notice and the control that contains it in the app (the same check the matrix script uses)', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const PREF = 'sip_threshold_soft'
    const row = document.querySelector<HTMLElement>(`[data-sensitivity="${PREF}"]`)!
    const field = row.querySelector<HTMLInputElement>('input:not([type=range])')!
    expect(field).not.toBeNull()
    expect(row.querySelector('input[type=range]')).not.toBeNull()
    await user.clear(field)
    await user.type(field, '999{Enter}')
    const alert = await within(row).findByRole('alert')
    expect(alert.matches('[role=alert]')).toBe(true)
    // The control's box, where the step measures whether the warning fits, is the parent of the warning: it contains that setting's slider.
    expect(alert.parentElement!.contains(row.querySelector('input[type=range]'))).toBe(true)
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0)
    // And the boxes the script returns have the shape the step reads (in jsdom everything measures 0, but the shape is the same).
    expect(errorBoxes(PREF)).toEqual({ inside: expect.any(Boolean), alert: expect.any(String), control: expect.any(Number), slider: expect.any(Number) })
  })
})
