// «Sensores de presión» and «Joystick» on «Mando» do not take the reading at the click: they count down 3 s on the same button
// («Cancelar (3)», «(2)», «(1)»), to let go of the mouthpiece or the joystick and to undo a click by mistake. Another click, or
// Esc on the button, cancels; so do the controller going away and leaving the screen. What is coming and «Cancelado: no ha
// cambiado nada.» go in the overlaid notice.
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { goTo, mountApp } from './helpers'

// The length of a second of the countdown, per test: long to cancel it in time, 1 ms to see it end.
const clock = vi.hoisted(() => ({ tick: 1000 }))
vi.mock('@/logic/countdown', () => ({
  COUNTDOWN_SECONDS: 3,
  get COUNTDOWN_TICK_MS() {
    return clock.tick
  },
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  clock.tick = 1000
})

const notices = () => document.querySelector<HTMLElement>('[data-region="notices"]')!
// `toHaveTextContent` folds the page's spaces, the no-break one before «s» too: the expected text is folded the same way.
const folded = (text: string) => text.replace(/\s+/g, ' ')

async function onController() {
  const app = await mountApp()
  const zero = vi.spyOn(app.api, 'zero')
  const calibrate = vi.spyOn(app.api, 'calibrateJoystick')
  await goTo(app.user, es.nav.controller)
  return { ...app, zero, calibrate }
}

describe('the countdown of the calibration buttons', () => {
  it('a click starts it on the same button, says what is coming and holds the other button', async () => {
    const app = await onController()
    await app.user.click(await screen.findByRole('button', { name: es.controller.zero }))
    const button = screen.getByRole('button', { name: es.controller.cancelCountdown(3) })
    expect(button).toHaveFocus()
    expect(notices()).toHaveTextContent(folded(es.controller.zeroCountdown(3)))
    expect(screen.getByRole('button', { name: es.controller.calibrate })).toBeDisabled()
    expect(app.zero).not.toHaveBeenCalled()
    // It counts down on the button.
    await screen.findByRole('button', { name: es.controller.cancelCountdown(2) }, { timeout: 2000 })
  })

  it('another click cancels it: nothing is sent and it says so', async () => {
    const app = await onController()
    await app.user.click(await screen.findByRole('button', { name: es.controller.zero }))
    await app.user.click(screen.getByRole('button', { name: es.controller.cancelCountdown(3) }))
    expect(screen.getByRole('button', { name: es.controller.zero })).toHaveFocus()
    expect(notices()).toHaveTextContent(es.controller.countdownCanceled)
    expect(screen.getByRole('button', { name: es.controller.calibrate })).toBeEnabled()
    await act(async () => new Promise((r) => setTimeout(r, 50)))
    expect(app.zero).not.toHaveBeenCalled()
  })

  it('Esc on the button cancels it too', async () => {
    const app = await onController()
    await app.user.click(await screen.findByRole('button', { name: es.controller.calibrate }))
    expect(notices()).toHaveTextContent(folded(es.controller.calibrateCountdown(3)))
    await app.user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: es.controller.calibrate })).toHaveFocus()
    expect(notices()).toHaveTextContent(es.controller.countdownCanceled)
    expect(app.calibrate).not.toHaveBeenCalled()
  })

  it('at the end it takes the reading once, and the button is back', async () => {
    clock.tick = 1
    const app = await onController()
    await app.user.click(await screen.findByRole('button', { name: es.controller.calibrate }))
    await waitFor(() => expect(notices()).toHaveTextContent(es.notices.calibrateDone))
    expect(app.calibrate).toHaveBeenCalledTimes(1)
    expect(app.zero).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: es.controller.calibrate })).toBeEnabled()
    expect(screen.getByRole('button', { name: es.controller.zero })).toBeEnabled()
  })

  it('the controller going away in the middle cancels it', async () => {
    const app = await onController()
    await app.user.click(await screen.findByRole('button', { name: es.controller.zero }))
    await act(async () => app.demo.setState('searching'))
    await waitFor(() => expect(notices()).toHaveTextContent(es.controller.countdownCanceled))
    // Back again, nothing resumes on its own.
    await act(async () => app.demo.setState('connected'))
    const zero = await screen.findByRole('button', { name: es.controller.zero })
    expect(zero).toBeEnabled()
    await act(async () => new Promise((r) => setTimeout(r, 50)))
    expect(app.zero).not.toHaveBeenCalled()
  })

  it('leaving the screen cancels it', async () => {
    const app = await onController()
    await app.user.click(await screen.findByRole('button', { name: es.controller.zero }))
    await goTo(app.user, es.nav.games)
    expect(notices()).toHaveTextContent(es.controller.countdownCanceled)
    await act(async () => new Promise((r) => setTimeout(r, 50)))
    expect(app.zero).not.toHaveBeenCalled()
  })
})
