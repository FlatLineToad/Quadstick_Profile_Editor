import '@testing-library/jest-dom/vitest'
// «Descartar» threw away all the changes without asking or letting them be undone, right next to «Guardar»,
// while «Restablecer» (which can be undone with «Descartar») did ask. Now «Descartar» asks for confirmation just
// like «Restablecer»: the safe button («Volver») carries focus, and the text says what is lost.
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { openTree, makeAChange, mountApp } from './helpers'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const t = es.dialogs.discard
const bar = () => screen.getByRole('region', { name: es.changesBar.region })
const discardButton = () => within(bar()).getByRole('button', { name: es.changesBar.discard })

describe('«Discard» asks for confirmation (G-05)', () => {
  it('a click on «Discard» with changes opens a question and throws nothing away yet', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    const discard = vi.spyOn(api, 'discard')
    await user.click(discardButton())
    const question = await screen.findByRole('alertdialog')
    expect(within(question).getByText(t.title)).toBeVisible()
    expect(discard).not.toHaveBeenCalled()
    // The changes are still there, behind the question (with the dialog open, the rest of the page is hidden from screen readers).
    expect(screen.getByText(es.changesBar.pending)).toBeInTheDocument()
    expect(screen.queryByText(es.notices.discarded)).toBeNull()
  })

  it('the button that carries focus is the safe one («Go back»), not the one that throws away', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    await user.click(discardButton())
    const question = await screen.findByRole('alertdialog')
    await waitFor(() => expect(within(question).getByRole('button', { name: t.goBack })).toHaveFocus())
    expect(within(question).getByRole('button', { name: t.discard })).not.toHaveFocus()
  })

  it('with the keyboard: Enter on «Discard» and another Enter right after throw nothing away (the second lands on «Go back»)', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    const discard = vi.spyOn(api, 'discard')
    discardButton().focus()
    await user.keyboard('{Enter}')
    await screen.findByRole('alertdialog')
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(discard).not.toHaveBeenCalled()
    expect(within(bar()).getByText(es.changesBar.pending)).toBeVisible()
  })

  it('says what is lost: the profile name and that the controller goes back to what was last saved', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    await user.click(discardButton())
    const question = await screen.findByRole('alertdialog')
    expect(question).toHaveTextContent(t.text('Árbol de Cristal', true, false, false))
    expect(question).toHaveTextContent(t.note)
    // And the button says what it does.
    expect(within(question).getByRole('button', { name: t.discard })).toBeVisible()
  })

  it('«Go back» and Escape close the question without throwing anything away, and focus returns to «Discard»', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    const discard = vi.spyOn(api, 'discard')
    await user.click(discardButton())
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t.goBack }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(discardButton()).toHaveFocus())
    await user.click(discardButton())
    await screen.findByRole('alertdialog')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(discard).not.toHaveBeenCalled()
    expect(within(bar()).getByText(es.changesBar.pending)).toBeVisible()
  })

  it('confirming throws the changes away, gives notice that they were discarded and leaves focus on the bar status', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    const discard = vi.spyOn(api, 'discard')
    await user.click(discardButton())
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: t.discard }))
    await waitFor(() => expect(discard).toHaveBeenCalledTimes(1))
    await screen.findByText(es.notices.discarded)
    await waitFor(() => expect(within(bar()).queryByText(es.changesBar.pending)).toBeNull())
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await waitFor(() => expect(within(bar()).getByRole('status')).toHaveFocus())
  })

  it('the question text names exactly what is lost: profile, profile with advanced settings, controller values or both', () => {
    expect(t.text('Okami HD', true, false, false)).toBe('Se pierden los cambios sin guardar de «Okami HD».')
    expect(t.text('Okami HD', true, true, false)).toBe('Se pierden los cambios sin guardar de «Okami HD» (con sus ajustes avanzados).')
    expect(t.text('Okami HD', false, false, true)).toBe('Se pierden los cambios sin guardar de los valores del mando.')
    expect(t.text('Okami HD', true, true, true)).toBe(
      'Se pierden los cambios sin guardar de «Okami HD» (con sus ajustes avanzados) y de los valores del mando.',
    )
  })

  it('«Discard and continue» of the switch-profile notice already asked: it does not ask again', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    const discard = vi.spyOn(api, 'discard')
    await user.click(screen.getByRole('button', { name: es.nav.games }))
    await user.click(await screen.findByRole('button', { name: /^El Faro del Norte/ }))
    const notice = await screen.findByRole('alertdialog')
    expect(within(notice).getByText(es.dialogs.switchProfile.title)).toBeVisible()
    await user.click(within(notice).getByRole('button', { name: es.dialogs.switchProfile.discardAndContinue }))
    await waitFor(() => expect(discard).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await screen.findByRole('heading', { level: 1, name: 'El Faro del Norte' })
  })
})
