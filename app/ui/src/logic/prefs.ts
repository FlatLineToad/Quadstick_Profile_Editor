// How the sensitivity preferences are shown: sip and puff separately, and where each value comes from.
//
// In the QuadStick profile there are three soft < hard < maximum chains: the common one
// (`sip_puff_threshold…`), the sip one (`sip_threshold…`) and the puff one (`puff_threshold…`). A 0
// in the sip or puff one means «use the common one» (app/crates/profiles/src/prefs.rs).
//
// The screen shows only two columns, Sip and Puff, with the value the controller really uses.
// Moving a control writes the own preference of that column; the common one is not touched. The core
// checks the order (with a two-point gap) and, if it is not valid, returns the error as a cause that the screen writes
// in the active language.
//
// Sensitivity is per game: each preference is worth what the profile row says, otherwise what
// the controller says (`prefs.csv`) and otherwise the factory. The screen has two scopes:
// - `game`: what the controller runs with this game, and the profile row is edited;
// - `controller`: the controller's default value, which games that do not define their own inherit.
// Each row says its origin and what «Restablecer» would remove («Volver a fábrica» on the controller).

import type { PrefScope } from '@/api/generated/PrefScope'
import type { PrefConflict } from '@/api/generated/PrefConflict'
import type { PrefName } from '@/api/generated/PrefName'
import type { PrefOrigin } from '@/api/generated/PrefOrigin'
import type { PrefView } from '@/api/generated/PrefView'
import type { PrefProblem } from '@/api/generated/PrefProblem'
import type { PrefValue } from '@/api/generated/PrefValue'
import type { ModeValue } from '@/api/generated/ModeValue'
import type { ProfileView } from '@/api/generated/ProfileView'
import type { Texts } from '@/i18n/state'

export type ThresholdLevel = 'soft' | 'hard' | 'maximum'

export const LEVELS: readonly ThresholdLevel[] = ['soft', 'hard', 'maximum']

const SHARED = ['sip_puff_threshold_soft', 'sip_puff_threshold', 'sip_puff_maximum']
/** The sip's and the puff's own ones, in the order of `LEVELS`: in them a 0 means «the shared one». */
export const SIP: readonly string[] = ['sip_threshold_soft', 'sip_threshold', 'sip_maximum']
export const PUFF: readonly string[] = ['puff_threshold_soft', 'puff_threshold', 'puff_maximum']

/** The preference removed by «Restablecer»: its core name (its label is `prefLabel`). */
export interface ResetTarget {
  name: string
}

export interface PrefControl {
  /** The preference that is written when the control is moved (its label, in case the UI has no name of its own for it: `prefLabel`). */
  name: string
  level?: ThresholdLevel
  /** The value shown: the one the controller uses with this game, or the controller's if its default value is edited. */
  value: number
  min: number
  max: number
  /** `percent`, `milliseconds` or empty. */
  unit: string
  /** Where `value` comes from in the scope shown. */
  origin: PrefOrigin
  /** It is a sip or puff column whose own value is 0: it shows the value of the common one. */
  usesShared: boolean
  /**
   * Only in the controller scope: this game has its own value and does not use the controller's. It is the value the
   * game uses; `null` if it inherits.
   */
  overridden: number | null
  /** What «Restablecer» removes (on the controller, «Volver a fábrica»); `null` if there is nothing to remove. */
  reset: ResetTarget | null
  /** What the core says is wrong with this preference, as data (only in the game scope; empty if nothing): `prefProblemsText`. */
  problems: PrefProblem[]
  /**
   * The modes that change the value shown while they are active, with what it is in each (only in the game scope: the
   * modes are this profile's, and the controller's default value is every game's). For a sip or puff row, what the
   * controller runs in that mode, composed as for the profile (`columnModes`). Empty if no mode changes it.
   */
  modes: ModeValue[]
}

/** What the controller cannot honour about a preference that has no row of its own on the screen (the common sip and puff ones). */
export interface RowlessProblem {
  name: string
  problems: PrefProblem[]
  /** There is something of this game's own to remove with «Restablecer»: its row, or a bad row the controller ignores. */
  resettable: boolean
}

export interface GroupedPrefs {
  sip: PrefControl[]
  puff: PrefControl[]
  other: PrefControl[]
  /** The bad rows of the common ones, which do not appear in a sip or puff row of their own (only in the game scope). */
  withoutRow: RowlessProblem[]
  /** Soft, hard and maximum the controller uses with this game, to draw the live pressure marks. */
  sipThresholds: [number, number, number]
  puffThresholds: [number, number, number]
}

/** The value of a preference in the scope: the profile's effective one, or the controller's. */
const valueIn = (p: PrefView, a: PrefScope) => (a === 'game' ? p.value : p.controller_value)

/** The origin of the value in the scope. In the controller scope only «Del mando» or «De fábrica» fit (if `prefs.csv` says nothing). */
const originIn = (p: PrefView, a: PrefScope): PrefOrigin =>
  a === 'game' ? p.origin : p.controller_factory_value ? 'factory' : 'controller'

/**
 * There is something to remove. In the game, a profile row (or, if `withProblem`, a bad row the controller ignores even if the
 * value comes from elsewhere: the core says so in `problem_is_row_level`, it is not deduced from the text); on the controller, a value
 * different from the factory one.
 */
const canReset = (p: PrefView, a: PrefScope, withProblem: boolean) =>
  a === 'game' ? p.origin === 'game' || (withProblem && p.problem_is_row_level) : p.controller_value !== p.default_value

const target = (p: PrefView): ResetTarget => ({ name: p.name })

const problemIn = (p: PrefView, a: PrefScope): PrefProblem[] => (a === 'game' ? p.problems : [])

/** What a mode gives a preference: its own value in that mode, or the profile's if the mode does not change it. */
const inMode = (p: PrefView, mode: number) => p.modes.find((m) => m.mode === mode)?.value ?? p.value

/**
 * The modes that change a sip or puff row, with the value it takes in each. The controller composes the mode's values on
 * top of the profile's (`mode_compose` in the firmware) and then applies the same rule as for the profile: the row's own
 * value, or the shared one if its own is 0. So a mode changes the row if it sets the row's own preference, or if it sets
 * the shared one while the row's own (in that mode) is 0. Only in the game scope.
 */
function columnModes(own: PrefView | undefined, shared: PrefView | undefined, a: PrefScope): ModeValue[] {
  if (a !== 'game') return []
  if (!own) return shared?.modes ?? []
  const modes = [...new Set([...own.modes, ...(shared?.modes ?? [])].map((m) => m.mode))].sort((x, y) => x - y)
  return modes.flatMap((mode) => {
    const ownValue = inMode(own, mode)
    const setsOwn = own.modes.some((m) => m.mode === mode)
    if (ownValue !== 0 || !shared) return setsOwn ? [{ mode, value: ownValue }] : []
    const setsShared = shared.modes.some((m) => m.mode === mode)
    return setsOwn || setsShared ? [{ mode, value: inMode(shared, mode) }] : []
  })
}

/** A control with the data that does not depend on the scope. */
function base(p: PrefView, value: number, min: number, level?: ThresholdLevel): Pick<PrefControl, 'name' | 'level' | 'value' | 'min' | 'max' | 'unit'> {
  return { name: p.name, level, value, min, max: p.max, unit: p.unit }
}

/** A sip or puff row: its own preference, or the common one if its own is 0 (or there is none). */
function rowOfColumn(own: PrefView | undefined, shared: PrefView | undefined, level: ThresholdLevel, a: PrefScope): PrefControl | undefined {
  if (own) {
    const v = valueIn(own, a)
    // 0 is reserved for «use the common one»: the control starts where the common one starts.
    const min = Math.max(own.min, shared?.min ?? 1, 1)
    if (v !== 0 || !shared) {
      return {
        ...base(own, v, min, level),
        origin: originIn(own, a),
        usesShared: false,
        overridden: null,
        reset: canReset(own, a, true) ? target(own) : null,
        problems: problemIn(own, a),
        modes: columnModes(own, shared, a),
      }
    }
    // First what is own to this row is removed, and then what is common (which belongs to both columns at once).
    const remove = canReset(own, a, true) ? own : canReset(shared, a, false) ? shared : null
    return {
      ...base(own, valueIn(shared, a), min, level),
      origin: originIn(shared, a),
      usesShared: true,
      overridden: null,
      reset: remove && target(remove),
      problems: problemIn(own, a),
      modes: columnModes(own, shared, a),
    }
  }
  if (!shared) return undefined
  return {
    ...base(shared, valueIn(shared, a), shared.min, level),
    origin: originIn(shared, a),
    usesShared: false,
    overridden: null,
    reset: canReset(shared, a, true) ? target(shared) : null,
    problems: problemIn(shared, a),
    modes: columnModes(undefined, shared, a),
  }
}

/** A whole column. In the controller scope, each row also says whether this game covers it with a value of its own. */
function column(ownNames: readonly string[], byName: Map<string, PrefView>, a: PrefScope): PrefControl[] {
  const controls: PrefControl[] = []
  LEVELS.forEach((level, i) => {
    const shared = byName.get(SHARED[i])
    const own = byName.get(ownNames[i])
    const row = rowOfColumn(own, shared, level, a)
    if (!row) return
    if (a === 'controller') {
      const fromGame = rowOfColumn(own, shared, level, 'game')
      const overrides = own?.origin === 'game' || (fromGame?.usesShared === true && shared?.origin === 'game')
      if (fromGame && overrides) row.overridden = fromGame.value
    }
    controls.push(row)
  })
  return controls
}

function other(p: PrefView, a: PrefScope): PrefControl {
  return {
    ...base(p, valueIn(p, a), p.min),
    origin: originIn(p, a),
    usesShared: false,
    overridden: a === 'controller' && p.origin === 'game' ? p.value : null,
    reset: canReset(p, a, true) ? target(p) : null,
    problems: problemIn(p, a),
    modes: a === 'game' ? p.modes : [],
  }
}

/** Default thresholds (soft, normal, maximum; % of the range) for when there is no profile open to read them from. */
export const FACTORY_THRESHOLDS: [number, number, number] = [8, 40, 70]

function thresholds(c: PrefControl[]): [number, number, number] {
  const of = (n: ThresholdLevel) => c.find((x) => x.level === n)?.value ?? 0
  return [of('soft'), of('hard'), of('maximum')]
}

/**
 * Groups the preferences for the screen. `scope` is what is being edited: `game` (the default) or the controller's default
 * value, `controller`. The live pressure marks are always what the controller uses with this game.
 */
export function groupPrefs(prefs: readonly PrefView[], scope: PrefScope = 'game'): GroupedPrefs {
  const byName = new Map(prefs.map((p) => [p.name, p]))
  const sip = column(SIP, byName, scope)
  const puff = column(PUFF, byName, scope)
  const used = new Set([...SHARED, ...SIP, ...PUFF])
  const others = prefs.filter((p) => !used.has(p.name)).map((p) => other(p, scope))
  const inRow = new Set([...sip, ...puff].map((c) => c.name))
  const noRow: RowlessProblem[] =
    scope === 'game'
      ? SHARED.flatMap((n) => {
          const p = byName.get(n)
          return p && p.problems.length > 0 && !inRow.has(n)
            ? [{ name: n, problems: p.problems, resettable: canReset(p, 'game', true) }]
            : []
        })
      : []
  // The pressure marks are what the controller runs with this game, whatever is edited.
  const forGame = scope === 'game' ? { sip, puff } : { sip: column(SIP, byName, 'game'), puff: column(PUFF, byName, 'game') }
  return { sip, puff, other: others, withoutRow: noRow, sipThresholds: thresholds(forGame.sip), puffThresholds: thresholds(forGame.puff) }
}

/** The controller does not yet store any value of its own (there is no `prefs.csv`): all of its default values are factory ones. */
export function controllerWithoutValues(prefs: readonly PrefView[]): boolean {
  return prefs.length > 0 && prefs.every((p) => p.controller_factory_value)
}

/** What is unsaved: the profile's (its rows, its own values, its advanced settings), the controller's or both. */
export interface UnsavedChanges {
  profile: boolean
  controller: boolean
}

/**
 * What is not saved, as the core says it in the view (`profile_dirty` and `controller_dirty`): the profile's (rows,
 * this game's own values, advanced settings, what was imported and what the controller is testing) and/or the controller's default values
 * (`prefs.csv`), which are stored on the controller and do not travel with the profile. The UI does not compare with a copy of its own of
 * what was saved: with a controller that arrived later with a `prefs.csv` that was not the factory one, that comparison read the
 * controller's values as a change of its own. If the core names neither (it does not happen with the dialog open: there are changes there),
 * the profile is named, which is what was always said.
 */
export function unsavedChanges(view: ProfileView | null): UnsavedChanges {
  if (!view) return { profile: true, controller: false }
  return { profile: view.profile_dirty || !view.controller_dirty, controller: view.controller_dirty }
}

/** How much the «−» and «+» buttons move. */
export function step(unit: string): number {
  return unit === 'milliseconds' ? 10 : 1
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** The controller's default values that saving would overwrite, as the save dialog lists them (the core's `PrefConflict`). */
export function prefsConflictsText(t: Texts, conflicts: readonly PrefConflict[]): string {
  return conflicts.map((c) => t.dialogs.controllerPrefs.conflict(prefLabel(t, c.name), c.controller, c.app)).join('; ')
}

/**
 * The one name of a preference, by its QuadStick name: the one its row has in Advanced and in the sensitivity block, and the
 * one every message that names it uses (a shared one, an error, a clash). An unknown name (a newer core) is shown as is.
 */
export function prefLabel(t: Texts, name: string): string {
  return t.sensitivity.prefs[name as PrefName]?.name ?? name
}

/** The help under a preference's row, if it has one (the thresholds have none: their row is a level under «Sip» or «Puff»). */
export function prefHelp(t: Texts, name: string): string | undefined {
  return t.sensitivity.prefs[name as PrefName]?.help
}

/**
 * How a value of a preference reads: its option («Mixta»), or the number with its unit («40 %»). `min` is the least the
 * preference takes, which is its first option.
 */
export function prefValueText(t: Texts, name: string, min: number, unit: string, value: number): string {
  const options = t.sensitivity.block.options[name]
  return options ? (options[value - min] ?? String(value)) : `${value}${t.sensitivity.units[unit] ?? ''}`
}

/** A value inside a problem: its label, what it is worth and where it comes from. */
function problemValueText(t: Texts, v: PrefValue): string {
  return t.sensitivity.problems.value(prefLabel(t, v.name), v.value, t.sensitivity.problems.origins[v.origin])
}

/** The sentence of one of a preference's problems (`PrefProblem`), without a capital letter or a final full stop. */
export function prefProblemText(t: Texts, p: PrefProblem): string {
  const tp = t.sensitivity.problems
  return p.code === 'invalid_row' ? prefProblemDetail(t, p) : tp.chain(prefProblemDetail(t, p))
}

/**
 * Which values clash in a preference's problem, without what the controller does about it (the profile's chains fall back
 * to the factory thresholds; a mode's, to the profile's): without a capital letter or a final full stop.
 */
export function prefProblemDetail(t: Texts, p: PrefProblem): string {
  const tp = t.sensitivity.problems
  switch (p.code) {
    case 'invalid_row':
      return tp.invalidRow(p.text, p.min, p.max)
    case 'soft_below_minimum':
      return tp.softBelowMinimum(problemValueText(t, p.pref), p.minimum)
    case 'not_below':
      return tp.notBelow(problemValueText(t, p.lower), problemValueText(t, p.upper), p.gap)
    case 'over_100':
      return tp.over100(problemValueText(t, p.pref))
  }
}

/** All of a preference's problems in one text, as the core used to join them («. »); `null` if there are none. */
export function prefProblemsText(t: Texts, ps: readonly PrefProblem[]): string | null {
  return ps.length === 0 ? null : ps.map((p) => prefProblemText(t, p)).join('. ')
}
