// The rest on screen: the factory-profile notice, the persistent PC-copy notice, the
// «Juegos» title for screen readers only, the cover cropped to the centre, the game name in the
// replace dialog. (The advanced settings are no longer exported or imported separately: they go with the profile.)
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDemo } from '@/api/demo'
import { PcCopyNotice } from '@/components/PcCopyNotice'
import { AppContext, createAppContext } from '@/state'
import { es } from '@/i18n/catalogs/es'
import { openTree, openAdvanced, openAdvancedGroup, goTo, mountApp, gesture } from './helpers'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the «The controller is using the factory profile» notice', () => {
  const notice = () => document.querySelector<HTMLElement>('[data-region="factory"]')!

  it('it does not show if the controller is not at factory; it shows in the editor and in «Controller» when it is, with its why', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    expect(notice()).toBeEmptyDOMElement()
    await act(async () => demo.setControllerAtFactory(true))
    await waitFor(() => expect(notice()).not.toBeEmptyDOMElement())
    expect(within(notice()).getByText(es.factory.title)).toBeVisible()
    expect(within(notice()).getByText(es.factory.text)).toBeVisible()
    expect(es.factory.text).toMatch(/al editar el perfil de un juego, la prueba en vivo no refleja los cambios, porque el mando no ejecuta ese perfil/)
    expect(es.factory.text).not.toMatch(/firmware|con un juego abierto/)
    // It goes next to the «where the profile is» block (it is a notice, not an alert).
    expect(notice()).toHaveAttribute('role', 'status')
    expect(notice().previousElementSibling).toBe(document.querySelector('[data-region="profile-on-controller"]'))

    await goTo(user, es.nav.controller)
    expect(within(notice()).getByText(es.factory.title)).toBeVisible()
    await act(async () => demo.setControllerAtFactory(false))
    await waitFor(() => expect(notice()).toBeEmptyDOMElement())
  })

  it('with no profile open it is also seen in «Controller» (it shows with the controller status, not with the view of a profile)', async () => {
    const { user, demo } = await mountApp()
    await act(async () => demo.setControllerAtFactory(true))
    await goTo(user, es.nav.controller)
    expect(await screen.findByText(es.factory.title)).toBeVisible()
  })

  it('with no controller there is no factory profile to report', async () => {
    const { user, demo } = await mountApp()
    await act(async () => demo.setControllerAtFactory(true))
    await act(async () => demo.setState('searching'))
    await goTo(user, es.nav.controller)
    await screen.findByText(es.controllerNotice.searching.title)
    expect(notice()).toBeEmptyDOMElement()
  })

  it('in the editor it is not repeated when the «where the profile is» block already says the controller has no profile', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    await act(async () => demo.setControllerAtFactory(true))
    await act(async () => demo.setSaved('none'))
    await waitFor(() => expect(document.querySelector('[data-status="no_profile"]')).not.toBeNull())
    expect(notice()).toBeEmptyDOMElement()
    // With another saved profile it does.
    await act(async () => demo.setSaved('other'))
    await waitFor(() => expect(notice()).not.toBeEmptyDOMElement())
  })
})

describe('«Saved on the controller, PC copy missing»: the notice that stays', () => {
  const region = () => document.querySelector<HTMLElement>('[data-region="pc-copy"]')!

  it('it shows on every screen while the flag is set, with the reason without the user path', async () => {
    const { user, demo } = await mountApp()
    expect(region()).toBeEmptyDOMElement()
    await openTree(user)
    await act(async () => demo.setPcCopyStale(true))
    await waitFor(() => expect(region()).not.toBeEmptyDOMElement())
    expect(within(region()).getByText(es.pcCopy.title)).toBeVisible()
    expect(within(region()).getByText(es.pcCopy.text)).toBeVisible()
    for (const screen of [es.nav.controller, es.nav.advanced, es.nav.games]) {
      await goTo(user, screen)
      expect(within(region()).getByText(es.pcCopy.title), screen).toBeVisible()
    }
    expect(region()).toHaveAttribute('role', 'status')
    // It is not atomic: what changes inside is announced by itself, the title, the text and the reason are not read again.
    expect(region()).toHaveAttribute('aria-atomic', 'false')
  })

  it('saving with the PC broken leaves it in view with its reason; the notice at the top closes and this one does not', async () => {
    const { user, demo } = await mountApp()
    await act(async () => demo.setPcDiskFails(true))
    await openAdvanced(user)
    await user.click(screen.getByRole('button', { name: es.advanced.preset.button }))
    await user.click(screen.getByRole('button', { name: es.changesBar.save }))
    // The controller saves another game's profile: replacing it is confirmed.
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: es.dialogs.replace.replace }))
    await waitFor(() => expect(region()).not.toBeEmptyDOMElement())
    expect(within(region()).getByText(es.pcCopy.reason(es.errors.cause.ioOther(null)))).toBeVisible()
    // Without the user's path: neither drive-letter colons nor slashes.
    expect(region().textContent).not.toMatch(/[A-Za-z]:[\\/]/)
    // The first time the persistent notice shows up by itself: there is no other one above repeating its title.
    expect(screen.queryByText(/Falta la copia en el PC/)).toBeNull()
    expect(document.querySelector('[data-region="errors"]')?.textContent ?? '').not.toMatch(/Guardado en el mando/)
    expect(within(region()).getByText(es.pcCopy.title)).toBeVisible()
    // If it fails again with the notice already in view, a short one does appear (without the reason or the path): there is something to tell.
    await openAdvancedGroup(user, 'Joystick')
    await user.clear(screen.getByRole('textbox', { name: 'Zona muerta: valor' }))
    await user.type(screen.getByRole('textbox', { name: 'Zona muerta: valor' }), '0,4{Enter}')
    await user.click(screen.getByRole('button', { name: es.changesBar.save }))
    const short = await screen.findByText(es.pcCopy.stillOutOfDate)
    expect(short.textContent).not.toMatch(/Motivo|No se pudo leer|[A-Za-z]:[\\/]/)
    expect(within(region()).getByText(es.pcCopy.title)).toBeVisible()
  })

  it('the «Retry the copy» button shows whenever the copy is outdated; it keeps failing or brings it up to date', async () => {
    const { user, demo } = await mountApp()
    await act(async () => demo.setPcCopyStale(true))
    await waitFor(() => expect(region()).not.toBeEmptyDOMElement())
    const retry = () => within(region()).getByRole('button', { name: es.pcCopy.retry })
    // With no open profile and no changes: it can be retried.
    await user.click(retry())
    expect(await screen.findByText(es.pcCopy.stillOutOfDate)).toBeVisible()
    // It keeps failing: the notice and the button stay.
    expect(within(region()).getByText(es.pcCopy.title)).toBeVisible()
    expect(within(region()).getByText(es.pcCopy.reason(es.errors.cause.ioOther(null)))).toBeVisible()
    // With the disk fixed, it brings it up to date and the notice goes away.
    await act(async () => demo.setPcDiskFails(false))
    await user.click(retry())
    expect(await screen.findByText(es.pcCopy.upToDate)).toBeVisible()
    await waitFor(() => expect(region()).toBeEmptyDOMElement())
  })

  it('with unsaved changes the button is there too (F-02), and the text says that «Save» also retries it', async () => {
    const { user, demo } = await mountApp()
    await act(async () => demo.setPcCopyStale(true))
    await openAdvanced(user)
    await user.click(screen.getByRole('button', { name: es.advanced.preset.button }))
    await waitFor(() => expect(within(region()).getByText(es.pcCopy.withChanges)).toBeVisible())
    expect(within(region()).getByRole('button', { name: es.pcCopy.retry })).toBeEnabled()
  })

  it('«Save» with the disk already fixed brings it up to date and the notice goes away', async () => {
    const { user, demo } = await mountApp()
    await act(async () => demo.setPcCopyStale(true))
    await openAdvanced(user)
    await user.click(screen.getByRole('button', { name: es.advanced.preset.button }))
    await act(async () => demo.setPcDiskFails(false))
    await user.click(screen.getByRole('button', { name: es.changesBar.save }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: es.dialogs.replace.replace }))
    await waitFor(() => expect(region()).toBeEmptyDOMElement())
    expect(screen.queryByText(es.pcCopy.title)).toBeNull()
  })
})

describe('the «Games» screen with no title in view', () => {
  it('the title is an h1 only for screen readers', async () => {
    await mountApp()
    const h1 = await screen.findByRole('heading', { level: 1, name: es.games.title })
    expect(h1).toHaveClass('sr-only')
    expect(h1).toHaveAttribute('tabindex', '-1')
    // On the screen, «Juegos» appears only once (the sidebar button) and not as a title.
    const visible = screen.getAllByText(es.games.title).filter((el) => !el.classList.contains('sr-only'))
    expect(visible.map((el) => el.tagName)).toEqual(['SPAN'])
  })
})

describe('the covers are cropped to the centre', () => {
  it('the image fills the vertical card without distortion: object-cover and centred', async () => {
    await mountApp()
    await waitFor(() => expect(document.querySelector('img[data-cover]')).not.toBeNull())
    for (const img of document.querySelectorAll('img[data-cover]')) {
      expect(img.className).toContain('object-cover')
      expect(img.className).toContain('object-center')
    }
  })
})

describe('the replace dialog shows the game name', () => {
  it('«Gwen\'s Garden» with its apostrophe, not «Gwens Garden» (the file name)', async () => {
    const { user } = await mountApp()
    // Gwen's profile is saved (it replaces the Faro one)...
    await user.click(await screen.findByRole('button', { name: /^Gwen's Garden/ }))
    await screen.findByRole('heading', { level: 1, name: "Gwen's Garden" })
    await user.click(within(await gesture(user, 'Soplo fuerte · tubo central')).getByRole('button', { name: /Cambiar/ }))
    const selector = await screen.findByRole('dialog')
    await user.click(within(selector).getByRole('button', { name: es.outputSelector.categories.buttons }))
    await user.click(within(selector).getByRole('button', { name: /^Y(\s|$)/ }))
    await user.click(await screen.findByRole('button', { name: es.changesBar.save }))
    let dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: es.dialogs.replace.replace }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).toBeDisabled())
    // ...and when saving another, the dialog names Gwen's game.
    await goTo(user, es.nav.games)
    await openTree(user)
    await user.click(within(await gesture(user, 'Soplo fuerte · tubo central')).getByRole('button', { name: /Cambiar/ }))
    const other = await screen.findByRole('dialog')
    await user.click(within(other).getByRole('button', { name: es.outputSelector.categories.buttons }))
    await user.click(within(other).getByRole('button', { name: /^Botón Xbox(\s|$)/ }))
    await user.click(await screen.findByRole('button', { name: es.changesBar.save }))
    dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(es.dialogs.replace.text("Gwen's Garden", 'Árbol de Cristal'))
    expect(dialog).not.toHaveTextContent('Gwens Garden')
  })
})

describe('the reason of the PC-copy notice does not show the system text (round 1 of 15b; R6.7)', () => {
  it('with a path with spaces, a network one or a POSIX one in the detail, neither the user nor the folders show', async () => {
    const reasons = [
      'no se pudo escribir C:\\Users\\Ana María\\Documentos\\Perfiles\\nuevo.csv: acceso denegado',
      'no se pudo escribir \\\\servidor\\recurso\\perfiles\\nuevo.csv: sin red',
      'no se pudo escribir /home/usuario/Documentos/Perfiles/nuevo.csv: permiso denegado',
    ]
    for (const reason of reasons) {
      const ctx = createAppContext(createDemo({ delay: 0, coverDelay: 0, telemetry: false }))
      ctx.store.setState({ pcCopyStale: true, copyCause: { kind: 'io', reason: 'permission_denied', detail: reason } })
      render(
        <AppContext.Provider value={ctx}>
          <PcCopyNotice />
        </AppContext.Provider>,
      )
      const text = document.querySelector('[data-region="pc-copy"]')!.textContent ?? ''
      // The reason is the catalog's (the operating system's text, with its paths, only goes to the log).
      expect(text).toContain(es.pcCopy.reason(es.errors.cause.ioNoPermission(null)))
      expect(text).not.toMatch(/Ana|Users|usuario|servidor|recurso|home|Documentos|nuevo\.csv/)
      cleanup()
    }
  })
})
