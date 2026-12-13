// The mock-up's advanced settings: the same parameter table, the same precedence (own > general from
// the preferences > factory), the same threshold order and the same messages as the core
// (app/crates/profiles/src/advanced.rs), brought to TypeScript just enough for the «Advanced» screen to be seen
// and tested without the controller. The table's numbers are the firmware's.
//
// These are the PROFILE's settings (design change of 2026-10-26): `name,value` rows of the `Preferences` sheet of its CSV.
// The mock-up stores the own values inside each profile (`DemoProfile.own`) and does not write the CSV.
//
// Differences from the core (the mock-up is not the core):
// - reading rows (`fromRows`) receives rows already split into `[name, value]` for a toy import:
//   no Windows-1252, no Excel `;`, no UTF-16;
// - rows that are not ours (QuadStick's) do not exist in the mock-up, so there is nothing to keep;
// - the bad rows of an imported profile (`bad`, what the core gives as `AdvancedView.problems`) live in the
//   working copy and are not saved with the profile; nor is there a `Preferences` sheet to create, remove or keep.
//   The profile's own sensitivity (the QuadStick's 12 preferences) is held by `demo.ts` (`DemoProfile.sensitivity`).

import type { ResetScope } from './generated/ResetScope'
import type { ParamCode } from './generated/ParamCode'
import coreTable from './generated/params.json'
import type { Direction } from './generated/Direction'
import type { Group } from './generated/Group'
import type { GroupView } from './generated/GroupView'
import type { Origin } from './generated/Origin'
import type { ParamDef } from './generated/ParamDef'
import type { ParamView } from './generated/ParamView'
import type { AdvancedProblem } from './generated/AdvancedProblem'
import type { ParamKind } from './generated/ParamKind'
import type { AdvancedThresholds } from './generated/AdvancedThresholds'
import type { AdvancedReason } from './generated/AdvancedReason'
import type { ErrorCause } from './generated/ErrorCause'
import type { OrderReason } from './generated/OrderReason'
import type { Threshold as CoreThreshold } from './generated/Threshold'

/** A row of a profile's advanced settings that deserves a note (the row is the one in the profile text, from 1). */
export interface AdvancedRow {
  row: number
  key: string
  /** What happens, as data (like the core: phase 5 R4). */
  reasons: AdvancedReason[]
}

/** Why `v` is not a valid value for `d`, as the core's `motivo_de_valor`; `null` if it is. */
function valueReason(d: ParamDef, v: number): AdvancedReason | null {
  if (!Number.isFinite(v)) return { code: 'not_finite' }
  if (v < d.min - EPS || v > d.max + EPS) return { code: 'out_of_range', value: textOf(v), min: textOf(d.min), max: textOf(d.max) }
  if (d.kind === 'integer' && !Number.isInteger(v)) return { code: 'not_integer' }
  if (d.kind === 'boolean' && v !== 0 && v !== 1) return { code: 'not_zero_or_one' }
  return null
}

/** What reading a profile's advanced rows says (on import it comes out as `problems`). */
export interface AdvancedReport {
  loaded: number
  errors: AdvancedRow[]
  warnings: AdvancedRow[]
}

const SENSORS = 4
/** Each sensor's tube, in board order (like `TUBES` in `profiles/src/advanced.rs`): PS1 the left, PS2 the centre, PS3 the right, PS4 the side one. */
const TUBES = ['left', 'center', 'right', 'side']
/** "left tube": sensor `n` as it is said in a text (a number that is not on the board comes out as «sensor 7»). */
const tubeName = (n: number): string => (TUBES[n - 1] === undefined ? `sensor ${n}` : `${TUBES[n - 1]} tube`)
/** A direction as it is said in a text. */
const DIRECTION_IN_TEXT: Record<Direction, string> = { puff: 'puff', sip: 'sip' }
/** The minimum number of points there must be between two consecutive thresholds. */
const GAP = 1
/** The effective soft threshold does not go below this: the release is half of it and needs a point of margin. */
const MIN_SOFT = 2
const EPS = 1e-9

/** The thresholds of the PS1 triggers preset, equal for puff and sip. */
const PS1_TRIGGER: AdvancedThresholds = { release: 3, soft: 6, hard: 12, max: 60 }

type Threshold = 'release' | 'soft' | 'hard' | 'max'
const THRESHOLDS: readonly Threshold[] = ['release', 'soft', 'hard', 'max']
/** The core's name of each threshold (`Threshold` in `OrderReason`). */
const CORE_THRESHOLD: Record<Threshold, CoreThreshold> = {
  release: 'release',
  soft: 'soft',
  hard: 'hard',
  max: 'maximum',
}
const THRESHOLD_CODE: Record<Threshold, ParamCode> = {
  release: 'release_threshold',
  soft: 'soft_threshold',
  hard: 'hard_threshold',
  max: 'maximum',
}
/**
 * The English name of each parameter, like `ParamCode::label` of the core: ⚠️ only for the log texts that the core (and so
 * the mock-up) writes itself. The screen takes the name from its catalog by `code`.
 */
const LABEL: Record<ParamCode, string> = {
  max_pressure: 'Maximum pressure',
  gesture_margin: 'Gesture margin',
  release_threshold: 'Release threshold',
  soft_threshold: 'Soft threshold',
  hard_threshold: 'Hard threshold',
  maximum: 'Maximum',
  soft_delay: 'Soft delay',
  useful_travel: 'Useful travel',
  dead_zone: 'Dead zone',
  curve: 'Curve',
  invert_x: 'Invert the X axis',
  invert_y: 'Invert the Y axis',
  startup_samples: 'Startup samples',
  max_zero_distance: 'Maximum distance from the saved zero',
  flat_band: 'Flat reading band',
  flat_time: 'Flat reading time',
  max_rezero_step: 'Maximum re-zero step',
}
/**
 * The `Description` column of the file, in English (D-2): the mock-up takes it from the core's table (`params.json`) rather
 * than copying it, so the two cannot drift apart. The rest of each row is the mock-up's own, and `demo-advanced.test.ts`
 * compares it with that file.
 */
const DESCRIPTION: Partial<Record<ParamCode, string>> = Object.fromEntries(
  (coreTable as { code: ParamCode; description: string }[]).map((d) => [d.code, d.description]),
)
/** The units as the messages (the log's, in English, like the core's) write them. */
const UNIT_IN_MESSAGE: Record<string, string | undefined> = { counts: 'counts', samples: 'samples' }
const WITH_ARTICLE: Record<Threshold, string> = {
  release: 'the release threshold',
  soft: 'the soft threshold',
  hard: 'the hard threshold',
  max: 'the maximum',
}
const WITH_OF: Record<Threshold, string> = {
  release: 'the release threshold',
  soft: 'the soft threshold',
  hard: 'the hard threshold',
  max: 'the maximum',
}
/** The factory thresholds of all sensors and both directions (release, soft, hard and max). */
const FACTORY: Record<Threshold, number> = { release: 4, soft: 8, hard: 40, max: 70 }
const DIRECTIONS: readonly Direction[] = ['puff', 'sip']
const IN_KEY: Record<Direction, string> = { puff: 'puff', sip: 'sip' }

function def(
  key: string,
  group: Group,
  direction: Direction | null,
  code: ParamCode,
  unit: string,
  [min, max, step, defaultValue]: [number, number, number, number],
  kind: ParamKind,
): ParamDef {
  return { key, group, direction, code, description: DESCRIPTION[code] ?? '', unit, min, max, step, default_value: defaultValue, kind }
}

function build(): ParamDef[] {
  const v: ParamDef[] = []
  for (let n = 1; n <= SENSORS; n++) {
    const g: Group = { kind: 'sensor', n }
    v.push(def(`ps${n}.fs`, g, null, 'max_pressure', 'kPa', [0.1, 2, 0.1, 2], 'decimal'))
    v.push(def(`ps${n}.hyst`, g, null, 'gesture_margin', '%', [0, 10, 0.5, 2], 'decimal'))
    for (const d of DIRECTIONS) {
      for (const u of THRESHOLDS) {
        v.push(
          def(
            `ps${n}.${IN_KEY[d]}.${u}`,
            g,
            d,
            THRESHOLD_CODE[u],
            '%',
            [0, 100, 1, FACTORY[u]],
            'decimal',
          ),
        )
      }
      v.push(
        def(`ps${n}.${IN_KEY[d]}.delay`, g, d, 'soft_delay', 'ms', [0, 10000, 50, 1300], 'integer'),
      )
    }
  }
  const j: Group = { kind: 'joystick' }
  v.push(def('joy.half', j, null, 'useful_travel', '', [0.05, 0.5, 0.01, 0.25], 'decimal'))
  v.push(def('joy.dz', j, null, 'dead_zone', '', [0, 0.9, 0.01, 0.32], 'decimal'))
  v.push(def('joy.expo', j, null, 'curve', '', [0.3, 4, 0.1, 1], 'decimal'))
  v.push(def('joy.invx', j, null, 'invert_x', '', [0, 1, 1, 0], 'boolean'))
  v.push(def('joy.invy', j, null, 'invert_y', '', [0, 1, 1, 0], 'boolean'))
  const a: Group = { kind: 'auto_zero' }
  v.push(def('az.n', a, null, 'startup_samples', 'samples', [1, 65535, 1, 500], 'integer'))
  v.push(def('az.maxdev', a, null, 'max_zero_distance', 'counts', [1, 4095, 1, 120], 'integer'))
  v.push(def('az.band', a, null, 'flat_band', 'counts', [1, 4095, 1, 6], 'integer'))
  v.push(def('az.ms', a, null, 'flat_time', 'ms', [100, 65535, 50, 3000], 'integer'))
  v.push(def('az.step', a, null, 'max_rezero_step', 'counts', [0, 4095, 1, 30], 'integer'))
  return v
}

/** The 58 advanced parameters, in file order. */
export const PARAMS: readonly ParamDef[] = build()

const GROUPS: Group[] = [
  { kind: 'sensor', n: 1 },
  { kind: 'sensor', n: 2 },
  { kind: 'sensor', n: 3 },
  { kind: 'sensor', n: 4 },
  { kind: 'joystick' },
  { kind: 'auto_zero' },
]

const sameGroup = (a: Group, b: Group) => a.kind === b.kind && (a.kind !== 'sensor' || (b.kind === 'sensor' && a.n === b.n))

function find(key: string): ParamDef | undefined {
  const k = key.trim().toLowerCase()
  return PARAMS.find((d) => d.key === k)
}

function thresholdParts(key: string): { n: number; dir: Direction; threshold: Threshold } | null {
  const m = /^ps(\d)\.(puff|sip)\.(release|soft|hard|max)$/.exec(key)
  if (!m) return null
  return { n: Number(m[1]), dir: m[2] === 'puff' ? 'puff' : 'sip', threshold: m[3] as Threshold }
}

const keyOf = (n: number, d: Direction, u: Threshold) => `ps${n}.${IN_KEY[d]}.${u}`

function fullName(d: ParamDef): string {
  const label = LABEL[d.code]
  if (d.group.kind !== 'sensor') return label
  return d.direction
    ? `${label} for ${DIRECTION_IN_TEXT[d.direction]} on the ${tubeName(d.group.n)}`
    : `${label} on the ${tubeName(d.group.n)}`
}

function textOf(v: number): string {
  return String(v)
}

function withUnit(d: ParamDef, v: number): string {
  const t = textOf(v)
  const unit = UNIT_IN_MESSAGE[d.unit] ?? d.unit
  if (unit === '') return t
  return unit === '%' ? `${t} %` : `${t} ${unit}`
}

const round = (x: number, decimals: number) => {
  const k = 10 ** decimals
  return Math.round(x * k) / k
}

/** A profile error as the core sends it: its raw text (the log's, in English) and its cause, which the screen writes. */
function error(text: string, cause: ErrorCause): never {
  throw { kind: 'profile', text, cause }
}

/** The cause of an advanced setting whose value is not valid, and why. */
const valueCause = (key: string, reason: AdvancedReason): ErrorCause => ({ kind: 'setting', reason: { code: 'value', key, reason } })

/** A threshold out of order: the data the screen writes, and its sentence (the one the core writes in its log, in English). */
export interface CommandFailure {
  reason: OrderReason
  text: string
}

function orderFailure(f: CommandFailure): never {
  error(f.text, { kind: 'order', reason: f.reason })
}

// --------------------------------------------------------------------- the general values

/** The general values given by the open profile's preferences (`prefs.csv`), those that apply here. */
export interface GeneralPrefs {
  puff: Partial<Record<'soft' | 'hard' | 'max', number>>
  sip: Partial<Record<'soft' | 'hard' | 'max', number>>
  delay?: number
  maxDeflection?: number
  minDeflection?: number
}

export const NO_GENERAL_PREFS: GeneralPrefs = { puff: {}, sip: {} }

/**
 * The general values of a set of mock-up preferences (the values of `PREFS`, in their order): the direction's own one if
 * it is not 0 and, if it is 0, the common one. Like the core, the release is half the soft and the joystick comes from the deflection.
 */
export function generalPrefsOf(prefs: Record<string, number>): GeneralPrefs {
  const v = (n: string) => prefs[n]
  const direction = (own: [string, string, string]) => ({
    soft: v(own[0]) || v('sip_puff_threshold_soft'),
    hard: v(own[1]) || v('sip_puff_threshold'),
    max: v(own[2]) || v('sip_puff_maximum'),
  })
  return {
    puff: direction(['puff_threshold_soft', 'puff_threshold', 'puff_maximum']),
    sip: direction(['sip_threshold_soft', 'sip_threshold', 'sip_maximum']),
    delay: v('sip_puff_delay_soft'),
    maxDeflection: v('joystick_deflection_maximum'),
    minDeflection: v('joystick_deflection_minimum'),
  }
}

function generalOf(g: GeneralPrefs, d: ParamDef): number | undefined {
  if (d.key === 'joy.half') return g.maxDeflection === undefined ? undefined : round(g.maxDeflection / 100, 6)
  if (d.key === 'joy.dz') {
    if (g.maxDeflection === undefined && g.minDeflection === undefined) return undefined
    return round(Math.min((g.minDeflection ?? 8) / (g.maxDeflection ?? 25), 0.9), 6)
  }
  if (!d.direction) return undefined
  if (d.key.endsWith('.delay')) return g.delay
  const p = thresholdParts(d.key)
  if (!p) return undefined
  const s = d.direction === 'puff' ? g.puff : g.sip
  if (p.threshold === 'release') return s.soft === undefined ? undefined : s.soft / 2
  return s[p.threshold]
}

// ------------------------------------------------------------------------- the editing

/** What reading an advanced-settings file says, together with what was read. */
export interface Reading {
  editing: DemoAdvancedEditing
  report: AdvancedReport
}

export class DemoAdvancedEditing {
  own = new Map<string, number>()
  /** The last thing saved (or read from the controller). */
  base = new Map<string, number>()
  /**
   * The profile rows that are not valid (key → reason): they are not an own value, but they stay in the profile and go to the
   * controller. Changing or resetting that setting removes them (`AdvancedView.problems` of the core).
   */
  bad = new Map<string, AdvancedReason[]>()

  clone(): DemoAdvancedEditing {
    const e = new DemoAdvancedEditing()
    e.own = new Map(this.own)
    e.base = new Map(this.base)
    e.bad = new Map(this.bad)
    return e
  }

  /** Each bad row with its key and its reason separately. */
  problems(): AdvancedProblem[] {
    return [...this.bad].map(([key, reasons]) => ({ key, reasons }))
  }

  isDirty(): boolean {
    if (this.own.size !== this.base.size) return true
    for (const [k, v] of this.own) if (this.base.get(k) !== v) return true
    return false
  }

  clear(): void {
    this.base = new Map(this.own)
  }

  discard(): void {
    this.own = new Map(this.base)
  }

  ownValue(key: string): number | undefined {
    return this.own.get(key)
  }

  private resolve(d: ParamDef, g: GeneralPrefs): { value: number; origin: Origin } {
    const own = this.own.get(d.key)
    if (own !== undefined) return { value: own, origin: 'own' }
    const general = generalOf(g, d)
    if (general !== undefined) return { value: general, origin: 'general' }
    return { value: d.default_value, origin: 'factory' }
  }

  effectiveValue(key: string, g: GeneralPrefs): number {
    const d = find(key)
    return d ? this.resolve(d, g).value : 0
  }

  private kpa(d: ParamDef, g: GeneralPrefs): number | null {
    const p = thresholdParts(d.key)
    if (!p) return null
    return round((this.resolve(d, g).value * this.effectiveValue(`ps${p.n}.fs`, g)) / 100, 6)
  }

  /** What today's v1 controller uses: it reads no row of these settings (`controller_applies` of the core), so the own value does not count. */
  private onController(d: ParamDef, g: GeneralPrefs): { value: number; origin: Origin } {
    const general = generalOf(g, d)
    return general !== undefined ? { value: general, origin: 'general' } : { value: d.default_value, origin: 'factory' }
  }

  view(g: GeneralPrefs): GroupView[] {
    return GROUPS.map((group) => ({
      group,
      params: PARAMS.filter((d) => sameGroup(d.group, group)).map((d): ParamView => {
        const { value, origin } = this.resolve(d, g)
        const controller = this.onController(d, g)
        return {
          key: d.key,
          code: d.code,
          direction: d.direction,
          unit: d.unit,
          kind: d.kind,
          min: d.min,
          max: d.max,
          step: d.step,
          default_value: d.default_value,
          own: this.own.get(d.key) ?? null,
          saved: this.base.get(d.key) ?? null,
          effective: value,
          origin,
          controller_applies: false,
          on_controller: controller.value,
          origin_on_controller: controller.origin,
          kpa: this.kpa(d, g),
        }
      }),
    }))
  }

  // ------------------------------------------------------------------------ check

  private checkValue(d: ParamDef, v: number): void {
    if (!Number.isFinite(v)) error(`"${fullName(d)}" must be a number`, valueCause(d.key, { code: 'not_finite' }))
    if (v < d.min - EPS || v > d.max + EPS) {
      error(`${withUnit(d, v)} is not valid for "${fullName(d)}": it must be between ${withUnit(d, d.min)} and ${withUnit(d, d.max)}`, {
        kind: 'setting_out_of_range',
        key: d.key,
        value: textOf(v),
        min: textOf(d.min),
        max: textOf(d.max),
      })
    }
    if (d.kind === 'integer' && !Number.isInteger(v)) error(`"${fullName(d)}" must be a whole number`, valueCause(d.key, { code: 'not_integer' }))
    if (d.kind === 'boolean' && v !== 0 && v !== 1) error(`"${fullName(d)}" must be 0 or 1`, valueCause(d.key, { code: 'not_zero_or_one' }))
  }

  private chain(n: number, dir: Direction, g: GeneralPrefs): [number, number, number, number] {
    return THRESHOLDS.map((u) => this.effectiveValue(keyOf(n, dir, u), g)) as [number, number, number, number]
  }

  /** The effective soft drops below the minimum: the release is half of it and needs a point of margin. */
  private minimumFailure(n: number, dir: Direction, o: number[]): CommandFailure | null {
    if (o[1] + EPS >= MIN_SOFT) return null
    const soft = find(keyOf(n, dir, 'soft'))!
    const reason: OrderReason = { code: 'advanced_soft_below_minimum', sensor: n, direction: dir, value: textOf(o[1]), minimum: MIN_SOFT }
    const text = `The soft threshold for ${DIRECTION_IN_TEXT[dir]} on the ${tubeName(n)} (${withUnit(soft, o[1])}) must be ${MIN_SOFT} % or more: the release is half the soft one and needs a point of margin below it`
    return { reason, text }
  }

  /** Pair `i` (0: release/soft, 1: soft/hard, 2: hard/max) does not leave a one-point gap. */
  private orderFailure(n: number, dir: Direction, i: number, o: number[]): CommandFailure | null {
    if (o[i] + GAP <= o[i + 1] + EPS) return null
    const lower = THRESHOLDS[i]
    const greater = THRESHOLDS[i + 1]
    const cap = WITH_ARTICLE[lower].charAt(0).toUpperCase() + WITH_ARTICLE[lower].slice(1)
    const a = find(keyOf(n, dir, lower))!
    const b = find(keyOf(n, dir, greater))!
    const reason: OrderReason = {
      code: 'advanced_not_below',
      sensor: n,
      direction: dir,
      lower: CORE_THRESHOLD[lower],
      lower_value: textOf(o[i]),
      upper: CORE_THRESHOLD[greater],
      upper_value: textOf(o[i + 1]),
    }
    const text = `${cap} for ${DIRECTION_IN_TEXT[dir]} on the ${tubeName(n)} (${withUnit(a, o[i])}) must be at least 1 point below ${WITH_OF[greater]} (${withUnit(b, o[i + 1])})`
    return { reason, text }
  }

  /** Each currently misordered threshold, in one sentence. */
  orderProblems(g: GeneralPrefs): CommandFailure[] {
    const v: CommandFailure[] = []
    for (let n = 1; n <= SENSORS; n++) {
      for (const dir of DIRECTIONS) {
        const o = this.chain(n, dir, g)
        const minimum = this.minimumFailure(n, dir, o)
        if (minimum) v.push(minimum)
        for (const i of [0, 1, 2]) {
          const f = this.orderFailure(n, dir, i, o)
          if (f) v.push(f)
        }
      }
    }
    return v
  }

  /**
   * A change to the general values (the preferences) cannot leave the thresholds misordered: it errors if
   * going from `before` to `after` leaves any chain wrong, looking only at the pairs the change moves (like the core).
   */
  checkGeneralChange(before: GeneralPrefs, after: GeneralPrefs): void {
    for (let n = 1; n <= SENSORS; n++) {
      for (const dir of DIRECTIONS) {
        const a = this.chain(n, dir, before)
        const b = this.chain(n, dir, after)
        if (Math.abs(a[1] - b[1]) >= EPS) {
          const minimum = this.minimumFailure(n, dir, b)
          if (minimum) orderFailure(minimum)
        }
        for (const i of [0, 1, 2]) {
          if (Math.abs(a[i] - b[i]) < EPS && Math.abs(a[i + 1] - b[i + 1]) < EPS) continue
          const f = this.orderFailure(n, dir, i, b)
          if (f) orderFailure(f)
        }
      }
    }
  }

  // -------------------------------------------------------------------------- edit

  set(key: string, value: number | null, g: GeneralPrefs): void {
    const d = find(key)
    if (!d) error(`"${key.trim()}" is not a setting that can be changed from here`, { kind: 'unknown_setting', name: key.trim() })
    if (value !== null) this.checkValue(d, value)
    if (this.own.get(d.key) === (value ?? undefined)) {
      // Resetting what has no own value removes the row that was not valid, if there is one.
      if (value === null) this.bad.delete(d.key)
      return
    }
    const after = this.clone()
    if (value === null) after.own.delete(d.key)
    else after.own.set(d.key, value)
    const p = thresholdParts(d.key)
    if (p) {
      const a = this.chain(p.n, p.dir, g)
      const b = after.chain(p.n, p.dir, g)
      // Only what the change moves: a setting that already came wrong is fixed step by step.
      if (Math.abs(a[1] - b[1]) >= EPS) {
        const minimum = this.minimumFailure(p.n, p.dir, b)
        if (minimum) orderFailure(minimum)
      }
      for (const i of [0, 1, 2]) {
        if (Math.abs(a[i] - b[i]) < EPS && Math.abs(a[i + 1] - b[i + 1]) < EPS) continue
        const f = this.orderFailure(p.n, p.dir, i, b)
        if (f) orderFailure(f)
      }
    }
    this.own = after.own
    this.bad.delete(d.key)
  }

  /** Several threshold chains at once, all or nothing. */
  setThresholds(sensor: number, dir: Direction, values: AdvancedThresholds, g: GeneralPrefs): void {
    if (!Number.isInteger(sensor) || sensor < 1 || sensor > SENSORS) {
      error(`sensor ${sensor} does not exist: they go from 1 to ${SENSORS}`, { kind: 'setting', reason: { code: 'sensor_out_of_range', n: sensor, max: SENSORS } })
    }
    const given = THRESHOLDS.filter((u) => values[u] !== undefined)
    if (given.length === 0) {
      error(`no value was given for the thresholds for ${DIRECTION_IN_TEXT[dir]} on the ${tubeName(sensor)}`, {
        kind: 'setting',
        reason: { code: 'no_threshold_value', sensor, direction: dir },
      })
    }
    const after = this.clone()
    for (const u of given) {
      const d = find(keyOf(sensor, dir, u))!
      const v = values[u] as number
      this.checkValue(d, v)
      after.own.set(d.key, v)
    }
    const o = after.chain(sensor, dir, g)
    const minimum = this.minimumFailure(sensor, dir, o)
    if (minimum) orderFailure(minimum)
    for (const i of [0, 1, 2]) {
      const f = this.orderFailure(sensor, dir, i, o)
      if (f) orderFailure(f)
    }
    this.own = after.own
    for (const u of given) this.bad.delete(keyOf(sensor, dir, u))
  }

  /** PS1's proportional triggers (3/6/12/60) for puff and sip, both or neither. */
  ps1TriggerPreset(g: GeneralPrefs): void {
    const trial = this.clone()
    trial.setThresholds(1, 'puff', PS1_TRIGGER, g)
    trial.setThresholds(1, 'sip', PS1_TRIGGER, g)
    this.own = trial.own
    this.bad = trial.bad
  }

  /**
   * Whether the PS1 preset would change an own threshold already set to another value (like `would_overwrite_values` of the core): values
   * equal to the preset's, those not set and those of other sensors do not count.
   */
  ps1TriggerPresetOverwrites(): boolean {
    for (const dir of ['puff', 'sip'] as const) {
      for (const u of THRESHOLDS) {
        const updated = PS1_TRIGGER[u]
        const current = this.own.get(keyOf(1, dir, u))
        if (updated !== undefined && current !== undefined && Math.abs(current - updated) > EPS) return true
      }
    }
    return false
  }

  reset(scope: ResetScope, g: GeneralPrefs): void {
    if ('group' in scope) {
      const group = scope.group
      if (group.kind === 'sensor' && (group.n < 1 || group.n > SENSORS)) {
        error(`sensor ${group.n} does not exist: they go from 1 to ${SENSORS}`, { kind: 'setting', reason: { code: 'sensor_out_of_range', n: group.n, max: SENSORS } })
      }
      for (const d of PARAMS) {
        if (!sameGroup(d.group, group)) continue
        this.own.delete(d.key)
        this.bad.delete(d.key)
      }
    } else if ('key' in scope) {
      this.set(scope.key, null, g)
    } else if (scope.all) {
      this.own.clear()
      this.bad.clear()
    } else {
      error('"all" is only valid with true: to reset everything it has to be asked for that way', { kind: 'setting', reason: { code: 'reset_all_needs_true' } })
    }
  }

  // ----------------------------------------------------------- saving and reading the values

  /** The own values as they are stored in the mock-up's profile. */
  toRecord(): Record<string, number> {
    return Object.fromEntries(this.own)
  }

  /** A clean edit with those own values (what is stored in a profile). */
  static fromOwn(own: Record<string, number> | undefined): DemoAdvancedEditing {
    const e = new DemoAdvancedEditing()
    for (const [k, v] of Object.entries(own ?? {})) e.own.set(k, v)
    e.base = new Map(e.own)
    return e
  }

  /**
   * Reads the `[name, value]` rows of an imported profile's `Preferences` sheet, with the core's rules
   * (`AdvancedEditing::from_profile` and `normalize_rows`): a value that is not valid is an error of that row and is not an own
   * value; a repeated key takes the LAST row (they are collapsed, and if that one is bad, that preference goes back to its
   * default); a key in the advanced namespace that this version does not know, a warning; a threshold between 0 and 1
   * looks like a fraction (warning). A value shaped like thousands («1.200») in an integer is an error (the ADC counts are
   * integers); no decimal reaches a thousand, so there is no thousands warning. What is not in canonical form (upper-case name, decimal comma, `%`, `sí`) is
   * read just the same and comes out as a warning that it is saved in another form. `firstRow` is the line (from 1) of the first
   * row in the text.
   */
  static fromRows(rows: ReadonlyArray<readonly [string, string]>, firstRow: number): Reading {
    const e = new DemoAdvancedEditing()
    const report: AdvancedReport = { loaded: 0, errors: [], warnings: [] }
    // The last row of each parameter: the only one that counts.
    const last = new Map<string, number>()
    rows.forEach(([key], i) => {
      const d = find(key)
      if (d) last.set(d.key, i)
    })
    const times = new Map<string, number>()
    for (const [key] of rows) {
      const d = find(key)
      if (d) times.set(d.key, (times.get(d.key) ?? 0) + 1)
    }
    rows.forEach(([key, text], i) => {
      const value = text.trim()
      const d = find(key)
      // The notes carry the app's canonical key (the one in the table), as in the core.
      const note = (...reasons: AdvancedReason[]): AdvancedRow => ({ row: firstRow + i, key: d?.key ?? key, reasons })
      if (!d) {
        if (/^(joy\.|az\.|ps\d+\.)/.test(key)) report.warnings.push(note({ code: 'unknown_setting' }))
        return
      }
      // Repeated ones are collapsed: only the last counts, and the warning goes on it.
      if (last.get(d.key) !== i) return
      const repeated = times.get(d.key) ?? 1
      const reasons: AdvancedReason[] = []
      if (repeated > 1) reasons.push({ code: 'repeated_rows', count: repeated })
      if (value === '') {
        if (reasons.length > 0) report.warnings.push(note(...reasons))
        return
      }
      // «1,000» or «1.300» in an integer is ambiguous (a thousand or one with three decimals?): no guessing.
      if (d.kind === 'integer' && looksLikeThousands(value)) {
        const reason: AdvancedReason = { code: 'ambiguous_thousands', text: value, digits: value.replace(/[,.]/g, '') }
        report.errors.push(note(reason))
        e.bad.set(d.key, [reason])
        return
      }
      let t = value.toLowerCase()
      if (d.unit === '%') t = t.replace(/%$/, '').trim()
      if (t.includes(',') && !t.includes('.')) t = t.replace(',', '.')
      const v = d.kind === 'boolean' && ['no', 'false'].includes(t) ? 0 : d.kind === 'boolean' && ['si', 'sí', 'true'].includes(t) ? 1 : Number(t)
      if (t === '' || Number.isNaN(v)) {
        const reason: AdvancedReason = { code: 'not_a_number', text: value }
        report.errors.push(note(reason))
        e.bad.set(d.key, [reason])
        return
      }
      const failure = valueReason(d, v)
      if (failure !== null) {
        report.errors.push(note(failure))
        e.bad.set(d.key, [failure])
        return
      }
      e.own.set(d.key, v)
      // The contract's canonical form (`PROTOCOL.md` §6.1): lower-case name and the value as a
      // `strtod` reads it (decimals with a point, no `%`, yes/no as 1 and 0).
      if (key !== d.key) {
        reasons.push(key.trim() === d.key ? { code: 'name_had_spaces' } : { code: 'name_saved_as', name: key.trim() })
      }
      if (!valueAlreadyCanonical(d, text, v)) {
        reasons.push(value === textOf(v) ? { code: 'value_had_spaces' } : { code: 'value_saved_as', value, saved: textOf(v) })
      }
      if (reasons.length > 0) report.warnings.push(note(...reasons))
      if (thresholdParts(d.key) && v > 0 && v < 1) {
        report.warnings.push(note({ code: 'looks_like_fraction', value: textOf(v), percent: textOf(round(v * 100, 6)) }))
      }
    })
    report.loaded = e.own.size
    return { editing: e, report }
  }
}

/** The value is already as a `strtod` reads it (a decimal with a point), or, in integers and yes/no, only digits. */
function valueAlreadyCanonical(d: ParamDef, cell: string, v: number): boolean {
  if (d.kind === 'decimal') return /^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(cell)
  return cell === textOf(v)
}

/** Digits with groups of three separated by comma or point: `1,000`, `10.000`, `1,000,000`. */
function looksLikeThousands(t: string): boolean {
  const groups = t.split(/[,.]/)
  const digits = (g: string) => g.length > 0 && /^\d+$/.test(g)
  return groups.length >= 2 && digits(groups[0]) && groups[0].length <= 3 && groups.slice(1).every((g) => g.length === 3 && digits(g))
}
