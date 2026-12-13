// Translations plan, task F3.1: the skeleton of the app (notices, sidebar, log, error screen) reads the catalog of the
// active language, and what is already on screen follows a language change without remounting (§2.4, §3.4).
// The other tests run in Spanish (`tests/setup.ts`); these change to English inside the test and back.
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { createDemo } from '@/api/demo'
import { Notices } from '@/components/Notices'
import { Sidebar } from '@/components/Sidebar'
import { Log } from '@/components/Log'
import { ErrorScreen } from '@/components/ErrorScreen'
import { setLanguageForTests, texts } from '@/i18n/state'
import { composeNotice, AppContext, createAppContext } from '@/state'
import { createTelemetrySource } from '@/logic/telemetry'
import { en } from '@/i18n/catalogs/en'
import { es } from '@/i18n/catalogs/es'

afterEach(() => {
  cleanup()
})

function context() {
  const platform = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  return { ...createAppContext(platform, source), platform }
}

describe('F3.1: the skeleton follows the active language', () => {
  it('a notice the store queued changes language once shown, without remounting', async () => {
    const ctx = context()
    const end = await ctx.store.getState().start()
    render(
      <AppContext.Provider value={ctx}>
        <Notices />
      </AppContext.Provider>,
    )
    // A real notice from the store (export with no profile open), not one written by hand.
    await act(() => ctx.store.getState().exportProfile('csv'))
    const alert = screen.getByRole('alert')
    const paragraph = within(alert).getByText(es.importExport.exportNoProfile)
    // The store keeps a function of the catalog, not the finished words.
    expect(typeof ctx.store.getState().notice?.text).toBe('function')
    act(() => setLanguageForTests('en'))
    expect(within(alert).getByText(en.importExport.exportNoProfile)).toBe(paragraph)
    expect(within(alert).getByRole('button', { name: en.notices.close })).toBeVisible()
    act(() => setLanguageForTests('es'))
    expect(paragraph).toHaveTextContent(es.importExport.exportNoProfile)
    end()
  })

  it('composeNotice composes with the catalog it is given, and leaves a fixed core text as it is', () => {
    const text = (t: typeof en) => t.notices.saved('Perfil 1')
    expect(composeNotice(text, en)).toBe(en.notices.saved('Perfil 1'))
    expect(composeNotice(text, texts())).toBe(es.notices.saved('Perfil 1'))
    expect(composeNotice('the controller does not reply', en)).toBe('the controller does not reply')
  })

  it('the sidebar changes its sections and its caption without losing focus', () => {
    const ctx = context()
    render(
      <AppContext.Provider value={ctx}>
        <Sidebar />
      </AppContext.Provider>,
    )
    const games = screen.getByRole('button', { name: es.nav.games })
    games.focus()
    act(() => setLanguageForTests('en'))
    expect(screen.getByRole('navigation', { name: en.nav.title })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: en.nav.games })).toBe(games)
    expect(games).toHaveFocus()
    act(() => setLanguageForTests('es'))
    expect(screen.getByRole('button', { name: es.nav.games })).toBe(games)
  })

  it('the log: the interface follows the active language and the text of each line carries its own `lang`', () => {
    const ctx = context()
    ctx.store.setState({ log: [{ id: 1, time: '10:00:00', level: 'warn', text: 'a line from the core' }] })
    render(
      <AppContext.Provider value={ctx}>
        <Log />
      </AppContext.Provider>,
    )
    expect(screen.getByText('a line from the core')).toHaveAttribute('lang', 'en')
    act(() => setLanguageForTests('en'))
    expect(screen.getByRole('region', { name: en.log.title })).toBeInTheDocument()
    expect(screen.getByText(en.log.level.warn)).toBeInTheDocument()
    // The entry is not translated: it stays as written, with the language it was written in.
    expect(screen.getByText('a line from the core')).toHaveAttribute('lang', 'en')
  })

  it('the error screen composes the detail and the button in the active language', () => {
    render(<ErrorScreen title="x" detail="something failed" />)
    expect(screen.getByRole('button', { name: es.errors.reload })).toBeVisible()
    act(() => setLanguageForTests('en'))
    expect(screen.getByRole('button', { name: en.errors.reload })).toBeVisible()
    expect(screen.getByText(en.errors.details('Something failed'))).toBeInTheDocument()
  })
})
