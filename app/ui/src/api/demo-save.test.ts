// @vitest-environment node
//
// The mock-up of `save` with what a later round added to the core:
// - it refuses, writing nothing, if there are thresholds the controller cannot honour (`setPrefProblem`);
// - it asks to confirm with `replaces` = `prefs.csv` if the controller has different default values than the ones changed here
//   (`setPrefsConflict`). If the controller also stores another game's profile, there are two questions in a row (replace the profile
//   and, once that is confirmed, `prefs.csv`) and only the second confirmation saves; each `save(false)` starts over.
import { describe, expect, it } from 'vitest'
import { createDemo } from './demo'
import { SIP_CLASH, CORE_SIP_CLASH_TEXT } from '@/tests/pref-problems'
import { rev } from '@/tests/revision'

const newDemo = () => createDemo({ delay: 0, coverDelay: 0, telemetry: false })
const CHANGES = [{ name: 'sip_puff_threshold', controller: 50, app: 45 }]
const CHANGES_TEXT = '“Hard threshold (sip and puff)”: 50 on the controller, 45 here'

describe('saving with thresholds the controller cannot honour', () => {
  it('it refuses with the text of the problem, saving nothing, and can again once it is removed', async () => {
    const { api, demo } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.assign(await rev(api), 1, 'mp_center_puff', 'Y', null)
    demo.setPrefProblem('sip_threshold_soft', SIP_CLASH)
    await expect(api.save(true)).rejects.toEqual({ kind: 'profile', text: CORE_SIP_CLASH_TEXT, cause: { kind: 'order', reason: { code: 'chain', problem: SIP_CLASH } } })
    expect(await api.hasChanges()).toBe(true)
    demo.setPrefProblem('sip_threshold_soft', null)
    expect(await api.save(true)).toEqual({ kind: 'done' })
  })
})

describe('saving with other default values on the controller', () => {
  it('it asks to confirm with `prefs.csv` and what changes, does not save until confirmed and does not ask again afterwards', async () => {
    const { api, demo } = newDemo()
    // The controller does not store another profile: the only question is about its default values.
    demo.setSaved('none')
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.assign(await rev(api), 1, 'mp_center_puff', 'Y', null)
    demo.setPrefsConflict(CHANGES)
    expect(await api.save(false)).toEqual({ kind: 'needs_confirmation', replaces: 'prefs.csv', reason: { code: 'controller_prefs', conflicts: CHANGES } })
    expect(await api.hasChanges()).toBe(true)
    expect(await api.save(true)).toEqual({ kind: 'done' })
    expect(await api.hasChanges()).toBe(false)
    await api.assign(await rev(api), 1, 'mp_center_puff', 'dpad_N', null)
    expect(await api.save(false)).toEqual({ kind: 'done' })
  })

  it('discard removes it: what was changed here no longer exists', async () => {
    const { api, demo } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.assign(await rev(api), 1, 'mp_center_puff', 'Y', null)
    demo.setPrefsConflict(CHANGES)
    await api.discard()
    await api.assign(await rev(api), 1, 'mp_center_puff', 'Y', null)
    // By default the controller stores another game's profile: what it asks to confirm is that, not the default values.
    expect(await api.save(false)).toMatchObject({ kind: 'needs_confirmation', replaces: 'El_Faro_del_Norte.csv' })
  })

  // Like the core: replacing the controller's profile and overwriting its `prefs.csv` are TWO confirmations, one after
  // the other, because one's dialog says nothing about the other.
  async function withOtherProfileAndConflict() {
    const m = newDemo()
    m.demo.setSaved('other')
    await m.api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await m.api.assign(await rev(m.api), 1, 'mp_center_puff', 'Y', null)
    m.demo.setPrefsConflict(CHANGES)
    return m
  }

  it('replacing another profile and overwriting the prefs.csv of the controller are two confirmations in a row, and only the second saves', async () => {
    const { api } = await withOtherProfileAndConflict()
    // First, the usual one: replacing the controller's profile.
    const first = await api.save(false)
    expect(first).toMatchObject({ kind: 'needs_confirmation' })
    expect(first).not.toMatchObject({ replaces: 'prefs.csv' })
    // Once confirmed, it is not saved yet: the `prefs.csv` one is missing, which says what is overwritten.
    expect(await api.save(true)).toEqual({ kind: 'needs_confirmation', replaces: 'prefs.csv', reason: { code: 'controller_prefs', conflicts: CHANGES } })
    expect(await api.hasChanges()).toBe(true)
    // Once the second is confirmed, it is saved.
    expect(await api.save(true)).toEqual({ kind: 'done' })
    expect(await api.hasChanges()).toBe(false)
  })

  it('if one goes back from the second confirmation, the next save starts again with the first', async () => {
    const { api } = await withOtherProfileAndConflict()
    expect(await api.save(false)).not.toMatchObject({ replaces: 'prefs.csv' })
    expect(await api.save(true)).toMatchObject({ replaces: 'prefs.csv' })
    // «Go back»: nothing else is called. Pressing «Save» again asks from the start.
    expect(await api.save(false)).not.toMatchObject({ replaces: 'prefs.csv' })
    expect(await api.save(true)).toMatchObject({ replaces: 'prefs.csv' })
    expect(await api.save(true)).toEqual({ kind: 'done' })
  })

  it('with a single thing to confirm it asks once', async () => {
    // Only the other profile: same as always.
    const only = newDemo()
    only.demo.setSaved('other')
    await only.api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await only.api.assign(await rev(only.api), 1, 'mp_center_puff', 'Y', null)
    expect(await only.api.save(false)).toMatchObject({ kind: 'needs_confirmation' })
    expect(await only.api.save(true)).toEqual({ kind: 'done' })
    // Only `prefs.csv` (the controller does not store another profile): the test above covers it.
  })

  it('a confirmed save with no question before confirms everything', async () => {
    const { api } = await withOtherProfileAndConflict()
    expect(await api.save(true)).toEqual({ kind: 'done' })
  })

  it('what was asked in one save does not carry over to the next', async () => {
    const { api, demo } = newDemo()
    demo.setSaved('other')
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.assign(await rev(api), 1, 'mp_center_puff', 'Y', null)
    // A save that only asks to replace the profile...
    expect(await api.save(false)).toMatchObject({ kind: 'needs_confirmation' })
    expect(await api.save(true)).toEqual({ kind: 'done' })
    // ...and then a `prefs.csv` conflict appears (and the controller stores another profile again): a `save(true)` with no question
    // before confirms everything; the previous save's question does not count.
    demo.setSaved('other')
    await api.assign(await rev(api), 1, 'mp_center_puff', 'dpad_N', null)
    demo.setPrefsConflict(CHANGES)
    expect(await api.save(true)).toEqual({ kind: 'done' })
  })

  it('with no controller there is nothing to compare with: the first thing said is that it cannot be saved', async () => {
    const { api, demo } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.assign(await rev(api), 1, 'mp_center_puff', 'Y', null)
    demo.setPrefsConflict(CHANGES)
    demo.setState('searching')
    expect(await api.save(false)).toEqual({ kind: 'no_controller' })
  })

  it('the conflict does not slip into a profile that has no changes to save: with no open profile it does nothing', () => {
    const { demo } = newDemo()
    expect(() => demo.setPrefsConflict(CHANGES)).not.toThrow()
  })
})

describe('«Keep the controller’s values»', () => {
  const pref = (v: Awaited<ReturnType<ReturnType<typeof newDemo>['api']['view']>>, name: string) => v!.prefs.find((p) => p.name === name)!

  async function withConflictOnHard() {
    const m = newDemo()
    m.demo.setSaved('none')
    await m.api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    // Two controller values changed here: the hard one clashes with the controller's; the max does not.
    await m.api.setPref('sip_puff_threshold', 45, 'controller')
    await m.api.setPref('sip_puff_maximum', 90, 'controller')
    m.demo.setPrefsConflict(CHANGES, ['sip_puff_threshold'])
    return m
  }

  it('it returns what clashes to what the controller has, leaves the rest changed here and saving no longer asks', async () => {
    const { api } = await withConflictOnHard()
    expect(await api.save(false)).toEqual({ kind: 'needs_confirmation', replaces: 'prefs.csv', reason: { code: 'controller_prefs', conflicts: CHANGES } })
    const v = await api.keepControllerValues()
    expect(pref(v, 'sip_puff_threshold').controller_value).toBe(40)
    expect(pref(v, 'sip_puff_maximum').controller_value).toBe(90)
    // The controller's max remains to be saved (the rest changed here), not the hard one.
    expect(v.controller_dirty).toBe(true)
    expect(await api.save(false)).toEqual({ kind: 'done' })
    const after = (await api.view())!
    expect(pref(after, 'sip_puff_threshold').controller_value).toBe(40)
    expect(pref(after, 'sip_puff_maximum').controller_value).toBe(90)
    expect(after.controller_dirty).toBe(false)
  })

  it('it leaves it in the log with the same sentence as the core, with the discarded values in brackets', async () => {
    const { api } = await withConflictOnHard()
    await api.keepControllerValues()
    expect((await api.recentLog()).at(-1)).toMatchObject({
      level: 'info',
      text: `the controller's default values are kept and the ones changed here are discarded (${CHANGES_TEXT})`,
    })
  })

  it('with no conflict it notes nothing in the log', async () => {
    const { api, demo } = newDemo()
    demo.setSaved('none')
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    const before = (await api.recentLog()).length
    await api.keepControllerValues()
    expect((await api.recentLog()).length).toBe(before)
  })

  it('if the only thing changed here was what clashes, nothing of the controller values is left to save', async () => {
    const { api, demo } = newDemo()
    demo.setSaved('none')
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.setPref('sip_puff_threshold', 45, 'controller')
    demo.setPrefsConflict(CHANGES, ['sip_puff_threshold'])
    expect((await api.view())!.controller_dirty).toBe(true)
    const v = await api.keepControllerValues()
    expect(v.controller_dirty).toBe(false)
  })

  it('it does not confirm replacing the profile of the controller: the next save asks about it again', async () => {
    const { api, demo } = newDemo()
    demo.setSaved('other')
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.setPref('sip_puff_threshold', 45, 'controller')
    demo.setPrefsConflict(CHANGES, ['sip_puff_threshold'])
    await api.keepControllerValues()
    expect(await api.save(false)).toMatchObject({ kind: 'needs_confirmation' })
    expect(await api.save(true)).toEqual({ kind: 'done' })
  })

  it('with no conflict it changes nothing', async () => {
    const { api, demo } = newDemo()
    demo.setSaved('none')
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.setPref('sip_puff_maximum', 90, 'controller')
    const before = await api.view()
    expect(await api.keepControllerValues()).toEqual(before)
  })

  it('without the preferences in conflict it only takes the conflict as resolved', async () => {
    const { api, demo } = newDemo()
    demo.setSaved('none')
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.setPref('sip_puff_threshold', 45, 'controller')
    demo.setPrefsConflict(CHANGES)
    const v = await api.keepControllerValues()
    expect(pref(v, 'sip_puff_threshold').controller_value).toBe(45)
    expect(await api.save(false)).toEqual({ kind: 'done' })
  })

  it('if the controller had the row and it was removed here, it gives it back; if it did not have it and it was added here, it removes it', async () => {
    const { api, demo } = newDemo()
    demo.setSaved('none')
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    // The controller stores the hard threshold at 50, with its row.
    await api.setPref('sip_puff_threshold', 50, 'controller')
    expect(await api.save(false)).toEqual({ kind: 'done' })
    // Here the row is removed (back to factory) and the core gives the hard threshold as a conflict: the controller stays at its 50.
    await api.resetPref('sip_puff_threshold', 'controller')
    expect(pref((await api.view())!, 'sip_puff_threshold').controller_factory_value).toBe(true)
    demo.setPrefsConflict(CHANGES, ['sip_puff_threshold'])
    const withIt = await api.keepControllerValues()
    expect(pref(withIt, 'sip_puff_threshold')).toMatchObject({ controller_value: 50, controller_factory_value: false })
    expect(withIt.controller_dirty).toBe(false)
    // Now the controller is stored without the row…
    await api.resetPref('sip_puff_threshold', 'controller')
    expect(await api.save(false)).toEqual({ kind: 'done' })
    // …and here one (45) is added that clashes: keeping the controller's removes it.
    await api.setPref('sip_puff_threshold', 45, 'controller')
    demo.setPrefsConflict(CHANGES, ['sip_puff_threshold'])
    const without = await api.keepControllerValues()
    expect(pref(without, 'sip_puff_threshold')).toMatchObject({ controller_value: 40, controller_factory_value: true })
    expect(without.controller_dirty).toBe(false)
  })

  it('discard removes the conflict: what is changed afterwards it does not touch', async () => {
    const { api } = await withConflictOnHard()
    await api.discard()
    await api.setPref('sip_puff_threshold', 46, 'controller')
    const v = await api.keepControllerValues()
    expect(pref(v, 'sip_puff_threshold').controller_value).toBe(46)
    expect(v.controller_dirty).toBe(true)
  })

  it('with no open profile it gives the usual error', async () => {
    const { api } = newDemo()
    await expect(api.keepControllerValues()).rejects.toMatchObject({ kind: 'no_open_profile' })
  })
})
