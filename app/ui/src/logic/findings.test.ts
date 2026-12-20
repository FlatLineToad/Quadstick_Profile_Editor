// The sentences of a review finding (`Finding`): the core sends its code and parameters, and `findingText` writes «what»
// happens and «why» it matters from the active catalog.
import { describe, expect, it } from 'vitest'
import type { Finding } from '@/api/generated/Finding'
import { en } from '@/i18n/catalogs/en'
import { es } from '@/i18n/catalogs/es'
import { findingText, modeFlaws } from './findings'
import { problemText } from './problems'
import { rowReasonText } from './labels'

const at = { severity: 'serious', mode: 2, input: 'mp_center_sip', cell_row: 12 } as const

/** One finding of every code. A code added to the core and missing here does not compile. */
const ONE_OF_EACH: { [C in Finding['code']]: Finding & { code: C } } = {
  mode_not_running: { ...at, input: null, cell_row: null, code: 'mode_not_running', state: { code: 'not_usb', channel: 'bluetooth' } },
  row_not_runnable: { ...at, code: 'row_not_runnable', reason: { code: 'unsupported_sequence' } },
  validator: {
    ...at,
    input: null,
    code: 'validator',
    problem: { cell_row: 12, cell: 'A12', is_error: true, code: 'unknown_output' },
  },
  mode_no_exit: { ...at, input: null, cell_row: null, code: 'mode_no_exit' },
  mode_unreachable: { ...at, input: null, cell_row: null, code: 'mode_unreachable' },
  mode_change_differs: { ...at, severity: 'warning', input: null, cell_row: null, code: 'mode_change_differs' },
  force_off_nothing_latched: { ...at, severity: 'warning', code: 'force_off_nothing_latched', output: 'dpad_W' },
  gesture_twice: { ...at, severity: 'note', code: 'gesture_twice', outputs: ['A', 'left_bumper'] },
  mode_thresholds_ignored: {
    ...at,
    input: null,
    code: 'mode_thresholds_ignored',
    reason: {
      code: 'chain',
      problem: {
        code: 'not_below',
        lower: { name: 'puff_threshold_soft', value: 45, origin: 'game' },
        upper: { name: 'sip_puff_threshold', value: 40, origin: 'factory' },
        gap: 1,
      },
    },
  },
}

describe('the text of a review finding', () => {
  for (const [language, t] of [
    ['English', en],
    ['Spanish', es],
  ] as const) {
    it(`every code says what and why, in ${language}`, () => {
      for (const f of Object.values(ONE_OF_EACH)) {
        const { what, why } = findingText(t, f)
        expect(what.trim(), f.code).not.toBe('')
        expect(why.trim(), f.code).not.toBe('')
        expect(what, f.code).not.toBe(why)
      }
    })

    it(`a validator finding says what the import report says, in ${language}`, () => {
      const f = ONE_OF_EACH.validator
      expect(findingText(t, f).what).toBe(problemText(t, f.problem))
    })

    it(`a row the controller does not run says the reason of the row, in ${language}`, () => {
      const f = ONE_OF_EACH.row_not_runnable
      expect(findingText(t, f).why).toContain(rowReasonText(t, f.reason))
    })
  }

  for (const [language, t] of [
    ['English', en],
    ['Spanish', es],
  ] as const) {
    it(`mode 1 with no exit says the other modes are never used, with no way out, in ${language}`, () => {
      const { why } = findingText(t, { ...ONE_OF_EACH.mode_no_exit, mode: 1 })
      expect(why).toBe(t.findings.mode_no_exit.whyFirst)
      // The controller starts in mode 1: unplugging it does not leave the mode, so the text offers no remedy.
      expect(why).not.toBe(t.findings.mode_no_exit.why)
    })

    it(`another mode with no exit says how to leave it, in ${language}`, () => {
      const { why } = findingText(t, { ...ONE_OF_EACH.mode_no_exit, mode: 2 })
      expect(why).toBe(t.findings.mode_no_exit.why)
      expect(why).not.toBe(t.findings.mode_no_exit.whyFirst)
    })
  }

  it('the why of mode 1 with no exit does not tell to unplug the controller', () => {
    expect(en.findings.mode_no_exit.whyFirst).not.toMatch(/unplug/i)
    expect(es.findings.mode_no_exit.whyFirst).not.toMatch(/desenchuf/i)
    expect(en.findings.mode_no_exit.why).toMatch(/unplug/i)
    expect(es.findings.mode_no_exit.why).toMatch(/desenchuf/i)
  })

  it('a validator error and a validator warning do not give the same why', () => {
    const error = ONE_OF_EACH.validator
    const warning = { ...error, severity: 'warning', problem: { ...error.problem, is_error: false } } as const
    expect(findingText(es, error).why).not.toBe(findingText(es, warning).why)
  })

  it('a finding on a gesture names the gesture and the buttons', () => {
    const { what } = findingText(es, ONE_OF_EACH.gesture_twice)
    expect(what).toContain('Sorbo fuerte · tubo central')
    expect(what).toContain('A')
    expect(findingText(es, ONE_OF_EACH.force_off_nothing_latched).what).toContain(es.outputs.dpad_W)
  })

  it('a mode whose thresholds the controller ignores names the values that clash, not the factory fallback', () => {
    const { what, why } = findingText(en, ONE_OF_EACH.mode_thresholds_ignored)
    expect(what).toBe(en.findings.mode_thresholds_ignored.what)
    expect(why).toContain(en.sensitivity.prefs.puff_threshold_soft.name)
    expect(why).toContain('45')
    expect(why).not.toMatch(/factory ones/)
  })

  it('a mode whose D-pad rings the controller ignores says so', () => {
    const rings = {
      ...ONE_OF_EACH.mode_thresholds_ignored,
      reason: {
        code: 'chain',
        problem: {
          code: 'not_below',
          lower: { name: 'joystick_D_Pad_inner', value: 85, origin: 'game' },
          upper: { name: 'joystick_D_Pad_outer', value: 80, origin: 'factory' },
          gap: 1,
        },
      },
    } as const
    expect(findingText(es, rings).what).toBe(es.findings.mode_thresholds_ignored.whatRings)
  })
})

describe('the modes to mark on their tabs', () => {
  it('are the ones nothing leads to or with no way out, and not being reached goes first', () => {
    const at = (mode: number | null, code: 'mode_no_exit' | 'mode_unreachable' | 'mode_change_differs'): Finding => ({
      severity: 'warning',
      mode,
      input: null,
      cell_row: null,
      code,
    })
    const flaws = modeFlaws([
      at(1, 'mode_no_exit'),
      at(2, 'mode_unreachable'),
      at(2, 'mode_no_exit'),
      at(3, 'mode_no_exit'),
      at(3, 'mode_unreachable'),
      at(4, 'mode_change_differs'),
      at(null, 'mode_no_exit'),
    ])
    expect([...flaws]).toEqual([
      [1, 'mode_no_exit'],
      [2, 'mode_unreachable'],
      [3, 'mode_unreachable'],
    ])
  })
})
