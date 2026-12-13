// The mouthpiece view of the editor: the parts of the controller, the gestures of each, which one is being done and
// where each part is in the photo. No React and no drawing.

import type { Fitted } from '@/api/generated/Fitted'
import type { RowView } from '@/api/generated/RowView'
import type { Telemetry } from '@/api/generated/Telemetry'
import type { Texts } from '@/i18n/state'
import { combinationOf, COMBINATION_TUBES } from './capabilities'
import { COMBINATIONS, inputGroup, inputOf, TUBES } from './labels'
import { inputGesture } from './map'

/**
 * In the order they are read: the four tubes, as their holes go from left to right, and then the rest. `combinations` is
 * the tube combinations (several tubes at once), all in one card: they have no place of their own in the photo.
 */
export const PARTS = ['left', 'center', 'right', 'side', 'joystick', 'lip', 'inJack', 'combinations'] as const
export type Part = (typeof PARTS)[number]

/** The name of a part, on its card and on its panel. */
export function partName(t: Texts, part: Part): string {
  return part === 'combinations' ? t.deviceView.combinations : t.editor.groups[part]
}

/** The part a gesture belongs to (`mp_left_center_sip` → `combinations`), or `null` if it is in none (keyboard, mouse…). */
export function partOf(input: string): Part | null {
  const group = inputGroup(input)
  if ((COMBINATIONS as readonly string[]).includes(group)) return 'combinations'
  return (PARTS as readonly string[]).includes(group) ? (group as Part) : null
}

/** How far the joystick or the lip has to go to count, as the live sticks and the test bench do. */
const JOYSTICK_THRESHOLD = 0.5
const LIP_THRESHOLD = 0.5

const JOYSTICK = ['up', 'down', 'left', 'right']

const PRESSURE_GESTURE = /_(sip|puff)(_soft)?$/

/**
 * The order of a part's rows. In a tube, as it is read from top to bottom: soft puff, puff, sip, soft sip; the combinations,
 * one after another in the order of `COMBINATIONS`, each with its four gestures in that order.
 */
function rank(input: string): number {
  const m = PRESSURE_GESTURE.exec(input)
  if (m) {
    const within = m[1] === 'puff' ? (m[2] ? 0 : 1) : m[2] ? 3 : 2
    const combination = combinationOf(input)
    return (combination ? COMBINATIONS.indexOf(combination.group) * 4 : 0) + within
  }
  if (input === 'lip_soft') return 0
  if (input === 'lip') return 1
  const direction = JOYSTICK.indexOf(input)
  return direction >= 0 ? direction : input === 'digital_in_2' ? 1 : 0
}

export function partRows(rows: readonly RowView[], part: Part): RowView[] {
  return rows.filter((r) => r.editable && partOf(inputOf(r)) === part).sort((a, b) => rank(inputOf(a)) - rank(inputOf(b)))
}

/** Whether the controller has the part mounted. With no controller (`null`) there is nothing to say it does not. */
export function partFitted(part: Part, fitted: Fitted | null): boolean {
  if (!fitted) return true
  if (part === 'lip') return fitted.lip
  if (part === 'joystick') return fitted.joy
  if (part === 'inJack') return fitted.in === true
  // The combinations card is fitted if one combination at least has all its tubes; each row says its own.
  if (part === 'combinations') return COMBINATION_TUBES.some((c) => c.sensors.every((s) => fitted.ps[s - 1]))
  return fitted.ps[TUBES.indexOf(part)]
}

/** The gesture is being done in this sample. The soft lip has no reading of its own: it never lights. */
export function inputLit(input: string, sample: Telemetry | null): boolean {
  if (!sample) return false
  // A tube combination: all its tubes the same way, and its level is the lowest of theirs (the firmware's `val_raw`).
  const combination = combinationOf(input)
  if (combination) {
    const m = PRESSURE_GESTURE.exec(input)
    if (!m) return false
    const sign = m[1] === 'puff' ? 1 : -1
    return Math.min(...combination.sensors.map((s) => sign * sample.lvl[s - 1])) === (m[2] ? 1 : 2)
  }
  const g = inputGesture(input)
  if (g.sensor !== null) return sample.lvl[g.sensor - 1] === (g.direction === 'puff' ? 1 : -1) * (g.level === 'hard' ? 2 : 1)
  const [x, y] = sample.joy
  if (input === 'up') return y >= JOYSTICK_THRESHOLD
  if (input === 'down') return -y >= JOYSTICK_THRESHOLD
  if (input === 'right') return x >= JOYSTICK_THRESHOLD
  if (input === 'left') return -x >= JOYSTICK_THRESHOLD
  if (input === 'lip') return sample.lip >= LIP_THRESHOLD
  const din = sample.jacks?.din ?? 0
  if (input === 'digital_in_1') return (din & 1) !== 0
  if (input === 'digital_in_2') return (din & 2) !== 0
  return false
}

/**
 * Where each part is in `assets/mouthpiece-device.webp`, in % of its width and height: change the photo and these go with
 * it. The IN jack is on the back of the case and does not show.
 */
export const ANCHORS: Partial<Record<Part, { x: number; y: number }>> = {
  left: { x: 37.3, y: 55 },
  center: { x: 48.2, y: 55.5 },
  right: { x: 59.1, y: 54.6 },
  side: { x: 75.5, y: 54.5 },
  joystick: { x: 35.7, y: 48.6 },
  lip: { x: 48.4, y: 65.9 },
}
