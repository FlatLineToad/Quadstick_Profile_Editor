// The behavior guide's data: the unit of each parameter and the shapes of the drawings, taken from the timelines that the
// firmware engine writes (`data/behavior-timelines.json`, from `firmware/tools/behaviors/gen_timelines.c`). Nobody draws them
// by hand. Shared by the dialog (`components/BehaviorGuide.tsx`, `BehaviorTimeline.tsx`) and the README generator
// (`tools/behaviors-doc.mjs`), which bundles this file for Node: relative imports only, no `@/`.

import data from '../data/behavior-timelines.json'
import { defOf } from './behaviors'

/** The unit of a parameter: what follows its number when it is written («100 ms», «50 %»). */
export type Unit = 'milliseconds' | 'percent' | ''

/**
 * The unit of each parameter of each function, in the order of `FUNCTIONS[…].params`. The second one of «Delay before
 * turning on» has none: it chooses what happens after the delay (0, 1 or the length of a press), and «0 ms» would read as a time.
 */
const UNITS: Record<string, Unit[]> = {
  pulse: ['milliseconds', ''],
  repeat: ['', 'milliseconds'],
  force_off: ['milliseconds'],
  delay_on: ['milliseconds', ''],
  tap: ['milliseconds', 'milliseconds'],
  delay_off: ['milliseconds'],
  delayed_latch: ['milliseconds'],
  greater_than: ['percent', 'percent'],
  less_than: ['percent'],
  duty: ['milliseconds'],
}

/** The units of a function's parameters (none for one without parameters or unknown). */
export const unitsOf = (fn: string): Unit[] => UNITS[fn] ?? []

/** One case of a drawing: the gesture and the output, one value per step of `STEP_MS`. */
export interface Scenario {
  /** `short`, `long`, `double` (0 or 1 per step) or `ramp` (the gesture from 0 to 100 and back). */
  name: string
  gesture: number[]
  output: number[]
}

/** What the engine did with one function. */
export interface Timeline {
  /** The parameters it ran with: the controller's values (`FUNCTIONS[…].defaults`), `null` where it takes none. */
  params: (number | null)[]
  scenarios: Scenario[]
}

/** The time between two values of a scenario. */
export const STEP_MS: number = data.step_ms
/** The length of every scenario. */
export const LENGTH_MS: number = data.length_ms

const BEHAVIORS = data.behaviors as Record<string, Timeline>

/** The drawing of a function, or `undefined` if the engine wrote none for it. */
export const timelineOf = (fn: string): Timeline | undefined => (defOf(fn) ? BEHAVIORS[fn] : undefined)

/** The whole seconds of the time axis: 0, 1, 2, 3. */
export const SECONDS: number[] = Array.from({ length: Math.floor(LENGTH_MS / 1000) + 1 }, (_, i) => i)

/**
 * The stretches where a 0/1 row is on, as `[first step, step after the last]`. A drawing is a rectangle per stretch: the
 * x axis counts steps, so one step is one unit of width.
 */
export function stretches(row: readonly number[]): [number, number][] {
  const out: [number, number][] = []
  let start = -1
  row.forEach((v, i) => {
    if (v > 0 && start < 0) start = i
    if (v <= 0 && start >= 0) {
      out.push([start, i])
      start = -1
    }
  })
  if (start >= 0) out.push([start, row.length])
  return out
}

/** Whether a row is a ramp (values from 0 to 100) and not a 0/1 row. */
export const isRamp = (row: readonly number[]): boolean => row.some((v) => v > 1)

/**
 * The outline of a ramp row as the points of a closed polygon, for a box `row.length` wide and `height` high: the value
 * 100 touches the top, 0 lies on the bottom.
 */
export function rampPoints(row: readonly number[], height: number): string {
  const points = row.map((v, i) => `${i + 0.5},${round(height - (v / 100) * height)}`)
  return [`0,${height}`, ...points, `${row.length},${height}`].join(' ')
}

const round = (n: number) => Math.round(n * 100) / 100
