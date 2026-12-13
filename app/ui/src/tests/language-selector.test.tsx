// Translations plan, phase 7: choosing the language at start-up (P3), the selector (P4) and changing language while
// running without losing anything (P5). The other tests run in Spanish (`tests/setup.ts`, whose «system» is Spanish
// too); these change language inside the test.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import axe from 'axe-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Root } from '@/Root'
import type { CoreError } from '@/api/generated/CoreError'
import { en } from '@/i18n/catalogs/en'
import { es } from '@/i18n/catalogs/es'
import { startLanguage, chooseLanguage, activeLanguage, takeLanguageNotices } from '@/i18n/state'
import type { ScreenId } from '@/state'
import { openTree, row, makeAChange, goTo, mountApp } from './helpers'

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
})

const selector = () => screen.getByRole('combobox', { name: es.app.languageSelector.label })
const bar = (name = es.app.name) => screen.getByRole('complementary', { name })

describe('P3: the language is chosen before the first paint', () => {
  it('with nothing requested or saved, the system one (here, Spanish)', async () => {
    await startLanguage(async () => ({ argument: null, saved: null }), ['es-ES'])
    expect(activeLanguage()).toBe('es')
    expect(document.documentElement.lang).toBe('es-ES')
    await startLanguage(async () => ({ argument: null, saved: null }), ['de-DE'])
    expect(activeLanguage()).toBe('en')
    expect(document.documentElement.lang).toBe('en-US')
    expect(document.documentElement.dir).toBe('ltr')
  })

  it('the one requested at start-up beats the saved one, and the saved one beats the system one', async () => {
    await startLanguage(async () => ({ argument: 'en', saved: 'es' }), ['es-ES'])
    expect(activeLanguage()).toBe('en')
    await startLanguage(async () => ({ argument: null, saved: 'en' }), ['es-ES'])
    expect(activeLanguage()).toBe('en')
  })

  it('if the core does not reply, the system one, with a line for the log', async () => {
    await startLanguage(() => Promise.reject(new Error('no core')), ['es-ES'])
    expect(activeLanguage()).toBe('es')
    expect(takeLanguageNotices()).toHaveLength(1)
    expect(takeLanguageNotices()).toEqual([])
  })

  it('a code the app does not have ends up in the app log, in English', async () => {
    await startLanguage(async () => ({ argument: 'tlh', saved: null }), ['es-ES'])
    const { store } = await mountApp()
    await waitFor(() => {
      const lines = store.getState().log.filter((l) => l.level === 'warn' && l.text.includes('"tlh"'))
      expect(lines).toHaveLength(1)
    })
  })

  it('the mock-up: ?lang=en in the address does what --language en does in the app', async () => {
    window.history.replaceState(null, '', '/?lang=en')
    render(<Root />)
    expect(await screen.findAllByText(en.shortStatus.connected)).not.toHaveLength(0)
    expect(document.documentElement.lang).toBe('en-US')
    expect(screen.getByRole('navigation', { name: en.nav.title })).toBeInTheDocument()
    // The selector shows the language asked for, not «System».
    expect(screen.getByRole('combobox', { name: en.app.languageSelector.label })).toHaveValue('en')
  })

  it('the mock-up with nothing in the address follows the browser (in the tests, Spanish)', async () => {
    render(<Root />)
    expect(await screen.findAllByText(es.shortStatus.connected)).not.toHaveLength(0)
    expect(document.documentElement.lang).toBe('es-ES')
    expect(selector()).toHaveValue('es')
  })
})

describe('P4: the language selector', () => {
  it('it is under the app name, with its fixed accessible name and each option in its own language', async () => {
    await mountApp()
    const s = within(bar()).getByRole('combobox', { name: es.app.languageSelector.label })
    expect(es.app.languageSelector.label).toBe(en.app.languageSelector.label)
    const options = within(s).getAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual(['ENG', 'SPA', 'CAT'])
    expect(options.map((o) => o.getAttribute('lang'))).toEqual(['en-US', 'es-ES', 'ca'])
    expect(s).toHaveValue('es')
    // Right after the name, in the same box (where «SPA» was, D-6).
    const name = within(bar()).getByText(es.app.name)
    expect(name.parentElement).toBe(s.parentElement!.parentElement)
  })

  it('on choosing another, the whole window changes on the fly, focus stays on the selector and it is saved', async () => {
    const { user, api } = await mountApp()
    const save = vi.spyOn(api, 'setLanguage')
    const s = selector()
    await user.selectOptions(s, 'en')
    expect(activeLanguage()).toBe('en')
    expect(document.documentElement.lang).toBe('en-US')
    expect(screen.getByRole('navigation', { name: en.nav.title })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: en.app.languageSelector.label })).toBe(s)
    expect(s).toHaveFocus()
    expect(s).toHaveValue('en')
    // The polite live region says it, in the new language.
    const live = within(bar(en.app.name)).getByText(en.app.languageSelector.changed('English'))
    expect(live).toHaveAttribute('aria-live', 'polite')
    expect(save).toHaveBeenLastCalledWith('en')
    expect(await api.initialLanguage()).toEqual({ argument: null, saved: 'en' })
  })

  it('if it cannot be saved, the language still changes for the session and a notice says so in the new language', async () => {
    const { user, api } = await mountApp()
    const failure: CoreError = { kind: 'io', text: 'disk full' }
    vi.spyOn(api, 'setLanguage').mockRejectedValueOnce(failure)
    await user.selectOptions(selector(), 'en')
    expect(activeLanguage()).toBe('en')
    expect(await screen.findByText(en.app.languageSelector.notSaved)).toBeInTheDocument()
  })

  it('axe finds nothing in the sidebar, in Spanish and in English', async () => {
    const { user } = await mountApp()
    const review = async (where: string, name: string) => {
      const r = await axe.run(bar(name))
      expect(r.violations.map((v) => `${where}: ${v.id} ${v.nodes.map((n) => n.html).join(' ')}`)).toEqual([])
    }
    await review('es', es.app.name)
    await user.selectOptions(selector(), 'en')
    await review('en', en.app.name)
  })
})

describe('P5: changing language loses nothing', () => {
  const SCREENS: ScreenId[] = ['games', 'editor', 'advanced', 'controller']

  it('on each screen, with an unsaved change, the change and the screen stay', { timeout: 30_000 }, async () => {
    const { user, store } = await mountApp()
    await goTo(user, es.nav.games)
    await openTree(user)
    await makeAChange(user)
    const s = selector()
    for (const p of SCREENS) {
      act(() => store.getState().goTo(p))
      await user.selectOptions(s, 'en')
      expect(store.getState().screen, p).toBe(p)
      expect(store.getState().hasChanges, p).toBe(true)
      expect(s, p).toHaveFocus()
      // The screen's button in the sidebar, now in English and still the current one.
      const nav = screen.getByRole('navigation', { name: en.nav.title })
      const nameEn = { controller: en.nav.controller, games: en.nav.games, editor: en.nav.editor, advanced: en.nav.advanced }[p]
      expect(within(nav).getByRole('button', { name: nameEn }), p).toHaveAttribute('aria-current', 'page')
      await user.selectOptions(s, 'es')
      expect(store.getState().hasChanges, p).toBe(true)
    }
    // Back in the editor, the change is still there.
    act(() => store.getState().goTo('editor'))
    expect(screen.getByText(es.changesBar.pending)).toBeInTheDocument()
  })

  it('with a dialog open, the dialog stays open, with focus where it was, and the unsaved change remains', async () => {
    const { user, store } = await mountApp()
    await goTo(user, es.nav.games)
    await openTree(user)
    await makeAChange(user)
    await user.click(within(row('Soplo fuerte · tubo central')).getByRole('button', { name: /Cambiar/ }))
    const dialog = await screen.findByRole('dialog')
    const withFocus = document.activeElement
    expect(dialog.contains(withFocus)).toBe(true)
    act(() => chooseLanguage('en'))
    expect(screen.getByRole('dialog')).toBe(dialog)
    expect(document.activeElement).toBe(withFocus)
    expect(within(dialog).getByRole('button', { name: en.outputSelector.categories.buttons })).toBeInTheDocument()
    expect(store.getState().hasChanges).toBe(true)
    act(() => chooseLanguage('es'))
    expect(screen.getByRole('dialog')).toBe(dialog)
  })
})
