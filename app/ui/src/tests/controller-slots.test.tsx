// @vitest-environment jsdom
//
// Juegos: the «En el mando» row (one tile per slot: number, profile, «Sin guardar» if it differs from what the controller stores, and
// the mark of the one in use; all yellow, no color choice). Mando: the «Cambio de perfil con el tubo lateral» one (how long it is held and whether
// the puff or the sip counts). With a controller on the previous firmware none shows up. And the shared «Guardar» question with all 5 slots taken.
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { chooseForSlot, makeAChange, goTo, mountApp, openSlotMenu, openStandalone, slotTile } from './helpers'

afterEach(() => cleanup())

const t = es.slots.controller
const g = es.slots.gesture

async function onController(options = { slots: true }) {
  const app = await mountApp(options)
  await goTo(app.user, es.nav.controller)
  await screen.findByRole('heading', { level: 1, name: es.controller.title })
  return app
}

async function inGames(options = { slots: true }) {
  const app = await mountApp(options)
  await screen.findByRole('heading', { level: 1, name: es.games.title })
  return app
}

describe('Games: «On the controller»', () => {
  it('one tile per slot with its number, its profile (or «Free») and the mark of the one the controller is using', async () => {
    await inGames()
    await screen.findByRole('region', { name: t.title })
    expect(within(slotTile(1)).getByRole('button')).toHaveAccessibleName(`${t.slot(1)}: El Faro del Norte ${t.active}`)
    expect(within(slotTile(2)).getByRole('button')).toHaveAccessibleName(`${t.slot(2)}: Árbol de Cristal`)
    expect(within(slotTile(3)).getByRole('button')).toHaveAccessibleName(`${t.slot(3)}: ${t.free}`)
    expect(slotTile(1)).toHaveAttribute('aria-current', 'true')
    expect(slotTile(2)).not.toHaveTextContent(t.active)
    for (const n of [1, 2, 3, 4, 5]) expect(slotTile(n)).not.toHaveTextContent(t.unsaved)
  })

  it('the side tube gesture (a controller event) moves the mark of the active one', async () => {
    const { demo } = await inGames()
    await screen.findByRole('region', { name: t.title })
    act(() => demo.simulateSlotGesture(2))
    await waitFor(() => expect(slotTile(2)).toHaveAttribute('aria-current', 'true'))
    expect(slotTile(1)).not.toHaveAttribute('aria-current')
    expect(slotTile(2)).toHaveTextContent(t.active)
  })

  it('«Try on the controller» switches the controller to that slot; it only shows on slots with a profile that are not in use', async () => {
    const { user, api } = await inGames()
    await screen.findByRole('region', { name: t.title })
    const activate = vi.spyOn(api, 'activateSlot')
    expect(within(await openSlotMenu(user, 1)).queryByRole('button', { name: t.try })).toBeNull()
    await user.keyboard('{Escape}')
    expect(within(await openSlotMenu(user, 3)).queryByRole('button', { name: t.try })).toBeNull()
    await user.keyboard('{Escape}')
    await user.click(within(await openSlotMenu(user, 2)).getByRole('button', { name: t.try }))
    expect(activate).toHaveBeenCalledWith(2)
    await waitFor(() => expect(slotTile(2)).toHaveAttribute('aria-current', 'true'))
  })

  it('there is no colour picker: every slot is yellow and a profile change stays unsaved until «Save the slots to the controller», which only writes slots.csv', async () => {
    const { user, api } = await inGames()
    await screen.findByRole('region', { name: t.title })
    expect(screen.queryByRole('group', { name: /^Color de la ranura/ })).toBeNull()
    expect(screen.queryByRole('textbox', { name: /color/i })).toBeNull()
    expect(screen.queryByText(/Otro color/i)).toBeNull()
    for (const n of [1, 2, 3, 4, 5]) {
      const chip = within(slotTile(n)).getByText(String(n))
      expect(chip).toHaveStyle({ backgroundColor: '#FFD000' })
    }
    const saveProfile = vi.spyOn(api, 'save')
    const saveSlots = vi.spyOn(api, 'saveSlots')
    await chooseForSlot(user, 3, 'Puff tests')
    await waitFor(() => expect(slotTile(3)).toHaveTextContent(t.unsaved))
    expect(slotTile(1)).not.toHaveTextContent(t.unsaved)
    await user.click(screen.getByRole('button', { name: es.slots.save }))
    // «Puff tests» is not on the controller: only `slots.csv` is written, so its slot cannot be (UIS-03) and
    // stays «Not saved», with a notice that says what to do.
    await screen.findByText(es.slots.savedExceptNotOnController(['Puff tests']))
    expect(saveSlots).toHaveBeenCalledTimes(1)
    expect(saveProfile).not.toHaveBeenCalled()
    expect(slotTile(3)).toHaveTextContent(t.unsaved)
    expect(slotTile(1)).not.toHaveTextContent(t.unsaved)
  })

  it('with the keyboard: the tile opens its menu with Enter, Esc closes it and the focus goes back to the tile', async () => {
    const { user, api } = await inGames()
    await screen.findByRole('region', { name: t.title })
    const activate = vi.spyOn(api, 'activateSlot')
    const tile = within(slotTile(2)).getByRole('button')
    tile.focus()
    await user.keyboard('{Enter}')
    const menu = await screen.findByRole('dialog', { name: t.slot(2) })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(menu).not.toBeInTheDocument())
    expect(tile).toHaveFocus()
    await user.keyboard('{Enter}')
    within(await screen.findByRole('dialog', { name: t.slot(2) })).getByRole('button', { name: t.try }).focus()
    await user.keyboard('{Enter}')
    expect(activate).toHaveBeenCalledWith(2)
  })

  it('the text says the LED with the slot number lights up, in yellow', async () => {
    await inGames()
    const region = await screen.findByRole('region', { name: t.title })
    expect(region).toHaveTextContent('el LED con su número se enciende en amarillo')
  })
})

describe('Controller: «Profile switch with the side tube»', () => {
  it('explains the gesture and shows the time (2000 ms) and the direction (puff)', async () => {
    await onController()
    const gesture = await screen.findByRole('region', { name: g.title })
    expect(gesture).toHaveTextContent(g.explanation('puff'))
    expect(within(gesture).getByRole('textbox', { name: g.timeCompactName })).toHaveValue('2000')
    expect(within(gesture).getByRole('radio', { name: g.puff })).toBeChecked()
  })

  it('the time accepts 500 to 5000 ms and rejects 499 and 5001 with the reason', async () => {
    const { user, api } = await onController()
    const gesture = await screen.findByRole('region', { name: g.title })
    const set = vi.spyOn(api, 'setGesture')
    const field = within(gesture).getByRole('textbox', { name: g.timeCompactName })
    await user.clear(field)
    await user.type(field, '499{Enter}')
    expect(await within(gesture).findByText(g.tooShort(499))).toBeVisible()
    await user.clear(field)
    await user.type(field, '5001{Enter}')
    expect(await within(gesture).findByText(g.tooLong(5001))).toBeVisible()
    expect(set).not.toHaveBeenCalled()
    await user.clear(field)
    await user.type(field, '500{Enter}')
    await waitFor(() => expect(set).toHaveBeenCalledWith(500, 'puff'))
    await user.clear(field)
    await user.type(field, '5000{Enter}')
    await waitFor(() => expect(set).toHaveBeenCalledWith(5000, 'puff'))
    await screen.findByText(es.slots.pending)
  })

  it('if the command fails, the field goes back to the time the controller has (UIC-04)', async () => {
    const { user, api } = await onController()
    const gesture = await screen.findByRole('region', { name: g.title })
    const set = vi
      .spyOn(api, 'setGesture')
      .mockRejectedValue({ kind: 'link', text: 'the controller does not answer', cause: { kind: 'link', reason: { code: 'no_reply_in_time' } } })
    const field = within(gesture).getByRole('textbox', { name: g.timeCompactName })
    await user.clear(field)
    await user.type(field, '3000{Enter}')
    await waitFor(() => expect(set).toHaveBeenCalledWith(3000, 'puff'))
    await waitFor(() => expect(field).toHaveValue('2000'))
    expect(field).not.toHaveAttribute('aria-invalid')
    expect(screen.queryByText(es.slots.pending)).toBeNull()
  })

  it('the direction changes to sip and the explanation says so', async () => {
    const { user, api } = await onController()
    const gesture = await screen.findByRole('region', { name: g.title })
    const set = vi.spyOn(api, 'setGesture')
    await user.click(within(gesture).getByRole('radio', { name: g.sip }))
    await waitFor(() => expect(set).toHaveBeenCalledWith(2000, 'sip'))
    await waitFor(() => expect(within(gesture).getByRole('radio', { name: g.sip })).toBeChecked())
    expect(gesture).toHaveTextContent(g.explanation('sip'))
  })
})

describe('Controller with the previous firmware', () => {
  it('the slots row in Games stays off and says why; Controller does not show the gesture', async () => {
    const { user } = await inGames({ slots: false })
    const row = screen.getByRole('region', { name: t.title })
    expect(row).toHaveAttribute('data-slots-off')
    expect(row).toHaveTextContent(t.noSlots)
    await goTo(user, es.nav.controller)
    await screen.findByRole('heading', { level: 1, name: es.controller.title })
    expect(screen.queryByRole('region', { name: g.title })).toBeNull()
  })
})

describe('Saving with all 5 slots taken', () => {
  async function withAllOccupied() {
    const app = await mountApp({ slots: true })
    act(() => app.demo.fillSlots())
    await openStandalone(app.user, 'Puff tests')
    await makeAChange(app.user)
    await app.user.click(screen.getByRole('button', { name: es.changesBar.save }))
    const question = await screen.findByRole('alertdialog', { name: es.slots.needsSlot.title })
    return { ...app, question }
  }

  it('asks which slot is replaced and saves the profile in the chosen one', async () => {
    const { user, api, question } = await withAllOccupied()
    expect(question).toHaveTextContent(es.slots.needsSlot.text('Puff tests'))
    const assign = vi.spyOn(api, 'assignSlot')
    await user.click(within(question).getByRole('button', { name: es.slots.needsSlot.replace(4, 'Perfil 4') }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(assign).toHaveBeenCalledWith('Puff_tests.csv', 4, true)
    await waitFor(async () => {
      const m = await api.controllerState()
      expect(m.kind === 'connected' && m.slots?.slots[3].file).toBe('Puff_tests.csv')
    })
  })

  it('with «Save and continue» pending, choosing the slot saves there and goes on to open the other profile', async () => {
    const { user, api } = await withAllOccupied()
    // The question closes, and another profile is asked to open with unsaved changes: «Guardar y seguir» asks for the slot again.
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: es.slots.needsSlot.goBack }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await goTo(user, es.nav.games)
    await user.click(await screen.findByRole('button', { name: /^Árbol de Cristal/ }))
    const change = await screen.findByRole('alertdialog', { name: es.dialogs.switchProfile.title })
    await user.click(within(change).getByRole('button', { name: es.dialogs.switchProfile.saveAndContinue }))
    const question = await screen.findByRole('alertdialog', { name: es.slots.needsSlot.title })
    const save = vi.spyOn(api, 'save')
    await user.click(within(question).getByRole('button', { name: es.slots.needsSlot.replace(4, 'Perfil 4') }))
    await waitFor(() => expect(save).toHaveBeenCalled())
    await waitFor(async () => {
      const m = await api.controllerState()
      expect(m.kind === 'connected' && m.slots?.slots[3].file).toBe('Puff_tests.csv')
    })
    expect(await screen.findByRole('heading', { level: 1, name: 'Árbol de Cristal' })).toBeInTheDocument()
  })

  it('«Go back without saving» saves nothing', async () => {
    const { user, api, question } = await withAllOccupied()
    const assign = vi.spyOn(api, 'assignSlot')
    const save = vi.spyOn(api, 'save')
    await user.click(within(question).getByRole('button', { name: es.slots.needsSlot.goBack }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(assign).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    const m = await api.controllerState()
    expect(m.kind === 'connected' && m.slots?.slots.some((r) => r.file === 'Puff_tests.csv')).toBe(false)
    expect(screen.getByText(es.changesBar.pending)).toBeVisible()
  })
})
