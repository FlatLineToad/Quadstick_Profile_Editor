// The close dialog names unsaved slot changes (UIS-01): alone, they lead the question; with profile changes, they are
// added to it.
import { act, cleanup, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mountApp } from './helpers'
import { es } from '@/i18n/catalogs/es'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const turn = () => new Promise((r) => setTimeout(r, 0))

async function closeWindow(demo: { simulateClose(): void }) {
  await act(async () => {
    demo.simulateClose()
    await turn()
  })
}

describe('the close dialog and the slots', () => {
  it('only the slots unsaved: it asks about the slots', async () => {
    const p = await mountApp({ slots: true })
    await act(async () => {
      await p.store.getState().slotsGesture(1500, 'sip')
    })
    const close = vi.spyOn(p.api, 'closeAndExit')
    await closeWindow(p.demo)
    const dialog = await screen.findByRole('alertdialog', { name: es.dialogs.close.slotsTitle })
    expect(within(dialog).getByText(es.dialogs.close.slotsText)).toBeInTheDocument()
    expect(within(dialog).queryByText(es.dialogs.close.slotsToo)).toBeNull()
    expect(close).not.toHaveBeenCalled()
    await p.user.click(within(dialog).getByRole('button', { name: es.dialogs.close.discardAndClose }))
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('profile changes and the slots unsaved: the usual question, with the slots added', async () => {
    const p = await mountApp({ slots: true })
    await act(async () => {
      await p.store.getState().slotsGesture(1500, 'sip')
      await p.store.getState().newStandaloneProfile()
      await p.store.getState().assign(1, 'mp_center_puff', 'Y')
    })
    await closeWindow(p.demo)
    const dialog = await screen.findByRole('alertdialog', { name: es.dialogs.close.title })
    expect(within(dialog).getByText(es.dialogs.close.slotsToo)).toBeInTheDocument()
  })
})
