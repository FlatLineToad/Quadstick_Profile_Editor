import '@testing-library/jest-dom/vitest'
// «Todo guardado» with the green mark only appears when what is saved on the PC and what
// the controller stores are the same. Before, the header compared only with the PC file and said «Todo guardado» with a
// profile the controller had never received, or with another game's, while the editor's notice said the opposite.
//
// Each case of `on_controller` (the connected controller) and the controller that is not there: what the header says and whether it carries the mark.
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { openTree, makeAChange, mountApp } from './helpers'

afterEach(() => cleanup())

const bar = () => screen.getByRole('region', { name: es.changesBar.region })
/** The bar's status text (the live region that announces what happens). */
const state = () => within(bar()).getByRole('status')
/** The green mark: only with everything saved. */
const greenMark = () => state().querySelector('.lucide-circle-check')

type Fitted = Awaited<ReturnType<typeof mountApp>>

async function withSaved(m: Fitted, what: Parameters<Fitted['demo']['setSaved']>[0]) {
  await act(async () => m.demo.setSaved(what))
}

describe('the header tells the truth about the controller (G-04)', () => {
  it('the controller stores the profile of another game: it does not say «All saved», carries no green mark and names the other profile', async () => {
    const m = await mountApp()
    await openTree(m.user)
    // The demo's state on opening: the controller has «El Faro del Norte».
    await waitFor(() => expect(state()).toHaveTextContent(es.changesBar.savedOnPc))
    expect(state()).not.toHaveTextContent(es.changesBar.saved)
    expect(state()).toHaveTextContent(es.changesBar.controller.other('El Faro del Norte'))
    expect(greenMark()).toBeNull()
  })

  it('the controller has no profile: it says so and carries no green mark', async () => {
    const m = await mountApp()
    await openTree(m.user)
    await withSaved(m, 'none')
    await waitFor(() => expect(state()).toHaveTextContent(es.changesBar.controller.none))
    expect(state()).toHaveTextContent(es.changesBar.savedOnPc)
    expect(state()).not.toHaveTextContent(es.changesBar.saved)
    expect(greenMark()).toBeNull()
  })

  it('the controller has another version of this profile: it says so and carries no green mark', async () => {
    const m = await mountApp()
    await openTree(m.user)
    await withSaved(m, 'other_version')
    await waitFor(() => expect(state()).toHaveTextContent(es.changesBar.controller.otherVersion))
    expect(state()).not.toHaveTextContent(es.changesBar.saved)
    expect(greenMark()).toBeNull()
  })

  it('the controller stores this same profile: «All saved» with the green mark', async () => {
    const m = await mountApp()
    await openTree(m.user)
    await withSaved(m, 'this')
    await waitFor(() => expect(state()).toHaveTextContent(es.changesBar.saved))
    expect(state()).not.toHaveTextContent(es.changesBar.savedOnPc)
    expect(greenMark()).not.toBeNull()
  })

  it('with no controller connected: saved on the PC, no green mark, and it says there is no controller', async () => {
    const m = await mountApp()
    await openTree(m.user)
    await act(async () => m.demo.setState('searching'))
    await waitFor(() => expect(state()).toHaveTextContent(es.changesBar.controller.noController))
    expect(state()).toHaveTextContent(es.changesBar.savedOnPc)
    expect(state()).not.toHaveTextContent(es.changesBar.saved)
    expect(greenMark()).toBeNull()
  })

  it('the new status is not in the grey of «all is well»: it uses the warning colour of the system itself, not green', async () => {
    const m = await mountApp()
    await openTree(m.user)
    await waitFor(() => expect(state()).toHaveTextContent(es.changesBar.savedOnPc))
    expect(state().querySelector('[data-controller-status]')).toHaveAttribute('data-controller-status', 'other')
    expect(state().querySelector('.text-primary')).toBeNull()
  })

  it('on really saving to the controller, the header changes to «All saved» with the mark', async () => {
    const m = await mountApp()
    await openTree(m.user)
    await makeAChange(m.user)
    await m.user.click(within(bar()).getByRole('button', { name: es.changesBar.save }))
    const notice = await screen.findByRole('alertdialog')
    await m.user.click(within(notice).getByRole('button', { name: es.dialogs.replace.replace }))
    await waitFor(() => expect(state()).toHaveTextContent(es.changesBar.saved))
    expect(greenMark()).not.toBeNull()
  })

  it('a profile saved on the controller but with no PC copy is not «All saved» either', async () => {
    const m = await mountApp()
    await openTree(m.user)
    await withSaved(m, 'this')
    await waitFor(() => expect(state()).toHaveTextContent(es.changesBar.saved))
    await act(async () => m.demo.setPcCopyStale(true))
    await waitFor(() => expect(state()).toHaveTextContent(es.changesBar.pcCopy))
    expect(state()).not.toHaveTextContent(es.changesBar.saved)
    expect(greenMark()).toBeNull()
  })

  it('with unsaved changes it still says «Unsaved changes» (no changes in this zone)', async () => {
    const m = await mountApp()
    await openTree(m.user)
    await makeAChange(m.user)
    expect(state()).toHaveTextContent(es.changesBar.pending)
    expect(state()).not.toHaveTextContent(es.changesBar.savedOnPc)
    expect(greenMark()).toBeNull()
  })
})
