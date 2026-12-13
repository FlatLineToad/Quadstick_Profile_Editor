// A gesture can have several outputs: the controller runs every row it has. In the mouthpiece view «+ Otra salida» gives
// a gesture one more, and each output has its own «Quitar»; on the Xbox controller, choosing a gesture for a button adds
// the button to what the gesture already did, and so does moving a button to another gesture in its drop-downs.
// In the demo profile the left + center hard puff is free, the center hard puff is A («jump») and the right hard puff
// is LT («aim»); the Xbox button (guide) has no gesture.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import type userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { inputOf, outputLabel } from '@/logic/labels'
import { mountApp, openTree, row, startOnXbox, xboxDrawing } from './helpers'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

/** The left + center hard puff: its full name, in the panel (the card calls it «Soplo fuerte · izquierdo + central»). */
const COMBINATION = 'Soplo fuerte · tubos izquierdo y central'

async function editor() {
  const app = await mountApp()
  await openTree(app.user)
  return app
}

/** The outputs of a gesture in mode 1, in file order. */
async function outputsOf(app: Awaited<ReturnType<typeof editor>>, input: string) {
  const view = await app.api.view()
  return view!.modes[0].rows.filter((r) => r.editable && r.row !== null && inputOf(r) === input).map((r) => r.output)
}

const card = (part: string) => document.querySelector<HTMLElement>(`[data-part="${part}"]`)!
const onCard = (input: string) => card('combinations').querySelector<HTMLElement>(`button[data-input="${input}"]`)!
const drawingButton = (output: string) => xboxDrawing().querySelector<SVGGElement>(`[data-output="${output}"]`)!

/** In the open output selector: a category, then the output whose name starts with `output`. */
async function pickOutput(user: ReturnType<typeof userEvent.setup>, category: keyof typeof es.outputSelector.categories, output: RegExp) {
  const selector = await screen.findByRole('dialog')
  await user.click(within(selector).getByRole('button', { name: es.outputSelector.categories[category] }))
  await user.click(within(selector).getByRole('button', { name: output }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
}

describe('several outputs for one gesture, from the mouthpiece', () => {
  it('«+ Otra salida» gives a tube combination a second output; the card shows both and «Quitar» takes one away', async () => {
    const app = await editor()
    const { user } = app
    await user.click(within(card('combinations')).getByRole('button', { name: es.deviceView.combinations }))
    const panel = screen.getByRole('region', { name: es.deviceView.combinations })
    const another = () => within(row(COMBINATION)).queryByRole('button', { name: es.outputDetail.anotherOutputAria(COMBINATION) })
    // A free gesture is given its first output as always: there is nothing to add to yet.
    expect(another()).toBeNull()
    await user.click(within(row(COMBINATION)).getByRole('button', { name: /Cambiar/ }))
    await pickOutput(user, 'triggers', /^RT/)
    await waitFor(() => expect(another()).not.toBeNull())
    expect(another()).toHaveTextContent(es.outputDetail.anotherOutput)

    // The selector it opens adds: it has no «Nada» and marks nothing as the current output.
    await user.click(another()!)
    const selector = await screen.findByRole('dialog', { name: es.outputSelector.addTitle(COMBINATION) })
    expect(within(selector).queryByRole('button', { name: es.outputSelector.nothing })).toBeNull()
    expect(within(selector).queryByText(es.outputSelector.current)).toBeNull()
    await pickOutput(user, 'buttons', /^LB/)
    await waitFor(() => expect(onCard('mp_left_center_puff')).toHaveTextContent('RT · LB'))
    expect(await outputsOf(app, 'mp_left_center_puff')).toEqual(['right_trigger', 'left_bumper'])
    // The panel has one line per output of the gesture, still under one gesture.
    expect(within(panel).getAllByRole('button', { name: new RegExp(`Cambiar lo que hace «${COMBINATION}»`) })).toHaveLength(2)

    // Each output has its own «Quitar»: the second goes and the first stays.
    await user.click(within(row(COMBINATION)).getByRole('button', { name: es.outputDetail.removeAria(COMBINATION, outputLabel('left_bumper').text) }))
    await waitFor(() => expect(onCard('mp_left_center_puff')).not.toHaveTextContent('LB'))
    expect(onCard('mp_left_center_puff')).toHaveTextContent('RT')
    expect(await outputsOf(app, 'mp_left_center_puff')).toEqual(['right_trigger'])
    // Removing an output can be undone, as removing a gesture could.
    expect(await screen.findByText(es.notices.removed(COMBINATION, outputLabel('left_bumper').text))).toBeInTheDocument()
  })

  it('«Quitar» pressed twice before the view comes back removes only that output: the next one, now on its row, stays', async () => {
    const app = await editor()
    await app.store.getState().assign(1, 'mp_left_center_puff', 'right_trigger')
    await app.store.getState().addOutput(1, 'mp_left_center_puff', 'left_bumper')
    expect(await outputsOf(app, 'mp_left_center_puff')).toEqual(['right_trigger', 'left_bumper'])
    await app.user.click(within(card('combinations')).getByRole('button', { name: es.deviceView.combinations }))
    const remove = within(row(COMBINATION)).getByRole('button', { name: es.outputDetail.removeAria(COMBINATION, outputLabel('right_trigger').text) })
    const sent = vi.spyOn(app.api, 'removeRow')
    // Two activations in a row, the second before the first one's view arrives: it still carries RT's row number,
    // which by then is LB's.
    fireEvent.click(remove)
    fireEvent.click(remove)
    await waitFor(() => expect(sent).toHaveBeenCalled())
    await Promise.allSettled(sent.mock.results.map((r) => r.value))
    // The second is ignored, not queued: it never reaches the core.
    expect(sent).toHaveBeenCalledTimes(1)
    expect(await outputsOf(app, 'mp_left_center_puff')).toEqual(['left_bumper'])
    await waitFor(() => expect(onCard('mp_left_center_puff')).toHaveTextContent('LB'))
    expect(onCard('mp_left_center_puff')).not.toHaveTextContent('RT')
  })
})

describe('several outputs for one gesture, from the Xbox controller', () => {
  it('«Elegir un gesto» with a gesture that already triggers another button leaves it on both buttons', async () => {
    startOnXbox()
    const app = await editor()
    const { user } = app
    await user.click(drawingButton('guide'))
    const guide = outputLabel('guide').text
    const panel = screen.getByRole('region', { name: guide })
    await user.click(within(panel).getByRole('button', { name: es.outputDetail.chooseGesture }))
    const selector = await screen.findByRole('dialog', { name: es.gestureSelector.title(guide) })
    await user.click(within(selector).getByRole('button', { name: `Soplo fuerte ${es.gestureSelector.current('A')} (jump) · tubo central` }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await within(panel).findByRole('group', { name: es.outputDetail.gestureAria('Soplo fuerte · tubo central') })
    expect(await outputsOf(app, 'mp_center_puff')).toEqual(['A', 'guide'])
    expect(drawingButton('A')).toHaveAttribute('data-status', 'assigned')
    expect(drawingButton('guide')).toHaveAttribute('data-status', 'assigned')
  })

  it('changing the gesture in a button’s drop-downs does not take away what the new gesture already did', async () => {
    startOnXbox()
    const app = await editor()
    const { user } = app
    await user.click(drawingButton('A'))
    const panel = screen.getByRole('region', { name: 'A' })
    const g = within(panel).getByRole('group', { name: es.outputDetail.gestureAria('Soplo fuerte · tubo central') })
    await user.selectOptions(within(g).getByRole('combobox', { name: es.outputDetail.tube }), 'right')
    expect(within(g).getByRole('status')).toHaveTextContent(es.outputDetail.takenBy('LT'))
    await user.click(within(g).getByRole('button', { name: es.outputDetail.take }))
    await within(panel).findByRole('group', { name: es.outputDetail.gestureAria('Soplo fuerte · tubo derecho') })
    // The moved row keeps its place in the file, before the right puff's own.
    expect(await outputsOf(app, 'mp_right_puff')).toEqual(['A', 'left_trigger'])
    expect(await outputsOf(app, 'mp_center_puff')).toEqual([])
    expect(drawingButton('left_trigger')).toHaveAttribute('data-status', 'assigned')
  })
})
