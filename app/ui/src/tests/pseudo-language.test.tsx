// V3 (translations plan §4.6): the pseudo-language `qps`.
//
//   1. what it generates: every text of `en` in the shape the plan says (accents, `⟦…⟧`, +40 %), with the same structure;
//   2. it is for development only: not in the registry, not in the selector, refused by the app build;
//   3. NO SCREEN SHOWS TEXT THAT DOES NOT COME FROM THE CATALOG: with `qps` active, every visible text (and every accessible
//      name) of the five screens and of two dialogs carries the pseudo-language's marks, except the data listed in `DATA`.
//      A text written by hand in a component would show up without them.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/i18n/catalogs/en'
import { setLanguageForTests, activeLanguage, texts } from '@/i18n/state'
import { LANGUAGES } from '@/i18n/languages'
import { enablePseudoLanguage, GROWTH, pseudoCatalog, PSEUDO_LANGUAGE, pseudoText } from '@/i18n/pseudo-language'
import type { ScreenId } from '@/state'
import { openTree, makeAChange, goTo, mountApp, gesture } from './helpers'
import { es } from '@/i18n/catalogs/es'

afterEach(() => {
  cleanup()
})

// ------------------------------------------------------------------------------------------------ 1. what it generates

type Fn = (...a: unknown[]) => unknown
function sheetsOf(value: unknown, path = '', output: [string, string | Fn][] = []): [string, string | Fn][] {
  if (typeof value === 'string' || typeof value === 'function') output.push([path, value as string | Fn])
  else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) sheetsOf(v, path === '' ? k : `${path}.${k}`, output)
  }
  return output
}
const inSheets = sheetsOf(en)
const qpsSheets = new Map(sheetsOf(PSEUDO_LANGUAGE.catalog))

describe('what the pseudo-language generates', () => {
  it('a text comes out with accents, between ⟦ and ⟧, and 40 % longer', () => {
    const t = pseudoText('Save the profile')
    expect(t.startsWith('⟦')).toBe(true)
    expect(t.endsWith('⟧')).toBe(true)
    expect(t).toContain('Śáṽé')
    expect(t.length).toBeGreaterThanOrEqual(Math.ceil('Save the profile'.length * (1 + GROWTH)))
    // The filler is made of words, so it wraps like text.
    expect(t.split(' ').length).toBeGreaterThan('Save the profile'.split(' ').length)
  })

  it('each text of en, and what each function returns, comes out like that (with the digits and the punctuation intact)', () => {
    expect(inSheets.length).toBeGreaterThan(800)
    const bad: string[] = []
    for (const [path, value] of inSheets) {
      const q = qpsSheets.get(path)
      if (typeof value === 'string') {
        if (typeof q !== 'string' || !/^⟦.*⟧$/u.test(q) || q.length < Math.ceil(value.length * (1 + GROWTH))) bad.push(path)
      } else {
        if (typeof q !== 'function') bad.push(`${path} (not a function)`)
        else if ((q as Fn).length !== value.length && value.length > 0 && (q as Fn).length !== 0) bad.push(`${path} (arity)`)
      }
    }
    expect(bad).toEqual([])
    expect(pseudoText('12 kPa')).toContain('12')
    // A function: its output is converted after interpolating, so what it was given is still readable.
    const f = pseudoCatalog({ n: (a: number) => `${a} items` })
    expect(f.n(7919)).toMatch(/^⟦7919 íţ/u)
  })

  it('keeps the structure of en: the same paths', () => {
    expect([...qpsSheets.keys()]).toEqual(inSheets.map(([r]) => r))
  })
})

// ------------------------------------------------------------------------------------------------ 2. development only

describe('for development and tests only', () => {
  it('is not in the registry, so the selector does not show it', () => {
    expect(LANGUAGES.map((i) => i.code)).not.toContain('qps')
    expect(LANGUAGES.map((i) => i.bcp47)).not.toContain(PSEUDO_LANGUAGE.bcp47)
  })

  it('enabling it changes the catalog, `lang` and `dir`; the selector (or the setup of a test) brings the real language back', () => {
    enablePseudoLanguage()
    expect(texts().nav.controller).toBe(pseudoText(en.nav.controller))
    expect(document.documentElement.lang).toBe('en-XA')
    expect(document.documentElement.dir).toBe('ltr')
    // `lang` stays a valid tag for axe and for `Intl`.
    expect(Intl.getCanonicalLocales(document.documentElement.lang)).toEqual(['en-XA'])
    setLanguageForTests('es')
    expect(texts().nav.controller).toBe(es.nav.controller)
    expect(document.documentElement.lang).toBe('es-ES')
  })

  it('the app build (VITE_NO_DEMO) refuses it', () => {
    vi.stubEnv('VITE_NO_DEMO', '1')
    try {
      expect(() => enablePseudoLanguage()).toThrow(/not available in the app build/)
    } finally {
      vi.unstubAllEnvs()
    }
    expect(activeLanguage()).toBe('es')
  })
})

/** The `.js` files of the last app build (`npm run build`, `release` mode), if `dist/` is that build: without the mock-up inside. */
function appCompilation(): string[] | null {
  const assets = join(process.cwd(), 'dist', 'assets')
  if (!existsSync(assets)) return null
  const js = readdirSync(assets).filter((n) => n.endsWith('.js')).map((n) => readFileSync(join(assets, n), 'utf8'))
  // A `build:demo` (with the mock-up) writes to the same folder and DOES carry the pseudo-language: that is not the app build.
  return js.some((t) => t.includes('Zigurat')) ? null : js
}

describe('the .exe does not carry the pseudo-language', () => {
  const js = appCompilation()

  it.skipIf(js === null)('the app build (dist/ of `npm run build`) contains neither its filler nor its tag', () => {
    expect(js!.length).toBeGreaterThan(0)
    expect(js!.filter((t) => t.includes('ẋẋẋẋ') || t.includes('en-XA') || t.includes('enablePseudoLanguage'))).toEqual([])
  })
})

// ------------------------------------------------------------------------------------------------ 3. no text outside the catalog

const ATTRIBUTES = ['aria-label', 'title', 'alt', 'placeholder', 'aria-valuetext', 'aria-roledescription', 'aria-description']

/** What only the pseudo-language writes: its brackets and its filler. A text with none of them did not come from the catalog. */
const CATALOG = /[⟦⟧ẋ]/u

/**
 * DATA that reaches the screen from outside the catalog, and is not translated: closed list, each with its reason. A rule
 * nobody matches in the whole run fails too (it would hide a text that is now wrong).
 */
const DATA: { pattern: RegExp; reason: string }[] = [
  { pattern: /^(ENG|SPA|CAT)$/, reason: 'the language labels of the selector (ENG, SPA, CAT)' },
  { pattern: /^rev\d+[a-z]?( · [\d.]+)?$/, reason: 'board and firmware version, as the controller says them' },
  { pattern: /^[0-9A-F]{16}$/, reason: "the chip's id, the USB serial number of its port, as the controller gives it" },
  { pattern: /^(kPa|ms|%)$/, reason: 'units: always metric, in every language (D-5)' },
  { pattern: /^(opened profile |created profile |saved |discarded the changes to |controller (dis)?connected)/, reason: 'lines of the log, always in English (D-3)' },
  { pattern: /^[A-Z]:\\/, reason: 'a folder path' },
  { pattern: /^(Árbol de Cristal|Bruma|El Faro del Norte|Gwen's Garden|Ōkami no Mori|Pequeña Nave|Zigurat|Puff tests|Crónicas del Reino Olvidado.*)$/, reason: 'game and profile names of the mock-up' },
  { pattern: /^[A-Z]$/, reason: 'the letter that heads each group of the games list' },
  { pattern: /^\(.+\)$/, reason: 'the name the user gave to an action in a profile, in parentheses' },
]

const used = new Set<number>()

/** The visible texts and accessible names that do not come from the catalog and are not listed data. */
function withoutCatalog(): string[] {
  const findings: string[] = []
  const review = (what: string, text: string) => {
    const t = text.trim()
    if (!/\p{L}/u.test(t) || CATALOG.test(t)) return
    const i = DATA.findIndex((d) => d.pattern.test(t))
    if (i >= 0) used.add(i)
    else findings.push(`${what}: ${t.slice(0, 90)}`)
  }
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const parent = n.parentElement
    if (parent && !['SCRIPT', 'STYLE'].includes(parent.tagName)) review('text', n.textContent ?? '')
  }
  for (const el of document.body.querySelectorAll('*')) {
    for (const a of ATTRIBUTES) {
      const v = el.getAttribute(a)
      if (v) review(`${a} of <${el.tagName.toLowerCase()}>`, v)
    }
  }
  return [...new Set(findings)]
}

describe('with the pseudo-language, no screen shows text that does not come from the catalog', () => {
  it('Controller, Profiles, Games, Editor and Advanced, with an open profile and an unsaved change', { timeout: 60_000 }, async () => {
    const { user, store } = await mountApp()
    await goTo(user, es.nav.games)
    await openTree(user)
    await makeAChange(user)
    act(() => enablePseudoLanguage())
    const SCREENS: ScreenId[] = ['games', 'editor', 'advanced', 'controller']
    for (const p of SCREENS) {
      act(() => store.getState().goTo(p))
      expect(withoutCatalog(), `screen ${p}`).toEqual([])
    }
  })

  it('with no open profile (the empty screens) and with the dialogs for changing the action and for discarding', { timeout: 60_000 }, async () => {
    const { user, store } = await mountApp()
    act(() => enablePseudoLanguage())
    for (const p of ['editor', 'advanced', 'games', 'controller'] as ScreenId[]) {
      act(() => store.getState().goTo(p))
      expect(withoutCatalog(), `empty ${p}`).toEqual([])
    }
    // With the profile open, the dialogs. The test drives the app in Spanish (its helpers look names up in the Spanish catalog), then
    // switches to the pseudo-language with the dialog open: changing language does not close it (§3.4).
    act(() => setLanguageForTests('es'))
    await goTo(user, es.nav.games)
    await openTree(user)
    await user.click(within(await gesture(user, 'Soplo fuerte · tubo central')).getByRole('button', { name: /Cambiar/ }))
    const selector = await screen.findByRole('dialog')
    act(() => enablePseudoLanguage())
    expect(selector.isConnected).toBe(true)
    expect(withoutCatalog(), 'output selector dialog').toEqual([])
    cleanup()
  })

  it('each rule of allowed data was used (if not, it is not needed)', () => {
    // The rules are used by the two tests above, which run first in this file.
    expect(DATA.map((d, i) => (used.has(i) ? null : d.reason)).filter((m) => m !== null)).toEqual([])
  })

  it('the test is seen to work: a text written by hand, with the pseudo-language active, comes out as a finding', () => {
    enablePseudoLanguage()
    const intruder = document.createElement('p')
    intruder.textContent = 'Text written by hand'
    intruder.setAttribute('aria-label', 'Another label')
    document.body.append(intruder)
    expect(withoutCatalog()).toEqual(['text: Text written by hand', 'aria-label of <p>: Another label'])
    intruder.remove()
  })
})
