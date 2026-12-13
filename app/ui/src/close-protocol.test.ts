// @vitest-environment jsdom
// The window-close protocol (TAU-02, UIS-01): the UI announces that it listens, acknowledges every `close_requested`
// first of all, and before deciding flushes what only it holds (a preference waiting its turn, a typed field) and
// counts the unsaved slots.
import { describe, expect, it, vi } from 'vitest'
import { createDemo } from '@/api/demo'
import { createAppStore } from '@/state'
import { createTelemetrySource } from '@/logic/telemetry'

const turn = () => new Promise((r) => setTimeout(r, 0))

function prepare(slots = false) {
  const p = createDemo({ delay: 0, coverDelay: 0, telemetry: false, slots })
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  const store = createAppStore(p, source)
  return { ...p, store, s: () => store.getState() }
}

describe('the close protocol', () => {
  it('announces once that it listens, after registering the close_requested listener', async () => {
    const { api, s } = prepare()
    const order: string[] = []
    const listen = api.listen.bind(api)
    vi.spyOn(api, 'listen').mockImplementation(async (event, fn) => {
      const remove = await listen(event, fn)
      order.push(`listen ${event}`)
      return remove
    })
    vi.spyOn(api, 'ackCloseRequest').mockImplementation(async () => {
      order.push('ack')
    })
    const end = await s().start()
    expect(order.filter((o) => o === 'ack')).toHaveLength(1)
    expect(order.indexOf('ack')).toBeGreaterThan(order.indexOf('listen close_requested'))
    end()
  })

  it('does not announce when the close_requested listener could not be registered (Rust keeps deciding alone)', async () => {
    const { api, s } = prepare()
    const listen = api.listen.bind(api)
    vi.spyOn(api, 'listen').mockImplementation(async (event, fn) => {
      if (event === 'close_requested') throw new Error('cannot listen')
      return listen(event, fn)
    })
    const ack = vi.spyOn(api, 'ackCloseRequest')
    const end = await s().start()
    expect(ack).not.toHaveBeenCalled()
    end()
  })

  it('acknowledges a close_requested at once, before the core answers anything', async () => {
    const { api, demo, s } = prepare()
    const end = await s().start()
    const ack = vi.spyOn(api, 'ackCloseRequest')
    let release: (has: boolean) => void = () => {}
    vi.spyOn(api, 'hasChanges').mockImplementation(() => new Promise((r) => (release = r)))
    const close = vi.spyOn(api, 'closeAndExit')
    demo.simulateClose()
    await turn() // the demo delivers its events on a timer, like Tauri
    expect(ack).toHaveBeenCalledTimes(1)
    await turn()
    expect(close).not.toHaveBeenCalled()
    release(false)
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1))
    end()
  })

  it('acknowledges also a close_requested that arrives while start-up is still asking the core', async () => {
    const { api, demo, s } = prepare()
    const ack = vi.spyOn(api, 'ackCloseRequest')
    let release: () => void = () => {}
    const original = api.controllerState.bind(api)
    vi.spyOn(api, 'controllerState').mockImplementation(async () => {
      await new Promise<void>((r) => (release = r))
      return original()
    })
    const startup = s().start()
    await vi.waitFor(() => expect(ack).toHaveBeenCalledTimes(1)) // the announcement
    demo.simulateClose()
    await turn()
    expect(ack).toHaveBeenCalledTimes(2)
    release()
    const end = await startup
    end()
  })

  it('unsaved slots, with nothing else changed: it asks instead of closing', async () => {
    const { api, demo, s } = prepare(true)
    const end = await s().start()
    expect(await s().slotsGesture(1500, 'sip')).toBe(true)
    expect(s().unsavedSlots).toBe(true)
    expect(s().hasChanges).toBe(false)
    const close = vi.spyOn(api, 'closeAndExit')
    demo.simulateClose()
    await vi.waitFor(() => expect(s().dialog).toEqual({ kind: 'close' }))
    expect(close).not.toHaveBeenCalled()
    end()
  })

  it('the slots are asked again before deciding: unsaved slots changed from elsewhere also ask', async () => {
    const { api, s } = prepare(true)
    const end = await s().start()
    expect(s().unsavedSlots).toBe(false)
    // The core has unsaved slots the store has not heard of yet.
    await api.setGesture(1500, 'sip')
    const close = vi.spyOn(api, 'closeAndExit')
    await s().onCloseRequested()
    expect(s().unsavedSlots).toBe(true)
    expect(s().dialog).toEqual({ kind: 'close' })
    expect(close).not.toHaveBeenCalled()
    end()
  })

  it('with the slots saved again, nothing to lose: it closes without asking', async () => {
    const { api, s } = prepare(true)
    const end = await s().start()
    await s().slotsGesture(1500, 'sip')
    await s().discardSlots()
    const close = vi.spyOn(api, 'closeAndExit')
    await s().onCloseRequested()
    expect(close).toHaveBeenCalledTimes(1)
    expect(s().dialog).toBeNull()
    end()
  })

  it('a typed field not yet applied is applied before deciding, and then it asks', async () => {
    const { api, s } = prepare()
    const end = await s().start()
    await s().newStandaloneProfile()
    expect(s().hasChanges).toBe(false)
    const close = vi.spyOn(api, 'closeAndExit')
    // A numeric field holds a typed value: applying it is a real change of the profile.
    const apply = vi.fn(async () => {
      await s().assign(1, 'mp_center_puff', 'Y')
    })
    s().registerField('field-1', apply)
    await s().onCloseRequested()
    expect(apply).toHaveBeenCalledTimes(1)
    expect(s().hasChanges).toBe(true)
    expect(s().dialog).toEqual({ kind: 'close' })
    expect(close).not.toHaveBeenCalled()
    end()
  })

  it('what the LED brightness slider holds is saved and has returned before the app closes', async () => {
    const { api, s } = prepare()
    const end = await s().start()
    const order: string[] = []
    vi.spyOn(api, 'closeAndExit').mockImplementation(async () => {
      order.push('close')
    })
    const flush = vi.fn(async () => {
      await turn()
      order.push('saved')
    })
    // Held twice by the same slider (StrictMode mounts twice): stopping one hold does not drop the other.
    const first = s().holdLedBrightness(flush)
    s().holdLedBrightness(flush)
    first()
    await s().onCloseRequested()
    expect(flush).toHaveBeenCalledTimes(1)
    expect(order).toEqual(['saved', 'close'])
    end()
  })

  it('a second close_requested while the dialog is open is acknowledged again and keeps the dialog', async () => {
    const { api, demo, s } = prepare()
    const end = await s().start()
    await s().newStandaloneProfile()
    await s().assign(1, 'mp_center_puff', 'Y')
    const ack = vi.spyOn(api, 'ackCloseRequest')
    const close = vi.spyOn(api, 'closeAndExit')
    demo.simulateClose()
    await vi.waitFor(() => expect(s().dialog).toEqual({ kind: 'close' }))
    demo.simulateClose()
    await turn()
    await turn()
    expect(ack).toHaveBeenCalledTimes(2)
    expect(s().dialog).toEqual({ kind: 'close' })
    expect(close).not.toHaveBeenCalled()
    end()
  })

  it('`listenForClose` (for the error screen) announces, acknowledges and decides; stopping it stops listening', async () => {
    const { api, demo, s } = prepare()
    const ack = vi.spyOn(api, 'ackCloseRequest')
    const close = vi.spyOn(api, 'closeAndExit')
    const leave = await s().listenForClose()
    expect(ack).toHaveBeenCalledTimes(1)
    demo.simulateClose()
    await turn()
    expect(ack).toHaveBeenCalledTimes(2)
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1))
    leave()
    demo.simulateClose()
    await turn()
    expect(ack).toHaveBeenCalledTimes(2)
  })
})
