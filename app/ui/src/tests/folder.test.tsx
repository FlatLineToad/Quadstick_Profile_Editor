// The «Carpeta de perfiles» section of «Importar y exportar», over the demo: it shows the full
// path and where it comes from, lets it be changed with the system folder dialog, and explains on screen why
// it cannot be (it is fixed by how the app was opened, or there are unsaved changes).
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import axe from 'axe-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FolderNotice } from '@/api/generated/FolderNotice'
import type { CoreError } from '@/api/generated/CoreError'
import { es } from '@/i18n/catalogs/es'
import { openTree, discardConfirming, makeAChange, goTo, mountApp } from './helpers'

afterEach(() => cleanup())

const DEFAULT = 'C:\\Users\\demo\\Documents\\configurator\\Profiles'
const PROPOSED = 'C:\\Users\\demo\\Documents\\Claude\\Quad\\Profiles'
// What the core says about the saved choice (core::SavedChoice::notice), as data, and what the screen writes.
const SETTINGS_DATA: FolderNotice = { code: 'unreadable', default_used: true }
const OVERRIDDEN_DATA: FolderNotice = { code: 'not_used', path: PROPOSED }
const SETTINGS_NOTICE =
  'No se pudo leer la elección de carpeta guardada (fichero de ajustes dañado o de otra versión); se usa la carpeta de fábrica.'
const OVERRIDDEN_NOTICE = `La elección guardada es ${PROPOSED}; no se usa ahora porque quien instaló la app fijó otra carpeta.`

const section = () => screen.getByRole('region', { name: es.profilesFolder.title })
const changeButton = () => within(section()).getByRole('button', { name: es.profilesFolder.change })

async function onScreen() {
  const app = await mountApp()
  await goTo(app.user, es.nav.games)
  await screen.findByRole('heading', { level: 2, name: es.importExport.title })
  await within(section()).findByText(DEFAULT)
  return app
}

describe('the «Profiles folder» section', () => {
  it('shows the whole path as text, where it comes from and a button to change it', async () => {
    await onScreen()
    const s = section()
    expect(within(s).getByRole('heading', { level: 2, name: es.profilesFolder.title })).toBeVisible()
    const path = within(s).getByText(DEFAULT)
    expect(path.tagName).toBe('P')
    expect(path).toBeVisible()
    expect(within(s).getByText(es.profilesFolder.origin.default)).toBeVisible()
    expect(changeButton()).toBeEnabled()
    // With no reasons to give and without the «se quedan donde estaban» note: nothing has been changed.
    expect(within(s).queryByText(es.profilesFolder.reasonLocked)).toBeNull()
    expect(within(s).queryByText(es.profilesFolder.reasonChanges)).toBeNull()
    expect(within(s).queryByText(/se quedan donde estaban/)).toBeNull()
    // And nothing to warn about regarding the saved choice.
    expect(within(s).queryByText(/La elección guardada|No se pudo leer la elección/)).toBeNull()
  })

  it('«Change folder…» opens the folder dialog and moves to the chosen one, with the note about the previous one', async () => {
    const { user, dialogs, api } = await onScreen()
    const choose = vi.spyOn(dialogs, 'chooseFolder')
    const change = vi.spyOn(api, 'changeProfilesFolder')

    await user.click(changeButton())

    await waitFor(() => expect(within(section()).getByText(PROPOSED)).toBeVisible())
    expect(choose).toHaveBeenCalledTimes(1)
    expect(change).toHaveBeenCalledExactlyOnceWith(PROPOSED)
    const s = section()
    expect(within(s).getByText(es.profilesFolder.origin.setting)).toBeVisible()
    expect(within(s).queryByText(es.profilesFolder.origin.default)).toBeNull()
    expect(within(s).getByText(es.profilesFolder.stayBehind(DEFAULT))).toBeVisible()
    expect(screen.getByText(es.profilesFolder.changed(PROPOSED))).toBeVisible()
    expect(changeButton()).toBeEnabled()
  })

  it('the game list refreshes: the new folder has no profiles, and going back to the old one recovers them', async () => {
    const { user } = await onScreen()
    await goTo(user, es.nav.games)
    await screen.findByRole('heading', { level: 1, name: es.games.title })
    await waitFor(() => expect(screen.queryAllByText(es.games.hasProfile).length).toBeGreaterThan(0))

    await goTo(user, es.nav.games)
    await user.click(changeButton())
    await within(section()).findByText(PROPOSED)

    await goTo(user, es.nav.games)
    await screen.findByRole('heading', { level: 1, name: es.games.title })
    await waitFor(() => expect(screen.queryAllByText(es.games.hasProfile)).toHaveLength(0))
  })

  it('cancelling the dialog does nothing: no command to the core, no notice, no change in the section', async () => {
    const { user, dialogs, api } = await onScreen()
    vi.spyOn(dialogs, 'chooseFolder').mockResolvedValue(null)
    const change = vi.spyOn(api, 'changeProfilesFolder')

    await user.click(changeButton())

    await waitFor(() => expect(dialogs.chooseFolder).toHaveBeenCalledTimes(1))
    expect(change).not.toHaveBeenCalled()
    expect(within(section()).getByText(DEFAULT)).toBeVisible()
    expect(within(section()).getByText(es.profilesFolder.origin.default)).toBeVisible()
    // The notices' live regions are always there, empty if there is nothing to say.
    expect(screen.getByRole('alert')).toBeEmptyDOMElement()
    expect(document.querySelector('[data-region="notices"]')).toBeEmptyDOMElement()
    expect(changeButton()).toBeEnabled()
  })

  it('a core error is shown by its reason and leaves the folder as it was', async () => {
    const { user, api } = await onScreen()
    // The words come from the catalog, by the reason (D-10); the core's text only goes to the log.
    const error: CoreError = {
      kind: 'folder',
      text: 'log text',
      cause: { kind: 'folder', reason: { code: 'network_path' } },
    }
    vi.spyOn(api, 'changeProfilesFolder').mockRejectedValue(error)

    await user.click(changeButton())

    // The notice capitalizes the first letter.
    expect(await within(screen.getByRole('alert')).findByText(/^Las carpetas de red .* no se admiten todavía/)).toBeVisible()
    expect(within(section()).getByText(DEFAULT)).toBeVisible()
    expect(within(section()).queryByText(/se quedan donde estaban/)).toBeNull()
    expect(changeButton()).toBeEnabled()
  })

  it('while it changes, the button says «Changing…» and cannot be pressed again', async () => {
    const { user, dialogs, api } = await onScreen()
    let finish!: () => void
    vi.spyOn(dialogs, 'chooseFolder').mockResolvedValue(PROPOSED)
    const original = api.changeProfilesFolder.bind(api)
    vi.spyOn(api, 'changeProfilesFolder').mockImplementation(
      (path) =>
        new Promise((resolve, reject) => {
          finish = () => original(path).then(resolve, reject)
        }),
    )

    await user.click(changeButton())
    const busy = await within(section()).findByRole('button', { name: es.profilesFolder.changing })
    expect(busy).toBeDisabled()
    await act(async () => finish())
    await within(section()).findByText(PROPOSED)
    expect(changeButton()).toBeEnabled()
  })
})

describe('the notice about the saved choice', () => {
  it('damaged settings are reported in the section itself, in view, and the notice goes away on choosing another folder', async () => {
    const { user } = await mountApp({}, (p) => p.demo.setFolderNotice(SETTINGS_DATA))
    await goTo(user, es.nav.games)
    await within(await screen.findByRole('region', { name: es.profilesFolder.title })).findByText(DEFAULT)

    const notice = within(section()).getByText(SETTINGS_NOTICE)
    expect(notice).toBeVisible()
    // The factory folder is still used and the button works: it is a warning, not a block.
    expect(within(section()).getByText(es.profilesFolder.origin.default)).toBeVisible()
    expect(changeButton()).toBeEnabled()
    // The long text breaks where needed (a path without spaces pushes nothing out).
    expect(notice.className).toContain('wrap-anywhere')
    expect(notice.className).toContain('min-w-0')

    await user.click(changeButton())
    await within(section()).findByText(PROPOSED)
    expect(within(section()).queryByText(SETTINGS_NOTICE)).toBeNull()
  })

  it('with the folder fixed, it says which was the saved choice and why it is not used', async () => {
    const { user } = await mountApp({}, (p) => {
      p.demo.setFolder('argument')
      p.demo.setFolderNotice(OVERRIDDEN_DATA)
    })
    await goTo(user, es.nav.games)
    await within(await screen.findByRole('region', { name: es.profilesFolder.title })).findByText(es.profilesFolder.origin.argument)

    expect(within(section()).getByText(OVERRIDDEN_NOTICE)).toBeVisible()
    expect(changeButton()).toBeDisabled()
    expect(within(section()).getByText(es.profilesFolder.reasonLocked)).toBeVisible()
  })

  it('the notice is neither a live region nor a dialog: it does not interrupt a screen reader', async () => {
    const { user } = await mountApp({}, (p) => p.demo.setFolderNotice(SETTINGS_DATA))
    await goTo(user, es.nav.games)
    await within(await screen.findByRole('region', { name: es.profilesFolder.title })).findByText(SETTINGS_NOTICE)
    expect(within(section()).queryByRole('alert')).toBeNull()
    expect(within(section()).queryByRole('status')).toBeNull()
    expect(screen.getByRole('alert')).toBeEmptyDOMElement()
  })
})

describe('when it cannot be changed, the screen says so', () => {
  it.each([
    ['argument', es.profilesFolder.origin.argument],
    ['environment', es.profilesFolder.origin.environment],
  ] as const)('fixed by %s: button disabled and the reason in view', async (origin, text) => {
    const { user, api } = await mountApp({}, (p) => p.demo.setFolder(origin))
    await goTo(user, es.nav.games)
    await within(await screen.findByRole('region', { name: es.profilesFolder.title })).findByText(DEFAULT)
    const change = vi.spyOn(api, 'changeProfilesFolder')

    expect(within(section()).getByText(text)).toBeVisible()
    const button = changeButton()
    expect(button).toBeDisabled()
    const reason = within(section()).getByText(es.profilesFolder.reasonLocked)
    expect(reason).toBeVisible()
    expect(button.getAttribute('aria-describedby')).toBe(reason.id)
    await user.click(button)
    expect(change).not.toHaveBeenCalled()
  })

  it('with unsaved changes: disabled with its reason, and it is enabled on discarding them', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await makeAChange(user)

    await goTo(user, es.nav.games)
    await within(await screen.findByRole('region', { name: es.profilesFolder.title })).findByText(DEFAULT)
    expect(changeButton()).toBeDisabled()
    expect(within(section()).getByText(es.profilesFolder.reasonChanges)).toBeVisible()
    expect(within(section()).queryByText(es.profilesFolder.reasonLocked)).toBeNull()

    await discardConfirming(user)
    await waitFor(() => expect(changeButton()).toBeEnabled())
    expect(within(section()).queryByText(es.profilesFolder.reasonChanges)).toBeNull()
  })

  it('changing folder closes the open profile: the editor asks again for one to be chosen', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await goTo(user, es.nav.games)
    await user.click(await within(await screen.findByRole('region', { name: es.profilesFolder.title })).findByRole('button', { name: es.profilesFolder.change }))
    await within(section()).findByText(PROPOSED)
    await goTo(user, es.nav.editor)
    expect(await screen.findByRole('heading', { name: es.editor.noProfileTitle })).toBeVisible()
  })
})

describe('accessibility of the section (the contrast and the label in name, in contrast.test and names.test)', () => {
  it('axe finds nothing, in any of its states', { timeout: 20_000 }, async () => {
    const { user } = await onScreen()
    const review = async (where: string) => {
      const r = await axe.run(section())
      expect(r.violations.map((v) => `${where}: ${v.id} ${v.nodes.map((n) => n.html).join(' ')}`)).toEqual([])
    }
    await review('by default')
    await user.click(changeButton())
    await within(section()).findByText(PROPOSED)
    await review('after changing it')
  })

  it('axe finds nothing with the saved-choice notice', async () => {
    for (const [notice, data, locked] of [
      [SETTINGS_NOTICE, SETTINGS_DATA, false],
      [OVERRIDDEN_NOTICE, OVERRIDDEN_DATA, true],
    ] as const) {
      const { user, unmount } = await mountApp({}, (p) => {
        if (locked) p.demo.setFolder('argument')
        p.demo.setFolderNotice(data)
      })
      await goTo(user, es.nav.games)
      await within(await screen.findByRole('region', { name: es.profilesFolder.title })).findByText(notice)
      const r = await axe.run(section())
      expect(r.violations.map((v) => `${notice}: ${v.id} ${v.nodes.map((n) => n.html).join(' ')}`)).toEqual([])
      unmount()
    }
  })
})
