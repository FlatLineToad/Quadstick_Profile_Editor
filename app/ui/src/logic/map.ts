// The controller map logic: for each gesture, which sensor it is (PS1 to PS4), which direction and which strength;
// when an output is proportional; the text of each label (the sensor and the strength, always written out); and which
// button in the photo is on and how much. No React and no drawing: the geometry lives in `map-geometry.ts`.

import type { RowView } from '@/api/generated/RowView'
import type { Pad } from '@/api/generated/Pad'
import { texts } from '@/i18n/state'
import { inputOf, inputGroup, rowReasonText, COMBINATIONS, TUBES } from './labels'
import { AXES, shortGesture, activeOutput } from './controller'
import { defOf } from './behaviors'

export type SensorPS = 1 | 2 | 3 | 4

export interface MapGesture {
  input: string
  /** The pressure sensor (PS1 the left tube … PS4 the side one); `null` if it is not a pressure one (lip, joystick). */
  sensor: SensorPS | null
  direction: 'sip' | 'puff' | null
  level: 'soft' | 'hard' | null
}

const PRESSURE = /^(?:mp_left|mp_center|mp_right|right)_(sip|puff)(_soft)?$/

export function inputGesture(input: string): MapGesture {
  const m = PRESSURE.exec(input)
  if (!m) return { input, sensor: null, direction: null, level: null }
  const tube = TUBES.findIndex((tube) => tube === inputGroup(input))
  return {
    input,
    sensor: (tube + 1) as SensorPS,
    direction: m[1] === 'sip' ? 'sip' : 'puff',
    level: m[2] ? 'soft' : 'hard',
  }
}

/**
 * «Central ▲ Soplo fuerte» / «Center ▲ hard puff» (the tube, the direction arrow and the words, in the order of the language:
 * the catalog composes it); the lip and the joystick, with the name they already have («Labio», «Joystick ←»).
 */
export function gestureText(g: MapGesture): string {
  if (g.sensor === null || g.direction === null || g.level === null) return shortGesture(g.input)
  const t = texts()
  return t.xboxController.gesture(g.sensor, g.direction, g.level)
}

/** Triggers and stick directions carry a value between 0 and 1; buttons do not. */
export function isAnalogOutput(output: string): boolean {
  return output === 'left_trigger' || output === 'right_trigger' || AXES[output] !== undefined
}

/**
 * The output follows the pressure: a HARD gesture of a pressure sensor on a trigger or an axis. It is what the
 * firmware does (`core/mapping.c`): between the hard threshold and the maximum the signal grows from 0 to 1; the soft gesture delivers the
 * whole output, like a button.
 */
export function isProportional(input: string, output: string): boolean {
  // A hard tube combination too: the firmware gives the lowest of its tubes (`qs_run.c`, `val_raw`).
  const hard =
    inputGesture(input).level === 'hard' || ((COMBINATIONS as readonly string[]).includes(inputGroup(input)) && !input.endsWith('_soft'))
  return hard && isAnalogOutput(output)
}

/** Why a gesture does nothing on this controller: the sensor is not mounted, or the row is not one it executes. */
export type OffReason = 'not_fitted' | 'does_not_run'

/** What the row of the gesture itself says (`available`, `supported`): if it is not executed, that rules over «not mounted». */
function offReasonOf(row: RowView): OffReason | null {
  if (!row.supported) return 'does_not_run'
  return row.available ? null : 'not_fitted'
}

/**
 * The behaviour of a row worth showing on a drawing (its `Function` column): the function's name when it is one the
 * controller knows other than `normal`; `null` otherwise, so a plain row shows nothing more than before.
 */
export function shownBehavior(row: RowView): string | null {
  return row.function !== 'normal' && defOf(row.function) ? row.function : null
}

export interface MapPill {
  output: string
  /** The label text: «Central ▲ Soplo fuerte», with the part in front on a stick and «+N» if there are more gestures. */
  text: string
  /** To paint it: the sensor colour and solid fill (hard) or tint (soft). `null`: the brand colour. */
  sensor: SensorPS | null
  level: 'soft' | 'hard' | null
  proportional: boolean
  /** The gesture does nothing on this controller: it is painted off (without the sensor colour) and the reason is given. */
  off: OffReason | null
  /** The behaviour of the first gesture (`shownBehavior`): written under the pill, `null` for `normal`. */
  behavior: string | null
}

/**
 * The label of the first gesture of an output (the rows already come in tube order, see `outputGestures`), or
 * `null` if nothing activates it. `withPart`: the output is one of a stick or of the D-pad and its label starts
 * with the part («↑», «Pulsar»), because several go together.
 */
export function outputPill(output: string, gestures: readonly RowView[], withPart: boolean): MapPill | null {
  if (gestures.length === 0) return null
  const g = inputGesture(inputOf(gestures[0]))
  const t = texts()
  const part = withPart ? t.xboxController.parts[output] : undefined
  const more = gestures.length > 1 ? ` +${gestures.length - 1}` : ''
  return {
    output,
    text: `${part ? `${part} ` : ''}${gestureText(g)}${more}`,
    sensor: g.sensor,
    level: g.level,
    proportional: isProportional(g.input, output),
    off: offReasonOf(gestures[0]),
    behavior: shownBehavior(gestures[0]),
  }
}

/**
 * What a screen reader hears for a button's gesture: the usual name (which already says the tube), its behaviour if it is
 * not the normal one, whether it is proportional and how many more.
 */
export function accessibleText(output: string, gestures: readonly RowView[]): string | null {
  if (gestures.length === 0) return null
  const g = inputGesture(inputOf(gestures[0]))
  const t = texts()
  const parts = [shortGesture(g.input)]
  const behavior = shownBehavior(gestures[0])
  if (behavior) parts.push(t.functions.short[behavior])
  if (isProportional(g.input, output)) parts.push(t.xboxController.proportional)
  const off = offReasonOf(gestures[0])
  if (off === 'not_fitted') parts.push(t.xboxController.notMounted)
  if (off === 'does_not_run') parts.push(t.xboxController.doesNotRunAria(gestures[0].reason && rowReasonText(t, gestures[0].reason)))
  if (gestures.length > 1) parts.push(t.xboxController.moreGestures(gestures.length - 1))
  return parts.join(', ')
}

/**
 * The state of an output, as the map paints it in its zone (`[data-output]`) and in its pill (`[data-chip]`): three values.
 * The control line (`[data-control]`) has a fourth, `off` (with a gesture, but none is executed), which is NOT here on purpose:
 * in the zone and the pill an inert gesture is still `assigned` (its pill already comes out grey and dashed) and only the line tells it apart.
 */
export type OutputStatus = 'lit' | 'assigned' | 'free'

/**
 * On: the telemetry says it is being sent, or it is being tested with the mouse or the keyboard (`trying`). Otherwise,
 * with a gesture (assigned) or without one (free).
 */
export function outputStatus(
  output: string,
  gestures: ReadonlyMap<string, readonly RowView[]>,
  active: ReadonlySet<string>,
  trying: string | null,
): OutputStatus {
  if (active.has(output) || trying === output) return 'lit'
  return gestures.has(output) ? 'assigned' : 'free'
}

/** How much of an output is being sent, from 0 to 1: buttons, all or nothing; a trigger and an axis, how far they are pressed. */
export function outputLevel(output: string, pad: Pad | null, trying: string | null): number {
  if (trying === output) return 1
  if (!pad || !activeOutput(output, pad)) return 0
  if (output === 'left_trigger') return pad.lt / 255
  if (output === 'right_trigger') return pad.rt / 255
  const axis = AXES[output]
  if (axis) return Math.min(1, (pad[axis[0]] * axis[1]) / 32767)
  return 1
}

/** A map control (a label with its lines) is on if any of its outputs is. */
export function litControl(outputs: readonly string[], levelOf: (output: string) => number): boolean {
  return outputs.some((s) => levelOf(s) > 0)
}
