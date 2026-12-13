// @vitest-environment jsdom
//
// The Editor says in its header which controller slot the open profile is in («Ranura 2», with its chip) or «Sin ranura», and leads to
// Juegos to change it. And at the top, in Mando and Juegos with no open profile (where the changes bar does not show), the bar says which
// slot the controller runs («Ranura activa del mando: n»). With a controller on the previous firmware none of this shows up.
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { chooseForSlot, openTree, goTo, mountApp, openStandalone } from './helpers'

afterEach(() => cleanup())

const inHeader = () => document.querySelector<HTMLElement>('[data-region="editor-slot"]')
const activeBar = () => screen.queryByRole('region', { name: es.slots.bar.region })

describe('Editor: the slot of the open profile', () => {
  it('says «Slot 2» with its chip for a profile that goes in slot 2', async () => {
    const { user } = await mountApp({ slots: true })
    await openTree(user)
    await waitFor(() => expect(inHeader()).not.toBeNull())
    expect(inHeader()).toHaveTextContent(es.slots.controller.slot(2))
    const chip = inHeader()!.querySelector('[data-slot-chip]')
    expect(chip).toHaveTextContent('2')
    expect(chip).toHaveStyle({ backgroundColor: '#FFD000' })
  })

  it('says «No slot» (chip with a dash) for a profile that is in none, and leads to Games to choose it', async () => {
    const { user } = await mountApp({ slots: true })
    await openStandalone(user, 'Puff tests')
    await waitFor(() => expect(inHeader()).not.toBeNull())
    expect(inHeader()).toHaveTextContent(es.slots.noSlot)
    expect(inHeader()!.querySelector('[data-slot-chip]')).toHaveTextContent(es.slots.emptyChip)
    await user.click(within(inHeader()!).getByRole('button', { name: es.slots.editor.choose }))
    await screen.findByRole('heading', { level: 1, name: es.games.title })
  })

  it('follows the assignment made in Games even if it is not saved', async () => {
    const { user } = await mountApp({ slots: true })
    await screen.findByRole('region', { name: es.slots.controller.title })
    await chooseForSlot(user, 3, 'Puff tests')
    await screen.findByText(es.slots.pending)
    await openStandalone(user, 'Puff tests')
    await waitFor(() => expect(inHeader()).toHaveTextContent(es.slots.controller.slot(3)))
  })

  it('with a controller on the previous firmware it says nothing about slots', async () => {
    const { user } = await mountApp()
    await openTree(user)
    expect(inHeader()).toBeNull()
  })
})

describe('the top bar in Controller and Games with no open profile: the active controller slot', () => {
  it('in Games and in Controller it says «Active controller slot: 1», and the side tube gesture changes it', async () => {
    const { user, demo } = await mountApp({ slots: true })
    await screen.findByRole('heading', { level: 1, name: es.games.title })
    await waitFor(() => expect(activeBar()).not.toBeNull())
    expect(activeBar()).toHaveTextContent(es.slots.bar.active(1))
    expect(activeBar()).toHaveTextContent('El Faro del Norte')
    expect(activeBar()!.querySelector('[data-slot-chip]')).toHaveStyle({ backgroundColor: '#FFD000' })
    // The changes bar does not show up (there is no open profile).
    expect(screen.queryByRole('region', { name: es.changesBar.region })).toBeNull()
    await goTo(user, es.nav.controller)
    await screen.findByRole('heading', { level: 1, name: es.controller.title })
    expect(activeBar()).toHaveTextContent(es.slots.bar.active(1))
    act(() => demo.simulateSlotGesture(2))
    await waitFor(() => expect(activeBar()).toHaveTextContent(es.slots.bar.active(2)))
    expect(activeBar()).toHaveTextContent('Árbol de Cristal')
  })

  it('with an open profile, the top one is the changes bar (not the active slot one)', async () => {
    const { user } = await mountApp({ slots: true })
    await openTree(user)
    await goTo(user, es.nav.controller)
    await screen.findByRole('heading', { level: 1, name: es.controller.title })
    expect(screen.getByRole('region', { name: es.changesBar.region })).toBeInTheDocument()
    expect(activeBar()).toBeNull()
  })

  it('with no controller, or with a controller on the previous firmware, it does not show', async () => {
    const { demo } = await mountApp({ slots: true })
    await waitFor(() => expect(activeBar()).not.toBeNull())
    act(() => demo.setState('searching'))
    await waitFor(() => expect(activeBar()).toBeNull())
    cleanup()
    await mountApp()
    await screen.findByRole('heading', { level: 1, name: es.games.title })
    expect(activeBar()).toBeNull()
  })
})
