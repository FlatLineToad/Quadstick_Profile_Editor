// @vitest-environment jsdom
//
// Store fixes from the 2026-11-12 review (findings UIS-02, UIS-03, UIS-04 and UIC-04):
// - a late `controllerState` answer does not overwrite a newer `controller` event;
// - «Save the slots» does not say «saved» when a slot could not be written (its profile is not on the controller);
// - a preference already sent and not yet answered is waited for before saving or discarding, and two sends of the
//   same preference go out in order;
// - the side-tube gesture says whether its command succeeded.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDemo } from '@/api/demo'
import type { ControllerState } from '@/api/generated/ControllerState'
import type { ProfileView } from '@/api/generated/ProfileView'
import { type Notice, composeNotice, createAppStore } from '@/state'
import { texts } from '@/i18n/state'
import { es } from '@/i18n/catalogs/es'
import { createTelemetrySource } from '@/logic/telemetry'

const turn = () => new Promise((r) => setTimeout(r, 0))
const turns = async (n = 6) => {
  for (let i = 0; i < n; i++) await turn()
}
const words = (a: Notice | null | undefined) => (a ? composeNotice(a.text, texts()) : undefined)

function prepare(slots = true) {
  const p = createDemo({ delay: 0, coverDelay: 0, telemetry: false, slots })
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  const store = createAppStore(p, source)
  return { ...p, store, s: () => store.getState() }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('UIS-02: a late controller-state answer does not overwrite a newer event', () => {
  it('a «connected» answer that arrives after the «searching» event is dropped', async () => {
    const { api, demo, s } = prepare()
    const end = await s().start()
    await turns()
    expect(s().controller?.kind).toBe('connected')
    // `controllerState` answers with what the core had BEFORE the unplug, but the answer arrives late.
    const old = (await api.controllerState()) as ControllerState
    let release!: () => void
    vi.spyOn(api, 'controllerState').mockImplementation(() => new Promise((res) => (release = () => res(old))))
    const activate = s().activateSlot(2)
    await turns()
    demo!.setState('searching')
    await turns()
    expect(s().controller?.kind).toBe('searching')
    release()
    await activate
    expect(s().controller?.kind).toBe('searching')
    expect(s().activeSlot).toBeNull()
    end()
  })

  it('without an event in between, the answer is taken (the controller state is read without waiting for the event)', async () => {
    const { api, s } = prepare()
    const end = await s().start()
    await turns()
    const real = api.controllerState.bind(api)
    const old = (await real()) as ControllerState
    if (old.kind !== 'connected') throw new Error('expected a connected controller')
    vi.spyOn(api, 'controllerState').mockResolvedValue({ ...old, active_slot: 2 })
    vi.spyOn(api, 'activateSlot').mockResolvedValue(undefined)
    await s().activateSlot(2)
    expect(s().activeSlot).toBe(2)
    end()
  })
})

describe('UIS-03: «Save the slots» with a profile that is not on the controller', () => {
  it('the slot of a profile never saved to the controller stays pending, and the notice says which and what to do', async () => {
    const { s } = prepare()
    const end = await s().start()
    await turns()
    await s().assignSlot('Puff_tests.csv', 3, false)
    expect(s().unsavedSlots).toBe(true)
    const r = await s().saveSlots()
    expect(r).toEqual({ kind: 'done' })
    expect(s().unsavedSlots).toBe(true)
    expect(s().slots?.slots[2].file).toBe('Puff_tests.csv')
    expect(s().notice?.kind).not.toBe('success')
    expect(words(s().notice)).toBe(es.slots.savedExceptNotOnController(['Puff tests']))
    expect(words(s().notice)).not.toBe(es.slots.saved)
    end()
  })

  it('a profile the controller already has is saved and the notice says so', async () => {
    const { s } = prepare()
    const end = await s().start()
    await turns()
    // Árbol de Cristal is in slot 2 of the controller: moving it to slot 3 can be written.
    await s().assignSlot('Arbol_de_Cristal.csv', 3, false)
    await s().saveSlots()
    expect(s().unsavedSlots).toBe(false)
    expect(words(s().notice)).toBe(es.slots.saved)
    end()
  })

  it('the gesture is written even when a slot stays pending', async () => {
    const { api, s } = prepare()
    const end = await s().start()
    await turns()
    await s().assignSlot('Puff_tests.csv', 3, false)
    await s().slotsGesture(3000, 'sip')
    await s().saveSlots()
    const controller = await api.controllerState()
    expect(controller.kind === 'connected' && controller.slots?.hold_ms).toBe(3000)
    expect(controller.kind === 'connected' && controller.slots?.slots[2].file).toBeNull()
    expect(s().unsavedSlots).toBe(true)
    end()
  })

  it('with no controller the core answers `no_controller` (not an error) and the store opens its dialog', async () => {
    const { demo, s } = prepare()
    const end = await s().start()
    await turns()
    demo!.setState('searching')
    await turns()
    expect(await s().saveSlots()).toEqual({ kind: 'no_controller' })
    expect(s().dialog).toEqual({ kind: 'noController' })
    expect(s().notice?.kind).not.toBe('error')
    end()
  })
})

describe('UIS-04: a preference already sent is waited for', () => {
  /** `setPref` held until `release` is called; `command` notes when each call starts and ends. */
  function retain(api: ReturnType<typeof prepare>['api'], order: string[]) {
    const original = api.setPref.bind(api)
    const loose: (() => void)[] = []
    vi.spyOn(api, 'setPref').mockImplementation((n, v, a) => {
      order.push(`setPref:start ${v}`)
      return new Promise<ProfileView>((res, rej) => {
        loose.push(() =>
          original(n, v, a).then((x) => {
            order.push(`setPref:end ${v}`)
            res(x)
          }, rej),
        )
      })
    })
    return { release: () => loose.shift()?.(), pending: () => loose.length }
  }

  it('«Save» goes out after the preference in flight has returned', async () => {
    const { api, s } = prepare(false)
    const end = await s().start()
    await s().newStandaloneProfile()
    const order: string[] = []
    const r = retain(api, order)
    const save = api.save.bind(api)
    vi.spyOn(api, 'save').mockImplementation((c) => {
      order.push('save')
      return save(c)
    })
    void s().schedulePref('sip_puff_threshold_soft', 12)
    await new Promise((res) => setTimeout(res, 200)) // the 150 ms timer fires: `setPref` is now in flight
    const saved = s().save()
    await turns()
    expect(order).toEqual(['setPref:start 12'])
    r.release()
    await saved
    expect(order).toEqual(['setPref:start 12', 'setPref:end 12', 'save'])
    end()
  })

  it('«Discard» waits for the preference in flight, so it does not dirty the profile after discarding', async () => {
    const { api, s } = prepare(false)
    const end = await s().start()
    await s().newStandaloneProfile()
    const order: string[] = []
    const r = retain(api, order)
    const discard = api.discard.bind(api)
    vi.spyOn(api, 'discard').mockImplementation(() => {
      order.push('discard')
      return discard()
    })
    void s().schedulePref('sip_puff_threshold_soft', 12)
    await new Promise((res) => setTimeout(res, 200))
    const done = s().discard()
    await turns()
    expect(order).toEqual(['setPref:start 12'])
    r.release()
    await done
    expect(order).toEqual(['setPref:start 12', 'setPref:end 12', 'discard'])
    expect(await api.hasChanges()).toBe(false)
    expect(s().hasChanges).toBe(false)
    end()
  })

  it('a second send of the same preference waits for the first one (they arrive in order)', async () => {
    const { api, s } = prepare(false)
    const end = await s().start()
    await s().newStandaloneProfile()
    const order: string[] = []
    const r = retain(api, order)
    const first = s().schedulePref('sip_puff_threshold_soft', 12)
    await new Promise((res) => setTimeout(res, 200))
    const second = s().schedulePref('sip_puff_threshold_soft', 14)
    await new Promise((res) => setTimeout(res, 200))
    // The second timer has fired, but its command waits for the first one's answer.
    expect(order).toEqual(['setPref:start 12'])
    r.release()
    await first
    await turns()
    expect(order).toEqual(['setPref:start 12', 'setPref:end 12', 'setPref:start 14'])
    r.release()
    expect(await second).toEqual({ kind: 'done' })
    expect(s().view?.prefs.find((p) => p.name === 'sip_puff_threshold_soft')?.value).toBe(14)
    end()
  })

  // Until 2026-12-09 two different preferences went out at the same time. Since then every edit of the profile takes its
  // turn (`inTurn` in `state.ts`): their views come back in order, and none is put on screen after a newer one.
  it('different preferences take turns: the second goes out once the first is back', async () => {
    const { api, s } = prepare(false)
    const end = await s().start()
    await s().newStandaloneProfile()
    const order: string[] = []
    const r = retain(api, order)
    void s().schedulePref('sip_puff_threshold_soft', 12)
    void s().schedulePref('sip_puff_threshold', 60)
    await new Promise((res) => setTimeout(res, 200))
    expect(order).toEqual(['setPref:start 12'])
    r.release()
    await vi.waitFor(() => expect(order).toEqual(['setPref:start 12', 'setPref:end 12', 'setPref:start 60']))
    r.release()
    await vi.waitFor(() => expect(order).toEqual(['setPref:start 12', 'setPref:end 12', 'setPref:start 60', 'setPref:end 60']))
    await turns()
    end()
  })
})

describe('UIC-04: the side-tube gesture says whether its command succeeded', () => {
  it('gives true when the core takes it and false when it fails', async () => {
    const { api, s } = prepare()
    const end = await s().start()
    await turns()
    expect(await s().slotsGesture(3000, 'puff')).toBe(true)
    vi.spyOn(api, 'setGesture').mockRejectedValue({
      kind: 'link',
      text: 'the controller does not answer',
      cause: { kind: 'link', reason: { code: 'no_reply_in_time' } },
    })
    expect(await s().slotsGesture(4000, 'puff')).toBe(false)
    expect(s().slots?.hold_ms).toBe(3000)
    expect(s().notice?.kind).toBe('error')
    end()
  })
})
