// @vitest-environment jsdom
//
// «Mando» → «Estado» → «Fecha actualización»: when the firmware B in use was installed, as the core reads it from the
// controller's event log (`firmwareUpdateDate`), in local time and in the owner's format (`30/11/2026 - 11:28`). It is asked
// once each time a controller connects running B, «Leyendo…» meanwhile; «No se sabe» when the log does not say (or the
// firmware keeps none), never the build date; an answer about a controller that is gone is dropped; and in the rescue mode
// there is no B in use, so neither the row nor the read. The demo plays the core (`demo.ts`): its date is 2026-11-30 10:28
// UTC, and `null` with `setLoader(null)`.
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import type { CoreError } from '@/api/generated/CoreError'
import type { UpdateDate } from '@/state'
import { goTo, mountApp } from './helpers'

/**
 * The zone this file started in. The tests run in Madrid's (`TZ`, which Node reads again whenever it is set), and afterwards
 * the zone is put back by name: on Windows, deleting `TZ` (what `vi.unstubAllEnvs()` does when it was not set before) would
 * leave Madrid for the tests after these.
 */
const STARTING_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone

afterEach(() => {
  cleanup()
  process.env.TZ = STARTING_ZONE
})

const c = es.controller
/** The owner's texts (plan `2026-11-30-app-pendientes-cargador.md`, «Global Constraints»), as they are. */
const LABEL = 'Fecha actualización'
const READING = 'Leyendo…'
const UNKNOWN = 'No se sabe'
/** The demo's date: 2026-11-30 10:28 UTC, 11:28 in Madrid. */
const DATE = 1796034480000

/** The whole app over the demo, on «Mando», in Madrid's time. `before` runs before the app starts (to spy on the API). */
async function onController(before?: Parameters<typeof mountApp>[1]) {
  process.env.TZ = 'Europe/Madrid'
  const app = await mountApp({}, before)
  await goTo(app.user, es.nav.controller)
  await screen.findByRole('heading', { level: 1, name: c.title })
  return app
}

/** The value of a row of the «Estado» card, by its label. */
const field = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling
const noRow = (label: string) => screen.queryByText(label, { selector: 'dt' })

describe('Mando: the update date', () => {
  it('update_date_reads_then_shows', async () => {
    let answer!: (instant: number | null) => void
    const { api } = await onController((p) => {
      vi.spyOn(p.api, 'firmwareUpdateDate').mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    })
    // In the place of the build date, after the firmware in use.
    expect(screen.queryByText('Fecha del firmware')).not.toBeInTheDocument()
    const labels = [...document.querySelectorAll('section[aria-labelledby="controller-status"] dt')].map((dt) => dt.textContent)
    expect(labels.indexOf(LABEL)).toBe(labels.indexOf(c.firmwareInUse) + 1)
    expect(field(LABEL)).toHaveTextContent(READING)

    act(() => answer(DATE))
    await waitFor(() => expect(field(LABEL)).toHaveTextContent('30/11/2026 - 11:28'))
    expect(field(LABEL)?.textContent).toBe('30/11/2026 - 11:28')
    // Asked once for this connection.
    expect(api.firmwareUpdateDate).toHaveBeenCalledOnce()
  })

  it('update_date_unknown_says_so', async () => {
    // A firmware without a log (the layout of before the loader A): the core does not know, and says `null`.
    await onController((p) => p.demo.setLoader(null))
    await waitFor(() => expect(field(LABEL)).toHaveTextContent(UNKNOWN))
    // Never the build date (`hello.built`, 2026-11-05 14:14 in the demo), in any of its forms.
    expect(field(LABEL)).not.toHaveTextContent(/2026|14:14/)

    // A read that fails says so too, without a notice of its own: it is a background read.
    cleanup()
    await onController((p) => {
      const failed: CoreError = {
        kind: 'controller_log',
        text: "the controller's event log cannot be read now",
        cause: { kind: 'controller_log', reason: 'unavailable' },
      }
      vi.spyOn(p.api, 'firmwareUpdateDate').mockRejectedValueOnce(failed)
    })
    await waitFor(() => expect(field(LABEL)).toHaveTextContent(UNKNOWN))
    expect(document.querySelector('[data-region="errors"]')).toBeEmptyDOMElement()
  })

  it('update_date_of_a_gone_controller_is_dropped', async () => {
    let first!: (instant: number | null) => void
    let second: ((instant: number | null) => void) | undefined
    const { api, demo, store } = await onController((p) => {
      vi.spyOn(p.api, 'firmwareUpdateDate')
        .mockImplementationOnce(() => new Promise((resolve) => (first = resolve)))
        .mockImplementationOnce(() => new Promise((resolve) => (second = resolve)))
    })
    expect(field(LABEL)).toHaveTextContent(READING)

    // Unplugged while it is read: no row; another controller connects and is read in turn. From here on, the store never holds
    // a known date until this controller's own answer.
    const seen: UpdateDate[] = []
    const stop = store.subscribe((s) => {
      if (s.updateDate !== null) seen.push(s.updateDate)
    })
    try {
      act(() => demo.setState('searching'))
      await waitFor(() => expect(noRow(LABEL)).not.toBeInTheDocument())
      act(() => demo.setState('connected'))
      await waitFor(() => expect(field(LABEL)).toHaveTextContent(READING))

      // The first controller's answer arrives late, while this one's read is still on its way: it is not this one's date.
      await act(async () => first(DATE))
      await waitFor(() => expect(second).toBeDefined())
      expect(field(LABEL)).toHaveTextContent(READING)
      expect(seen.filter((d) => d.kind === 'known')).toEqual([])

      // This controller's answer: its log does not say.
      await act(async () => second!(null))
      await waitFor(() => expect(field(LABEL)).toHaveTextContent(UNKNOWN))
      expect(field(LABEL)).not.toHaveTextContent('30/11/2026')
      expect(seen.filter((d) => d.kind === 'known')).toEqual([])
      expect(api.firmwareUpdateDate).toHaveBeenCalledTimes(2)
    } finally {
      stop()
    }
  })

  it('update_date_is_not_asked_in_rescue', async () => {
    const { api, demo, store } = await onController()
    await waitFor(() => expect(field(LABEL)).toHaveTextContent('30/11/2026 - 11:28'))
    const read = vi.spyOn(api, 'firmwareUpdateDate')

    // In the rescue mode there is no firmware B in use: neither the row nor the read, and nothing in the app's log.
    act(() => demo.setState('rescue'))
    await waitFor(() => expect(field(c.firmwareInUse)).toHaveTextContent(c.inUseRescue('0.1.0')))
    expect(noRow(LABEL)).not.toBeInTheDocument()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(read).not.toHaveBeenCalled()
    expect(store.getState().log.filter((e) => e.level === 'error')).toEqual([])

    // Back to its firmware, it is read again: a new connection.
    act(() => demo.setState('connected'))
    await waitFor(() => expect(field(LABEL)).toHaveTextContent('30/11/2026 - 11:28'))
    expect(read).toHaveBeenCalledOnce()
  })

  it('a_connection_the_store_saw_before_its_event_is_read_too', async () => {
    const { api, demo, store } = await onController()
    await waitFor(() => expect(field(LABEL)).toHaveTextContent('30/11/2026 - 11:28'))
    const connected = store.getState().controller!
    act(() => demo.setState('searching'))
    await waitFor(() => expect(noRow(LABEL)).not.toBeInTheDocument())
    const read = vi.spyOn(api, 'firmwareUpdateDate')

    // A command's own read of the controller (`refreshController`, after a slot change here) answers just as the poll adopts
    // the controller, before its `controller` event goes out: the store says `connected` with no date for this connection.
    vi.spyOn(api, 'activateSlot').mockResolvedValueOnce(undefined)
    vi.spyOn(api, 'controllerState').mockResolvedValueOnce(connected)
    await act(async () => {
      await store.getState().activateSlot(1)
    })
    expect(store.getState().controller?.kind).toBe('connected')
    expect(store.getState().updateDate).toBeNull()
    expect(read).not.toHaveBeenCalled()

    // Its event then finds the store `connected` already: the date is still read, once.
    act(() => demo.setState('connected'))
    await waitFor(() => expect(field(LABEL)).toHaveTextContent('30/11/2026 - 11:28'))
    expect(read).toHaveBeenCalledOnce()
    // Later changes of the same connection do not read it again.
    await act(async () => {
      await store.getState().setLedBrightness(40, false)
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(read).toHaveBeenCalledOnce()
  })

  it('a_state_change_of_the_same_connection_does_not_read_again', async () => {
    const { api, store } = await onController()
    await waitFor(() => expect(field(LABEL)).toHaveTextContent('30/11/2026 - 11:28'))
    const read = vi.spyOn(api, 'firmwareUpdateDate')
    // The controller says something new (its LED brightness, here): the same connection, no second read of its log.
    await act(async () => {
      await store.getState().setLedBrightness(40, false)
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(read).not.toHaveBeenCalled()
    expect(field(LABEL)).toHaveTextContent('30/11/2026 - 11:28')
  })
})
