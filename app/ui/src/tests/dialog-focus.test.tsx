import '@testing-library/jest-dom/vitest'
// The choosing dialogs («¿Qué hace «…»?» and «¿Qué gesto activa …?») open from the editor's state, with no Radix
// `Trigger`: when they close, Radix does not know whom to return focus to and leaves it on `body`. Whoever drives the app with the
// keyboard went back to the top of the page instead of to the cell they had just changed.
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { outputLabel } from '@/logic/labels'
import { es } from '@/i18n/catalogs/es'
import { openTree, row, gesture, mountApp, xboxDrawing } from './helpers'

afterEach(() => cleanup())

const GESTURE = 'Soplo fuerte · tubo central'
/** The button with the gesture's output, in the central tube's panel (`gesture()` opens it). */
const cell = () => within(row(GESTURE)).getByRole('button', { name: /Cambiar/ })

describe('the choosing dialogs return focus to whoever opened them', () => {
  it('«What does … do?» opened with Enter from a cell: Escape returns focus to the cell', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await gesture(user, GESTURE)
    cell().focus()
    await user.keyboard('{Enter}')
    await screen.findByRole('dialog')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(cell()).toHaveFocus())
  })

  it('and on choosing an output with Enter, focus goes back to the same cell, now with its new value', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await gesture(user, GESTURE)
    cell().focus()
    await user.keyboard('{Enter}')
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: es.outputSelector.categories.buttons }))
    within(dialog).getByRole('button', { name: /^Botón Xbox(\s|$)/ }).focus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(cell()).toHaveTextContent(/^Xbox\b/))
    expect(cell()).toHaveFocus()
  })

  // «Elegir un gesto» only exists while the button has no gesture. When one is chosen, the panel becomes «Este botón
  // lo activa…» and the button that opened the dialog disappears (after focus is returned to it): focus fell on `body`.
  // With the new view before the dialog closes (no delay: the button is already gone when the dialog wants to return focus to it) and
  // after (with delay: focus is returned to it and it disappears later), which in the app depends on how long the core takes.
  it.each([0, 40])('«Choose a gesture» on a button with no gesture: on choosing it with Enter, focus goes to the panel title (delay %i ms)', async (delay) => {
    const { user } = await mountApp({ delay })
    await openTree(user)
    await user.click(xboxDrawing().querySelector('[data-output="guide"]')!)
    const panel = screen.getByRole('region', { name: outputLabel('guide').text })
    const choose = within(panel).getByRole('button', { name: es.outputDetail.chooseGesture })
    choose.focus()
    await user.keyboard('{Enter}')
    const dialog = await screen.findByRole('dialog')
    const free = within(dialog)
      .getAllByRole('button')
      .find((b) => !b.hasAttribute('disabled') && b.textContent?.includes(es.gestureSelector.free))
    free!.focus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await within(panel).findByText(es.outputDetail.triggeredBy)
    expect(choose.isConnected).toBe(false)
    await waitFor(() => expect(within(panel).getByRole('heading', { name: outputLabel('guide').text })).toHaveFocus())
  })

  it('«Remove» the gesture of a button with Enter: focus goes to the panel title, not to `body`', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await user.click(xboxDrawing().querySelector('[data-output="A"]')!)
    const panel = screen.getByRole('region', { name: 'A' })
    const remove = within(panel).getByRole('button', { name: /^Quitar/ })
    remove.focus()
    await user.keyboard('{Enter}')
    await within(panel).findByRole('button', { name: es.outputDetail.chooseGesture })
    expect(remove.isConnected).toBe(false)
    await waitFor(() => expect(within(panel).getByRole('heading', { name: 'A' })).toHaveFocus())
  })

  it('«Which gesture triggers …?» opened from a button panel: Escape returns focus to the button that opened it', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await user.click(xboxDrawing().querySelector('[data-output="guide"]')!)
    const other = within(screen.getByRole('region', { name: 'Botón Xbox' })).getByRole('button', { name: es.outputDetail.chooseGesture })
    other.focus()
    await user.keyboard('{Enter}')
    await screen.findByRole('dialog')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(other).toHaveFocus())
  })
})
