// What depends on the language and is not a sentence: numbers, dates, alphabetical order, plurals and case.
// The ONLY place with `Intl.*` for a given language (plan `2026-11-11-app-traducciones.md` §4.4): the rest of the app
// asks the active language's formatters (`formato()` / `useFormatters()` in `state.ts`), and each catalog makes its own
// with its fixed tag.
//
// Fixed in every language (D-5): no thousands separator (what is written reads back the same), the units are metric
// and the catalogs place them; and what is typed is read with a comma OR a point as the decimal (`logic/number.ts`).

/** The plural forms of a text: `other` always, the rest only where the language uses them (`Intl.PluralRules`). */
export type PluralForms<T> = Partial<Record<Intl.LDMLPluralRule, T>> & { other: T }

/** The formatters of one language. */
export interface Formatters {
  /** The BCP 47 tag they were made for (`es-ES`, `en-US`). */
  readonly bcp47: string
  /** `value` with at most `decimals` decimals (4 by default), no thousands separator and no «-0»; `''` if not finite. */
  number(value: number, decimals?: number): string
  /** A pressure in kPa, with exactly two decimals and no «-0,00» («0,62»). Without the unit: the catalog places it. */
  kpa(value: number): string
  /** A percentage with at most `decimals` decimals (0 by default) («12»). Without the unit: the catalog places it. */
  percentage(value: number, decimals?: number): string
  /** An instant (ms since 1970, UTC) in this computer's local time, with the month in words: «28 de noviembre de 2026 · 11:15». */
  localDateTime(instant: number): string
  /**
   * When the firmware in use was installed (an instant, ms since 1970, UTC) in this computer's local time, as the owner asked
   * for it: `dd/MM/yyyy - HH:mm`, with leading zeros and a 24-hour clock («30/11/2026 - 11:28»). The same in every language.
   */
  updateDate(instant: number): string
  /** Alphabetical order as a reader of the language expects it, ignoring case and accents («Ōkami» with the O). */
  compare(a: string, b: string): number
  /** The form of `forms` that the number `n` takes; `other` where the language's form is not given. */
  plural<T>(n: number, forms: PluralForms<T>): T
  /** The text in lower case, with the language's rules. */
  lowercase(text: string): string
  /** The text in upper case, with the language's rules. */
  uppercase(text: string): string
}

/** Rounded to `decimals` digits, without the floating-point noise (0,1 + 0,2 → 0,3) and without «-0». */
function rounding(value: number, decimals: number): number {
  const k = 10 ** decimals
  const r = Math.round(value * k) / k
  return r === 0 ? 0 : r
}

/** `n` with at least `digits` digits, zeros in front. */
const padded = (n: number, digits = 2) => String(n).padStart(digits, '0')

/** The formatters of the language `bcp47`. The `Intl` objects are made once, when first needed. */
export function createFormatters(bcp47: string): Formatters {
  const numbers = new Map<number, Intl.NumberFormat>()
  const numbersWith = (decimals: number) => {
    let f = numbers.get(decimals)
    if (!f) {
      f = new Intl.NumberFormat(bcp47, { useGrouping: false, minimumFractionDigits: 0, maximumFractionDigits: decimals })
      numbers.set(decimals, f)
    }
    return f
  }
  let kpas: Intl.NumberFormat | undefined
  let sieve: Intl.Collator | undefined
  let plurals: Intl.PluralRules | undefined
  let localDays: Intl.DateTimeFormat | undefined
  let localHours: Intl.DateTimeFormat | undefined

  const number = (value: number, decimals = 4): string =>
    Number.isFinite(value) ? numbersWith(decimals).format(rounding(value, decimals)) : ''

  return {
    bcp47,
    number,
    kpa(value) {
      kpas ??= new Intl.NumberFormat(bcp47, { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 2 })
      return kpas.format(rounding(value, 2))
    },
    percentage: (value, decimals = 0) => number(value, decimals),
    localDateTime(instant) {
      // No `timeZone`: the system's, the one the clock on the screen shows.
      localDays ??= new Intl.DateTimeFormat(bcp47, { day: 'numeric', month: 'long', year: 'numeric' })
      localHours ??= new Intl.DateTimeFormat(bcp47, { hour: '2-digit', minute: '2-digit' })
      return `${localDays.format(instant)} · ${localHours.format(instant)}`
    },
    updateDate(instant) {
      // `Date`'s local fields: the system's time zone, as `localDateTime`; no `Intl`, the format is not the language's.
      const d = new Date(instant)
      return `${padded(d.getDate())}/${padded(d.getMonth() + 1)}/${padded(d.getFullYear(), 4)} - ${padded(d.getHours())}:${padded(d.getMinutes())}`
    },
    compare(a, b) {
      sieve ??= new Intl.Collator(bcp47, { sensitivity: 'base' })
      return sieve.compare(a, b)
    },
    plural(n, shapes) {
      plurals ??= new Intl.PluralRules(bcp47)
      return shapes[plurals.select(n)] ?? shapes.other
    },
    lowercase: (text) => text.toLocaleLowerCase(bcp47),
    uppercase: (text) => text.toLocaleUpperCase(bcp47),
  }
}
