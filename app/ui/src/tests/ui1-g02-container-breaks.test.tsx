// With the font at 150 % 11 of 75 size combinations fail, and at 200 %
// 32 of 75 (Importar y exportar and Mando, the worst). The cause: the column breaks (`sm:`, `md:`, `lg:`) are
// MEDIA queries, and in a media query `rem` is always 16 px even if the root font is 24 or 32 px: they depended on the window width
// in pixels, not on the font size, and the sidebar (`13.5rem`) grows with the font and eats the window.
//
// Fix: (1) the column breaks are asked of the CONTAINER and in `rem` (`@container` + `@min-[38rem]:…`: there `rem` is the root
// font and everything scales together); (2) the sidebar collapses to an icon column (3.75 rem) when the window is narrow IN
// `rem` (`@max-[44rem]/app:…`); (3) `min-w-0` and `wrap-anywhere` so that nothing pushes its card.
//
// jsdom does no layout and evaluates no container queries, so what is tested here is (a) the structure (which classes each box carries and that
// the collapsed texts stay in the DOM with their accessible name) and (b) that Tailwind really GENERATES those rules, with the container query
// and the values requested (a misspelled class generates nothing and would not be noticed otherwise). What is
// really seen is repeated by the `tools/size-matrix.mjs` script with the window (see `pista-UI1.md`).
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compile } from '@tailwindcss/node'
import { cleanup, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { goTo, mountApp } from './helpers'

afterEach(() => cleanup())

// With a file path: in the jsdom environment, `URL` is jsdom's and `fileURLToPath` does not accept it.
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..')
const classes = (el: Element) => el.className.split(/\s+/)
const source = (path: string) => readFileSync(join(SRC, path), 'utf8')

/** The width in `rem` at which the sidebar collapses, and the icon column it ends up as. */
const FOLD = '@max-[44rem]/app'

// ---------------------------------------------------------------------------------------------------------------------
describe('G-02 (1): the sidebar folds to icons when the window is narrow in rem', () => {
  it('the app is a query container named `app` and the grid changes columns with it', async () => {
    await mountApp()
    const grid = screen.getByRole('complementary', { name: es.app.name }).parentElement!
    expect(classes(grid)).toContain('grid-cols-[13.5rem_minmax(0,1fr)]')
    expect(classes(grid)).toContain(`${FOLD}:grid-cols-[3.75rem_minmax(0,1fr)]`)
    // The container is the parent (a box cannot query its own size).
    expect(classes(grid.parentElement!)).toContain('@container/app')
  })

  it('the five sections are still buttons with their name; the text is hidden only from view in the folded bar', async () => {
    await mountApp()
    const nav = screen.getByRole('navigation', { name: es.nav.title })
    for (const name of [es.nav.controller, es.nav.games, es.nav.editor, es.nav.advanced]) {
      const button = within(nav).getByRole('button', { name })
      const caption = within(button).getByText(name)
      // Collapsed: `sr-only` (it stays in the DOM, the screen reader reads it); expanded, it is seen as always.
      expect(classes(caption)).toContain(`${FOLD}:sr-only`)
      expect(classes(button)).toContain(`${FOLD}:justify-center`)
      expect(classes(button)).toContain(`${FOLD}:px-0`)
    }
  })

  // Until the translations plan's P4 this checked «SPA» under the name: the language selector took its place (D-6).
  it('the logo stays and the name is hidden; the language selector stays, centred; the bar already says its name (`aria-label`)', async () => {
    await mountApp()
    const bar = screen.getByRole('complementary', { name: es.app.name })
    const name = within(bar).getByText(es.app.name)
    expect(classes(name)).toContain(`${FOLD}:hidden`)
    // Folded, the `<select>` stays (keyboard and screen reader), centred and without the arrow.
    const selector = within(bar).getByRole('combobox', { name: es.app.languageSelector.label })
    expect(classes(selector)).toContain(`${FOLD}:text-center`)
    expect(classes(selector)).not.toContain(`${FOLD}:hidden`)
  })

  it('the diagnostics report is still a button with its name and its help; folded, only the icon remains', async () => {
    await mountApp()
    const bar = screen.getByRole('complementary', { name: es.app.name })
    const button = within(bar).getByRole('button', { name: es.diagnostics.button })
    expect(classes(within(button).getByText(es.diagnostics.button))).toContain(`${FOLD}:sr-only`)
    expect(classes(button)).toContain(`${FOLD}:w-8`)
    expect(classes(within(bar).getByText(es.diagnostics.help))).toContain(`${FOLD}:sr-only`)
  })

  it('the controller status in the bar leaves only its icon when it is folded', async () => {
    await mountApp()
    const bar = screen.getByRole('complementary', { name: es.app.name })
    const text = within(bar).getByText(es.shortStatus.connected)
    const wrapper = text.closest('p')!.parentElement!
    expect(classes(wrapper).some((c) => c.startsWith(`${FOLD}:[&_p>span]:sr-only`))).toBe(true)
  })

  it('the «unsaved changes» notice of the bar becomes a dot on the edge of the icon (no room for one more column)', async () => {
    const { user } = await mountApp()
    await user.click(await screen.findByRole('button', { name: /^Árbol de Cristal/ }))
    await screen.findByRole('heading', { level: 1, name: 'Árbol de Cristal' })
    // Without changes there is no dot; if there were, it would have the icon-column class. It is looked at in the code (jsdom makes no changes here).
    expect(source('components/Sidebar.tsx')).toMatch(new RegExp(`pending-stripe[^"']*${FOLD.replace(/[[\]/]/g, '\\$&')}:absolute`))
  })
})

// ---------------------------------------------------------------------------------------------------------------------
describe('G-02 (2): Import and export and Controller ask the container for their columns, in rem', () => {
  it('Import and export: the container is the screen itself and the two cards go to two columns at 38 rem', async () => {
    const { user } = await mountApp()
    await goTo(user, es.nav.games)
    const card = screen.getByRole('heading', { level: 2, name: es.importExport.importTitle }).closest('section')!
    const grid = card.parentElement!
    expect(classes(grid)).toContain('@min-[38rem]:grid-cols-2')
    const screenEl = grid.parentElement!
    expect(classes(screenEl)).toContain('@container')
    // The cards can shrink below their content and break what does not fit.
    expect(classes(card)).toContain('min-w-0')
    expect(classes(screen.getByRole('heading', { level: 2, name: es.importExport.exportTitle }).closest('section')!)).toContain('min-w-0')
  })

  it('Controller: two columns (1.1 and 1) at 38 rem and the test bench from 1 to 3 columns depending on the container', async () => {
    const { user } = await mountApp()
    await goTo(user, es.nav.controller)
    const state = screen.getByRole('heading', { level: 2, name: es.controller.statusTitle }).closest('section')!
    const grid = state.parentElement!
    expect(classes(grid)).toContain('@min-[38rem]:grid-cols-[1.1fr_1fr]')
    expect(classes(grid.parentElement!)).toContain('@container')
    expect(classes(state)).toContain('min-w-0')
    const sensors = screen.getByRole('heading', { level: 2, name: es.controller.testBenchTitle }).closest('section')!
    const list = within(sensors).getAllByRole('list')[0]!
    expect(classes(list)).toEqual(expect.arrayContaining(['grid-cols-1', '@min-[22rem]:grid-cols-2', '@min-[48rem]:grid-cols-1']))
  })

  it('Controller: the board, the firmware and the name of the saved profile wrap wherever needed', async () => {
    const { user } = await mountApp()
    await goTo(user, es.nav.controller)
    const values = [...document.querySelectorAll('dl dd')]
    expect(values.length).toBeGreaterThanOrEqual(3)
    for (const dd of values) expect(classes(dd)).toEqual(expect.arrayContaining(['min-w-0', 'wrap-anywhere']))
  })

  it('in the four boxes of this track no per-window breakpoint is left (`sm:`, `md:`, `lg:`, `xl:`): they do not scale with the font', () => {
    const path = ['App.tsx', 'components/Sidebar.tsx', 'components/TestBench.tsx', 'screens/ImportExport.tsx', 'screens/Controller.tsx']
    const BREAK = /(?<![\w@-])(?:sm|md|lg|xl|2xl):[\w[]/
    for (const r of path) {
      const remain = source(r)
        .split('\n')
        .filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*') && BREAK.test(l))
      expect(remain, `${r} has per-window breakpoints`).toEqual([])
    }
  })
})

// ---------------------------------------------------------------------------------------------------------------------
describe('G-02 (3): Tailwind really generates the container rules that are asked for', () => {
  let css = ''

  beforeAll(async () => {
    const sheet = readFileSync(join(SRC, 'index.css'), 'utf8')
    const compiler = await compile(sheet, { base: SRC, onDependency() {} })
    // All the `@` «words» of the four boxes (plus the two clipping classes that carry no `@`).
    const words = new Set<string>(['overflow-clip', 'wrap-anywhere', 'min-w-0'])
    for (const r of ['App.tsx', 'components/Sidebar.tsx', 'components/TestBench.tsx', 'screens/ImportExport.tsx', 'screens/Controller.tsx']) {
      for (const m of source(r).matchAll(/[\w@\-[\]/.:,()&>%*]+/g)) if (m[0].includes('@') && m[0].length > 3) words.add(m[0])
    }
    css = compiler.build([...words])
  })

  /** The `@container …{ … }` block that contains the class, and its condition. */
  const conditionOf = (cls: string): string | null => {
    const escaped = cls.replace(/([@[\]/:.,()&>%*])/g, '\\$1')
    const i = css.indexOf(`.${escaped}`)
    if (i < 0) return null
    const opening = css.lastIndexOf('@container', i)
    return opening < 0 ? null : css.slice(opening, css.indexOf('{', opening)).trim()
  }

  it('the app container has a name and the bar folds with `width < 44rem` of THAT container', () => {
    expect(css).toContain('container-name: app')
    expect(conditionOf(`${FOLD}:grid-cols-[3.75rem_minmax(0,1fr)]`)).toBe('@container app (width < 44rem)')
    expect(conditionOf(`${FOLD}:sr-only`)).toBe('@container app (width < 44rem)')
    expect(conditionOf(`${FOLD}:hidden`)).toBe('@container app (width < 44rem)')
  })

  it('the column breakpoints of the screens are container queries in rem, not window ones', () => {
    expect(conditionOf('@min-[38rem]:grid-cols-2')).toBe('@container (width >= 38rem)')
    expect(conditionOf('@min-[38rem]:grid-cols-[1.1fr_1fr]')).toBe('@container (width >= 38rem)')
    expect(conditionOf('@min-[22rem]:grid-cols-2')).toBe('@container (width >= 22rem)')
    expect(conditionOf('@min-[48rem]:grid-cols-1')).toBe('@container (width >= 48rem)')
    expect(css).not.toMatch(/@media \(width >= (?:40|48|64)rem\)/)
  })

  it('the window clipping is `overflow: clip`, and what does not fit wraps (`overflow-wrap: anywhere`)', () => {
    expect(css).toMatch(/\.overflow-clip\s*\{\s*overflow:\s*clip;/)
    expect(css).toMatch(/\.wrap-anywhere\s*\{\s*overflow-wrap:\s*anywhere;/)
  })
})
