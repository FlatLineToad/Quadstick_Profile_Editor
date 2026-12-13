// The DRY-RUN test of the size-matrix script (`tools/size-matrix.mjs`).
//
// The script measures with the real window (DevTools): 360 combinations of screen × monitor × scale × font size by the two ways of giving
// large text, plus the individual layout checks (sidebar, field error, overlay notice, high-contrast bars, min text, table targets). There is no window here, so what is tested is what can be tested without
// one, so that the day it is launched it does not fail because of a typo in the script itself:
//   1. the pure part: the combinations (60 per font size and method), the window formula, the two criteria, the summary and the arguments;
//   2. that the texts the script searches for are still those of the Spanish catalog (`i18n/catalogs/es.ts`);
//   3. the ENTIRE script over the real app mounted in jsdom, with a fake session that implements the same as the real one (evaluate in the
//      page, keys, typing, viewport…) over the jsdom DOM. jsdom does no layout, so every measurement comes out as 0; what is
//      checked is that each selector finds what it looks for, that no step throws an exception and that the shape of what is returned is the expected one.
// The real figures (0/75 at 150 % and 200 %, with each method) only come out with the window: `pista-UI1.md`, «Guion con ventana».
import { cleanup } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { mountApp } from './helpers'
// @ts-expect-error JavaScript module from tools, no types
import * as script from '../../tools/size-matrix.mjs'

afterEach(() => cleanup())

describe('size matrix: the pure part', () => {
  it('there are 180 combinations per method, 60 per font size, in the order screen → font size → monitor → scale', () => {
    for (const method of ['A', 'B']) {
      const all = script.combinations(method)
      expect(all).toHaveLength(180)
      for (const text of [1, 1.5, 2]) expect(all.filter((c: { text: number }) => c.text === text)).toHaveLength(60)
      expect(new Set(all.map((c: { screen: string }) => c.screen))).toEqual(new Set(script.SCREENS))
      expect(all[0]).toMatchObject({ method: method, screen: 'Mando', text: 1, physical: '1366x768', scale: 1, w: 1366, h: 688 })
      expect(all[1]).toMatchObject({ screen: 'Mando', text: 1, physical: '1366x768', scale: 1.25 })
      expect(all[15]).toMatchObject({ screen: 'Mando', text: 1.5, physical: '1366x768', scale: 1 })
    }
    expect(script.combinations('A', { texts: [1.5, 2] })).toHaveLength(120)
    expect(script.combinations('A', { screens: ['Editor'], physicalSizes: [[1366, 768]], scales: [1], texts: [1] })).toHaveLength(1)
  })

  it('the CSS window comes from the formula of the starting matrix (minimums 900×600 and 80 px for the title bar and the taskbar)', () => {
    expect(script.cssWindow(1366, 768, 1)).toEqual({ w: 1366, h: 688 })
    expect(script.cssWindow(1366, 768, 2)).toEqual({ w: 900, h: 600 })
    expect(script.cssWindow(1920, 1080, 1.25)).toEqual({ w: 1536, h: 800 })
    expect(script.cssWindow(2560, 1440, 2)).toEqual({ w: 1280, h: 680 })
    expect(script.cssWindow(1920, 1080, 2)).toEqual({ w: 960, h: 600 })
  })

  const good = { method: 'A', text: 1, screen: 'Mando', overlaps: 0, overflows: 0, outside: 0, scrolling: 0, scrollH: false, asideHorizontal: false, lastButtonTruncated: false, scrolled: [] as string[] }

  it('the V6 criterion looks at overlaps, overflows, out-of-bounds and the screen that scrolls sideways; the strict one adds what G-01 and G-07 ask for', () => {
    expect(script.isBad(good)).toBe(false)
    expect(script.isBadStrict(good)).toBe(false)
    for (const defaultValue of [{ overlaps: 1 }, { overflows: 1 }, { outside: 1 }, { scrollH: true }]) {
      expect(script.isBad({ ...good, ...defaultValue }), JSON.stringify(defaultValue)).toBe(true)
      expect(script.isBadStrict({ ...good, ...defaultValue }), JSON.stringify(defaultValue)).toBe(true)
    }
    for (const defaultValue of [{ scrolling: 2 }, { asideHorizontal: true }, { lastButtonTruncated: true }, { scrolled: ['div'] }]) {
      expect(script.isBad({ ...good, ...defaultValue }), JSON.stringify(defaultValue)).toBe(false)
      expect(script.isBadStrict({ ...good, ...defaultValue }), JSON.stringify(defaultValue)).toBe(true)
    }
  })

  it('the summary counts per method and font size with the two criteria, shows the baseline and says whether the goal is met', () => {
    const rows = [
      { ...good, text: 1 },
      { ...good, text: 1.5, overlaps: 2 },
      { ...good, text: 1.5, screen: 'Editor', scrolling: 1 },
      { ...good, method: 'B', text: 2, screen: 'Editor', lastButtonTruncated: true },
    ]
    const r = script.summarize(rows)
    expect(r.A[1]).toMatchObject({ total: 1, v6: 0, strict: 0 })
    expect(r.A[1.5]).toMatchObject({ total: 2, v6: 1, strict: 2, byScreen: { Mando: 1, Editor: 1 } })
    expect(r.B[2]).toMatchObject({ total: 1, v6: 0, strict: 1 })
    const { text, ok } = script.summaryText(rows, [{ id: 'G-01', name: 'test', ok: false, detail: 'something' }])
    expect(ok).toBe(false)
    expect(text).toContain('baseline 11')
    expect(text).toContain('BAD  G-01 test — something')
    expect(text).toContain('GOAL NOT MET')
    expect(script.summaryText([{ ...good }], [{ id: 'G-10', name: 'x', ok: true, detail: '' }])).toMatchObject({ ok: true })
  })

  it('the baseline is that of the V6 verification (A: 11 and 32; B: 1 and 22)', () => {
    expect(script.BASELINE).toEqual({ A: { 1: 0, 1.5: 11, 2: 32 }, B: { 1: 0, 1.5: 1, 2: 22 } })
  })

  it('the arguments: default values, narrowing and rejecting what is unknown', () => {
    expect(script.readArguments([])).toMatchObject({ dryRun: false, methods: ['A', 'B'], texts: null, readings: 2, game: 'Disco Elysium', only: null })
    expect(script.readArguments(['--dry-run', '--methods', 'b', '--texts', '1.5,2', '--only', 'matrix', '--readings', '1'])).toMatchObject({ dryRun: true, methods: ['B'], texts: [1.5, 2], only: 'matrix', readings: 1 })
    expect(() => script.readArguments(['--methods', 'C'])).toThrow(/method/)
    expect(() => script.readArguments(['--texts', '3'])).toThrow(/font size/)
    expect(() => script.readArguments(['--only', 'nothing'])).toThrow(/--only/)
    expect(() => script.readArguments(['--exe'])).toThrow(/missing/)
    expect(() => script.readArguments(['--odd'])).toThrow(/unknown/)
    expect(script.plan(script.readArguments(['--dry-run']))).toContain('180 combinations (60 per font size)')
  })
})

describe('size matrix: the texts it searches for are those of the interface', () => {
  it('screens of the sidebar and buttons of «Mando»', () => {
    expect(script.SCREENS).toEqual([es.nav.controller, es.nav.games, es.nav.editor, es.nav.advanced])
    expect(script.SEARCHED_TEXTS).toEqual({ zero: es.controller.zero, calibrate: es.controller.calibrate, nav: es.nav.title })
  })
})

// --- The whole script, over the real app in jsdom ---------------------------------------------------------------------------

/** A session with the same shape as the real one (`launch`), over the jsdom DOM: no layout, no DevTools. */
function dryRunSession() {
  const calls: string[] = []
  const tabbable = () =>
    [...document.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select,textarea,summary,[tabindex]:not([tabindex="-1"])')]
  // Like WebView2 (Chromium): Tab goes on from the last element that had the focus, even after `blur()` (its «sequential
  // focus navigation starting point»), not from the top of the page. A section change leaves the focus on the screen's title.
  let startingPoint: Element | null = null
  const remember = (e: FocusEvent) => {
    startingPoint = e.target as Element
  }
  document.addEventListener('focus', remember, true)
  return {
    calls,
    wait: () => new Promise<void>((r) => setTimeout(r, 1)),
    // The same as `Runtime.evaluate` with `awaitPromise`: it is evaluated in the page's global scope.
    // oxlint-disable-next-line no-eval
    ev: async (expression: string) => await (0, eval)(expression),
    viewport: async (width: number, height: number, scale: number) => void calls.push(`viewport ${width}x${height}@${scale}`),
    removeViewport: async () => void calls.push('removeViewport'),
    setFontSizes: async (standard: number, fixed: number) => void calls.push(`font ${standard}/${fixed}`),
    forcedColors: async (on: boolean) => void calls.push(`forcedColors ${on}`),
    key: async (key: string) => {
      calls.push(`key ${key}`)
      if (key === 'Tab') {
        const list = tabbable()
        const active = document.activeElement
        const from = active && active !== document.body ? active : startingPoint
        // The first one after `from` in document order; past the last one, back to the first.
        const next = from && from !== document.body ? list.find((el) => from.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) : list[0]
        ;(next ?? list[0])?.focus()
      } else {
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      }
    },
    typeText: async (text: string) => {
      const field = document.activeElement as HTMLInputElement
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    },
    wheel: async () => void calls.push('wheel'),
    capture: async (path: string) => void calls.push(`capture ${path}`),
    close: async () => {},
  }
}

describe('size matrix: the whole script over the app in jsdom', () => {
  const actBefore = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT
  beforeAll(() => {
    // The fake session changes the DOM outside `act`, like the real window: no React warning for it.
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false
    // jsdom knows nothing about text boxes, `checkVisibility`, `scrollIntoView` or `matchMedia`: the minimum so that `reviewLayout` and high contrast do not fall over.
    Element.prototype.checkVisibility ??= () => true
    Element.prototype.scrollIntoView ??= () => {}
    Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList
    Range.prototype.getBoundingClientRect ??= () => new DOMRect()
    window.matchMedia ??= (() => ({ matches: false })) as unknown as typeof window.matchMedia
  })
  afterAll(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = actBefore
    document.documentElement.style.removeProperty('font-size')
  })

  it('a reduced matrix and all the separate tests run to the end, without exceptions and with the expected shape', async () => {
    await mountApp()
    const s = dryRunSession()
    const { rows, tests } = await script.execute(s, {
      game: 'Árbol de Cristal',
      readings: 1,
      filter: { texts: [1.5], physicalSizes: [[1366, 768]], scales: [1, 2] },
    })

    // 2 methods × 4 screens × 1 font size × 1 monitor × 2 scales
    expect(rows).toHaveLength(16)
    expect(new Set(rows.map((f: { screen: string }) => f.screen))).toEqual(new Set(script.SCREENS))
    for (const f of rows) {
      expect(f).toMatchObject({ overlaps: 0, overflows: 0, outside: 0, scrolling: 0, scrollH: false, asideHorizontal: false, lastButtonTruncated: false, scrolled: [] })
      expect(['1366x688', '900x600']).toContain(f.cssWindow)
    }
    expect(script.summarize(rows).A[1.5]).toMatchObject({ total: 8, v6: 0, strict: 0 })

    // No separate test has fallen over: the shape of what is returned is the expected one, and those jsdom can decide, are right.
    expect(tests.map((p: { id: string }) => p.id).sort()).toEqual(['G-01', 'G-01', 'G-03', 'G-03', 'G-08', 'G-10', 'G-14', 'G-18'])
    for (const p of tests) {
      expect(typeof p.ok, p.id).toBe('boolean')
      expect(p.detail ?? '', p.id).not.toContain('exception')
    }
    const g01 = tests.filter((p: { id: string }) => p.id === 'G-01')
    for (const p of g01) for (const v of p.data) expect(v, v.win).toMatchObject({ reached: true, withoutScrolling: true, noHorizontalBar: true })
    const g03 = tests.filter((p: { id: string }) => p.id === 'G-03')
    for (const p of g03) {
      expect(p.data).toHaveLength(9)
      for (const v of p.data) expect(v, `${v.text} at ${v.width}`).toMatchObject({ exited: true, overlaps: 0, overflows: 0, outside: 0 })
    }
    const g10 = tests.find((p: { id: string }) => p.id === 'G-10')
    expect(g10.data.samples).toHaveLength(7)
    expect(g10.data.samples.some((m: { notice: boolean }) => m.notice)).toBe(true)

    // The session received what it had to receive: the two ways of giving large text, the two Tab windows and high contrast.
    expect(s.calls).toEqual(expect.arrayContaining(['font 16/13', 'font 24/20', 'font 32/26', 'viewport 911x600@1.5', 'viewport 1366x688@1', 'viewport 900x760@1', 'forcedColors true', 'forcedColors false', 'wheel']))
    expect(s.calls.filter((l) => l === 'key Tab').length).toBeGreaterThan(0)
    // And it leaves everything as it found it.
    expect(document.documentElement.style.fontSize).toBe('')
    expect(s.calls.at(-1)).toBe('removeViewport')
  }, 120_000)

  it('«--only matrix» runs no separate tests and «--only tests» does not walk the matrix', async () => {
    await mountApp()
    const s = dryRunSession()
    const filter = { texts: [1], physicalSizes: [[1366, 768]], scales: [1], screens: ['Mando'] }
    const onlyMatrix = await script.execute(s, { game: 'Árbol de Cristal', readings: 1, filter: filter, methods: ['A'], only: 'matrix' })
    expect(onlyMatrix.rows).toHaveLength(1)
    expect(onlyMatrix.tests).toEqual([])
    cleanup()
    await mountApp()
    const onlyTests = await script.execute(dryRunSession(), { game: 'Árbol de Cristal', readings: 1, filter: filter, methods: ['A'], only: 'tests' })
    expect(onlyTests.rows).toEqual([])
    expect(onlyTests.tests.length).toBeGreaterThan(0)
  }, 120_000)
})
