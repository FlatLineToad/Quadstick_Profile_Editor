// The sentences of a review finding (`Finding`), written from the catalog in the active language: the core sends its code
// and its parameters, never the sentence. «What» says what the controller will do differently from what the profile says;
// «why» says why it matters.
import type { Finding } from '@/api/generated/Finding'
import type { Texts } from '@/i18n/state'
import { orderReasonText } from './advanced'
import type { ControllerKind } from './game-controller'
import { inputLabelOf, modeStateText, outputLabelOf, rowReasonText } from './labels'
import { prefProblemDetail } from './prefs'
import { problemText } from './problems'

export interface FindingText {
  what: string
  why: string
}

/** What is wrong with getting to a mode or leaving it: nothing leads to it, or none of its gestures changes mode. */
export type ModeFlaw = 'mode_unreachable' | 'mode_no_exit'

/** The modes the review says nothing leads to or that have no way out, for the mark on their tabs (not being reached goes first). */
export function modeFlaws(findings: readonly Finding[]): ReadonlyMap<number, ModeFlaw> {
  const flaws = new Map<number, ModeFlaw>()
  for (const f of findings) {
    if (f.mode === null) continue
    if (f.code === 'mode_unreachable' || (f.code === 'mode_no_exit' && !flaws.has(f.mode))) flaws.set(f.mode, f.code)
  }
  return flaws
}

/** The plain name of an input or an output in the catalog `t` (not the active one: the caller chooses). */
const inputName = (t: Texts, input: string): string => inputLabelOf(t, input).text
const outputName = (t: Texts, output: string, kind: ControllerKind): string => outputLabelOf(t, output, kind).text

/** The sentences of `f`, with the buttons named as on the controller `kind` the game sees (the Xbox one if not given). */
export function findingText(t: Texts, f: Finding, kind: ControllerKind = 'xbox'): FindingText {
  const gesture = f.input === null ? null : inputName(t, f.input)
  switch (f.code) {
    case 'mode_not_running':
      return { what: t.findings.mode_not_running.what, why: modeStateText(t, f.state) ?? t.findings.mode_not_running.what }
    case 'row_not_runnable':
      return {
        what:
          gesture !== null ? t.findings.row_not_runnable.what(gesture)
          : f.cell_row !== null ? t.findings.row_not_runnable.whatRow(f.cell_row)
          : t.findings.row_not_runnable.whatAny,
        why: t.findings.row_not_runnable.why(rowReasonText(t, f.reason)),
      }
    case 'validator':
      return { what: problemText(t, f.problem), why: t.findings.validator.why(f.problem.is_error) }
    case 'mode_no_exit':
      // The controller starts in mode 1, and unplugging it starts it there again: from mode 1 there is no way out.
      return { what: t.findings.mode_no_exit.what, why: f.mode === 1 ? t.findings.mode_no_exit.whyFirst : t.findings.mode_no_exit.why }
    case 'mode_unreachable':
    case 'mode_change_differs':
      return { what: t.findings[f.code].what, why: t.findings[f.code].why }
    case 'force_off_nothing_latched': {
      const button = outputName(t, f.output, kind)
      return {
        what: gesture !== null ? t.findings.force_off_nothing_latched.what(gesture, button) : t.findings.force_off_nothing_latched.whatAny(button),
        why: t.findings.force_off_nothing_latched.why,
      }
    }
    case 'gesture_twice': {
      const buttons = f.outputs.map((o) => outputName(t, o, kind))
      return {
        what: gesture !== null ? t.findings.gesture_twice.what(gesture, buttons) : t.findings.gesture_twice.whatAny(buttons),
        why: t.findings.gesture_twice.why,
      }
    }
    case 'mode_thresholds_ignored': {
      // The core sends the values that clash as a chain problem; the D-pad rings are named apart from the thresholds.
      const problem = f.reason.code === 'chain' ? f.reason.problem : null
      const rings = problem?.code === 'not_below' && problem.lower.name === 'joystick_D_Pad_inner'
      return {
        what: rings ? t.findings.mode_thresholds_ignored.whatRings : t.findings.mode_thresholds_ignored.what,
        why: t.findings.mode_thresholds_ignored.why(problem !== null ? prefProblemDetail(t, problem) : orderReasonText(t, f.reason)),
      }
    }
  }
}

/** The only plain fix of this phase: a `force_off` row that does nothing, on an editable gesture, can be removed. */
export function removableInput(f: Finding): string | null {
  return f.code === 'force_off_nothing_latched' && f.mode !== null ? f.input : null
}
