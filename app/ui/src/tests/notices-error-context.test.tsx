import '@testing-library/jest-dom/vitest'
// An opening error stayed put even if another profile was opened fine afterwards or the screen
// changed, and in Juegos the alert was fixed on top of the covers. The error belongs to an action: it dies with
// the next opening that succeeds or on leaving the screen where it appeared, and it is painted in the flow, not fixed over the content.
import { cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { goTo, mountApp } from './helpers'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const openingError = { kind: 'profile', text: 'not a QuadStick profile: it has no «Profile» sheet', cause: { kind: 'not_a_profile' } }
const errorsRegion = () => document.querySelector<HTMLElement>('[data-region="errors"]')!

describe('the error alert dies with the action it belongs to (G-09)', () => {
  it('an opening error stays there while on the same screen', async () => {
    const { user, api } = await mountApp()
    vi.spyOn(api, 'openGame').mockRejectedValue(openingError)
    await user.click(await screen.findByRole('button', { name: /^Árbol de Cristal/ }))
    await waitFor(() => expect(errorsRegion()).not.toBeEmptyDOMElement())
  })

  it('on opening another profile successfully, the earlier error disappears', async () => {
    const { user, api } = await mountApp()
    const fails = vi.spyOn(api, 'openGame').mockRejectedValueOnce(openingError)
    await user.click(await screen.findByRole('button', { name: /^Árbol de Cristal/ }))
    await waitFor(() => expect(errorsRegion()).not.toBeEmptyDOMElement())
    // The second opening (another game) uses the real demo and succeeds.
    await user.click(await screen.findByRole('button', { name: /^El Faro del Norte/ }))
    await screen.findByRole('heading', { level: 1, name: 'El Faro del Norte' })
    expect(errorsRegion()).toBeEmptyDOMElement()
    // Two openings: the first one rejected and the second, which goes to the real demo.
    expect(fails).toHaveBeenCalledTimes(2)
  })

  it('on changing screen, the error that showed on another stops being shown', async () => {
    const { user, api } = await mountApp()
    vi.spyOn(api, 'openGame').mockRejectedValue(openingError)
    await user.click(await screen.findByRole('button', { name: /^Árbol de Cristal/ }))
    await waitFor(() => expect(errorsRegion()).not.toBeEmptyDOMElement())
    await goTo(user, es.nav.controller)
    expect(errorsRegion()).toBeEmptyDOMElement()
  })

  it('a notice that is not an error is not affected by the screen change (its own timer closes it)', async () => {
    const { user } = await mountApp()
    await goTo(user, es.nav.controller)
    // With no error in between, changing screen does not touch the errors region.
    await goTo(user, es.nav.games)
    expect(errorsRegion()).toBeEmptyDOMElement()
  })

  it('the alert goes in the flow, above the content, not fixed over it', async () => {
    const { user, api } = await mountApp()
    vi.spyOn(api, 'openGame').mockRejectedValue(openingError)
    await user.click(await screen.findByRole('button', { name: /^Árbol de Cristal/ }))
    await waitFor(() => expect(errorsRegion()).not.toBeEmptyDOMElement())
    expect(errorsRegion().closest('.sticky, .fixed, .absolute')).toBeNull()
  })
})
