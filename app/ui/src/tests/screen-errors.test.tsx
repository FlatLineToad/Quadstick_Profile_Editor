import '@testing-library/jest-dom/vitest'
// The core's errors came out as they were, with internal names («sip_threshold_soft»), the
// operating-system error («os error 183») and without saying which file or what to do. Here each class is provoked from the
// screen and what is read in the alert is checked; the raw text stays in the log.
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { openTree, goTo, mountApp, clickStandalone } from './helpers'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** What the core really says when it fails (type, raw text and cause). */
const rawIo = 'could not read or write a file: Cannot create a file when that file already exists. (os error 183)'
const folderError = { kind: 'io', text: rawIo, cause: { kind: 'io', reason: 'already_exists' } }
const notAProfileError = { kind: 'profile', text: 'not a QuadStick profile: it has no «Profile» sheet', cause: { kind: 'not_a_profile' } }

/** Everything that is read in the screen's alerts. */
const alerts = () => screen.getAllByRole('alert').map((a) => a.textContent ?? '').join(' | ')

function withoutRaw(text: string) {
  expect(text).not.toMatch(/os error/)
  expect(text).not.toMatch(/«[A-Za-z]+_[A-Za-z_]+»/)
  expect(text).not.toMatch(/Profile|Preferences/)
}

describe('errors are read in the words of the screen (G-06)', () => {
  it('with the profiles folder inaccessible, opening a game talks about the folder and says where to choose another, without «os error»', async () => {
    const { user, api } = await mountApp()
    vi.spyOn(api, 'openGame').mockRejectedValue(folderError)
    await user.click(await screen.findByRole('button', { name: /^Árbol de Cristal/ }))
    await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0))
    const text = alerts()
    expect(text).toContain('la carpeta de perfiles')
    expect(text).toContain(es.importExport.title)
    withoutRaw(text)
  })

  it('the raw text of the core is not lost: it stays in the log', async () => {
    const { user, api } = await mountApp()
    vi.spyOn(api, 'openGame').mockRejectedValue(folderError)
    await user.click(await screen.findByRole('button', { name: /^Árbol de Cristal/ }))
    await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0))
    await goTo(user, es.nav.controller)
    await user.click(await screen.findByRole('button', { name: es.log.show }))
    expect(await screen.findByText(new RegExp('os error 183'))).toBeInTheDocument()
  })

  it('a standalone profile that is not a profile names which one it is (the one in the list) and says what to do', async () => {
    const { user, api } = await mountApp()
    vi.spyOn(api, 'openStandaloneProfile').mockRejectedValue(notAProfileError)
    await clickStandalone(user, 'Puff tests')
    await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0))
    const text = alerts()
    expect(text).toContain('«Puff tests»')
    expect(text).toContain('Vuelve a importar el original')
    withoutRaw(text)
  })

  it('a game whose profile is not a profile says which game it is', async () => {
    const { user, api } = await mountApp()
    vi.spyOn(api, 'openGame').mockRejectedValue(notAProfileError)
    await user.click(await screen.findByRole('button', { name: /^Árbol de Cristal/ }))
    await waitFor(() => expect(screen.getAllByRole('alert').length).toBeGreaterThan(0))
    expect(alerts()).toContain('«Árbol de Cristal»')
    withoutRaw(alerts())
  })

  it('typing a value out of range says the label of the control and the range that is seen, not the internal name', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const field = screen.getByRole('textbox', { name: 'Umbral del sorbo suave: valor' })
    await user.clear(field)
    await user.type(field, '999{Enter}')
    // The core's raw text also stays in the log (the window footer), so only what is an alert is looked at.
    await waitFor(() => expect(alerts()).toMatch(/999 no vale/))
    const text = alerts()
    withoutRaw(text)
    expect(text).toContain('«Umbral del sorbo suave»')
    // The message's range is the one seen on the control (and not the core's «between 0 and 100»).
    const slider = screen.getByRole('slider', { name: /^Umbral del sorbo suave$/ }) as HTMLInputElement
    expect(text).toContain(`entre ${slider.min} y ${slider.max} %`)
    await act(async () => undefined)
  })
})
