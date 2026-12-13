import '@testing-library/jest-dom/vitest'
// An original QuadStick plugged in (and none of ours): the Controller screen says it is one, instead of
// «No hay ningún mando conectado», and that the app does not configure it.
import { act, cleanup, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { goTo, mountApp } from './helpers'

afterEach(cleanup)

describe('an original QuadStick plugged in', () => {
  it('the Controller screen says it is an original QuadStick, not that there is no controller', async () => {
    const { user, demo } = await mountApp()
    await act(async () => demo.setState('original_quadstick'))
    await goTo(user, es.nav.controller)
    expect(screen.getAllByText(es.controllerNotice.original_quadstick.title).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(es.controllerNotice.original_quadstick.text).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText(es.controllerNotice.searching.title)).toBeNull()
  })

  it('the sidebar says «QuadStick original» in two words', async () => {
    const { user, demo } = await mountApp()
    await act(async () => demo.setState('original_quadstick'))
    await goTo(user, es.nav.controller)
    expect(es.shortStatus.original_quadstick).toBe('QuadStick original')
    const lateral = screen.getByRole('complementary', { hidden: true }) ?? document.body
    expect(within(lateral).getAllByText(es.shortStatus.original_quadstick).length).toBeGreaterThanOrEqual(1)
  })

  it('its USB identifier is under the technical details', async () => {
    const { user, demo } = await mountApp()
    await act(async () => demo.setState('original_quadstick'))
    await goTo(user, es.nav.controller)
    expect(screen.getAllByText(es.controllerNotice.usbDetails('16D0:092B')).length).toBeGreaterThanOrEqual(1)
  })

  it('zeroing and calibrating stay disabled: nothing is sent to it', async () => {
    const { user, demo } = await mountApp()
    await act(async () => demo.setState('original_quadstick'))
    await goTo(user, es.nav.controller)
    expect(screen.getByRole('button', { name: es.controller.zero })).toBeDisabled()
    expect(screen.getByRole('button', { name: es.controller.calibrate })).toBeDisabled()
  })
})
