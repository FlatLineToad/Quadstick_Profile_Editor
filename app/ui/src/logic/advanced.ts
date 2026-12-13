// What the «Avanzado» screen and the store know about the profile rows that are not valid.
//
// The core gives `AdvancedView.problems` as rows with their `key` and their `reason` apart; the key is that of
// one of the view's parameters, and it tells which setting, group or field the row belongs to.
import type { AdvancedView } from '@/api/generated/AdvancedView'
import type { ParamCode } from '@/api/generated/ParamCode'
import type { Group } from '@/api/generated/Group'
import type { GroupView } from '@/api/generated/GroupView'
import type { SettingReason } from '@/api/generated/SettingReason'
import type { AdvancedReason } from '@/api/generated/AdvancedReason'
import type { OrderReason } from '@/api/generated/OrderReason'
import type { ParamDef } from '@/api/generated/ParamDef'
import coreTable from '@/api/generated/params.json'
import { formatters, type Texts } from '@/i18n/state'
import { prefProblemText } from './prefs'

/** The keys with a row that is not valid. */
export function keysWithProblem(av: Pick<AdvancedView, 'problems'>): ReadonlySet<string> {
  return new Set(av.problems.map((p) => p.key))
}

/** How many invalid rows belong to that group. */
export function groupProblems(g: GroupView, bad: ReadonlySet<string>): number {
  return g.params.filter((p) => bad.has(p.key)).length
}

/** How many own values the group has. */
export function groupOwnValues(g: GroupView): number {
  return g.params.filter((p) => p.own !== null).length
}

// The names of the parameters and the titles of the groups are the catalog's, looked up by what the core gives (phase 5 R1):
// the core sends `code`, `unit` and `group`, not the sentences.

/** A parameter's name, without the tube or the direction: «Umbral suave». */
export function labelOf(t: Texts, p: { code: ParamCode }): string {
  return t.params[p.code].label
}

/** What a parameter does, in one sentence: the help under the field. */
export function descriptionOf(t: Texts, p: { code: ParamCode }): string {
  return t.params[p.code].description
}

/** The word for a parameter's unit (`ParamView.unit`): the catalog's if it changes with the language (counts, samples); kPa, ms, % and «» as they are. */
export function unitOf(t: Texts, unit: string): string {
  return Object.hasOwn(t.paramUnits, unit) ? t.paramUnits[unit as keyof Texts['paramUnits']] : unit
}

/** A group's title: the tube for a pressure group («Tubo central»; the screen adds «(PS2)»), «Joystick», «Autocero». */
export function titleOf(t: Texts, g: Group): string {
  return g.kind === 'sensor' ? t.groups.sensor(g.n) : t.groups[g.kind]
}

// What happens with an advanced-settings row (phase 5 R4): the core sends the reason as data (`AdvancedReason`) with the row's
// key, and the sentence is the catalog's. The setting's full name and unit come from the core's parameter table by that key.

const TABLE = new Map((coreTable as ParamDef[]).map((d) => [d.key, d]))

/** The full name of the setting with key `key` («Umbral suave del soplo del tubo izquierdo»); an unknown key, as it is. */
export function fullKeyName(t: Texts, key: string): string {
  const d = TABLE.get(key)
  return d ? t.advanced.fullName(labelOf(t, d), d.direction, d.group.kind === 'sensor' ? d.group.n : null) : key
}

/** One of the reasons of the row with key `key`, in the active language (without a capital letter or a final full stop). */
export function advancedReasonText(t: Texts, key: string, m: AdvancedReason): string {
  const tr = t.advancedReasons
  const name = () => fullKeyName(t, key)
  const unit = TABLE.get(key)?.unit ?? ''
  const withUnit = (v: string) => tr.withUnit(v, unitOf(t, unit))
  // The numbers of a fraction, with the language's decimal separator (the core sends them with a dot).
  const number = (v: string) => formatters().number(Number(v), 12)
  switch (m.code) {
    case 'looks_like_fraction':
      return tr.looks_like_fraction(number(m.value), number(m.percent))
    case 'value_edge_space':
      return tr.value_edge_space(name(), tr.space(m.code_point), m.at_start)
    case 'ambiguous_thousands':
      return tr.ambiguous_thousands(m.text, name(), m.digits)
    case 'not_a_number':
      return tr.not_a_number(m.text, name())
    case 'not_finite':
      return tr.not_finite(name())
    case 'out_of_range':
      return tr.out_of_range(withUnit(m.value), name(), withUnit(m.min), withUnit(m.max))
    case 'not_integer':
      return tr.not_integer(name())
    case 'not_zero_or_one':
      return tr.not_zero_or_one(name())
    case 'repeated_rows':
      return tr.repeated_rows(m.count)
    case 'name_saved_as':
      return tr.name_saved_as(m.name, TABLE.get(key)?.key ?? key)
    case 'value_saved_as':
      return tr.value_saved_as(m.value, m.saved)
    case 'edge_space_not_sent':
      return tr.edge_space_not_sent(t.advancedReasons.fields[m.field], tr.space(m.code_point), m.at_start)
    case 'sent_as':
      return tr.sent_as(t.advancedReasons.fields[m.field], m.text)
    case 'unknown_setting':
    case 'repeated_key':
    case 'name_had_spaces':
    case 'value_had_spaces':
      return t.advancedReasons[m.code]
  }
}

/** Why an advanced setting can't be changed (the core's `SettingReason`), in the active language. */
export function settingReasonText(t: Texts, m: SettingReason): string {
  switch (m.code) {
    case 'value':
      return advancedReasonText(t, m.key, m.reason)
    case 'sensor_out_of_range':
      return t.errors.cause.setting.sensor_out_of_range(m.n, m.max)
    case 'no_threshold_value':
      return t.errors.cause.setting.no_threshold_value(m.sensor, m.direction)
    case 'reset_all_needs_true':
      return t.errors.cause.setting.reset_all_needs_true
  }
}

/** The value of the advanced setting `key` is out of its range: the three values with the setting's unit. */
export function advancedOutOfRangeText(t: Texts, key: string, value: string, min: string, max: string): string {
  const unit = unitOf(t, TABLE.get(key)?.unit ?? '')
  const withIt = (v: string) => t.advancedReasons.withUnit(v, unit)
  return t.errors.cause.settingOutOfRange(withIt(value), fullKeyName(t, key), withIt(min), withIt(max))
}

/** Thresholds in the wrong order (the core's `OrderReason`: an error, or a notice of «Avanzado»), in the active language. */
export function orderReasonText(t: Texts, m: OrderReason): string {
  switch (m.code) {
    case 'soft_below_minimum':
      return t.errors.cause.order.soft_below_minimum(m.chain, m.value, m.minimum)
    case 'not_below':
      return t.errors.cause.order.not_below(m.lower, m.chain, m.lower_value, m.gap, m.upper, m.upper_value)
    case 'advanced_soft_below_minimum':
      return t.errors.cause.order.advanced_soft_below_minimum(m.direction, m.sensor, m.value, m.minimum)
    case 'advanced_not_below':
      return t.errors.cause.order.advanced_not_below(m.lower, m.direction, m.sensor, m.lower_value, m.upper, m.upper_value)
    case 'chain':
      return prefProblemText(t, m.problem)
  }
}

/** All the reasons of a row, joined as the core used to join them («; »). */
export function advancedReasonsText(t: Texts, key: string, ms: readonly AdvancedReason[]): string {
  return ms.map((m) => advancedReasonText(t, key, m)).join('; ')
}
