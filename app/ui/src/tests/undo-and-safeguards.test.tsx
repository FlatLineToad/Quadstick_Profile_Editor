// What keeps a slip from costing work, and the two aids that sit next to what they help with.
//
// - «Quitar» acts at once and its notice offers «Deshacer» (Ctrl+Z does the same, Ctrl+Y redoes); the keys are left alone in a
//   text field, and the notice goes once another edit comes after the one it speaks of.
// - A click outside «Datos del perfil» or a mode's name closes them only while nothing has been changed.
// - «Actualizar el firmware» asks first; «Volver» starts nothing. Its result goes with the controller it speaks of, unless it says
//   what to do next.
// - The sensitivity block: the values to change, with no pressure bars of its own (the live pressure has its own section, by the drawing).
// - «Avanzado»: «−» and «+» beside each number, out of the Tab order.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { goTo, mountApp, openAdvanced, openAdvancedGroup, openTree, updateAndConfirm, xboxDrawing } from './helpers'

afterEach(() => cleanup())

const CENTER_PUFF = 'Soplo fuerte · tubo central'

const drawingButton = (output: string) => xboxDrawing().querySelector<SVGGElement>(`[data-output="${output}"]`)!
const panel = (output: string) => screen.getByRole('region', { name: output })
const notices = () => document.querySelector<HTMLElement>('[data-region="notices"]')!

/** Opens «A» on the Xbox drawing and removes what triggers it (the centre tube's hard puff). */
async function removeA(user: Awaited<ReturnType<typeof mountApp>>['user']) {
  await user.click(drawingButton('A'))
  await user.click(within(panel('A')).getByRole('button', { name: es.outputDetail.removeAria(CENTER_PUFF, 'A') }))
  await waitFor(() => expect(drawingButton('A')).toHaveAttribute('data-status', 'free'))
}

/** Takes the focus off whatever has it, so that a shortcut goes to the page and not to a field. */
const blur = () => act(() => (document.activeElement as HTMLElement | null)?.blur())

describe('«Quitar» can be undone', () => {
  it('its notice says what went, «Deshacer» puts it back and the notice then offers «Rehacer»', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await removeA(user)
    expect(notices()).toHaveTextContent(es.notices.removed(CENTER_PUFF, 'A'))
    const undo = within(notices()).getByRole('button', { name: es.notices.undo })
    expect(undo).toHaveAttribute('aria-keyshortcuts', 'Control+Z')

    await user.click(undo)
    await waitFor(() => expect(drawingButton('A')).not.toHaveAttribute('data-status', 'free'))
    expect(within(panel('A')).getByRole('group', { name: es.outputDetail.gestureAria(CENTER_PUFF) })).toBeVisible()
    expect(notices()).toHaveTextContent(es.notices.undone)

    await user.click(within(notices()).getByRole('button', { name: es.notices.redo }))
    await waitFor(() => expect(drawingButton('A')).toHaveAttribute('data-status', 'free'))
    expect(notices()).toHaveTextContent(es.notices.redone)
  })

  it('Ctrl+Z undoes and Ctrl+Y redoes, but not while typing in a field', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await removeA(user)

    // In a text field the keys are the field's own: the removal stays.
    await user.click(drawingButton('B'))
    await user.click(within(panel('B')).getByRole('textbox', { name: es.outputDetail.action }))
    await user.keyboard('{Control>}z{/Control}')
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(drawingButton('A')).toHaveAttribute('data-status', 'free')

    blur()
    await user.keyboard('{Control>}z{/Control}')
    await waitFor(() => expect(drawingButton('A')).not.toHaveAttribute('data-status', 'free'))
    await user.keyboard('{Control>}y{/Control}')
    await waitFor(() => expect(drawingButton('A')).toHaveAttribute('data-status', 'free'))
    // Ctrl+Shift+Z redoes too: undone again first.
    await user.keyboard('{Control>}z{/Control}')
    await waitFor(() => expect(drawingButton('A')).not.toHaveAttribute('data-status', 'free'))
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}')
    await waitFor(() => expect(drawingButton('A')).toHaveAttribute('data-status', 'free'))
  })

  it('with nothing to undo it says so', async () => {
    const { user } = await mountApp()
    await openTree(user)
    blur()
    await user.keyboard('{Control>}z{/Control}')
    await waitFor(() => expect(notices()).toHaveTextContent(es.notices.nothingToUndo))
  })

  it('once another edit comes, the removal notice goes: its «Deshacer» would no longer undo what it says', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await removeA(user)
    expect(within(notices()).getByRole('button', { name: es.notices.undo })).toBeInTheDocument()
    await user.click(drawingButton('B'))
    const action = within(panel('B')).getByRole('textbox', { name: es.outputDetail.action })
    await user.clear(action)
    await user.type(action, 'Attack{Enter}')
    await waitFor(() => expect(within(notices()).queryByRole('button', { name: es.notices.undo })).toBeNull())
  })
})

/**
 * A click outside the open dialog. Radix listens on the document once the dialog has settled, and a modal one waits for the
 * click that follows the pointer going down before it counts it as outside.
 */
async function pressOutside() {
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
  fireEvent.pointerDown(document.body, { button: 0 })
  fireEvent.click(document.body, { button: 0 })
}

describe('a click outside a dialog with changes does not throw them away', () => {
  it('«Datos del perfil»: closes untouched, stays with a new name; Esc still closes it', async () => {
    // Its pencil, on the game's card in «Juegos».
    const { user } = await mountApp()
    const pencil = () => screen.getByRole('button', { name: es.profileDetails.editAria('Árbol de Cristal') })
    const dialog = () => screen.queryByRole('dialog', { name: es.profileDetails.title })

    await user.click(pencil())
    expect(await screen.findByRole('dialog', { name: es.profileDetails.title })).toBeVisible()
    await pressOutside()
    await waitFor(() => expect(dialog()).toBeNull())

    await user.click(pencil())
    const open = await screen.findByRole('dialog', { name: es.profileDetails.title })
    await user.type(within(open).getByRole('textbox', { name: es.profileDetails.name }), ' 2')
    await pressOutside()
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(dialog()).not.toBeNull()
    expect(within(open).getByRole('textbox', { name: es.profileDetails.name })).toHaveValue('Árbol de Cristal 2')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(dialog()).toBeNull())
  })

  it('a mode\'s name: closes untouched, stays once something is typed', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const add = () => user.click(screen.getByRole('button', { name: es.editor.modes.add }))
    const dialog = () => screen.queryByRole('dialog', { name: es.editor.modes.nameTitleAdd })

    await add()
    expect(await screen.findByRole('dialog', { name: es.editor.modes.nameTitleAdd })).toBeVisible()
    await pressOutside()
    await waitFor(() => expect(dialog()).toBeNull())

    await add()
    const open = await screen.findByRole('dialog', { name: es.editor.modes.nameTitleAdd })
    await user.type(within(open).getByRole('textbox'), 'Menus')
    await pressOutside()
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(dialog()).not.toBeNull()
    expect(within(open).getByRole('textbox')).toHaveValue('Menus')
  })
})

describe('«Mando»: the firmware update asks first', () => {
  const f = es.firmware
  const status = () => document.querySelector<HTMLElement>('[data-region="firmware"]')!

  async function onController() {
    const app = await mountApp()
    await goTo(app.user, es.nav.controller)
    await screen.findByRole('heading', { level: 1, name: es.controller.title })
    return app
  }

  it('the question says how it goes and that the controller is out of the games meanwhile; «Volver» starts nothing', async () => {
    const { user, api } = await onController()
    const update = vi.spyOn(api, 'updateFirmware')
    await user.click(screen.getByRole('button', { name: f.update('0.6.0') }))
    const question = await screen.findByRole('alertdialog', { name: f.confirmTitle('0.6.0') })
    expect(question).toHaveTextContent(f.updateHelp)
    expect(question).toHaveTextContent(f.whileUpdating)
    await user.click(within(question).getByRole('button', { name: f.goBack }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(update).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: f.update('0.6.0') })).toHaveFocus()
  })

  it('«Firmware actualizado» goes when its controller goes', async () => {
    const { user, demo } = await onController()
    await updateAndConfirm(user, f.update('0.6.0'))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.stayed.title })).toBeInTheDocument())
    act(() => demo.setState('searching'))
    await waitFor(() => expect(within(status()).queryByRole('heading', { name: f.outcome.stayed.title })).toBeNull())
  })

  it('a failure stays after the controller goes: it says what to do next', async () => {
    const { user, api, demo } = await onController()
    vi.spyOn(api, 'updateFirmware').mockResolvedValueOnce({ kind: 'failed', failure: { code: 'backup_failed', detail: 'disk full' } })
    await updateAndConfirm(user, f.update('0.6.0'))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.failed.title })).toBeInTheDocument())
    act(() => demo.setState('searching'))
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(within(status()).getByRole('heading', { name: f.outcome.failed.title })).toBeInTheDocument()
  })
})

describe('the aids next to what they help with', () => {
  it('the sensitivity block has no pressure bars of its own: only the values to change', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const block = screen.getByRole('heading', { level: 2, name: es.sensitivity.block.title }).closest('section')!
    expect(within(block).queryAllByRole('meter')).toHaveLength(0)
    expect(within(block).getAllByRole('slider').length).toBeGreaterThan(0)
  })

  it('«Avanzado»: «+» raises a number one step and applies it, «−» brings it back; neither is a Tab stop', async () => {
    const { user } = await mountApp()
    await openAdvanced(user)
    await openAdvancedGroup(user, 'Joystick')
    const field = () => screen.getByRole('textbox', { name: 'Zona muerta: valor' })
    const before = (field() as HTMLInputElement).value
    const raise = screen.getByRole('button', { name: es.field.raise('zona muerta') })
    const lower = screen.getByRole('button', { name: es.field.lower('zona muerta') })
    expect(raise).toHaveAttribute('tabindex', '-1')
    expect(lower).toHaveAttribute('tabindex', '-1')

    await user.click(raise)
    await waitFor(() => expect(field()).not.toHaveValue(before))
    expect(await screen.findByText(es.changesBar.pending)).toBeInTheDocument()
    await user.click(lower)
    await waitFor(() => expect(field()).toHaveValue(before))
  })
})
