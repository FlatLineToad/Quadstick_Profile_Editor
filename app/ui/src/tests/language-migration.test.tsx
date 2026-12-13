// Translations plan, phase 3 (F3.2-F3.8): screens and dialogs read the catalog of the active language and follow a change
// without remounting. The other tests run in Spanish (`tests/setup.ts`); these change to English inside the test.
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { createDemo, type DemoOptions } from '@/api/demo'
import { CloseDialog } from '@/components/CloseDialog'
import { ControllerNotice } from '@/components/ControllerNotice'
import { ControllerSlots } from '@/components/ControllerSlots'
import { Games } from '@/screens/Games'
import { ImportExport } from '@/screens/ImportExport'
import { ShortControllerStatus } from '@/components/ControllerStatusBrief'
import { setLanguageForTests } from '@/i18n/state'
import { AppContext, createAppContext } from '@/state'
import { createTelemetrySource } from '@/logic/telemetry'
import { en } from '@/i18n/catalogs/en'
import { es } from '@/i18n/catalogs/es'

afterEach(() => {
  cleanup()
})

function context(options: DemoOptions = {}) {
  const platform = createDemo({ delay: 0, coverDelay: 0, telemetry: false, ...options })
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  return { ...createAppContext(platform, source), platform }
}

describe('F3.2: the dialogs follow the active language', () => {
  it('the close dialog changes language once open, without remounting', () => {
    const ctx = context()
    ctx.store.setState({ dialog: { kind: 'close' } })
    render(
      <AppContext.Provider value={ctx}>
        <CloseDialog />
      </AppContext.Provider>,
    )
    const goBack = screen.getByRole('button', { name: es.dialogs.close.goBack })
    goBack.focus()
    act(() => setLanguageForTests('en'))
    expect(screen.getByRole('button', { name: en.dialogs.close.goBack })).toBe(goBack)
    expect(screen.getByText(en.dialogs.close.title)).toBeInTheDocument()
    expect(goBack).toHaveFocus()
    act(() => setLanguageForTests('es'))
    expect(screen.getByText(es.dialogs.close.title)).toBeInTheDocument()
  })
})

describe('F3.3: the controller follows the active language', () => {
  it('the controller notice and its short status change language once painted', () => {
    const ctx = context()
    ctx.store.setState({ controller: { kind: 'searching' } })
    render(
      <AppContext.Provider value={ctx}>
        <ControllerNotice />
        <ShortControllerStatus />
      </AppContext.Provider>,
    )
    const title = screen.getByText(es.controllerNotice.searching.title)
    expect(screen.getByText(es.shortStatus.searching)).toBeInTheDocument()
    act(() => setLanguageForTests('en'))
    expect(screen.getByText(en.controllerNotice.searching.title)).toBe(title)
    expect(screen.getByText(en.shortStatus.searching)).toBeInTheDocument()
    act(() => setLanguageForTests('es'))
    expect(title).toHaveTextContent(es.controllerNotice.searching.title)
  })
})

describe('F3.4: profiles and slots follow the active language', () => {
  it('the «On the controller» row and its slots bar change language once painted', async () => {
    const ctx = context({ slots: true })
    const end = await ctx.store.getState().start()
    render(
      <AppContext.Provider value={ctx}>
        <ControllerSlots />
      </AppContext.Provider>,
    )
    const title = await screen.findByText(es.slots.controller.title)
    // The «free» text of the tiles comes from the catalog too.
    act(() => setLanguageForTests('en'))
    expect(screen.getByText(en.slots.controller.title)).toBe(title)
    expect(screen.getAllByText(en.slots.controller.free).length).toBeGreaterThan(0)
    act(() => setLanguageForTests('es'))
    expect(title).toHaveTextContent(es.slots.controller.title)
    end()
  })
})

describe('F3.4: the option of a profile with the same name', () => {
  it('it has its own catalog entry, without stripping prefixes from a sentence', () => {
    expect(es.slots.optionWithFile('El Faro', 'faro_2.csv')).toBe('«El Faro» (faro_2.csv)')
    expect(en.slots.optionWithFile('El Faro', 'faro_2.csv')).toBe('“El Faro” (faro_2.csv)')
  })
})

describe('F3.5 and F3.8: games, import and export and folder follow the active language', () => {
  it('the Games screen changes language once painted', async () => {
    const ctx = context()
    const end = await ctx.store.getState().start()
    render(
      <AppContext.Provider value={ctx}>
        <Games />
      </AppContext.Provider>,
    )
    const title = await screen.findByRole('heading', { name: es.games.title })
    act(() => setLanguageForTests('en'))
    expect(screen.getByRole('heading', { name: en.games.title })).toBe(title)
    expect(screen.getByRole('list', { name: en.games.gameList })).toBeInTheDocument()
    act(() => setLanguageForTests('es'))
    expect(title).toHaveTextContent(es.games.title)
    end()
  })

  it('import and export (with the profiles folder) change language once painted', async () => {
    const ctx = context()
    const end = await ctx.store.getState().start()
    render(
      <AppContext.Provider value={ctx}>
        <ImportExport />
      </AppContext.Provider>,
    )
    const title = screen.getByRole('heading', { name: es.importExport.title })
    const button = screen.getByRole('button', { name: es.importExport.choose })
    button.focus()
    act(() => setLanguageForTests('en'))
    expect(screen.getByRole('heading', { name: en.importExport.title })).toBe(title)
    expect(screen.getByRole('button', { name: en.importExport.choose })).toBe(button)
    expect(button).toHaveFocus()
    expect(screen.getByText(en.profilesFolder.text)).toBeInTheDocument()
    act(() => setLanguageForTests('es'))
    expect(title).toHaveTextContent(es.importExport.title)
    end()
  })
})
