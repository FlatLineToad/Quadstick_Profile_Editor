// @vitest-environment node
//
// Checks across the catalogs (plan `2026-11-11-app-traducciones.md` §4.3). For now, the «stale translation» one;
// key parity, arity, interpolations, plurals and the rest of §4.3 come in task V1.
//
// STALE TRANSLATION. The source is English: when a text of `en.ts` changes, the other languages keep the translation
// of the old text and nothing would say so. `catalogs/<code>.source.json` records, for each entry, the English it was
// translated from (a string as it is; a function, as what it returns with the sample arguments of `SAMPLES`). This
// test compares that record with today's `en.ts` and lists the entries to review: changed in English, new, or gone.
//
// After reviewing them (and fixing the translation if needed), `npm run i18n:source` writes the record again. It runs
// this same file with `I18N_SOURCE=write`: then it writes instead of comparing.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { en } from './catalogs/en'
import { LANGUAGES } from './languages'

/** The record of one language: path of each entry → the English it came from. */
type Origin = Record<string, string | (string | null)[]>

/** Sample arguments: sentinels (each interpolation shows), numbers that pick each plural form, and mixed ones. */
const SAMPLES: unknown[][] = [
  ['⟦0⟧', '⟦1⟧', '⟦2⟧', '⟦3⟧', '⟦4⟧'],
  [0, 0, 0, 0, 0],
  [1, 1, 1, 1, 1],
  [2, 'x', 'y', null, true],
  [5, 2, 3, 4, 6],
  [21, true, false, 'x', 1],
  ['x', 2, null, false, 'y'],
]

/** What a function says with each sample (`null` where it throws or does not return text). */
function outputs(f: (...a: unknown[]) => unknown): (string | null)[] {
  return SAMPLES.map((args) => {
    try {
      const r = f(...args)
      return typeof r === 'string' ? r : null
    } catch {
      return null
    }
  })
}

/** The record of today's English: one row per leaf of the catalog (array items too: `x.0`). */
function originOf(source: object): Origin {
  const output: Origin = {}
  const walk = (value: unknown, path: string) => {
    if (typeof value === 'string') output[path] = value
    else if (typeof value === 'function') output[path] = outputs(value as (...a: unknown[]) => unknown)
    else if (value !== null && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, path === '' ? k : `${path}.${k}`)
    }
  }
  walk(source, '')
  return output
}

/** The entries to review: «changed», «new» (not in the record) and «gone» (in the record, no longer in English). */
function stale(current: Origin, saved: Origin): string[] {
  const equal = (a: Origin[string], b: Origin[string]) => JSON.stringify(a) === JSON.stringify(b)
  return [
    ...Object.keys(current)
      .filter((r) => r in saved && !equal(current[r], saved[r]))
      .map((r) => `changed in English: ${r}`),
    ...Object.keys(current)
      .filter((r) => !(r in saved))
      .map((r) => `new in English: ${r}`),
    ...Object.keys(saved)
      .filter((r) => !(r in current))
      .map((r) => `gone from English: ${r}`),
  ]
}

const file = (code: string) => fileURLToPath(new URL(`./catalogs/${code}.source.json`, import.meta.url))

/** The record as it is written: keys in order, one per line, so a diff shows which entries were reviewed. */
const asJson = (o: Origin) =>
  `${JSON.stringify(Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))), null, 2)}\n`

const translations = LANGUAGES.filter((i) => i.code !== 'en')
const write = process.env.I18N_SOURCE === 'write'

describe('stale translation', () => {
  const current = originOf(en)

  it('walks the real catalog (otherwise the test proves nothing)', () => {
    expect(Object.keys(current).length).toBeGreaterThan(700)
  })

  it.each(translations.map((i) => i.code))('%s: it has a source record and there is nothing to review', (code) => {
    if (write) {
      writeFileSync(file(code), asJson(current))
      return
    }
    expect(existsSync(file(code)), `Missing catalogs/${code}.source.json: run npm run i18n:source`).toBe(true)
    const saved = JSON.parse(readFileSync(file(code), 'utf8')) as Origin
    expect(
      stale(current, saved),
      `Review these entries of catalogs/${code}.ts against en.ts, then run npm run i18n:source`,
    ).toEqual([])
  })

  it('detects a changed text, a new entry, one that is gone and a change in what a function says', () => {
    const base = originOf({ a: 'Save', b: { c: (n: number) => `${n} items` }, d: 'Gone' })
    const changed = originOf({ a: 'Save profile', b: { c: (n: number) => `${n} files` }, e: 'New' })
    expect(stale(changed, base)).toEqual([
      'changed in English: a',
      'changed in English: b.c',
      'new in English: e',
      'gone from English: d',
    ])
    expect(stale(base, base)).toEqual([])
  })
})
