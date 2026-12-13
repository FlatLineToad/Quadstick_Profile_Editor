// @vitest-environment jsdom
//
// «Mando»: the controller's firmware. The firmware in use and its version, «Actualizar el firmware» only when the app carries a newer
// image for its board, the step while the update runs (each one read by the live region) and how it ended; «Instalar desde un
// archivo…»; and, for a controller whose board is not known (one waiting in BOOTSEL, the test firmware), the board to choose.
// The demo walks the update's steps as the core does (`demo.ts`, `updateFirmware`).
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { goTo, mountApp, updateAndConfirm } from './helpers'

afterEach(() => cleanup())

const f = es.firmware

async function onController(options: Parameters<typeof mountApp>[0] = {}) {
  const app = await mountApp(options)
  await goTo(app.user, es.nav.controller)
  await screen.findByRole('heading', { level: 1, name: es.controller.title })
  return app
}

const status = () => document.querySelector<HTMLElement>('[data-region="firmware"]')!

describe('Mando: the firmware', () => {
  it('says the firmware in use, offers the newer image and, once updated, says how it ended and no longer offers it', async () => {
    const { user } = await onController()
    const inUse = () => screen.getByText(es.controller.firmwareInUse, { selector: 'dt' }).nextElementSibling
    expect(inUse()).toHaveTextContent('B · 0.5.0')
    expect(screen.getByText(f.available('0.6.0'))).toBeInTheDocument()
    expect(screen.getByText(f.updateHelp)).toBeInTheDocument()
    await updateAndConfirm(user, f.update('0.6.0'))
    // The steps go through the live region; then the result.
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.stayed.title })).toBeInTheDocument())
    expect(status()).toHaveTextContent(f.outcome.stayed.text('0.6.0'))
    expect(inUse()).toHaveTextContent('B · 0.6.0')
    expect(screen.queryByRole('button', { name: f.update('0.6.0') })).not.toBeInTheDocument()
    expect(screen.getByText(f.upToDate)).toBeInTheDocument()
    // «Instalar desde un archivo…» stays: a firmware built after the app.
    expect(screen.getByRole('button', { name: f.fromFile })).toBeEnabled()
    await user.click(within(status()).getByRole('button', { name: f.close }))
    expect(within(status()).queryByRole('heading')).not.toBeInTheDocument()
  })

  it('shows each step while the update runs, and says not to unplug the controller', async () => {
    const { user } = await onController({ delay: 40 })
    await updateAndConfirm(user, f.update('0.6.0'))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.stepsTitle })).toBeInTheDocument())
    expect(status()).toHaveTextContent(f.doNotUnplug)
    await waitFor(() => expect(status()).toHaveTextContent(f.steps.verifying), { timeout: 4000 })
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.stayed.title })).toBeInTheDocument(), {
      timeout: 4000,
    })
  })

  it('installs a firmware from a file chosen in the dialog', async () => {
    const { user } = await onController()
    await user.click(screen.getByRole('button', { name: f.fromFile }))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.stayed.title })).toBeInTheDocument())
  })

  it('a controller waiting in BOOTSEL: the board is proposed, and installing brings it back connected', async () => {
    const { user, demo } = await onController()
    act(() => demo.setState('bootloader'))
    const radio = await screen.findByRole('radio', { name: 'rev04b' })
    expect(radio).toBeChecked()
    expect(screen.getByText(f.unknownBoard)).toBeInTheDocument()
    await updateAndConfirm(user, f.install('0.6.0'))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.stayed.title })).toBeInTheDocument())
    expect(screen.getAllByText(es.shortStatus.connected).length).toBeGreaterThan(0)
  })

  it('with the test firmware it asks to hold BOOTSEL, and the wait can be canceled', async () => {
    const { user, demo } = await onController({ delay: 60 })
    act(() => demo.setState('bench_firmware'))
    await updateAndConfirm(user, f.install('0.6.0'))
    await waitFor(() => expect(status()).toHaveTextContent(f.holdBootsel))
    await user.click(within(status()).getByRole('button', { name: f.cancel }))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.cancelled.title })).toBeInTheDocument(), {
      timeout: 4000,
    })
    expect(screen.getAllByText(es.shortStatus.bench_firmware).length).toBeGreaterThan(0)
  })
})
