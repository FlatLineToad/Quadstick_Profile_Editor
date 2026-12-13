// @vitest-environment node
//
// Choosing the language at start-up (translations plan §3.1, task P3): one test per step of the order, and what wins
// over what (argument over saved over system over `en`). The option already beat the variable in the core
// (`src-tauri/src/paths.rs`, `requested_language`): here both arrive as `argument`.

import { describe, expect, it } from 'vitest'
import { registeredCode, chooseInitialLanguage, systemLanguage } from './choice'

const nothing = { argument: null, saved: null }

describe('choosing the language at start-up (§3.1)', () => {
  it('step 1: --language or CONFIGURATOR_LANGUAGE wins over everything else', () => {
    const r = chooseInitialLanguage({ argument: 'es', saved: 'en' }, ['en-US'])
    expect(r).toEqual({ language: 'es', choice: 'es', fromSystem: 'en', notices: [] })
  })

  it('step 2: with no argument, the one saved in settings.json wins over the system one', () => {
    const r = chooseInitialLanguage({ argument: null, saved: 'en' }, ['es-ES', 'es'])
    expect(r).toEqual({ language: 'en', choice: 'en', fromSystem: 'es', notices: [] })
  })

  it('step 3: with no argument and nothing saved, the first of the system that the app has (by its primary subtag)', () => {
    expect(chooseInitialLanguage(nothing, ['es-MX', 'en-US'])).toEqual({ language: 'es', choice: null, fromSystem: 'es', notices: [] })
    expect(chooseInitialLanguage(nothing, ['de-DE', 'en-GB', 'es'])).toMatchObject({ language: 'en', choice: null, fromSystem: 'en' })
    // What WebView2 gave on this PC (Windows in Spanish, 2026-11-11).
    expect(chooseInitialLanguage(nothing, ['es', 'es-ES', 'en', 'en-GB', 'en-US']).language).toBe('es')
  })

  it('step 4: if the system asks for none that the app has, en (D-1)', () => {
    expect(chooseInitialLanguage(nothing, ['de-DE', 'fr'])).toEqual({ language: 'en', choice: null, fromSystem: 'en', notices: [] })
    expect(chooseInitialLanguage(nothing, [])).toMatchObject({ language: 'en', fromSystem: 'en' })
    // The core could not answer: the system's, as if nothing had been asked for.
    expect(chooseInitialLanguage(null, ['es-ES'])).toMatchObject({ language: 'es', choice: null })
  })

  it('a code the app does not have is ignored with a line for the log, and it goes on to the next step', () => {
    const r = chooseInitialLanguage({ argument: 'tlh', saved: 'es' }, ['en-US'])
    expect(r.language).toBe('es')
    expect(r.choice).toBe('es')
    expect(r.notices).toHaveLength(1)
    expect(r.notices[0]).toContain('"tlh"')
    expect(r.notices[0]).toContain('--language')

    const r2 = chooseInitialLanguage({ argument: 'tlh', saved: 'fr' }, ['es-ES'])
    expect(r2).toMatchObject({ language: 'es', choice: null, fromSystem: 'es' })
    expect(r2.notices).toHaveLength(2)
    expect(r2.notices[1]).toContain('settings.json')
    // The log is always in English (D-3).
    for (const a of r2.notices) expect(a).not.toMatch(/[áéíóúñ¿¡«»]/i)
  })

  it('empty or only spaces does not count as requested and gives no notice', () => {
    expect(chooseInitialLanguage({ argument: '  ', saved: '' }, ['es'])).toEqual({
      language: 'es',
      choice: null,
      fromSystem: 'es',
      notices: [],
    })
  })
})

describe('codes', () => {
  it('they are recognised by the primary subtag, case-insensitively', () => {
    expect(registeredCode('es')).toBe('es')
    expect(registeredCode('ES')).toBe('es')
    expect(registeredCode(' es-AR ')).toBe('es')
    expect(registeredCode('en_GB')).toBe('en')
    expect(registeredCode('fr')).toBeNull()
    expect(registeredCode('')).toBeNull()
    expect(registeredCode(null)).toBeNull()
  })

  it('the system language: the first one the app has, otherwise en', () => {
    expect(systemLanguage(['pt-BR', 'es-ES', 'en-US'])).toBe('es')
    expect(systemLanguage(['pt-BR'])).toBe('en')
    // Windows in Catalan opens the app in Catalan.
    expect(systemLanguage(['ca-ES', 'es-ES', 'en-US'])).toBe('ca')
    expect(systemLanguage(['ca'])).toBe('ca')
  })
})
