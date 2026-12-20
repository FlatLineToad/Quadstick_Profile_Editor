// In the panel of a button, each gesture is three drop-downs (tube, sip or puff, hard or soft) that move the button to
// another gesture without opening a dialog. A gesture that already does something is not given the button without
// confirming it; confirmed, it does both.
// In the demo profile, A is the center tube's hard puff («jump»); the side tube's hard puff is free and the right
// tube's hard puff is LT.
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { inputOf } from '@/logic/labels'
import { openTree, mountApp, startOnXbox } from './helpers'

afterEach(cleanup)
// These tests work on the Xbox drawing; the editor opens on the mouthpiece unless the last choice was Xbox.
beforeEach(startOnXbox)

async function panelOfA() {
  const app = await mountApp()
  await openTree(app.user)
  await app.user.click(screen.getByRole('group', { name: es.xboxController.title }).querySelector('[data-output="A"]')!)
  return { ...app, panel: screen.getByRole('region', { name: 'A' }) }
}

const gesture = (panel: HTMLElement, name: string) => within(panel).getByRole('group', { name: es.outputDetail.gestureAria(name) })
const pick = (g: HTMLElement, name: string) => within(g).getByRole('combobox', { name })
const picks = (g: HTMLElement) => within(g).getAllByRole('combobox').filter((s) => s.closest('[data-region="gesture-picker"]'))

async function rowOf(api: Awaited<ReturnType<typeof panelOfA>>['api'], input: string) {
  const view = await api.view()
  return view!.modes[0].rows.find((r) => r.editable && inputOf(r) === input)!
}

describe('choosing the gesture in the button panel', () => {
  it('shows the gesture in three drop-downs: tube, sip or puff, hard or soft', async () => {
    const { panel } = await panelOfA()
    const g = gesture(panel, 'Soplo fuerte · tubo central')
    expect(pick(g, es.outputDetail.tube)).toHaveValue('center')
    expect(pick(g, es.outputDetail.direction)).toHaveValue('puff')
    expect(pick(g, es.outputDetail.strength)).toHaveValue('hard')
  })

  it('a free gesture applies at once: it takes the button and its in-game action, and the old one is left free', async () => {
    const { user, api, panel } = await panelOfA()
    await user.selectOptions(pick(gesture(panel, 'Soplo fuerte · tubo central'), es.outputDetail.tube), 'side')
    const moved = await waitFor(() => gesture(panel, 'Soplo fuerte · tubo lateral'))
    expect(await rowOf(api, 'right_puff')).toMatchObject({ output: 'A', action: 'jump' })
    expect((await rowOf(api, 'mp_center_puff')).output).toBeNull()
    // The keyboard stays on the drop-down that was used.
    await waitFor(() => expect(pick(moved, es.outputDetail.tube)).toHaveFocus())
  })

  it('a gesture that already does something is not given the button until confirmed, and then does both', async () => {
    const { user, api, panel } = await panelOfA()
    const g = gesture(panel, 'Soplo fuerte · tubo central')
    await user.selectOptions(pick(g, es.outputDetail.tube), 'right')
    // It says the gesture keeps what it does: confirming does not take LT away.
    expect(within(g).getByRole('status')).toHaveTextContent(es.outputDetail.takenBy('LT'))
    expect(within(g).getByRole('button', { name: es.outputDetail.take })).toHaveTextContent(es.outputDetail.take)
    expect(pick(g, es.outputDetail.tube)).toHaveValue('right')
    expect((await rowOf(api, 'mp_right_puff')).output).toBe('left_trigger')

    await user.click(within(g).getByRole('button', { name: es.outputDetail.keep }))
    expect(pick(g, es.outputDetail.tube)).toHaveValue('center')
    expect(pick(g, es.outputDetail.tube)).toHaveFocus()

    await user.selectOptions(pick(g, es.outputDetail.tube), 'right')
    await user.click(within(g).getByRole('button', { name: es.outputDetail.take }))
    const moved = await waitFor(() => gesture(panel, 'Soplo fuerte · tubo derecho'))
    // The confirm button goes away with the confirmation: the keyboard goes back to the drop-down that was used.
    await waitFor(() => expect(pick(moved, es.outputDetail.tube)).toHaveFocus())
    expect((await rowOf(api, 'mp_right_puff')).output).toBe('A')
    // It keeps what it did: LT stays on its own row, after the one moved to it.
    const right = (await api.view())!.modes[0].rows.filter((r) => r.editable && r.row !== null && inputOf(r) === 'mp_right_puff')
    expect(right.map((r) => r.output)).toEqual(['A', 'left_trigger'])
    expect((await rowOf(api, 'mp_center_puff')).output).toBeNull()
  })

  it('a move that was not done does not give the focus to a line that comes to that gesture later', async () => {
    const { user, api, store, panel } = await panelOfA()
    const move = vi.spyOn(api, 'moveRow').mockRejectedValueOnce({ kind: 'profile', text: 'raw', cause: { kind: 'grid', reason: { code: 'row_moved', row: 5 } } })
    const tube = pick(gesture(panel, 'Soplo fuerte · tubo central'), es.outputDetail.tube)
    await user.selectOptions(tube, 'side')
    await waitFor(() => expect(move).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(store.getState().rowsMoving).toBe(false))
    expect(tube).toHaveValue('center')
    // With the focus nowhere, another edit gives the button that gesture.
    tube.blur()
    await store.getState().addOutput(1, 'right_puff', 'A')
    const line = await waitFor(() => gesture(panel, 'Soplo fuerte · tubo lateral'))
    expect(pick(line, es.outputDetail.tube)).not.toHaveFocus()
  })

  it('a gesture that already triggers this button says so and offers nothing to take', async () => {
    const { user, panel } = await panelOfA()
    await user.selectOptions(pick(gesture(panel, 'Soplo fuerte · tubo central'), es.outputDetail.tube), 'side')
    const g = await waitFor(() => gesture(panel, 'Soplo fuerte · tubo lateral'))
    await user.click(within(panel).getByRole('button', { name: es.outputDetail.anotherGesture }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: /Soplo fuerte .*tubo central/ }))
    await waitFor(() => gesture(panel, 'Soplo fuerte · tubo central'))
    await user.selectOptions(pick(g, es.outputDetail.tube), 'center')
    expect(within(g).getByRole('status')).toHaveTextContent(es.outputDetail.takenHere)
    expect(within(g).queryByRole('button', { name: es.outputDetail.take })).toBeNull()
  })

  it('the lip has no more drop-downs and the joystick has one with its directions', async () => {
    const { user, panel } = await panelOfA()
    const g = gesture(panel, 'Soplo fuerte · tubo central')
    await user.selectOptions(pick(g, es.outputDetail.tube), 'joystick')
    expect(picks(g)).toHaveLength(2)
    expect(within(pick(g, es.outputDetail.which)).getAllByRole('option')).toHaveLength(4)
    await user.selectOptions(pick(g, es.outputDetail.tube), 'lip')
    expect(picks(g)).toHaveLength(1)
  })

  // ---- tube combinations (spec 2026-12-03). In the demo profile Y is the right + center hard puff, and the sensor PS3
  // is not mounted, so the combinations with the right tube are not available.

  it('the tube drop-down offers the four combinations between the side tube and the lip', async () => {
    const { panel } = await panelOfA()
    const tube = pick(gesture(panel, 'Soplo fuerte · tubo central'), es.outputDetail.tube)
    const values = within(tube).getAllByRole('option').map((o) => (o as HTMLOptionElement).value)
    expect(values).toEqual(['left', 'center', 'right', 'side', 'leftCenter', 'centerRight', 'leftRight', 'triple', 'lip', 'inJack', 'joystick'])
    expect(within(tube).getByRole('option', { name: es.editor.groups.triple })).toBeInTheDocument()
  })

  it('from a tube to a combination and back the sip or puff and the strength are kept', async () => {
    const { user, api, panel } = await panelOfA()
    await user.selectOptions(pick(gesture(panel, 'Soplo fuerte · tubo central'), es.outputDetail.tube), 'leftCenter')
    const pair = await waitFor(() => gesture(panel, 'Soplo fuerte · tubos izquierdo y central'))
    expect((await rowOf(api, 'mp_left_center_puff')).output).toBe('A')
    expect((await rowOf(api, 'mp_center_puff')).output).toBeNull()
    await user.selectOptions(pick(pair, es.outputDetail.tube), 'triple')
    const three = await waitFor(() => gesture(panel, 'Soplo fuerte · los tres tubos'))
    expect((await rowOf(api, 'mp_triple_puff')).output).toBe('A')
    await user.selectOptions(pick(three, es.outputDetail.tube), 'center')
    await waitFor(() => gesture(panel, 'Soplo fuerte · tubo central'))
    expect((await rowOf(api, 'mp_center_puff')).output).toBe('A')
  })

  it('a combination has sip or puff and strength drop-downs, and no other', async () => {
    const { user, api, panel } = await panelOfA()
    await user.selectOptions(pick(gesture(panel, 'Soplo fuerte · tubo central'), es.outputDetail.tube), 'triple')
    const three = await waitFor(() => gesture(panel, 'Soplo fuerte · los tres tubos'))
    expect(picks(three).map((s) => s.getAttribute('data-field'))).toEqual(['tube', 'direction', 'strength'])
    await user.selectOptions(pick(three, es.outputDetail.strength), 'soft')
    await waitFor(() => gesture(panel, 'Soplo suave · los tres tubos'))
    expect((await rowOf(api, 'mp_triple_puff_soft')).output).toBe('A')
  })

  it('the fixed line shows only with a combination, with two or three tubes', async () => {
    const { user, panel } = await panelOfA()
    const single = gesture(panel, 'Soplo fuerte · tubo central')
    expect(within(single).queryByText(es.outputDetail.combinationNote(2))).toBeNull()
    expect(within(single).queryByText(es.outputDetail.combinationNote(3))).toBeNull()
    await user.selectOptions(pick(single, es.outputDetail.tube), 'leftCenter')
    const pair = await waitFor(() => gesture(panel, 'Soplo fuerte · tubos izquierdo y central'))
    expect(within(pair).getByText(es.outputDetail.combinationNote(2))).toBeInTheDocument()
    await user.selectOptions(pick(pair, es.outputDetail.tube), 'triple')
    const three = await waitFor(() => gesture(panel, 'Soplo fuerte · los tres tubos'))
    expect(within(three).getByText(es.outputDetail.combinationNote(3))).toBeInTheDocument()
    expect(within(three).queryByText(es.outputDetail.combinationNote(2))).toBeNull()
  })

  it('a screen reader hears the fixed line with the gesture, and nothing extra with a single tube', async () => {
    const { user, panel } = await panelOfA()
    const single = gesture(panel, 'Soplo fuerte · tubo central')
    expect(single).not.toHaveAccessibleDescription(es.outputDetail.combinationNote(2))
    await user.selectOptions(pick(single, es.outputDetail.tube), 'leftCenter')
    const pair = await waitFor(() => gesture(panel, 'Soplo fuerte · tubos izquierdo y central'))
    expect(pair).toHaveAccessibleDescription(es.outputDetail.combinationNote(2))
  })

  it('a combination that already does something waits for the confirmation, and is offered though not available', async () => {
    const { user, api, panel } = await panelOfA()
    expect((await rowOf(api, 'mp_right_center_puff')).available).toBe(false)
    const g = gesture(panel, 'Soplo fuerte · tubo central')
    await user.selectOptions(pick(g, es.outputDetail.tube), 'centerRight')
    expect(within(g).getByRole('status')).toHaveTextContent(es.outputDetail.takenBy('Y'))
    expect((await rowOf(api, 'mp_right_center_puff')).output).toBe('Y')
    // The note says what a combination does while it waits.
    expect(within(g).getByText(es.outputDetail.combinationNote(2))).toBeInTheDocument()
    await user.click(within(g).getByRole('button', { name: es.outputDetail.take }))
    await waitFor(async () => expect((await rowOf(api, 'mp_right_center_puff')).output).toBe('A'))
  })
})
