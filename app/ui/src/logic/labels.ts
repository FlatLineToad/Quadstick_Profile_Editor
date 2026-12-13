// The plain names of the controller's inputs and outputs.
//
// The code never shows an internal name (`mp_left_sip`, `left_bumper`) except in the folded line
// of «Detalles técnicos». What is not known gets a generic name.

import type { RowReason } from '@/api/generated/RowReason'
import type { ModeState } from '@/api/generated/ModeState'
import { texts, type Texts } from '@/i18n/state'
import { combinationOf, COMBINATION_TUBES, KEYBOARD, modeSettingName, type Combination } from './capabilities'
import type { ControllerKind } from './game-controller'
import { prefLabel } from './prefs'

export interface Label {
  text: string
  /** There is a name for it. If not, `text` is the generic one and the internal name goes in the details. */
  known: boolean
}

// ----------------------------------------------------------------------------- inputs

function singleInput(token: string, t: Texts): Label {
  const text = t.inputs[token]
  return text ? { text, known: true } : { text: t.unknownInput, known: false }
}

/** The name of one input («Sorbo fuerte · tubo izquierdo»). */
export function inputLabel(input: string): Label {
  const t = texts()
  return singleInput(input, t)
}

/** `inputLabel` in the catalog `t` (not the active one: the caller chooses, like the review findings). */
export function inputLabelOf(t: Texts, input: string): Label {
  return singleInput(input, t)
}

/**
 * The name of a row's inputs (`RowView.inputs`, `ReportRow.inputs`): one, or a sequence joined in the active language
 * («…, luego …»). The core sends the list (phase 5 R5): there is no separator in the data.
 */
export function inputsLabel(inputs: readonly string[]): Label {
  const t = texts()
  return inputsLabelOf(t, inputs)
}

/** `inputsLabel` in the catalog `t` (a notice composed when it is painted, in the language of that moment). */
export function inputsLabelOf(t: Texts, inputs: readonly string[]): Label {
  const steps = inputs.map((p) => singleInput(p.trim(), t))
  return {
    text: steps.map((p) => p.text).join(t.thenSeparator),
    known: steps.every((p) => p.known),
  }
}

/**
 * A row's input to compare it or to use it as a key: the only one (every editable row has exactly one). A sequence gives its
 * inputs joined by a space, which is never the name of an input, so it never matches one.
 */
export function inputOf(f: { inputs: readonly string[] }): string {
  return f.inputs.join(' ')
}

export type InputGroup =
  | 'left'
  | 'center'
  | 'right'
  | 'side'
  | 'leftCenter'
  | 'centerRight'
  | 'leftRight'
  | 'triple'
  | 'lip'
  | 'inJack'
  | 'joystick'
  | 'other'

export const GROUPS: readonly InputGroup[] = [
  'left',
  'center',
  'right',
  'side',
  'leftCenter',
  'centerRight',
  'leftRight',
  'triple',
  'lip',
  'inJack',
  'joystick',
  'other',
]

/** The pressure sensors of each tube: `PS1` left … `PS4` side (design §8.4). */
export const TUBES = ['left', 'center', 'right', 'side'] as const

/** The mouthpiece tube combinations (several tubes at once), in the order of `GROUPS`. */
export const COMBINATIONS: readonly Combination[] = COMBINATION_TUBES.map((c) => c.group)

/** The tube (or tube combination, the lip, the joystick…) a single input belongs to. */
export function inputGroup(input: string): InputGroup {
  const combination = combinationOf(input)
  if (combination) return combination.group
  const tube = /^(mp_left|mp_center|mp_right|right)_(sip|puff)(_soft)?$/.exec(input)
  if (tube) {
    return ({ mp_left: 'left', mp_center: 'center', mp_right: 'right', right: 'side' } as const)[
      tube[1] as 'mp_left' | 'mp_center' | 'mp_right' | 'right'
    ]
  }
  if (input === 'lip' || input === 'lip_soft') return 'lip'
  if (input === 'digital_in_1' || input === 'digital_in_2') return 'inJack'
  if (['left', 'right', 'up', 'down'].includes(input)) return 'joystick'
  return 'other'
}

/** Order within a tube: soft sip, hard sip, soft puff, hard puff (and the joystick). */
export function orderInGroup(input: string): number {
  const gesture = /_(sip|puff)(_soft)?$/.exec(input)
  if (gesture) return (gesture[1] === 'sip' ? 0 : 2) + (gesture[2] ? 0 : 1)
  const jack = /^digital_in_([12])$/.exec(input)
  if (jack) return Number(jack[1]) - 1
  return ['left', 'right', 'up', 'down'].indexOf(input)
}

// ---------------------------------------------------------------------------- outputs

export type Category = 'buttons' | 'triggers' | 'leftStick' | 'rightStick' | 'dpad' | 'mode'

/** The outputs that can be chosen, by category. The first five categories are the `outputs` of capabilities_v1.json; `mode` is its `extra_outputs`. */
export const CATEGORIES: readonly { id: Category; outputs: readonly string[] }[] = [
  {
    id: 'buttons',
    outputs: ['A', 'B', 'X', 'Y', 'left_bumper', 'right_bumper', 'left_stick', 'right_stick', 'back', 'start', 'guide'],
  },
  { id: 'triggers', outputs: ['left_trigger', 'right_trigger'] },
  { id: 'leftStick', outputs: ['left_joy_up', 'left_joy_left', 'left_joy_right', 'left_joy_down'] },
  { id: 'rightStick', outputs: ['right_joy_up', 'right_joy_left', 'right_joy_right', 'right_joy_down'] },
  { id: 'dpad', outputs: ['dpad_N', 'dpad_W', 'dpad_E', 'dpad_S'] },
  { id: 'mode', outputs: ['increment_mode', 'decrement_mode'] },
]

/** The categories whose outputs are directions and are drawn as a cross. */
export const DIRECTIONALS: readonly Category[] = ['leftStick', 'rightStick', 'dpad']

export function categoryOf(output: string): Category | null {
  return CATEGORIES.find((c) => (c.outputs as readonly string[]).includes(output))?.id ?? null
}

/**
 * The name of an output: a button of the controller the game sees (the Xbox one unless `kind` says another: «Cruz (✕)» on
 * the PS5 one), the mouse, a mode change or a key («Tecla Ctrl izquierda»). The generic «output this controller doesn't
 * have» only for what the controller does not run.
 */
export function outputLabel(output: string, kind: ControllerKind = 'xbox'): Label {
  const t = texts()
  return outputLabelOf(t, output, kind)
}

/** `outputLabel` in the catalog `t` (not the active one: the caller chooses, like the review findings). */
export function outputLabelOf(t: Texts, output: string, kind: ControllerKind = 'xbox'): Label {
  const text = buttonNames(t, kind)?.outputs[output] ?? t.outputs[output]
  if (text) return { text, known: true }
  return keyLabel(output, t) ?? { text: t.unknownOutput, known: false }
}

/** The names of the buttons of the controller `kind` where they are not the Xbox ones; `null` for the Xbox one. */
function buttonNames(t: Texts, kind: ControllerKind): Texts['gameControllers'][Exclude<ControllerKind, 'xbox'>] | null {
  return kind === 'xbox' ? null : t.gameControllers[kind]
}

/** What the drawing of the controller the game sees is called (its button), its map's title and the note after its help. */
export function gameControllerTexts(t: Texts, kind: ControllerKind): { name: string; title: string; note: string | null } {
  if (kind === 'xbox') return { name: t.deviceView.xbox, title: t.xboxController.title, note: null }
  const c = t.gameControllers[kind]
  return { name: c.name, title: c.title, note: c.note }
}

/** The symbol on the keys of the numeric keypad that have no name: data, not language. */
const KEYPAD_SYMBOLS: Readonly<Record<string, string>> = { slash: '/', asterisk: '*', minus: '-', plus: '+', dot: '.' }

/**
 * What is written on a key (`a` → «A», `f5` → «F5», `left_control` → «Ctrl izquierda», `keypad_plus` → «+ del teclado
 * numérico»), or `null` if the catalog has no name for it.
 */
function keyCap(key: string, t: Texts): string | null {
  if (/^([a-z0-9]|f[0-9]{1,2})$/.test(key)) return key.toUpperCase()
  const keypad = /^keypad_(.+)$/.exec(key)
  if (keypad) {
    const cap = /^[0-9]$/.test(keypad[1]) ? keypad[1] : (KEYPAD_SYMBOLS[keypad[1]] ?? t.keyboard.names[keypad[1]])
    return cap === undefined ? null : t.keyboard.keypad(cap)
  }
  return t.keyboard.names[key] ?? null
}

/**
 * The name of a key the controller sends (`kb_` and one of its keys, `KEYBOARD`); a key of its own the catalog has no name
 * for is «another key». `null` if the output is not one of its keys (`kb_left_shi`, a misspelt one, is not).
 */
function keyLabel(output: string, t: Texts): Label | null {
  if (!output.startsWith('kb_')) return null
  const key = output.slice(3)
  if (!(KEYBOARD as readonly string[]).includes(key)) return null
  const cap = keyCap(key, t)
  return cap === null ? { text: t.keyboard.other, known: false } : { text: t.keyboard.key(cap), known: true }
}

/**
 * A row of a mode sheet that sets a preference while its mode is active (`mouse_speed,normal,550`): its column C is the
 * value, not a gesture, so it reads «Velocidad del ratón: 550 en este modo»; a preference with options says the option.
 * A QuadStick setting this version does not run (the core's `unsupported_setting`) has a generic name. `null` for a row
 * with a gesture.
 */
export function modeSettingLabel(row: { output: string | null; inputs: readonly string[]; reason: RowReason | null }): Label | null {
  const t = texts()
  if (row.output === null) return null
  const value = row.inputs.join(' ')
  const name = modeSettingName(row.output)
  if (name === null) {
    return row.reason?.code === 'unsupported_setting' ? { text: t.modeSettingRow(t.otherSetting, value), known: false } : null
  }
  const option = /^[0-9]+$/.test(value) ? t.sensitivity.block.options[name]?.[Number(value)] : undefined
  return { text: t.modeSettingRow(prefLabel(t, name), option ?? value), known: true }
}

/** The output in very short form («LB», «Cruceta ↑»; «L1» on the PS5 controller), for the editor table and the bars. */
export function briefLabel(output: string, kind: ControllerKind = 'xbox'): string {
  const t = texts()
  return buttonNames(t, kind)?.briefOutputs[output] ?? t.briefOutputs[output] ?? outputLabel(output, kind).text
}

/** The short name of an output within its category («Arriba» in the D-pad). */
export function shortLabel(output: string): string {
  const t = texts()
  return t.shortOutputs[output] ?? outputLabel(output).text
}

/**
 * The PlayStation outputs that have an Xbox equivalent (`app/crates/profiles/src/xbox.rs`).
 * They are case-sensitive, like the controller: `x` is the cross and `X` is the Xbox X button.
 */
const PLAYSTATION_OUTPUTS = ['left_1', 'left_2', 'left_3', 'right_1', 'right_2', 'right_3', 'x', 'circle', 'square', 'triangle', 'select', 'ps3']

export function isPlayStationOutput(output: string): boolean {
  return PLAYSTATION_OUTPUTS.includes(output)
}

/** The core says the row's output is a PlayStation one with an Xbox equivalent (decided by the code, not the text). */
export function isPlayStationReason(reason: RowReason | null): boolean {
  return reason?.code === 'playstation_output'
}

/**
 * Why the controller does not run a row, or why it is not available (the core's `RowReason`), in the active language. The
 * Xbox output a PlayStation one is equivalent to goes by its plain name («LB (parachoques izquierdo)»); one with no name, as it comes.
 */
export function rowReasonText(t: Texts, reason: RowReason): string {
  const tr = t.rowReasons
  switch (reason.code) {
    case 'playstation_output':
      return tr.playstation_output(t.outputs[reason.xbox] || reason.xbox)
    case 'sensor_not_fitted':
      return tr.sensor_not_fitted(reason.sensor)
    case 'invalid_setting_value':
      return tr.invalid_setting_value(reason.min, reason.max)
    case 'mode_ignored':
      return tr.mode_ignored(reason.max)
    case 'mode_ends_early':
      return tr.mode_ends_early(reason.row)
    case 'too_many_rows':
      return tr.too_many_rows(reason.max)
    case 'row_too_long':
      return tr.row_too_long(reason.max)
    case 'unsupported_setting':
    case 'unsupported_sequence':
    case 'unsupported_input':
    case 'unsupported_function':
    case 'unsupported_output':
    case 'lip_not_fitted':
    case 'joystick_not_fitted':
    case 'in_jack_not_fitted':
    case 'mode_not_usb':
    case 'mode_misread':
      return t.rowReasons[reason.code]
  }
}

/**
 * What the controller does with a mode (the core's `ModeState`) when it doesn't simply run it, in the active language;
 * `null` for a mode it runs.
 */
export function modeStateText(t: Texts, state: ModeState): string | null {
  switch (state.code) {
    case 'runs':
      return null
    case 'not_usb':
      return t.modeStates.not_usb(state.channel)
    case 'ignored':
      return t.modeStates.ignored(state.max)
    case 'misread':
      return t.modeStates.misread
  }
}

/** The controller loads the mode: it runs it, or enters it without running its rows. Its rows count in the report. */
export function modeIsLoaded(state: ModeState): boolean {
  return state.code === 'runs' || state.code === 'not_usb'
}
