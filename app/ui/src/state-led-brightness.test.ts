// @vitest-environment jsdom
//
// The store and the controller's LED brightness («Controller») with a profile open. Saving it changes the controller's
// `prefs.csv`, and the core rebuilds the open profile on it («LED brightness» in «Sensitivity», with the controller as its
// origin, and any conflict). No `controller` event says so: the controller's state after the save is the one the preview
// already announced. So the store reads the profile's view and its advanced settings again by itself.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDemo } from '@/api/demo'
import { createAppStore } from '@/state'
import { createTelemetrySource } from '@/logic/telemetry'

afterEach(() => vi.restoreAllMocks())

async function prepare(profile: boolean) {
  const p = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  const store = createAppStore(p, source)
  const end = await store.getState().start()
  if (profile) await store.getState().newStandaloneProfile()
  return { ...p, store, s: () => store.getState(), end }
}

describe('the store: the LED brightness with a profile open', () => {
  it('a save reads the open profile’s view and its advanced settings again', async () => {
    const { api, s, end } = await prepare(true)
    const before = s().view!
    // The demo does not rebuild the profile on its `prefs.csv`: what the core would give is put here by hand.
    const rebuilt = {
      ...before,
      prefs: before.prefs.map((p) => (p.name === 'brightness' ? { ...p, controller_value: 30 } : p)),
    }
    const view = vi.spyOn(api, 'view').mockResolvedValue(rebuilt)
    const advanced = vi.spyOn(api, 'advanced')
    expect(await s().setLedBrightness(30, true)).toBe(true)
    expect(view).toHaveBeenCalledTimes(1)
    expect(s().view).toBe(rebuilt)
    expect(advanced).toHaveBeenCalled()
    end()
  })

  it('only showing it (no save) does not read the view again', async () => {
    const { api, s, end } = await prepare(true)
    const view = vi.spyOn(api, 'view')
    expect(await s().setLedBrightness(30, false)).toBe(true)
    expect(view).not.toHaveBeenCalled()
    end()
  })

  it('a save refused because the controller was not at rest does not read the view again', async () => {
    const { api, demo, s, end } = await prepare(true)
    demo.setControllerBusy(true)
    const view = vi.spyOn(api, 'view')
    expect(await s().setLedBrightness(30, true)).toBe(false)
    expect(view).not.toHaveBeenCalled()
    end()
  })

  it('with no profile open, a save asks for no view', async () => {
    const { api, s, end } = await prepare(false)
    const view = vi.spyOn(api, 'view')
    expect(await s().setLedBrightness(30, true)).toBe(true)
    expect(view).not.toHaveBeenCalled()
    expect(s().notice).toBeNull()
    end()
  })
})
