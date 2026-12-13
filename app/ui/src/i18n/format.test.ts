// @vitest-environment node
//
// The formatters of each language (translations plan, task F2.4). With `es` the output is the one the app had before
// (`logic/number.test.ts`, `pressure.test.ts`, `order.test.ts` and `firmware-date.test.ts` say so too); here, the
// same functions in English, the rules that are the same in every language (D-5), and that the logic follows the
// active language.

import { afterEach, describe, expect, it } from 'vitest'
import { format, readNumber } from '@/logic/number'
import { sortByName } from '@/logic/order'
import { formatKpa } from '@/logic/pressure'
import { setLanguage } from './state'
import { createFormatters } from './format'

const es = createFormatters('es-ES')
const en = createFormatters('en-US')
/** The zone (and its offset on the test's instant) this file started in, before any test sets one. */
const STARTING_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone
const STARTING_OFFSET = new Date(1796034480000).getTimezoneOffset()
/**
 * The time zone, by name. Node reads `TZ` again whenever it is set, for `Date` and for new `Intl` objects; but on Windows
 * deleting it (what `vi.unstubAllEnvs()` does when it was not set before) leaves the last zone set: it is put back by name.
 */
const setTimeZone = (zone: string) => {
  process.env.TZ = zone
}

describe('numbers', () => {
  it('with the comma or the point of the language, no thousands separator, no «-0» and no noise', () => {
    expect([0.4, 1300, 65535, 0.1 + 0.2, 0.123456, -0.5, -0.00001].map((v) => es.number(v))).toEqual([
      '0,4', '1300', '65535', '0,3', '0,1235', '-0,5', '0',
    ])
    expect([0.4, 1300, 65535, 0.1 + 0.2, 0.123456, -0.5, -0.00001].map((v) => en.number(v))).toEqual([
      '0.4', '1300', '65535', '0.3', '0.1235', '-0.5', '0',
    ])
    expect(es.number(1.26, 1)).toBe('1,3')
    expect(en.number(Number.NaN)).toBe('')
    expect(en.number(Number.POSITIVE_INFINITY)).toBe('')
  })

  it('kPa with exactly two decimals and no «-0,00»; percentage without decimals unless asked for', () => {
    expect([0.623, -1.2, -0.001].map(es.kpa)).toEqual(['0,62', '-1,20', '0,00'])
    expect([0.623, -1.2, -0.001].map(en.kpa)).toEqual(['0.62', '-1.20', '0.00'])
    expect(es.percentage(12)).toBe('12')
    expect(es.percentage(12.25, 1)).toBe('12,3')
    expect(en.percentage(12.25, 1)).toBe('12.3')
  })
})

describe('local date and time', () => {
  it('an instant in the time zone of the PC, with the month in words', () => {
    const instant = Date.UTC(2026, 10, 28, 10, 15, 0)
    const local = new Date(instant)
    const hh = String(local.getHours()).padStart(2, '0')
    const mm = String(local.getMinutes()).padStart(2, '0')
    expect(es.localDateTime(instant)).toBe(`${local.getDate()} de noviembre de 2026 · ${hh}:${mm}`)
    expect(en.localDateTime(instant)).toMatch(new RegExp(`^November ${local.getDate()}, 2026 · \\d{2}:${mm} (AM|PM)$`))
  })
})

describe('update date', () => {
  // The time zone is fixed by name (the date is the local one), and put back by name afterwards: on Windows, deleting `TZ`
  // would leave the last zone set for the tests below.
  afterEach(() => setTimeZone(STARTING_ZONE))

  it('update_date_is_shown_in_the_owner_format', () => {
    // 2026-11-30 10:28 UTC: 11:28 in Madrid, in winter time.
    const instant = 1796034480000
    setTimeZone('Europe/Madrid')
    expect(es.updateDate(instant)).toBe('30/11/2026 - 11:28')
    // The same in every language: only the label changes.
    expect(en.updateDate(instant)).toBe('30/11/2026 - 11:28')
    // Local time, whatever the language: in New York it is still the 30th, at 05:28; in Tokyo, 19:28.
    setTimeZone('America/New_York')
    expect(es.updateDate(instant)).toBe('30/11/2026 - 05:28')
    setTimeZone('Asia/Tokyo')
    expect(en.updateDate(instant)).toBe('30/11/2026 - 19:28')
    // Leading zeros everywhere, and a 24-hour clock.
    setTimeZone('UTC')
    expect(es.updateDate(Date.UTC(2027, 0, 5, 3, 7))).toBe('05/01/2027 - 03:07')
    expect(en.updateDate(Date.UTC(2027, 0, 5, 23, 59))).toBe('05/01/2027 - 23:59')
  })

  it('leaves the zone the file started in for the tests after it', () => {
    // Runs after the one above (same file, in order): its `afterEach` has put the zone back.
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(STARTING_ZONE)
    expect(new Date(1796034480000).getTimezoneOffset()).toBe(STARTING_OFFSET)
  })
})

describe('order, plurals and case', () => {
  it('alphabetical order ignoring case and accents, in both languages', () => {
    const names = ['Zigurat', 'Ōkami no Mori', 'mist', 'Árbol de Cristal', 'Pequeña Nave']
    const expected = ['Árbol de Cristal', 'mist', 'Ōkami no Mori', 'Pequeña Nave', 'Zigurat']
    expect([...names].sort(es.compare)).toEqual(expected)
    expect([...names].sort(en.compare)).toEqual(expected)
    expect(es.compare('Equal', 'equal')).toBe(0)
  })

  it('the plural form of the language, and `other` where the text does not give that form', () => {
    const shapes = { one: 'uno', other: 'varios' }
    expect([0, 1, 2, 21, 1_000_000].map((n) => es.plural(n, shapes))).toEqual(['varios', 'uno', 'varios', 'varios', 'varios'])
    expect([0, 1, 2, 21].map((n) => en.plural(n, shapes))).toEqual(['varios', 'uno', 'varios', 'varios'])
    // Spanish has a «many» form (a million): a text that gives it gets it.
    expect(es.plural(1_000_000, { one: 'uno', many: 'muchos', other: 'varios' })).toBe('muchos')
    // A language with more forms (Polish: one, few, many) picks its own.
    const pl = createFormatters('pl-PL')
    const polish = { one: '1', few: 'few', many: 'many', other: 'other' }
    expect([1, 2, 5, 22, 1.5].map((n) => pl.plural(n, polish))).toEqual(['1', 'few', 'many', 'few', 'other'])
  })

  it('lower and upper case with the rules of the language', () => {
    expect(es.lowercase('Umbral Ñ')).toBe('umbral ñ')
    expect(en.uppercase('left')).toBe('LEFT')
    // The language matters: in Turkish the capital I lowers to a dotless ı.
    expect(createFormatters('tr-TR').lowercase('I')).toBe('ı')
    expect(en.lowercase('I')).toBe('i')
  })

  it('each formatter says which language it is for', () => {
    expect(es.bcp47).toBe('es-ES')
    expect(en.bcp47).toBe('en-US')
  })
})

describe('the logic follows the active language', () => {
  it('with es, as before; with en, in English, without reloading anything', () => {
    expect(format(0.4)).toBe('0,4')
    expect(formatKpa(0.623)).toBe('0,62 kPa')

    setLanguage('en')
    expect(format(0.4)).toBe('0.4')
    // Since F3.9 the unit also comes from the active catalog: English puts a no-break space before «kPa».
    expect(formatKpa(-1.2)).toBe('-1.20\u00a0kPa')
    expect(sortByName([{ name: 'Zeta' }, { name: 'Ōkami' }, { name: 'alfa' }]).map((x) => x.name)).toEqual([
      'alfa',
      'Ōkami',
      'Zeta',
    ])
  })

  it('what is typed is read the same in every language: decimal comma or point, and «1.300» is not an integer (D-5)', () => {
    for (const code of ['es', 'en'] as const) {
      setLanguage(code)
      expect(readNumber('0,5', { integer: false, unit: 'kPa' })).toEqual({ ok: true, value: 0.5 })
      expect(readNumber('0.5 kPa', { integer: false, unit: 'kPa' })).toEqual({ ok: true, value: 0.5 })
      expect(readNumber('1.300', { integer: true, unit: '' })).toEqual({ ok: false, reason: 'not_integer' })
      expect(readNumber('1,300', { integer: true, unit: '' })).toEqual({ ok: false, reason: 'not_integer' })
      expect(readNumber(format(0.125), { integer: false, unit: '' })).toEqual({ ok: true, value: 0.125 })
    }
  })
})
