// The active-language store and the registry (translations plan §2.3, §2.4 and task F2.3): the catalog and the
// formatters follow the language, `lang` and `dir` of the document too, a component paints again without remounting
// (the focus stays where it was), and the tests always start in `es` (§4.1).

import { act, render, renderHook, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { en } from './catalogs/en'
import { es } from './catalogs/es'
import { ca } from './catalogs/ca'
import { startLanguage, chooseLanguage, INITIAL_LANGUAGE_WAIT_MS, setLanguage, formatters, activeLanguage, texts, useFormatters, useLanguage, useTexts } from './state'
import type { InitialLanguage } from '@/api/generated/InitialLanguage'
import { isLanguageCode, DEFAULT_LANGUAGE, LANGUAGES, language } from './languages'

describe('language registry', () => {
  it('en, es and ca, with catalog, endonym, canonical BCP 47 tag and direction', () => {
    expect(LANGUAGES.map((i) => i.code)).toEqual(['en', 'es', 'ca'])
    for (const i of LANGUAGES) {
      expect(Intl.getCanonicalLocales(i.bcp47)).toEqual([i.bcp47])
      // The code is the primary subtag of the tag (what `navigator.languages` is matched by, §3.1).
      expect(i.bcp47.split('-')[0]).toBe(i.code)
      expect(i.endonym.length).toBeGreaterThan(0)
      expect(['ltr', 'rtl']).toContain(i.dir)
    }
    expect(language('en').catalog).toBe(en)
    expect(language('es').catalog).toBe(es)
    expect(language('ca').catalog).toBe(ca)
    expect(DEFAULT_LANGUAGE).toBe('en')
  })

  it('knows which codes are registered (one from settings.json may come from a newer app)', () => {
    expect(isLanguageCode('es')).toBe(true)
    expect(isLanguageCode('en')).toBe(true)
    expect(isLanguageCode('ca')).toBe(true)
    expect(isLanguageCode('fr')).toBe(false)
    expect(isLanguageCode('')).toBe(false)
  })
})

describe('active language', () => {
  it('the tests start in es (tests/setup.ts sets it)', () => {
    expect(activeLanguage()).toBe('es')
    expect(texts()).toBe(es)
    expect(formatters().bcp47).toBe('es-ES')
  })

  it('changing it changes the catalog, the formatters and lang and dir of the document', () => {
    setLanguage('en')
    expect(activeLanguage()).toBe('en')
    expect(texts()).toBe(en)
    expect(formatters().bcp47).toBe('en-US')
    expect(document.documentElement.lang).toBe('en-US')
    expect(document.documentElement.dir).toBe('ltr')

    setLanguage('es')
    expect(texts()).toBe(es)
    expect(document.documentElement.lang).toBe('es-ES')
    expect(document.documentElement.dir).toBe('ltr')
  })

  it('a test that changes the language does not leave it to the next one (this one runs after the previous one)', () => {
    expect(activeLanguage()).toBe('es')
  })

  it('the same language always gives the same objects (stable for memo)', () => {
    const before = formatters()
    setLanguage('en')
    setLanguage('es')
    expect(formatters()).toBe(before)
  })

  it('the hooks follow the language', () => {
    const { result } = renderHook(() => ({ t: useTexts(), f: useFormatters(), language: useLanguage() }))
    expect(result.current.t).toBe(es)
    act(() => setLanguage('en'))
    expect(result.current.t).toBe(en)
    expect(result.current.f.bcp47).toBe('en-US')
    expect(result.current.language).toBe('en')
  })

  it('a component paints again in the new language without losing the focus', () => {
    function Button() {
      const t = useTexts()
      return <button type="button">{t.app.name}</button>
    }
    render(<Button />)
    const button = screen.getByRole('button', { name: es.app.name })
    button.focus()
    act(() => setLanguage('en'))
    expect(button).toHaveAccessibleName(en.app.name)
    expect(document.activeElement).toBe(button)
  })
})

// UIC-09 of the 2026-11-12 review: the start-up question to the core (`initial_language`) waits on the core's lock. If it
// does not answer soon, the app starts in the system's language instead of a blank window, and the saved language is
// applied when the answer arrives.
describe('start-up with a core that is slow to answer (UIC-09)', () => {
  it('starts in the system language after the wait, and applies the saved one when it arrives', async () => {
    vi.useFakeTimers()
    try {
      let reply!: (r: InitialLanguage) => void
      let ready = false
      const startup = startLanguage(() => new Promise<InitialLanguage>((r) => (reply = r)), ['es-ES']).then(() => (ready = true))
      await vi.advanceTimersByTimeAsync(INITIAL_LANGUAGE_WAIT_MS - 1)
      expect(ready).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await startup
      expect(ready).toBe(true)
      expect(activeLanguage()).toBe('es')
      reply({ argument: null, saved: 'en' })
      await vi.advanceTimersByTimeAsync(0)
      expect(activeLanguage()).toBe('en')
      expect(texts()).toBe(en)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a choice made with the selector in the meantime is not overridden by the late answer', async () => {
    vi.useFakeTimers()
    try {
      let reply!: (r: InitialLanguage) => void
      const startup = startLanguage(() => new Promise<InitialLanguage>((r) => (reply = r)), ['es-ES'])
      await vi.advanceTimersByTimeAsync(INITIAL_LANGUAGE_WAIT_MS)
      await startup
      chooseLanguage('es')
      reply({ argument: null, saved: 'en' })
      await vi.advanceTimersByTimeAsync(0)
      expect(activeLanguage()).toBe('es')
    } finally {
      vi.useRealTimers()
    }
  })

  it('a quick answer is applied before starting, as before', async () => {
    await startLanguage(async () => ({ argument: null, saved: 'en' }), ['es-ES'])
    expect(activeLanguage()).toBe('en')
  })

  it('a late failure leaves the system language', async () => {
    vi.useFakeTimers()
    try {
      let fail!: (e: unknown) => void
      const startup = startLanguage(() => new Promise<InitialLanguage>((_r, rej) => (fail = rej)), ['es-ES'])
      await vi.advanceTimersByTimeAsync(INITIAL_LANGUAGE_WAIT_MS)
      await startup
      fail(new Error('no core'))
      await vi.advanceTimersByTimeAsync(0)
      expect(activeLanguage()).toBe('es')
    } finally {
      vi.useRealTimers()
    }
  })
})
