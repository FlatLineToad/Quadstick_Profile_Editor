// Reading and writing the numbers typed into the app's fields (`NumberField`).
//
// They are written with the decimal of the active language (`formato().number`), and either comma or point is accepted as the
// decimal in every language (D-5). What
// is not a number, or is not an integer where one is needed, is rejected here; the range and the order of the thresholds are
// judged by the core (and its message is the one shown).

import { formatters } from '@/i18n/state'

/** What has been understood from a text. */
export type NumberReading =
  | { ok: true; value: number }
  | { ok: false; reason: 'empty' | 'not_number' | 'not_integer' }

/** How many decimals are shown at most (the core's kPa go to 6, but 4 are readable). */
const VISIBLE_DECIMALS = 4

/** A number rounded to `decimals` digits (removes floating-point noise: 0,1 + 0,2 → 0,3). */
export function round(value: number, decimals: number): number {
  const k = 10 ** decimals
  return Math.round(value * k) / k
}

/** How many decimals an ordinary written number has (`0.05` → 2, `50` → 0). */
export function decimalsOf(value: number): number {
  if (!Number.isFinite(value) || Number.isInteger(value)) return 0
  const [, decimals = ''] = String(value).split('.')
  return Math.min(decimals.length, 10)
}

/** `0.4` → `0,4` in Spanish (`0.4` in English); `1300` → `1300`; `0.123456` → `0,1235`. No thousands separator: it reads back the same. */
export function format(value: number): string {
  return formatters().number(value, VISIBLE_DECIMALS)
}

/**
 * Reads what has been typed: a number with a comma or point decimal, with the unit after it if wanted
 * (`12`, `12 %`, `0,5 kPa`). `integer` rejects decimals (also «1.300»: it does not guess whether it is one thousand
 * three hundred or one with three decimals).
 */
export function readNumber(text: string, { integer, unit }: { integer: boolean; unit: string }): NumberReading {
  let t = text.trim().replaceAll('−', '-')
  // The unit after it, with or without a space.
  const suffix = unit.trim()
  if (suffix !== '' && t.toLowerCase().endsWith(suffix.toLowerCase())) t = t.slice(0, t.length - suffix.length).trim()
  if (t === '') return { ok: false, reason: 'empty' }
  if (!/^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(t)) return { ok: false, reason: 'not_number' }
  const value = Number(t.replace(',', '.'))
  if (!Number.isFinite(value)) return { ok: false, reason: 'not_number' }
  if (integer && (!Number.isInteger(value) || /^[+-]?\d{1,3}([.,]\d{3})+$/.test(t))) return { ok: false, reason: 'not_integer' }
  return { ok: true, value: Object.is(value, -0) ? 0 : value }
}

/** Same value, apart from floating-point noise. */
export function sameValue(a: number, b: number): boolean {
  return Math.abs(a - b) < 1e-9
}

/** The closest value within `[min, max]`. */
export function clampTo(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
