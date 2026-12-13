// @vitest-environment node
// Telemetry only costs something if someone is looking at it. With no screen drawing the pressure no frame is requested, and the
// Tauri event listener only exists while there is a screen using it and the window is visible (with a listener
// registered, the core evaluates a script in the WebView for every sample, 30 times per second).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Telemetry } from '@/api/generated/Telemetry'
import { RELEASE_DELAY_MS, createTelemetrySource, listenOnDemand } from './telemetry'

const sample = (t: number): Telemetry => ({
  t,
  raw: [2048, 2048, 2048, 2048, 2658],
  kpa: [0, 0, 0, 0],
  pct: [0, 0, 0, 0],
  lvl: [0, 0, 0, 0],
  joy: [0, 0],
  lip: 0,
  pad: { buttons: 0, lt: 0, rt: 0, lx: 0, ly: 0, rx: 0, ry: 0 },
  mode: 1,
})

describe('with no listeners no frame is requested', () => {
  it('publishing with nobody subscribed keeps the sample but does not request a frame', () => {
    const frames: FrameRequestCallback[] = []
    const source = createTelemetrySource((f) => {
      frames.push(f)
      return frames.length
    })
    source.publish(sample(1))
    source.publish(sample(2))
    expect(source.last()?.t).toBe(2)
    expect(frames).toHaveLength(0)
  })

  it('clearing with nobody subscribed does not request a frame either, and leaves the source with no sample', () => {
    const frames: FrameRequestCallback[] = []
    const source = createTelemetrySource((f) => {
      frames.push(f)
      return frames.length
    })
    source.publish(sample(1))
    source.clear()
    expect(source.last()).toBeNull()
    expect(frames).toHaveLength(0)
  })

  it('as soon as there is a listener, publishing requests a frame again (one per batch)', () => {
    const frames: FrameRequestCallback[] = []
    const source = createTelemetrySource((f) => {
      frames.push(f)
      return frames.length
    })
    source.publish(sample(1))
    const remove = source.subscribe(() => {})
    source.publish(sample(2))
    source.publish(sample(3))
    expect(frames).toHaveLength(1)
    remove()
  })
})

describe('the demand of the source', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const newSource = () => createTelemetrySource(() => 1)

  it('on registering it notifies once with the state of that moment', () => {
    const source = newSource()
    const seen: boolean[] = []
    source.onDemandChange((has) => seen.push(has))
    expect(seen).toEqual([false])
    const other = newSource()
    other.subscribe(() => {})
    const views: boolean[] = []
    other.onDemandChange((has) => views.push(has))
    expect(views).toEqual([true])
  })

  it('the first to subscribe requests it at once', () => {
    const source = newSource()
    const seen: boolean[] = []
    source.onDemandChange((has) => seen.push(has))
    source.subscribe(() => {})
    source.subscribe(() => {})
    expect(seen).toEqual([false, true])
  })

  it('the last to leave releases it after the delay, and not before', () => {
    const source = newSource()
    const seen: boolean[] = []
    source.onDemandChange((has) => seen.push(has))
    const removeA = source.subscribe(() => {})
    const removeB = source.subscribe(() => {})
    removeA()
    vi.advanceTimersByTime(RELEASE_DELAY_MS * 2)
    expect(seen).toEqual([false, true])
    removeB()
    vi.advanceTimersByTime(RELEASE_DELAY_MS - 1)
    expect(seen).toEqual([false, true])
    vi.advanceTimersByTime(1)
    expect(seen).toEqual([false, true, false])
  })

  it('changing screen (one leaves and another arrives at once) neither releases nor requests the listener again', () => {
    const source = newSource()
    const seen: boolean[] = []
    source.onDemandChange((has) => seen.push(has))
    const remove = source.subscribe(() => {})
    remove()
    source.subscribe(() => {})
    vi.advanceTimersByTime(RELEASE_DELAY_MS * 4)
    expect(seen).toEqual([false, true])
  })

  it('with the window hidden it is released (after the delay) and once visible it is requested again at once', () => {
    const source = newSource()
    const seen: boolean[] = []
    source.onDemandChange((has) => seen.push(has))
    source.subscribe(() => {})
    source.setVisible(false)
    vi.advanceTimersByTime(RELEASE_DELAY_MS)
    expect(seen).toEqual([false, true, false])
    source.setVisible(true)
    expect(seen).toEqual([false, true, false, true])
  })

  it('a hidden window with nobody subscribed changes nothing', () => {
    const source = newSource()
    const seen: boolean[] = []
    source.onDemandChange((has) => seen.push(has))
    source.setVisible(false)
    source.setVisible(true)
    vi.advanceTimersByTime(RELEASE_DELAY_MS * 2)
    expect(seen).toEqual([false])
  })

  it('on releasing the listener the last sample is forgotten: on coming back no old controller shows up', () => {
    const source = newSource()
    const remove = source.subscribe(() => {})
    source.publish(sample(7))
    remove()
    expect(source.last()?.t).toBe(7)
    vi.advanceTimersByTime(RELEASE_DELAY_MS)
    expect(source.last()).toBeNull()
  })

  it('unregistering whoever registered silences it', () => {
    const source = newSource()
    const seen: boolean[] = []
    const leave = source.onDemandChange((has) => seen.push(has))
    leave()
    source.subscribe(() => {})
    expect(seen).toEqual([false])
  })
})

describe('listenOnDemand: the Tauri listener only exists while someone is looking', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** A fake `listen`: each call is a listener, with its `remove`. */
  function fakeListen() {
    const removed: number[] = []
    let n = 0
    const listen = vi.fn(() => {
      const id = ++n
      return Promise.resolve(() => {
        removed.push(id)
      })
    })
    return { listen, removed }
  }

  it('with nobody looking it does not listen; the first to look registers it and the last to leave removes it', async () => {
    const source = createTelemetrySource(() => 1)
    const { listen, removed } = fakeListen()
    const stop = listenOnDemand(source, listen, () => {})
    expect(listen).not.toHaveBeenCalled()
    const remove = source.subscribe(() => {})
    source.subscribe(() => {})()
    expect(listen).toHaveBeenCalledTimes(1)
    remove()
    await vi.advanceTimersByTimeAsync(RELEASE_DELAY_MS)
    expect(removed).toEqual([1])
    stop()
  })

  it('if the demand ends before `listen` replies, the listener is removed on the reply', async () => {
    const source = createTelemetrySource(() => 1)
    let reply: (remove: () => void) => void = () => {}
    const removed = vi.fn()
    const listen = vi.fn(
      () =>
        new Promise<() => void>((r) => {
          reply = r
        }),
    )
    listenOnDemand(source, listen, () => {})
    const remove = source.subscribe(() => {})
    remove()
    await vi.advanceTimersByTimeAsync(RELEASE_DELAY_MS)
    expect(removed).not.toHaveBeenCalled()
    reply(removed)
    await vi.advanceTimersByTimeAsync(0)
    expect(removed).toHaveBeenCalledTimes(1)
  })

  it('a failure to listen is reported once and the next demand retries it', async () => {
    const source = createTelemetrySource(() => 1)
    const failures: unknown[] = []
    let fails = true
    const listen = vi.fn(() => (fails ? Promise.reject('listen failed') : Promise.resolve(() => {})))
    listenOnDemand(source, listen, (e) => failures.push(e))
    const remove = source.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(failures).toEqual(['listen failed'])
    remove()
    await vi.advanceTimersByTimeAsync(RELEASE_DELAY_MS)
    fails = false
    source.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(listen).toHaveBeenCalledTimes(2)
    expect(failures).toHaveLength(1)
  })

  it('stopping removes whatever listener there was and stops reacting to the demand', async () => {
    const source = createTelemetrySource(() => 1)
    const { listen, removed } = fakeListen()
    const stop = listenOnDemand(source, listen, () => {})
    source.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    stop()
    await vi.advanceTimersByTimeAsync(0)
    expect(removed).toEqual([1])
    source.subscribe(() => {})
    expect(listen).toHaveBeenCalledTimes(1)
  })
})
