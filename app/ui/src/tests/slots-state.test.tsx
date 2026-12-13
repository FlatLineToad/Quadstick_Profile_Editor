// @vitest-environment jsdom
//
// The state of the profile slots: what the interface knows about the controller's 5 slots and the actions that change them,
// over the demo (`createDemo({ slots: true })` = a controller with slots; without the option, a controller with the previous firmware).
import { describe, expect, it, vi } from 'vitest'
import { createDemo, type DemoOptions } from '@/api/demo'
import { type Notice, composeNotice, createAppStore } from '@/state'
import { texts } from '@/i18n/state'
import { createTelemetrySource } from '@/logic/telemetry'
import { es } from '@/i18n/catalogs/es'

/** The words of a notice as the screen paints them (in the tests' language): the store keeps a function of the catalog. */
const words = (a: Notice | null | undefined) => (a ? composeNotice(a.text, texts()) : undefined)

const turn = () => new Promise((r) => setTimeout(r, 0))

async function prepare(options: DemoOptions = { slots: true }) {
  const p = createDemo({ delay: 0, coverDelay: 0, telemetry: false, ...options })
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  const store = createAppStore(p, source)
  const end = await store.getState().start()
  await turn()
  return { ...p, store, end, s: () => store.getState() }
}

describe('the slots in the interface state', () => {
  it('with a controller with slots they are read at startup, with the active one', async () => {
    const { s, end } = await prepare()
    expect(s().slots?.slots[0].file).toBe('El_Faro_del_Norte.csv')
    expect(s().slots?.slots.slice(2).every((r) => r.file === null)).toBe(true)
    expect(s().activeSlot).toBe(1)
    expect(s().unsavedSlots).toBe(false)
    end()
  })

  it('with a controller without slots (previous firmware) there are no slots and no active one', async () => {
    const { s, end } = await prepare({})
    expect(s().controller?.kind).toBe('connected')
    expect(s().slots).toBeNull()
    expect(s().activeSlot).toBeNull()
    end()
  })

  it('assigning a profile to a free slot shows in the state, unsaved', async () => {
    const { s, end } = await prepare()
    const r = await s().assignSlot('Puff_tests.csv', 3, false)
    expect(r).toEqual({ kind: 'done' })
    expect(s().slots?.slots[2].file).toBe('Puff_tests.csv')
    expect(s().unsavedSlots).toBe(true)
    end()
  })

  it('assigning to an occupied slot asks to confirm and changes nothing; with confirm it replaces it', async () => {
    const { s, end } = await prepare()
    const r = await s().assignSlot('Puff_tests.csv', 1, false)
    expect(r).toEqual({ kind: 'needs_confirmation', occupied_by: 'El_Faro_del_Norte.csv' })
    expect(s().slots?.slots[0].file).toBe('El_Faro_del_Norte.csv')
    await s().assignSlot('Puff_tests.csv', 1, true)
    expect(s().slots?.slots[0].file).toBe('Puff_tests.csv')
    end()
  })

  it('the slot change on the controller (the side tube gesture, `slot` event) updates the active slot', async () => {
    const { s, demo, end } = await prepare()
    demo.simulateSlotGesture(2)
    await turn()
    expect(s().activeSlot).toBe(2)
    end()
  })

  it('activating a slot from the app makes it the active one', async () => {
    const { s, end } = await prepare()
    await s().activateSlot(2)
    await turn()
    expect(s().activeSlot).toBe(2)
    end()
  })

  it('the gesture is changed in the app and they are saved with «Save the slots»', async () => {
    const { s, api, end } = await prepare()
    await s().slotsGesture(3000, 'sip')
    expect(s().slots?.hold_ms).toBe(3000)
    expect(s().slots?.direction).toBe('sip')
    expect(s().unsavedSlots).toBe(true)
    await s().saveSlots()
    await turn()
    expect(s().unsavedSlots).toBe(false)
    expect(s().notice).toMatchObject({ kind: 'success' })
    expect(words(s().notice)).toBe(es.slots.saved)
    const controller = await api.controllerState()
    expect(controller.kind === 'connected' && controller.slots?.hold_ms).toBe(3000)
    end()
  })

  it('discarding the slots goes back to those of the controller', async () => {
    const { s, end } = await prepare()
    await s().assignSlot('Puff_tests.csv', 4, false)
    await s().discardSlots()
    expect(s().slots?.slots[3].file).toBeNull()
    expect(s().unsavedSlots).toBe(false)
    end()
  })

  it('saving a profile without a slot puts it in the first free one', async () => {
    const { s, api, end } = await prepare()
    await s().openStandalone({ file: 'Puff_tests.csv', name: 'Puff tests' } as never)
    await s().save()
    await turn()
    expect(s().slots?.slots[2].file).toBe('Puff_tests.csv')
    const controller = await api.controllerState()
    expect(controller.kind === 'connected' && controller.slots?.slots[2].file).toBe('Puff_tests.csv')
    end()
  })

  it('saving with the 5 slots occupied asks which one is replaced, and choosing one saves it there', async () => {
    const { s, demo, api, end } = await prepare()
    demo.fillSlots()
    await turn()
    await s().openStandalone({ file: 'Puff_tests.csv', name: 'Puff tests' } as never)
    await s().save()
    expect(s().slotRequest?.occupied).toHaveLength(5)
    expect(s().slotRequest?.occupied[0]).toEqual([1, 'El_Faro_del_Norte.csv'])
    await s().saveToSlot(4)
    await turn()
    expect(s().slotRequest).toBeNull()
    const controller = await api.controllerState()
    expect(controller.kind === 'connected' && controller.slots?.slots[3].file).toBe('Puff_tests.csv')
    end()
  })

  it('cancelling the slot question saves nothing', async () => {
    const { s, demo, api, end } = await prepare()
    demo.fillSlots()
    await turn()
    await s().openStandalone({ file: 'Puff_tests.csv', name: 'Puff tests' } as never)
    await s().save()
    s().cancelSlotRequest()
    expect(s().slotRequest).toBeNull()
    const controller = await api.controllerState()
    expect(controller.kind === 'connected' && controller.slots?.slots.some((r) => r.file === 'Puff_tests.csv')).toBe(false)
    end()
  })
})

describe('the slots do not go stale (fix round 1)', () => {
  it('unplugging the controller removes the slots, the unsaved changes and the slot question', async () => {
    const { s, demo, end } = await prepare()
    demo.fillSlots()
    await turn()
    await s().openStandalone({ file: 'Puff_tests.csv', name: 'Puff tests' } as never)
    await s().slotsGesture(3000, 'puff')
    await s().save()
    expect(s().slotRequest).not.toBeNull()
    expect(s().unsavedSlots).toBe(true)
    demo.setState('searching')
    await turn()
    await turn()
    expect(s().slots).toBeNull()
    expect(s().unsavedSlots).toBe(false)
    expect(s().slotRequest).toBeNull()
    expect(s().activeSlot).toBeNull()
    end()
  })

  it('if the slots cannot be requested, it does not keep the previous ones', async () => {
    const { s, api, end } = await prepare()
    expect(s().slots).not.toBeNull()
    vi.spyOn(api, 'slots').mockRejectedValue({ kind: 'link', text: 'the controller does not reply', cause: { kind: 'link', reason: { code: 'no_reply_in_time' } } })
    await s().loadSlots()
    expect(s().slots).toBeNull()
    expect(s().unsavedSlots).toBe(false)
    end()
  })

  it('choosing a slot and the save failing leaves the slots with the assignment made', async () => {
    const { s, demo, api, end } = await prepare()
    demo.fillSlots()
    await turn()
    await s().openStandalone({ file: 'Puff_tests.csv', name: 'Puff tests' } as never)
    await s().save()
    vi.spyOn(api, 'save').mockRejectedValue({ kind: 'link', text: 'the controller does not reply', cause: { kind: 'link', reason: { code: 'no_reply_in_time' } } })
    await s().saveToSlot(4)
    expect(s().slots?.slots[3].file).toBe('Puff_tests.csv')
    expect(s().unsavedSlots).toBe(true)
    end()
  })

  it('«Save the slots» asks if the controller brings other ones (another PC) and with confirm it saves them', async () => {
    const { s, demo, api, end } = await prepare()
    await s().slotsGesture(3000, 'puff')
    demo.changeControllerSlots()
    await turn()
    expect(await s().saveSlots()).toEqual({ kind: 'needs_confirmation', replaces: 'slots.csv', reason: { code: 'slots_from_another_pc' } })
    expect(s().unsavedSlots).toBe(true)
    expect(await s().saveSlots(true)).toEqual({ kind: 'done' })
    expect(s().unsavedSlots).toBe(false)
    const controller = await api.controllerState()
    expect(controller.kind === 'connected' && controller.slots?.hold_ms).toBe(3000)
    end()
  })
})
