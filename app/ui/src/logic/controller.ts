// The Xbox controller drawing in the editor: which output is being sent (the `pad` of the telemetry),
// which gesture activates each button and the list of gestures to pick one from a button.

import type { RowView } from '@/api/generated/RowView'
import type { RowReason } from '@/api/generated/RowReason'
import type { Pad } from '@/api/generated/Pad'
import { texts } from '@/i18n/state'
import { OUTPUTS } from './capabilities'
import { byGesture } from './gesture-rows'
import { briefLabel, inputOf, inputLabel, type InputGroup, inputGroup, GROUPS, orderInGroup } from './labels'
import type { ControllerKind } from './game-controller'

/** Bits of XInput's `wButtons` (like `firmware/core/mapping.c` and the simulator). */
const BITS: Record<string, number> = {
  A: 0x1000,
  B: 0x2000,
  X: 0x4000,
  Y: 0x8000,
  left_bumper: 0x0100,
  right_bumper: 0x0200,
  back: 0x0020,
  start: 0x0010,
  left_stick: 0x0040,
  right_stick: 0x0080,
  dpad_N: 0x0001,
  dpad_S: 0x0002,
  dpad_W: 0x0004,
  dpad_E: 0x0008,
  guide: 0x0400,
}

/** Triggers go from 0 to 255 and axes from -32767 to 32767: they count from 5 %. */
const TRIGGER_THRESHOLD = 13
const AXIS_THRESHOLD = 1638

export const AXES: Record<string, [keyof Pad, 1 | -1]> = {
  left_joy_right: ['lx', 1],
  left_joy_left: ['lx', -1],
  left_joy_up: ['ly', 1],
  left_joy_down: ['ly', -1],
  right_joy_right: ['rx', 1],
  right_joy_left: ['rx', -1],
  right_joy_up: ['ry', 1],
  right_joy_down: ['ry', -1],
}

/** The output is being sent right now. */
export function activeOutput(output: string, pad: Pad | null): boolean {
  if (!pad) return false
  const bit = BITS[output]
  if (bit !== undefined) return (pad.buttons & bit) !== 0
  if (output === 'left_trigger') return pad.lt >= TRIGGER_THRESHOLD
  if (output === 'right_trigger') return pad.rt >= TRIGGER_THRESHOLD
  const axis = AXES[output]
  if (axis) return pad[axis[0]] * axis[1] >= AXIS_THRESHOLD
  return false
}

export function activeOutputs(pad: Pad | null): Set<string> {
  return new Set(OUTPUTS.filter((s) => activeOutput(s, pad)))
}

/**
 * The pad with some outputs fully on, summed the way the simulator does (app/crates/simulator): the
 * buttons are joined, the triggers go to 255 and the directions of one axis are added (left and
 * right at once cancel out). The demo uses it to light up the drawing.
 */
export function padFromOutputs(outputs: Iterable<string>): Pad {
  const axes = { lx: 0, ly: 0, rx: 0, ry: 0 }
  let buttons = 0
  let lt = 0
  let rt = 0
  for (const s of outputs) {
    buttons |= BITS[s] ?? 0
    if (s === 'left_trigger') lt = 255
    if (s === 'right_trigger') rt = 255
    const axis = AXES[s]
    if (axis) axes[axis[0] as keyof typeof axes] += axis[1]
  }
  const a16 = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 32767)
  return { buttons, lt, rt, lx: a16(axes.lx), ly: a16(axes.ly), rx: a16(axes.rx), ry: a16(axes.ry) }
}

/** The gesture in short («Soplo fuerte · central»); what has no short name, the long one. */
export function shortGesture(input: string): string {
  const t = texts()
  return t.shortInputs[input] ?? inputLabel(input).text
}

/** Order of the gestures in the lists: by tube (left, centre…) and within it, sip before puff. */
function gestureOrder(input: string): number {
  return GROUPS.indexOf(inputGroup(input)) * 10 + orderInGroup(input)
}

/** The controller can do this gesture now: its sensor is mounted and it is one it executes. */
const operational = (f: RowView) => f.available && f.supported

/**
 * The editable rows of each output, for the drawing: first those the controller can do now
 * (sensor mounted and a row it executes) and then the others, each group in tube order.
 */
export function outputGestures(rows: readonly RowView[]): Map<string, RowView[]> {
  const m = new Map<string, RowView[]>()
  for (const f of rows) {
    if (!f.editable || f.output === null) continue
    m.set(f.output, [...(m.get(f.output) ?? []), f])
  }
  for (const list of m.values()) {
    list.sort((a, b) => Number(!operational(a)) - Number(!operational(b)) || gestureOrder(inputOf(a)) - gestureOrder(inputOf(b)))
  }
  return m
}

/** What goes next to the button: the first gesture and «+N» if there are more. `null` if nothing activates it. */
export function outputText(gestures: readonly RowView[]): string | null {
  if (gestures.length === 0) return null
  const first = shortGesture(inputOf(gestures[0]))
  return gestures.length > 1 ? `${first} +${gestures.length - 1}` : first
}

export interface GestureOption {
  input: string
  group: InputGroup
  /** What that gesture does now, in file order (empty: nothing); each output with its action name. */
  outputs: readonly { output: string; action: string | null }[]
  available: boolean
  reason: RowReason | null
  /** Already activates the button being chosen. */
  alreadyThere: boolean
}

/** The gestures that can be chosen to activate `output`: every editable gesture once, by tube. */
export function gestureOptions(rows: readonly RowView[], output: string): GestureOption[] {
  return byGesture(rows)
    .map(({ input, rows: mine }) => {
      const outputs = mine.flatMap((f) => (f.output === null ? [] : [{ output: f.output, action: f.action }]))
      return {
        input,
        group: inputGroup(input),
        outputs,
        available: mine[0].available,
        reason: mine[0].reason,
        alreadyThere: outputs.some((o) => o.output === output),
      }
    })
    .sort((a, b) => gestureOrder(a.input) - gestureOrder(b.input))
}

/** What a gesture does, short, as the lists show it: each output with its action name, in order («A (saltar) · LB»). */
export function outputsText(outputs: readonly { output: string; action: string | null }[], kind: ControllerKind = 'xbox'): string {
  return outputs.map((o) => (o.action ? `${briefLabel(o.output, kind)} (${o.action})` : briefLabel(o.output, kind))).join(' · ')
}
