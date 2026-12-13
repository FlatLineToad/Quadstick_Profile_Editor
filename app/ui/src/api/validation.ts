// Checks of the arguments that the Tauri adapter and the mock-up perform BEFORE calling the core:
// what JavaScript turns into `null` along the way (a `NaN` from `parseFloat('')`, an infinity) must not
// reach the core as «not given».

import type { CoreError } from './generated/CoreError'

/**
 * The error of an advanced setting `key` whose value is not a finite number, as the core would send it: its raw text (the
 * log's, in English, with `name`) and its cause (phase 5 R6.9), which is what the screen writes.
 */
export function notNumericError(key: string, name: string = key): CoreError {
  return {
    kind: 'profile',
    text: `"${name}" must be a number`,
    cause: { kind: 'setting', reason: { code: 'value', key, reason: { code: 'not_finite' } } },
  }
}
