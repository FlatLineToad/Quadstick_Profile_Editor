// @vitest-environment node
//
// The mock-up's slots follow the core (`core/src/slots.rs`), finding UIS-05 of the 2026-11-12 review:
// - «Save the slots» with no controller answers `no_controller`, it does not throw;
// - a slot whose profile is not on the controller is not written (`writable`): it stays pending in the app;
// - a slot only takes a name the controller accepts (`name_for_slot`), and the names the mock-up makes up fit it.
import { describe, expect, it } from 'vitest'
import { createDemo } from './demo'

const turn = () => new Promise((r) => setTimeout(r, 0))
const newDemo = () => createDemo({ delay: 0, coverDelay: 0, telemetry: false, slots: true })

/** What the core's `name_for_slot` accepts (without the Windows device names, which the mock-up never makes). */
const validForSlot = (f: string) =>
  new TextEncoder().encode(f).length <= 31 && /^[A-Za-z0-9_.-]+\.csv$/i.test(f) && !/^(prefs|slots)\.csv$/i.test(f)

describe('the mock-up slots follow the core', () => {
  it('«Save the slots» with no controller answers NoController', async () => {
    const { api, demo } = newDemo()
    demo.setState('searching')
    await turn()
    await expect(api.saveSlots(false)).resolves.toEqual({ kind: 'no_controller' })
  })

  it('a profile the controller does not have keeps its slot pending; the gesture is written', async () => {
    const { api } = newDemo()
    await api.assignSlot('Puff_tests.csv', 3, false)
    await api.setGesture(3000, 'sip')
    expect(await api.saveSlots(false)).toEqual({ kind: 'done' })
    const controller = await api.controllerState()
    if (controller.kind !== 'connected') throw new Error('expected a connected controller')
    expect(controller.slots?.slots[2].file).toBeNull()
    expect(controller.slots?.hold_ms).toBe(3000)
    expect(controller.slots?.direction).toBe('sip')
    const app = await api.slots()
    expect(app?.slots.slots[2].file).toBe('Puff_tests.csv')
    expect(app?.unsaved).toBe(true)
  })

  it('with only an unwritable change, nothing is written and it still answers Done', async () => {
    const { api } = newDemo()
    const before = await api.controllerState()
    await api.assignSlot('Puff_tests.csv', 4, false)
    expect(await api.saveSlots(false)).toEqual({ kind: 'done' })
    expect(await api.controllerState()).toEqual(before)
    expect((await api.slots())?.unsaved).toBe(true)
  })

  it('a profile already on the controller is written to its new slot', async () => {
    const { api } = newDemo()
    await api.assignSlot('Arbol_de_Cristal.csv', 3, false)
    expect(await api.saveSlots(false)).toEqual({ kind: 'done' })
    const controller = await api.controllerState()
    if (controller.kind !== 'connected') throw new Error('expected a connected controller')
    expect(controller.slots?.slots[2].file).toBe('Arbol_de_Cristal.csv')
    expect(controller.slots?.slots[1].file).toBeNull()
    expect((await api.slots())?.unsaved).toBe(false)
  })

  it.each([
    'a'.repeat(28) + '.csv', // 32 bytes
    'Árbol.csv',
    'With space.csv',
    'profile.txt',
    '.csv',
    'prefs.csv',
    'SLOTS.CSV',
  ])('a slot does not take the name %s', async (file) => {
    const { api } = newDemo()
    await expect(api.assignSlot(file, 3, false)).rejects.toMatchObject({
      kind: 'slots',
      cause: { kind: 'slots', reason: { code: 'file_not_slot_name', file, max: 31 } },
    })
    expect((await api.slots())?.unsaved).toBe(false)
  })

  it('a 31-byte name is accepted', async () => {
    const { api } = newDemo()
    await expect(api.assignSlot('a'.repeat(27) + '.csv', 3, false)).resolves.toEqual({ kind: 'done' })
  })

  it('the file names the mock-up makes up always fit a slot, however many there are', async () => {
    const { api } = newDemo()
    const names: string[] = []
    for (let i = 0; i < 101; i++) {
      await api.newStandaloneProfile({ name: 'z'.repeat(60), platform: 'pc', cover: null })
      names.push((await api.openProfile())!)
    }
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(101)
    expect(names.filter((n) => !validForSlot(n))).toEqual([])
  })

  it('a profile named like a reserved file gets another name', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'prefs', platform: 'pc', cover: null })
    const f = (await api.openProfile())!
    expect(f.toLowerCase()).not.toBe('prefs.csv')
    expect(validForSlot(f)).toBe(true)
  })
})
