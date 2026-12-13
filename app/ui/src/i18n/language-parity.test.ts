// @vitest-environment node
//
// V1 (translations plan §4.3): what the catalogs of ALL the registered languages must have in common with `en`.
// `parity.test.ts` has the «stale translation» check; this file has the rest: registry, key parity, arity,
// interpolation, plurals, placeholders and untranslated texts.
//
// Every test walks `LANGUAGES`, so adding a language to the registry is enough for it to be checked: nothing here needs
// editing for it, except the closed lists below (`PARAMS_NOT_SHOWN`, `UNTRANSLATED`), which a new language may
// need for a cognate or a sentence that legitimately leaves out a parameter, each with its reason.

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { en } from './catalogs/en'
import { LANGUAGES } from './languages'

const FOLDER = fileURLToPath(new URL('.', import.meta.url))
const translations = LANGUAGES.filter((i) => i.code !== 'en')
const catalogOf = (code: string) => LANGUAGES.find((i) => i.code === code)!.catalog

type Fn = (...a: unknown[]) => unknown
/** A leaf of a catalog: its dotted path (array items too: `x.0`) and its value, a string or a function. */
type Sheet = { path: string; value: string | Fn }

function sheetsOf(source: unknown): Sheet[] {
  const output: Sheet[] = []
  const walk = (value: unknown, path: string) => {
    if (typeof value === 'string' || typeof value === 'function') output.push({ path, value: value as Sheet['value'] })
    else if (value !== null && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, path === '' ? k : `${path}.${k}`)
    }
  }
  walk(source, '')
  return output
}

/** The shape of a catalog: path → «string» or «function/arity». */
const shapeOf = (source: unknown): Record<string, string> =>
  Object.fromEntries(sheetsOf(source).map(({ path, value }) => [path, typeof value === 'string' ? 'string' : `function/${value.length}`]))

/** The containers (objects and arrays) of a catalog, with their kind and length: an array of 5 is not one of 4. */
function containers(source: unknown): Record<string, string> {
  const output: Record<string, string> = {}
  const walk = (value: unknown, path: string) => {
    if (value !== null && typeof value === 'object') {
      output[path] = Array.isArray(value) ? `array/${value.length}` : 'object'
      for (const [k, v] of Object.entries(value)) walk(v, path === '' ? k : `${path}.${k}`)
    }
  }
  walk(source, '')
  return output
}

const sheetsEn = sheetsOf(en)
const shapeEn = shapeOf(en)
const functionsEn = sheetsEn.filter((h): h is { path: string; value: Fn } => typeof h.value === 'function')
const textsEn = sheetsEn.filter((h): h is { path: string; value: string } => typeof h.value === 'string')

/** The function leaf at `path` of a catalog. */
const functionEn = (catalog: unknown, path: string) =>
  path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], catalog) as Fn

// ------------------------------------------------------------------------------------------------ registry

describe('language registry (§4.3)', () => {
  it('a source language is registered and the codes and the tags are not repeated', () => {
    expect(LANGUAGES.some((i) => i.code === 'en')).toBe(true)
    expect(new Set(LANGUAGES.map((i) => i.code)).size).toBe(LANGUAGES.length)
    expect(new Set(LANGUAGES.map((i) => i.bcp47)).size).toBe(LANGUAGES.length)
  })

  it.each(LANGUAGES.map((i) => i.code))('%s: catalog, endonym, BCP 47, direction, rules and source record', (code) => {
    const language = LANGUAGES.find((i) => i.code === code)!
    expect(language.catalog, 'catalog').toBeTypeOf('object')
    expect(language.endonym.trim(), 'endonym').not.toBe('')
    expect(Intl.getCanonicalLocales(language.bcp47), 'a valid, canonical BCP 47 tag').toEqual([language.bcp47])
    expect(language.bcp47.split('-')[0].toLowerCase(), 'the code is the primary subtag of the tag').toBe(code)
    expect(['ltr', 'rtl']).toContain(language.dir)
    expect(existsSync(join(FOLDER, 'rules', `${code}.test.ts`)), `Missing rules/${code}.test.ts`).toBe(true)
    if (code !== 'en') {
      expect(existsSync(join(FOLDER, 'catalogs', `${code}.source.json`)), `Missing catalogs/${code}.source.json`).toBe(true)
    }
  })

  it('every catalog in catalogs/ is registered (a loose one would not show in the selector)', () => {
    const loose = readdirSync(join(FOLDER, 'catalogs'))
      .filter((n) => /^[a-z]{2,3}(-[A-Za-z]+)?\.ts$/.test(n))
      .map((n) => n.replace(/\.ts$/, ''))
      .filter((code) => !LANGUAGES.some((i) => i.code === code))
    expect(loose, 'Catalogs that are not in languages.ts').toEqual([])
  })
})

// ------------------------------------------------------------------------------------------------ key parity

describe('key and shape parity (§4.3)', () => {
  it('walks the real catalog (otherwise the test proves nothing)', () => {
    expect(sheetsEn.length).toBeGreaterThan(700)
    expect(functionsEn.length).toBeGreaterThan(100)
  })

  it.each(translations.map((i) => i.code))('%s: exactly the paths of en, of the same kind and with the same arity', (code) => {
    const catalog = catalogOf(code)
    const shape = shapeOf(catalog)
    expect(
      Object.keys(shape)
        .filter((r) => shape[r] !== shapeEn[r])
        .map((r) => `${r}: ${shape[r]} (en: ${shapeEn[r] ?? 'missing'})`),
      `${code} has entries that en does not have, or of another kind or arity`,
    ).toEqual([])
    expect(
      Object.keys(shapeEn).filter((r) => !(r in shape)),
      `${code} is missing entries of en`,
    ).toEqual([])
    expect(containers(catalog), 'objects and array lengths').toEqual(containers(en))
  })

  it('the test sees what `satisfies` does not: a function with fewer parameters, a shorter array, an extra key', () => {
    const base = { a: 'x', b: (n: number, m: number) => `${n}${m}`, c: ['p', 'q'] }
    const bad = { a: 'x', b: (n: number) => `${n}`, c: ['p'], d: 'extra' }
    expect(shapeOf(bad)).not.toEqual(shapeOf(base))
    expect(containers(bad)).not.toEqual(containers(base))
  })
})

// ------------------------------------------------------------------------------------------------ interpolation

/** One sentinel per parameter, as text: each shows up in a sentence that interpolates it. */
const SENTINELS_TEXT = ['⟦0⟧', '⟦1⟧', '⟦2⟧', '⟦3⟧', '⟦4⟧', '⟦5⟧']
/** One distinct number per parameter, unlikely to be part of any sentence (primes around the 1000th). */
const SENTINELS_NUMBER = [7919, 7927, 7933, 7937, 7949, 7951]

/** What a function returns with those arguments (`null` if it throws or does not return text). */
function calls(f: Fn, args: unknown[]): string | null {
  try {
    const r = f(...args)
    return typeof r === 'string' ? r : null
  } catch {
    return null
  }
}

/** The parameters (by index) whose sentinel shows in the text, ignoring the separators a number may get. */
function shownParams(text: string | null, sentinels: readonly (string | number)[], arity: number): number[] {
  if (text === null) return []
  const clean = text.replace(/[\s,.  ]/g, '')
  return sentinels
    .slice(0, arity)
    .map((c, i) => [String(c), i] as const)
    .filter(([c]) => clean.includes(c))
    .map(([, i]) => i)
}

/**
 * Parameters a language may leave out of a sentence: `path#index` → reason. Empty today: every parameter that shows in
 * `en` shows in every translation.
 */
const PARAMS_NOT_SHOWN: Record<string, string> = {}

describe('interpolation (§4.3)', () => {
  it.each(translations.map((i) => i.code))('%s: every parameter that shows in en shows in the translation, with text and number sentinels', (code) => {
    const catalog = catalogOf(code)
    const missing: string[] = []
    for (const { path, value } of functionsEn) {
      const translated = functionEn(catalog, path)
      for (const [kind, sentinels] of [['text', SENTINELS_TEXT], ['number', SENTINELS_NUMBER]] as const) {
        const args = sentinels.slice(0, value.length)
        const fromEn = shownParams(calls(value, args), sentinels, value.length)
        const fromTranslation = shownParams(calls(translated, args), sentinels, value.length)
        for (const i of fromEn) {
          if (!fromTranslation.includes(i) && !(`${path}#${i}` in PARAMS_NOT_SHOWN)) {
            missing.push(`${path}: parameter ${i} (${kind} sentinel) shows in en but not in ${code}`)
          }
        }
      }
    }
    expect(missing).toEqual([])
  })

  it('the test sees something: almost every function of en shows at least one parameter', () => {
    const withParams = functionsEn.filter(
      ({ value }) => shownParams(calls(value, SENTINELS_TEXT.slice(0, value.length)), SENTINELS_TEXT, value.length).length > 0,
    )
    expect(withParams.length).toBeGreaterThan(functionsEn.length * 0.8)
  })

  it('the parameter exceptions name functions that exist', () => {
    for (const key of Object.keys(PARAMS_NOT_SHOWN)) {
      expect(functionsEn.some((f) => f.path === key.split('#')[0]), `${key} names a function that no longer exists`).toBe(true)
    }
  })

  it('the test works: it catches a parameter the translation does not use, text or number, and is not thrown off by the separator', () => {
    const two = (a: unknown, b: unknown) => `${a} of ${b}`
    const one = (a: unknown) => `${a}`
    const shown = (f: Fn, sentinels: readonly (string | number)[]) => shownParams(calls(f, sentinels.slice(0, 2)), sentinels, 2)
    expect(shown(two, SENTINELS_TEXT)).toEqual([0, 1])
    expect(shown(one, SENTINELS_TEXT)).toEqual([0])
    expect(shown(one, SENTINELS_NUMBER)).toEqual([0])
    expect(shownParams('7.919 ms', SENTINELS_NUMBER, 2)).toEqual([0])
    expect(shownParams('7,919 ms', SENTINELS_NUMBER, 2)).toEqual([0])
  })
})

// ------------------------------------------------------------------------------------------------ plurals, placeholders

/** The counts that pick each plural form of English, Spanish and of languages with more forms (Slavic, Arabic…). */
const AMOUNTS = [0, 1, 2, 3, 5, 11, 21, 100]
const MARKER = /undefined|\bNaN\b|\[object|\$\{|\{\d+\}|%[sd]/

describe('plurals and unresolved placeholders (§4.3)', () => {
  it.each(LANGUAGES.map((i) => i.code))('%s: every function returns text with 0, 1, 2, 3, 5, 11, 21 and 100, with no unresolved placeholders', (code) => {
    const catalog = catalogOf(code)
    const problems: string[] = []
    for (const { path } of functionsEn) {
      const f = functionEn(catalog, path)
      const fromEn = functionEn(en, path)
      for (const n of AMOUNTS) {
        // The count goes in every position (the first, the last, all of them); the other parameters get sentinels.
        const games = [
          Array.from({ length: f.length }, () => n),
          Array.from({ length: f.length }, (_, i) => (i === 0 ? n : SENTINELS_TEXT[i])),
          Array.from({ length: f.length }, (_, i) => (i === f.length - 1 ? n : SENTINELS_TEXT[i])),
        ]
        for (const args of games) {
          const origin = calls(fromEn, args)
          const here = calls(f, args)
          const call = `${path}(${args.join(', ')})`
          if (origin !== null && here === null) problems.push(`${call} returns no text in ${code}`)
          if (here !== null && MARKER.test(here) && !(origin !== null && MARKER.test(origin))) {
            problems.push(`${call} shows an unresolved placeholder in ${code}: “${here}”`)
          }
        }
      }
    }
    expect([...new Set(problems)]).toEqual([])
  })

  it.each(LANGUAGES.map((i) => i.code))('%s: no fixed text has unresolved placeholders', (code) => {
    const bad = sheetsOf(catalogOf(code))
      .filter((h): h is { path: string; value: string } => typeof h.value === 'string' && MARKER.test(h.value))
      .map((h) => `${h.path}: “${h.value}”`)
    expect(bad).toEqual([])
  })

  it('the test works: it recognises a `${`, an `undefined` and an `[object Object]`', () => {
    expect(['a ${x}', 'undefined ms', '[object Object]', 'NaN %', 'fine'].map((t) => MARKER.test(t))).toEqual([true, true, true, true, false])
  })
})

// ------------------------------------------------------------------------------------------------ untranslated texts

/**
 * Texts that are the same in `en` and in a translation because they are not language: units, button names of the Xbox
 * controller, board names, what is data (§1 of the catalogs' README). Closed list: path → why. A path is listed if it is
 * identical in at least one translation; the test below fails when it is identical in none.
 */
const UNTRANSLATED: Record<string, string> = {
  // The app's name: a brand, the same in every language.
  'app.name': 'the product name',
  // Symbols, units and button names: not language.
  'slots.emptyChip': 'a dash',
  'slots.gesture.unit': 'unit: ms',
  'editor.arrow': 'a symbol',
  'xboxController.parts.left_joy_up': 'an arrow',
  'xboxController.parts.left_joy_down': 'an arrow',
  'xboxController.parts.left_joy_left': 'an arrow',
  'xboxController.parts.left_joy_right': 'an arrow',
  'xboxController.parts.right_joy_up': 'an arrow',
  'xboxController.parts.right_joy_down': 'an arrow',
  'xboxController.parts.right_joy_left': 'an arrow',
  'xboxController.parts.right_joy_right': 'an arrow',
  'xboxController.parts.dpad_N': 'an arrow',
  'xboxController.parts.dpad_S': 'an arrow',
  'xboxController.parts.dpad_W': 'an arrow',
  'xboxController.parts.dpad_E': 'an arrow',
  'shortInputs.left': 'Joystick plus an arrow',
  'shortInputs.right': 'Joystick plus an arrow',
  'shortInputs.up': 'Joystick plus an arrow',
  'shortInputs.down': 'Joystick plus an arrow',
  'outputs.A': 'Xbox button name',
  'outputs.B': 'Xbox button name',
  'outputs.X': 'Xbox button name',
  'outputs.Y': 'Xbox button name',
  'outputs.left_1': 'PlayStation button name',
  'outputs.left_2': 'PlayStation button name',
  'outputs.left_3': 'PlayStation button name',
  'outputs.right_1': 'PlayStation button name',
  'outputs.right_2': 'PlayStation button name',
  'outputs.right_3': 'PlayStation button name',
  'outputs.select': 'PlayStation button name',
  'outputs.triangle': 'PlayStation button name, the same word in Catalan',
  'sensitivity.units.percent': 'unit suffix: a no-break space and %',
  'sensitivity.units.milliseconds': 'unit suffix: a no-break space and ms',
  'briefOutputs.left_bumper': 'Xbox button name: LB',
  'briefOutputs.right_bumper': 'Xbox button name: RB',
  'briefOutputs.left_trigger': 'Xbox button name: LT',
  'briefOutputs.right_trigger': 'Xbox button name: RT',
  'briefOutputs.guide': 'Xbox button name',
  // The names printed on the PS5 and Switch controllers' buttons (the map of a PS5 or Switch profile).
  'gameControllers.dualsense.outputs.left_bumper': 'PlayStation button name',
  'gameControllers.dualsense.outputs.right_bumper': 'PlayStation button name',
  'gameControllers.dualsense.outputs.left_trigger': 'PlayStation button name',
  'gameControllers.dualsense.outputs.right_trigger': 'PlayStation button name',
  'gameControllers.dualsense.outputs.Y': 'PlayStation button name, the same word in Catalan',
  'gameControllers.dualsense.briefOutputs.A': 'a PlayStation symbol',
  'gameControllers.dualsense.briefOutputs.B': 'a PlayStation symbol',
  'gameControllers.dualsense.briefOutputs.X': 'a PlayStation symbol',
  'gameControllers.dualsense.briefOutputs.Y': 'a PlayStation symbol',
  'gameControllers.dualsense.briefOutputs.left_bumper': 'PlayStation button name',
  'gameControllers.dualsense.briefOutputs.right_bumper': 'PlayStation button name',
  'gameControllers.dualsense.briefOutputs.left_trigger': 'PlayStation button name',
  'gameControllers.dualsense.briefOutputs.right_trigger': 'PlayStation button name',
  'gameControllers.dualsense.briefOutputs.left_stick': 'PlayStation button name',
  'gameControllers.dualsense.briefOutputs.right_stick': 'PlayStation button name',
  'gameControllers.dualsense.briefOutputs.start': 'PlayStation button name, printed on it',
  'gameControllers.dualsense.briefOutputs.guide': 'PlayStation button name',
  'gameControllers.switch.outputs.A': 'Switch button name, printed on it',
  'gameControllers.switch.outputs.B': 'Switch button name, printed on it',
  'gameControllers.switch.outputs.X': 'Switch button name, printed on it',
  'gameControllers.switch.outputs.Y': 'Switch button name, printed on it',
  'gameControllers.switch.outputs.left_bumper': 'Switch button name, printed on it',
  'gameControllers.switch.outputs.right_bumper': 'Switch button name, printed on it',
  'gameControllers.switch.outputs.left_trigger': 'Switch button name, printed on it',
  'gameControllers.switch.outputs.right_trigger': 'Switch button name, printed on it',
  'gameControllers.switch.briefOutputs.A': 'Switch button name, printed on it',
  'gameControllers.switch.briefOutputs.B': 'Switch button name, printed on it',
  'gameControllers.switch.briefOutputs.X': 'Switch button name, printed on it',
  'gameControllers.switch.briefOutputs.Y': 'Switch button name, printed on it',
  'gameControllers.switch.briefOutputs.left_bumper': 'Switch button name, printed on it',
  'gameControllers.switch.briefOutputs.right_bumper': 'Switch button name, printed on it',
  'gameControllers.switch.briefOutputs.left_trigger': 'Switch button name, printed on it',
  'gameControllers.switch.briefOutputs.right_trigger': 'Switch button name, printed on it',
  'gameControllers.switch.briefOutputs.back': 'a symbol printed on the button',
  'gameControllers.switch.briefOutputs.start': 'a symbol printed on the button',
  'gameControllers.switch.briefOutputs.guide': 'Switch button name, printed on it',
  'keyboard.names.escape': 'key cap, written the same in every language',
  'keyboard.names.tab': 'key cap, written the same in every language',
  'keyboard.names.insert': 'key cap, written the same in every language',
  'platforms.pc': 'platform name, written the same in every language',
  'platforms.ps5': 'platform name, written the same in every language',
  'platforms.switch': 'platform name, written the same in every language',
  'platforms.xbox': 'platform name, written the same in every language',
  // The selector name is the same on purpose: «Language · Idioma», so it can be found from any language.
  'app.languageSelector.label': 'bilingual on purpose',
  // The same word in English and in Spanish (loanwords and cognates).
  'nav.editor': 'cognate',
  'editor.title': 'cognate',
  'editor.groups.joystick': 'loanword',
  'groups.joystick': 'loanword',
  'controller.calibrate': 'loanword',
  'firmware.title': 'loanword',
  'log.level.error': 'cognate',
  'importExport.error': 'cognate',
  'demo.show': 'cognate',
  'demo.statuses.incompatible': 'cognate',
  'demo.statuses.error': 'cognate',
  'advanced.no': 'cognate',
  'sheet.surface.visual': 'cognate',
  // The same word in English and in Catalan.
  'controller.testBench.mode': 'cognate: «mode» in Catalan',
  'editor.modes.tabsLabel': 'cognate: «modes» in Catalan',
  'outputSelector.categories.mode': 'cognate: «mode» in Catalan',
  'sheet.columns.notes': 'cognate: «notes» in Catalan',
}

/** The texts of a language that are identical to `en`. */
function identical(code: string): { path: string; text: string }[] {
  const here = new Map(sheetsOf(catalogOf(code)).map((h) => [h.path, h.value]))
  return textsEn.filter((h) => here.get(h.path) === h.value).map((h) => ({ path: h.path, text: h.value }))
}

describe('untranslated (§4.3)', () => {
  it.each(translations.map((i) => i.code))('%s: no string is identical to that of en, except those of the closed list', (code) => {
    const extra = identical(code).filter((x) => !(x.path in UNTRANSLATED))
    expect(
      extra.map((x) => `${x.path}: “${x.text}”`),
      `Untranslated texts in ${code}: translate them, or list them in UNTRANSLATED with the reason`,
    ).toEqual([])
  })

  it('every exception of the list is still needed (it is identical in some translated language)', () => {
    const equal = new Set(translations.flatMap((i) => identical(i.code).map((x) => x.path)))
    expect(Object.keys(UNTRANSLATED).filter((r) => !equal.has(r)), 'Exceptions nobody needs any more').toEqual([])
  })
})
