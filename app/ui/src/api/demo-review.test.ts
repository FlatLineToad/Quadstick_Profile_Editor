// @vitest-environment node
//
// The mock-up with what the review changed in the core:
// - resetting the controller's value REMOVES the `prefs.csv` row (the value follows the factory one: «Factory»), and if there is no
//   row to remove it does nothing and does not dirty anything;
// - `PrefView.problem` also carries the clash of a threshold chain that the controller cannot honour, not just a bad
//   row (`DemoControl.setPrefProblem`).
import { describe, expect, it } from 'vitest'
import { createDemo } from './demo'
import type { ProfileView } from './generated/ProfileView'
import { SIP_CLASH } from '@/tests/pref-problems'

const newDemo = () => createDemo({ delay: 0, coverDelay: 0, telemetry: false })
const pref = (v: ProfileView, name: string) => v.prefs.find((p) => p.name === name)!

describe('resetting the controller value removes the prefs.csv row (review of 16a, M-2)', () => {
  it('with a changed value, the preference follows the factory again and the others still belong to the controller', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.setPref('sip_puff_delay_soft', 1500, 'controller')
    const v = await api.resetPref('sip_puff_delay_soft', 'controller')
    expect(pref(v, 'sip_puff_delay_soft')).toMatchObject({ value: 1300, controller_value: 1300, origin: 'factory', controller_factory_value: true })
    expect(pref(v, 'sip_puff_threshold')).toMatchObject({ origin: 'controller', controller_factory_value: false })
  })

  it('a controller with a stored prefs.csv that carries the preference with the factory value loses it too', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    expect(pref((await api.view())!, 'sip_puff_threshold')).toMatchObject({ origin: 'controller', controller_value: 40 })
    const v = await api.resetPref('sip_puff_threshold', 'controller')
    expect(pref(v, 'sip_puff_threshold')).toMatchObject({ origin: 'factory', controller_factory_value: true })
    // And it is a change to the open profile (the prefs.csv has to be saved without that row).
    expect(await api.hasChanges()).toBe(true)
  })

  it('with no row to remove it does nothing and does not dirty anything', async () => {
    const { api, demo } = newDemo()
    demo.setState('searching')
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    const v = await api.resetPref('sip_puff_threshold', 'controller')
    expect(pref(v, 'sip_puff_threshold')).toMatchObject({ origin: 'factory', controller_factory_value: true })
    expect(await api.hasChanges()).toBe(false)
    // And not once removed either: the second time there is nothing.
    const w = await api.resetPref('sip_puff_threshold', 'controller')
    expect(pref(w, 'sip_puff_threshold').controller_factory_value).toBe(true)
  })

  it('on a controller with no prefs.csv, editing a value and leaving it as it was does not take the twelve as «from the controller» nor dirty anything', async () => {
    const { api, demo } = newDemo()
    demo.setState('searching')
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    const edited = await api.setPref('sip_puff_delay_soft', 1500, 'controller')
    expect(edited.prefs.every((p) => p.origin === 'controller' || p.origin === 'factory')).toBe(true)
    expect(pref(edited, 'sip_puff_threshold')).toMatchObject({ origin: 'controller', controller_factory_value: false })
    expect(await api.hasChanges()).toBe(true)
    const round = await api.setPref('sip_puff_delay_soft', 1300, 'controller')
    expect(round.prefs.every((p) => p.origin === 'factory' && p.controller_factory_value)).toBe(true)
    expect(await api.hasChanges()).toBe(false)
  })

  it('writing a controller value in a preference with no row puts it back: «From the controller»', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.resetPref('sip_puff_threshold', 'controller')
    const v = await api.setPref('sip_puff_threshold', 50, 'controller')
    expect(pref(v, 'sip_puff_threshold')).toMatchObject({ value: 50, origin: 'controller', controller_factory_value: false })
  })

  it('the general ones of «Advanced» do not count what prefs.csv no longer carries', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.setPref('sip_puff_threshold_soft', 20, 'controller')
    await api.resetPref('sip_puff_threshold_soft', 'controller')
    const av = await api.advanced()
    const soft = av.groups[0].params.find((p) => p.key === 'ps1.puff.soft')!
    // With no row in prefs.csv the soft is the factory one (8): «Factory», not «General».
    expect(soft).toMatchObject({ effective: 8, origin: 'factory' })
  })

  it('it is saved with the profile and discarded with it', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.resetPref('sip_puff_threshold', 'controller')
    await api.discard()
    expect(pref((await api.view())!, 'sip_puff_threshold')).toMatchObject({ origin: 'controller', controller_factory_value: false })
    await api.resetPref('sip_puff_threshold', 'controller')
    expect(await api.save(true)).toEqual({ kind: 'done' })
    expect(await api.hasChanges()).toBe(false)
    await api.newStandaloneProfile({ name: 'Perfil 2', platform: 'pc', cover: null })
    expect(pref((await api.view())!, 'sip_puff_threshold')).toMatchObject({ origin: 'factory', controller_factory_value: true })
  })
})

describe('a sensitivity problem that is not a bad row (review of 16a, I-1)', () => {
  const CLASH = SIP_CLASH

  it('it is set on the preferences given, as is, and removed with null', async () => {
    const { api, demo } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    demo.setPrefProblem('sip_threshold_soft', CLASH)
    demo.setPrefProblem('sip_threshold', CLASH)
    const v = (await api.view())!
    expect(pref(v, 'sip_threshold_soft').problems).toEqual([CLASH])
    expect(pref(v, 'sip_threshold').problems).toEqual([CLASH])
    expect(pref(v, 'sip_puff_maximum').problems).toEqual([])
    demo.setPrefProblem('sip_threshold_soft', null)
    expect(pref((await api.view())!, 'sip_threshold_soft').problems).toEqual([])
  })

  it('it is not a bad row: resetting or writing a value does not remove it (only changing the values fixes it, and the caller does that)', async () => {
    const { api, demo } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    demo.setPrefProblem('sip_threshold', CLASH)
    await api.setPref('sip_threshold', 50)
    expect(pref((await api.view())!, 'sip_threshold').problems).toEqual([CLASH])
    await api.resetPref('sip_threshold')
    expect(pref((await api.view())!, 'sip_threshold').problems).toEqual([CLASH])
  })

  it('with no open profile it does nothing', () => {
    const { demo } = newDemo()
    expect(() => demo.setPrefProblem('sip_threshold', CLASH)).not.toThrow()
  })
})
