// The output functions the controller runs and the parameters of each: the same table as `FUNCS` in
// `firmware/core/qs_run.c` and `DEFS` in `crates/protocol/src/functions.rs` (a test compares it with
// `protocol/capabilities_v1.json`). The first parameter goes from 1 to `max1`; the second, from `min2` to `max2`.

export interface FunctionDef {
  name: string
  /** How many parameters it takes (0, 1 or 2). */
  params: number
  /** What each parameter is worth if it is not written. */
  defaults: [number, number]
  max1: number
  min2: number
  max2: number
}

const f = (name: string, params: number, byDefault: [number, number], max1: number, min2 = 0, max2 = 0): FunctionDef => ({
  name,
  params,
  defaults: byDefault,
  max1,
  min2,
  max2,
})

/** In the order they are offered. */
export const FUNCTIONS: readonly FunctionDef[] = [
  f('normal', 0, [0, 0], 0),
  f('toggle', 0, [0, 0], 0),
  f('pulse', 2, [100, 1], 16383, 1, 16383),
  f('repeat', 2, [10, 0], 1000, 0, 16383),
  f('force_off', 1, [0, 0], 16383),
  f('delay_on', 2, [1000, 0], 16383, 1, 16383),
  f('tap', 2, [500, 100], 16383, 1, 16383),
  f('delay_off', 1, [1000, 0], 16383),
  f('delayed_latch', 1, [1000, 0], 16383),
  f('greater_than', 2, [50, 0], 100, 0, 100),
  f('less_than', 1, [50, 0], 100),
  f('duty', 1, [1000, 0], 16383),
]

export function defOf(name: string): FunctionDef | undefined {
  return FUNCTIONS.find((d) => d.name === name)
}

/** The limits of parameter `i` (0 or 1) of the function. */
export function limits(def: FunctionDef, i: 0 | 1): [number, number] {
  return i === 0 ? [1, def.max1] : [def.min2, def.max2]
}

/** An integer written with digits only and within the range, as the firmware reads it. */
function integer(s: string, lo: number, hi: number): number | null {
  if (!/^[0-9]+$/.test(s)) return null
  const n = Number(s)
  return n >= lo && n <= hi ? n : null
}

/** The `Function` cell as the controller reads it: a known name with its integer parameters within range. */
export function validCell(cell: string): boolean {
  const p = cell.split(/[ \t]+/).filter((x) => x !== '')
  if (p.length === 0) return true
  const def = defOf(p[0])
  if (!def) return false
  const ps = p.slice(1)
  if (ps.length > def.params) return false
  return ps.every((w, i) => {
    const [lo, hi] = limits(def, i === 0 ? 0 : 1)
    return integer(w, lo, hi) !== null
  })
}

/**
 * The cell that results from choosing `name` with what is typed in each box (`''` = the controller's default). If there is a
 * second parameter without the first, the first is filled with its default; if there is none, the cell is just the name.
 */
export function composeCell(name: string, written: readonly string[]): string {
  const def = defOf(name)
  if (!def) return name
  const v = written.slice(0, def.params).map((x) => x.trim())
  while (v.length > 0 && v[v.length - 1] === '') v.pop()
  if (v.length === 0) return name
  const full = v.map((x, i) => (x === '' ? String(def.defaults[i]) : x))
  return [name, ...full].join(' ')
}

/** The cell as boxes: `pulse 100 3` → `['100', '3']`. With no parameters written, empty. */
export function cells(params: string): string[] {
  return params.split(/[ \t]+/).filter((x) => x !== '')
}
