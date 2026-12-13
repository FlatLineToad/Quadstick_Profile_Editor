// «Save on the PC»: without the controller, «Save» opens a dialog that offers to keep the profile in the profiles folder.
// What is saved there is what «Games» opens afterwards; the controller's values changed here stay unsaved.

import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { clickStandalone, gesture, makeAChange, mountApp, openTree } from './helpers'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
})

type Fitted = Awaited<ReturnType<typeof mountApp>>

/** A sensitivity field by its preference (`sip_threshold_soft`). */
const field = (name: string) => document.querySelector<HTMLInputElement>(`[data-sensitivity="${name}"] input[type="text"]`)!
const write = async (user: Fitted['user'], name: string, text: string) => {
  await user.clear(field(name))
  await user.type(field(name), `${text}{Enter}`)
}

const save = () => screen.getByRole('button', { name: es.changesBar.save })
/** The notice that starts with `text` (a notice can carry more lines: the controller's values, the review's findings). */
const notice = (text: string) =>
  screen.findByText((_, el) => el?.textContent?.startsWith(text) === true && el.children.length === 0)

/** Without the controller, opens the test game, changes it and presses «Save»: the dialog it opens. */
async function changeAndSaveWithoutController(app: Fitted) {
  await openTree(app.user)
  await act(async () => app.demo.setState('searching'))
  await makeAChange(app.user)
  await app.user.click(save())
  return screen.findByRole('alertdialog', { name: es.dialogs.noController.title })
}

describe('«Save on the PC», without the controller', () => {
  it('keeps the profile on the PC, and «Games» opens it as it was saved', async () => {
    const app = await mountApp()
    const dialog = await changeAndSaveWithoutController(app)
    expect(within(dialog).getByText(es.dialogs.noController.text)).toBeVisible()
    await app.user.click(within(dialog).getByRole('button', { name: es.dialogs.noController.savePc }))
    expect(await notice(es.notices.savedOnPc('Árbol de Cristal'))).toBeVisible()
    // Nothing is unsaved any more: another profile opens without asking.
    await waitFor(() => expect(screen.queryByText(es.changesBar.pending)).toBeNull())
    await clickStandalone(app.user, 'Puff tests')
    await screen.findByRole('heading', { level: 1, name: 'Puff tests' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    // Back to the game from «Games»: the change is there.
    await clickStandalone(app.user, 'Árbol de Cristal')
    await screen.findByRole('heading', { level: 1, name: 'Árbol de Cristal' })
    // It was «A (jump)» before the change.
    const row = await gesture(app.user, 'Soplo fuerte · tubo central')
    expect(row).toHaveTextContent(/\bY\b/)
    expect(row).not.toHaveTextContent('A (jump)')
  })

  it('goes through the core with `saveOnPc`, not with the usual save', async () => {
    const app = await mountApp()
    const onPc = vi.spyOn(app.api, 'saveOnPc')
    const usual = vi.spyOn(app.api, 'save')
    const dialog = await changeAndSaveWithoutController(app)
    usual.mockClear()
    await app.user.click(within(dialog).getByRole('button', { name: es.dialogs.noController.savePc }))
    await notice(es.notices.savedOnPc('Árbol de Cristal'))
    expect(onPc).toHaveBeenCalledExactlyOnceWith(false)
    expect(usual).not.toHaveBeenCalled()
  })

  it('«Go back» saves nothing and keeps the changes', async () => {
    const app = await mountApp()
    const onPc = vi.spyOn(app.api, 'saveOnPc')
    const dialog = await changeAndSaveWithoutController(app)
    await app.user.click(within(dialog).getByRole('button', { name: es.dialogs.noController.goBack }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(onPc).not.toHaveBeenCalled()
    expect(screen.getByText(es.changesBar.pending)).toBeVisible()
  })

  it('with controller values changed too, those stay unsaved and the notice says so', async () => {
    const app = await mountApp()
    await openTree(app.user)
    await act(async () => app.demo.setState('searching'))
    await makeAChange(app.user)
    await act(() => app.store.getState().chooseSensitivityScope('controller'))
    await write(app.user, 'sip_threshold_soft', '12')
    await waitFor(() => expect(field('sip_threshold_soft')).toHaveValue('12'))
    await app.user.click(save())
    const dialog = await screen.findByRole('alertdialog', { name: es.dialogs.noController.title })
    expect(within(dialog).getByText(es.dialogs.noController.controllerValues)).toBeVisible()
    await app.user.click(within(dialog).getByRole('button', { name: es.dialogs.noController.savePc }))
    expect(await notice(es.notices.savedOnPc('Árbol de Cristal'))).toHaveTextContent(es.notices.controllerValuesPending)
    // What is left are the controller's values: the bar says they are only saved on the controller.
    expect(screen.getByText(es.changesBar.pendingControllerValuesWithoutController)).toBeVisible()
    expect(field('sip_threshold_soft')).toHaveValue('12')
  })

  it('«Save and continue» to another profile goes on after saving on the PC', async () => {
    const app = await mountApp()
    await openTree(app.user)
    await act(async () => app.demo.setState('searching'))
    await makeAChange(app.user)
    await clickStandalone(app.user, 'Puff tests')
    const question = await screen.findByRole('alertdialog', { name: es.dialogs.switchProfile.title })
    await app.user.click(within(question).getByRole('button', { name: es.dialogs.switchProfile.saveAndContinue }))
    const dialog = await screen.findByRole('alertdialog', { name: es.dialogs.noController.title })
    await app.user.click(within(dialog).getByRole('button', { name: es.dialogs.noController.savePc }))
    await screen.findByRole('heading', { level: 1, name: 'Puff tests' })
  })

  it('«Go back» from it after «Save and continue» stays on the profile, with its changes', async () => {
    const app = await mountApp()
    await openTree(app.user)
    await act(async () => app.demo.setState('searching'))
    await makeAChange(app.user)
    await clickStandalone(app.user, 'Puff tests')
    const question = await screen.findByRole('alertdialog', { name: es.dialogs.switchProfile.title })
    await app.user.click(within(question).getByRole('button', { name: es.dialogs.switchProfile.saveAndContinue }))
    const dialog = await screen.findByRole('alertdialog', { name: es.dialogs.noController.title })
    await app.user.click(within(dialog).getByRole('button', { name: es.dialogs.noController.goBack }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(app.store.getState().profileName).toBe('Árbol de Cristal')
    expect(app.store.getState().hasChanges).toBe(true)
  })

  it('a file changed outside the app asks first, and confirming saves on the PC again', async () => {
    const app = await mountApp()
    const onPc = vi
      .spyOn(app.api, 'saveOnPc')
      .mockResolvedValueOnce({ kind: 'needs_confirmation', replaces: 'Arbol_de_Cristal.csv', reason: { code: 'changed_on_pc' } })
    const usual = vi.spyOn(app.api, 'save')
    const dialog = await changeAndSaveWithoutController(app)
    usual.mockClear()
    await app.user.click(within(dialog).getByRole('button', { name: es.dialogs.noController.savePc }))
    const question = await screen.findByRole('alertdialog', { name: es.dialogs.otherVersion.title })
    expect(within(question).getByText(es.dialogs.otherVersion.pc('Árbol de Cristal'))).toBeVisible()
    await app.user.click(within(question).getByRole('button', { name: es.dialogs.otherVersion.replace }))
    await notice(es.notices.savedOnPc('Árbol de Cristal'))
    expect(onPc).toHaveBeenNthCalledWith(2, true)
    expect(usual).not.toHaveBeenCalled()
  })

  it('with only the controller values changed it offers nothing to save on the PC', async () => {
    const app = await mountApp()
    const onPc = vi.spyOn(app.api, 'saveOnPc')
    await openTree(app.user)
    await act(async () => app.demo.setState('searching'))
    await act(() => app.store.getState().chooseSensitivityScope('controller'))
    await write(app.user, 'sip_threshold_soft', '12')
    await screen.findByText(es.changesBar.pending)
    await app.user.click(save())
    const dialog = await screen.findByRole('alertdialog', { name: es.dialogs.noController.onlyControllerTitle })
    expect(within(dialog).queryByRole('button', { name: es.dialogs.noController.savePc })).toBeNull()
    await app.user.click(within(dialog).getByRole('button', { name: es.dialogs.noController.ok }))
    expect(onPc).not.toHaveBeenCalled()
  })
})
