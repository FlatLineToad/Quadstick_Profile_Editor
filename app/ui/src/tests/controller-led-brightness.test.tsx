// @vitest-environment jsdom
//
// «Controller»: the LED brightness slider in the «Calibrate» card, under its two buttons. It is the controller's general
// brightness (`brightness` of its `prefs.csv`): each change is shown on the controller at once (provisional, at most every
// 150 ms) and saved 600 ms after the last one. While something is being tried on the controller without saving it is off,
// with a note; if the active profile sets its brightness, a note says so; a save refused because the controller was not at
// rest (`busy`) says so, and the brightness stays. The tests with the timing run with fake timers over the demo.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDemo } from '@/api/demo'
import { Notices } from '@/components/Notices'
import { createTelemetrySource } from '@/logic/telemetry'
import { Controller } from '@/screens/Controller'
import { AppContext, createAppContext } from '@/state'
import { es } from '@/i18n/catalogs/es'
import { goTo, mountApp } from './helpers'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const c = es.controller
/** The percent unit as the catalog writes it after a number. */
const PCT = es.sensitivity.units.percent
/** The «−» and «+» buttons, named like those of a sensitivity setting. */
const lower = es.sensitivity.lower(c.ledBrightness.toLocaleLowerCase('es'))
const raise = es.sensitivity.raise(c.ledBrightness.toLocaleLowerCase('es'))

/** The «Calibrate» card. */
const calibrateCard = () => screen.getByRole('heading', { level: 2, name: c.calibrationTitle }).closest('section')!
const slider = () => within(calibrateCard()).getByRole('slider', { name: c.ledBrightness })
/** The field to type the number in, next to the slider. */
const field = () => within(calibrateCard()).getByRole('textbox', { name: es.sensitivity.valueAria(c.ledBrightness) })
/** Types `text` in the field and presses Enter. */
const type = (text: string) => {
  fireEvent.change(field(), { target: { value: text } })
  fireEvent.keyDown(field(), { key: 'Enter' })
}

/** The whole app over the demo, on «Controller». */
async function onController(before?: Parameters<typeof mountApp>[1]) {
  const app = await mountApp({}, before)
  await goTo(app.user, es.nav.controller)
  await screen.findByRole('heading', { level: 1, name: c.title })
  return app
}

/**
 * «Controller» alone over the demo, with fake timers, so the 150 ms and the 600 ms can be counted. The store does not listen
 * to the demo's events: what the controller says reaches it because the store reads the controller's state after each command
 * (as the app does, without waiting for the next poll).
 */
async function withFakeTimers() {
  vi.useFakeTimers()
  const platform = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
  const ctx = createAppContext(
    platform,
    createTelemetrySource((f) => {
      f(0)
      return 1
    }),
  )
  ctx.store.setState({ controller: await platform.api.controllerState(), screen: 'controller' })
  const sent = vi.spyOn(platform.api, 'setLedBrightness')
  render(
    <AppContext.Provider value={ctx}>
      <Notices />
      <Controller />
    </AppContext.Provider>,
  )
  return { ...platform, ctx, sent }
}

/** `ms` go by, and what they set off (sends, the state read after them) has finished. */
async function passes(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms))
  await act(async () => {})
}

const move = (to: number) => fireEvent.change(slider(), { target: { value: String(to) } })

describe('Controller: the LED brightness', () => {
  it('renders_under_the_calibrate_buttons', async () => {
    await onController((p) => void p.api.setLedBrightness(40, true))
    const card = calibrateCard()
    const zero = within(card).getByRole('button', { name: c.zero })
    const calibrate = within(card).getByRole('button', { name: c.calibrate })
    const led = slider()
    // After the two buttons, in the same card.
    expect(zero.compareDocumentPosition(led) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(calibrate.compareDocumentPosition(led) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The value is the controller's `led_brightness.value`, with its unit.
    expect(led).toHaveValue('40')
    expect(led).toHaveAttribute('aria-valuetext', `40${PCT}`)
    // The number is in the field next to it, to read it and to type it.
    expect(field()).toHaveValue('40')
    expect(field()).toBeEnabled()
    expect(led).toBeEnabled()
    // The help says where it is saved, and the screen reader reads it with the slider.
    const help = within(card).getByText(c.ledBrightnessHelp)
    expect(led.getAttribute('aria-describedby')?.split(' ')).toContain(help.id)
    expect(within(card).getByRole('button', { name: lower })).toBeEnabled()
    expect(within(card).getByRole('button', { name: raise })).toBeEnabled()
  })

  it('previews_then_saves', async () => {
    const { sent } = await withFakeTimers()
    move(30)
    await passes(100)
    move(25)
    await passes(50)
    // Shown on the controller, not saved yet.
    const previews = sent.mock.calls.filter(([, save]) => !save)
    expect(previews.length).toBeGreaterThanOrEqual(1)
    expect(previews.length).toBeLessThanOrEqual(2)
    expect(previews.at(-1)).toEqual([25, false])
    expect(slider()).toHaveValue('25')
    // 600 ms after the last change it is saved, once.
    await passes(549)
    expect(sent.mock.calls.filter(([, save]) => save)).toEqual([])
    await passes(1)
    expect(sent.mock.calls.filter(([, save]) => save)).toEqual([[25, true]])
    await passes(2000)
    expect(sent.mock.calls.filter(([, save]) => save)).toEqual([[25, true]])
    expect(slider()).toHaveValue('25')
    expect(slider()).toHaveAttribute('aria-valuetext', `25${PCT}`)
  })

  it('saves at once when the screen goes away with a change waiting', async () => {
    const { sent, ctx } = await withFakeTimers()
    move(30)
    await passes(200)
    expect(sent.mock.calls.filter(([, save]) => save)).toEqual([])
    cleanup()
    await passes(0)
    expect(sent.mock.calls.filter(([, save]) => save)).toEqual([[30, true]])
    const m = ctx.store.getState().controller
    expect(m?.kind === 'connected' && m.led_brightness.value).toBe(30)
  })

  it('closing the app saves a change that waits, before it closes', async () => {
    const { api, ctx, sent } = await withFakeTimers()
    const close = vi.spyOn(api, 'closeAndExit')
    move(30)
    await passes(200)
    expect(sent.mock.calls).toEqual([[30, false]])
    // The window's X before the 600 ms: the process ends without unmounting anything, so the store has to save it first.
    await act(() => ctx.store.getState().onCloseRequested())
    expect(sent.mock.calls).toEqual([
      [30, false],
      [30, true],
    ])
    expect(close).toHaveBeenCalledTimes(1)
    expect(close.mock.invocationCallOrder[0]).toBeGreaterThan(sent.mock.invocationCallOrder[1])
    const m = ctx.store.getState().controller
    expect(m?.kind === 'connected' && m.led_brightness.value).toBe(30)
    // Nothing is left to send afterwards.
    await passes(2000)
    expect(sent.mock.calls).toHaveLength(2)
  })

  it('closing right after leaving the screen waits for the save that is on its way', async () => {
    const { api, ctx, sent } = await withFakeTimers()
    let saved = false
    // The demo's own method (`api.setLedBrightness` is already the spy).
    const real = (Object.getPrototypeOf(api) as typeof api).setLedBrightness.bind(api)
    // The controller takes 300 ms to save: the close must not end the app before it answers.
    sent.mockImplementation((value, save) =>
      save
        ? new Promise<void>((resolve) =>
            setTimeout(() => {
              saved = true
              void real(value, save).then(resolve)
            }, 300),
          )
        : real(value, save),
    )
    const closedAfterSaving: boolean[] = []
    vi.spyOn(api, 'closeAndExit').mockImplementation(async () => {
      closedAfterSaving.push(saved)
    })
    move(30)
    await passes(200)
    // Another screen: the slider goes away and saves what waited.
    cleanup()
    const closing = ctx.store.getState().onCloseRequested()
    await passes(300)
    await act(() => closing)
    expect(sent.mock.calls.filter(([, save]) => save)).toEqual([[30, true]])
    expect(closedAfterSaving).toEqual([true])
  })

  it('the previews that wait behind a slow save are not replayed: only the latest goes', async () => {
    const { api, sent } = await withFakeTimers()
    // The demo's own method (`api.setLedBrightness` is already the spy).
    const real = (Object.getPrototypeOf(api) as typeof api).setLedBrightness.bind(api)
    // On the bench the `commit` can hold the core for up to 5 s before it answers.
    sent.mockImplementation((value, save) =>
      save
        ? new Promise<void>((resolve, reject) => setTimeout(() => void real(value, save).then(resolve, reject), 5000))
        : real(value, save),
    )
    move(30)
    await passes(700)
    expect(sent.mock.calls).toEqual([
      [30, false],
      [30, true],
    ])
    // While that save is on its way the slider keeps moving: each step waits its turn behind it.
    move(40)
    await passes(200)
    move(45)
    await passes(200)
    move(50)
    await passes(800)
    await passes(10_000)
    // The LEDs do not go through 40 and 45 again: what goes is the latest value, and its save.
    expect(sent.mock.calls).toEqual([
      [30, false],
      [30, true],
      [50, false],
      [50, true],
    ])
    expect(slider()).toHaveValue('50')
  })

  it('a state read while a change waits does not move the slider back', async () => {
    const { ctx } = await withFakeTimers()
    move(30)
    await passes(10)
    // A poll that read the controller before the change: the slider stays where it was put.
    const m = ctx.store.getState().controller
    if (m?.kind !== 'connected') throw new Error('no controller')
    act(() => ctx.store.setState({ controller: { ...m, led_brightness: { ...m.led_brightness, value: 75 } } }))
    expect(slider()).toHaveValue('30')
    await passes(1000)
    expect(slider()).toHaveValue('30')
  })

  it('disabled_while_a_profile_is_under_test', async () => {
    const { demo } = await onController()
    act(() => demo.setLedBrightnessUnderTest(true))
    const note = await within(calibrateCard()).findByText(c.ledBrightnessUnderTest)
    const led = slider()
    expect(led).toBeDisabled()
    expect(led.getAttribute('aria-describedby')?.split(' ')).toContain(note.id)
    expect(within(calibrateCard()).getByRole('button', { name: lower })).toBeDisabled()
    expect(within(calibrateCard()).getByRole('button', { name: raise })).toBeDisabled()
    // Once it is saved or discarded, the slider works again.
    act(() => demo.setLedBrightnessUnderTest(false))
    await waitFor(() => expect(slider()).toBeEnabled())
    expect(within(calibrateCard()).queryByText(c.ledBrightnessUnderTest)).toBeNull()
  })

  it('shows_the_own_brightness_note', async () => {
    const { demo } = await onController()
    act(() => demo.setLedBrightnessOwn(20))
    const note = await within(calibrateCard()).findByText((_, el) => el?.textContent === c.ledBrightnessOwn('20'))
    expect(slider().getAttribute('aria-describedby')?.split(' ')).toContain(note.id)
    // It is still the controller's value that the slider changes.
    expect(slider()).toBeEnabled()
    expect(slider()).toHaveValue('75')
    act(() => demo.setLedBrightnessOwn(null))
    await waitFor(() => expect(within(calibrateCard()).queryByText((_, el) => el?.textContent === c.ledBrightnessOwn('20'))).toBeNull())
  })

  it('busy_shows_the_notice_and_keeps_the_value', async () => {
    const { demo, sent } = await withFakeTimers()
    demo.setControllerBusy(true)
    move(25)
    await passes(700)
    expect(sent.mock.calls.filter(([, save]) => save)).toEqual([[25, true]])
    const errors = document.querySelector<HTMLElement>('[data-region="errors"]')!
    expect(errors).toHaveTextContent(c.ledBrightnessBusy)
    // Not the core's raw rejection: the notice says what it means.
    expect(errors).not.toHaveTextContent(/busy/)
    // The controller still shows it, unsaved: the slider stays on 25.
    expect(slider()).toHaveValue('25')
    await passes(2000)
    expect(slider()).toHaveValue('25')
    // At rest again, the next save goes through and the notice goes away.
    demo.setControllerBusy(false)
    move(26)
    await passes(700)
    expect(sent.mock.calls.filter(([, save]) => save).at(-1)).toEqual([26, true])
    expect(errors).not.toHaveTextContent(c.ledBrightnessBusy)
  })

  it('a refused change goes back to what the controller shows', async () => {
    const { demo, sent } = await withFakeTimers()
    demo.setLedBrightnessUnderTest(true)
    // The block arrived after the slider was moved (the store had not read it yet): the core refuses, nothing is saved.
    move(40)
    await passes(700)
    expect(sent.mock.calls).toEqual([[40, false]])
    expect(slider()).toHaveValue('75')
    expect(slider()).toBeDisabled()
    expect(document.querySelector('[data-region="errors"]')).toHaveTextContent(es.errors.kind.under_test)
  })

  it('a save that waits behind a refused preview is not sent', async () => {
    const { sent } = await withFakeTimers()
    // The controller takes 500 ms to answer the preview, and refuses it: the save (at 600 ms) is already waiting behind it.
    sent.mockImplementationOnce(
      () => new Promise((_, reject) => setTimeout(() => reject({ kind: 'under_test', text: 'raw' }), 500)),
    )
    move(40)
    await passes(1000)
    expect(sent.mock.calls).toEqual([[40, false]])
    expect(slider()).toHaveValue('75')
    expect(document.querySelector('[data-region="errors"]')).toHaveTextContent(es.errors.kind.under_test)
  })

  it('typing a number shows it and saves it like the slider', async () => {
    const { sent } = await withFakeTimers()
    type('55')
    await passes(700)
    expect(sent.mock.calls.filter(([, save]) => !save).at(-1)).toEqual([55, false])
    expect(sent.mock.calls.filter(([, save]) => save)).toEqual([[55, true]])
    expect(slider()).toHaveValue('55')
    expect(field()).toHaveValue('55')
  })

  it('a typed value that is not a number or is out of range sends nothing', async () => {
    const { sent } = await withFakeTimers()
    type('abc')
    await passes(700)
    expect(field()).toHaveAttribute('aria-invalid', 'true')
    type('150')
    await passes(700)
    expect(sent.mock.calls).toEqual([])
    expect(field()).toHaveAttribute('aria-invalid', 'true')
    expect(within(calibrateCard()).getByRole('alert')).toHaveTextContent(es.field.outOfRange('0', '100', (PCT ?? '').trim()))
    expect(slider()).toHaveValue('75')
  })

  it('disabled_without_controller', async () => {
    const { demo } = await onController()
    act(() => demo.setState('searching'))
    await waitFor(() => expect(within(calibrateCard()).getByRole('button', { name: c.zero })).toBeDisabled())
    expect(within(calibrateCard()).getByRole('button', { name: c.calibrate })).toBeDisabled()
    expect(slider()).toBeDisabled()
    expect(field()).toBeDisabled()
    expect(within(calibrateCard()).getByRole('button', { name: lower })).toBeDisabled()
    expect(within(calibrateCard()).getByRole('button', { name: raise })).toBeDisabled()
  })
})
