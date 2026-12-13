// @vitest-environment jsdom
//
// Listening to Tauri's `telemetry` event only exists while some screen draws the pressure and the window is
// visible. Registered and with nobody using it, the core evaluates a script in the WebView for every sample (30 times a second).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDemo } from '@/api/demo'
import type { EventName } from '@/api/api'
import { type Notice, composeNotice, createAppStore } from '@/state'
import { texts } from '@/i18n/state'
import { RELEASE_DELAY_MS, createTelemetrySource } from '@/logic/telemetry'
import { es } from '@/i18n/catalogs/es'

/** The words of a notice as the screen paints them (in the tests' language): the store keeps a function of the catalog. */
const words = (a: Notice | null | undefined) => (a ? composeNotice(a.text, texts()) : undefined)

const turn = () => new Promise((r) => setTimeout(r, 0))

/** A demo app with the listeners counted: which events are being listened to at each moment. */
function prepare() {
  const p = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  const store = createAppStore(p, source)
  const live: EventName[] = []
  const deliveries = new Map<EventName, (data: unknown) => void>()
  const real = p.api.listen.bind(p.api)
  const spy = vi.spyOn(p.api, 'listen').mockImplementation(async (ev, fn) => {
    live.push(ev)
    deliveries.set(ev, fn as (data: unknown) => void)
    const remove = await real(ev, fn)
    return () => {
      live.splice(live.indexOf(ev), 1)
      remove()
    }
  })
  return { ...p, store, source, live, deliveries, spy, s: () => store.getState() }
}

const FIXED: EventName[] = ['after_reconnect', 'close_requested', 'controller', 'log', 'view']
const sorted = (xs: EventName[]) => [...xs].sort()

function seeWindowHidden(hidden: boolean) {
  Object.defineProperty(document, 'visibilityState', { value: hidden ? 'hidden' : 'visible', configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
}

afterEach(() => {
  vi.useRealTimers()
  Reflect.deleteProperty(document, 'visibilityState')
})

describe('the telemetry listener follows demand', () => {
  it('on start-up it listens to the five usual events and NOT to telemetry: nobody is watching it yet', async () => {
    const { live, source, s } = prepare()
    const end = await s().start()
    expect(sorted(live)).toEqual(FIXED)
    expect(source.last()).toBeNull()
    end()
  })

  it('the first screen that draws the pressure registers it, and its samples reach the source and not the store', async () => {
    const { live, deliveries, source, store, s } = prepare()
    const end = await s().start()
    const remove = source.subscribe(() => {})
    await turn()
    expect(sorted(live)).toEqual(sorted([...FIXED, 'telemetry']))
    const before = store.getState()
    deliveries.get('telemetry')!({ t: 5, kpa: [0, 0, 0, 0], pct: [1, 0, 0, 0], lvl: [0, 0, 0, 0], joy: [0, 0], lip: 0, pad: {}, mode: 1 })
    expect(source.last()?.t).toBe(5)
    expect(store.getState()).toBe(before)
    remove()
    end()
  })

  it('when the last screen leaves the listener is removed (after the delay), not before', async () => {
    const { live, source, s } = prepare()
    const end = await s().start()
    const remove = source.subscribe(() => {})
    await turn()
    vi.useFakeTimers()
    remove()
    await vi.advanceTimersByTimeAsync(RELEASE_DELAY_MS - 1)
    expect(live).toContain('telemetry')
    await vi.advanceTimersByTimeAsync(1)
    expect(live).not.toContain('telemetry')
    end()
  })

  it('changing screen (one leaves and another arrives) neither removes nor registers the listener again', async () => {
    const { live, spy, source, s } = prepare()
    const end = await s().start()
    const remove = source.subscribe(() => {})
    await turn()
    vi.useFakeTimers()
    remove()
    source.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(RELEASE_DELAY_MS * 3)
    expect(live.filter((e) => e === 'telemetry')).toHaveLength(1)
    expect(spy.mock.calls.filter((c) => c[0] === 'telemetry')).toHaveLength(1)
    end()
  })

  it('with the window hidden the listener is removed even though the screen stays open, and when it shows it is registered again', async () => {
    const { live, source, s } = prepare()
    const end = await s().start()
    source.subscribe(() => {})
    await turn()
    expect(live).toContain('telemetry')
    vi.useFakeTimers()
    seeWindowHidden(true)
    await vi.advanceTimersByTimeAsync(RELEASE_DELAY_MS)
    expect(live).not.toContain('telemetry')
    seeWindowHidden(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(live).toContain('telemetry')
    end()
  })

  it('if the window is already hidden on start-up, it does not listen either even with a screen subscribed', async () => {
    const { live, source, s } = prepare()
    seeWindowHidden(true)
    const end = await s().start()
    source.subscribe(() => {})
    await turn()
    expect(live).not.toContain('telemetry')
    end()
  })

  it('if telemetry cannot be listened to, it says so in Spanish when it starts being watched, once', async () => {
    const { api, source, s } = prepare()
    vi.spyOn(api, 'listen').mockImplementation(async (ev) => {
      if (ev === 'telemetry') throw 'listen failed'
      return () => {}
    })
    const end = await s().start()
    expect(s().notice).toBeNull()
    source.subscribe(() => {})
    await turn()
    expect(s().notice).toMatchObject({ kind: 'error' })
    expect(words(s().notice)).toBe(es.errors.listenFailed)
    end()
  })

  it('the cleanup of `start` removes the telemetry listener and stops following the window', async () => {
    const { live, source, s } = prepare()
    const end = await s().start()
    source.subscribe(() => {})
    await turn()
    end()
    await turn()
    expect(live).toEqual([])
    seeWindowHidden(false)
    source.subscribe(() => {})
    await turn()
    expect(live).toEqual([])
  })

  it('a cancelled start-up leaves no listener, not even the telemetry one', async () => {
    const { live, source, s } = prepare()
    const signal = { canceled: false }
    const startup = s().start(signal)
    signal.canceled = true
    const end = await startup
    source.subscribe(() => {})
    await turn()
    end()
    expect(live).toEqual([])
  })
})
