// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { COMMANDS } from './api'
import { createDemo } from './demo'
import type { ControllerState } from './generated/ControllerState'
import type { Telemetry } from './generated/Telemetry'
import type { ProfileView } from './generated/ProfileView'
import { es } from '@/i18n/catalogs/es'
import { prefProblemsText } from '@/logic/prefs'
import { COMBINATION_INPUTS, INPUTS } from '@/logic/capabilities'
import { CONTROLLER_HARD_CLASH } from '@/tests/pref-problems'
import { rev } from '@/tests/revision'

/** Events come out on the next turn of the loop, like Tauri's. */
const turn = () => new Promise((r) => setTimeout(r, 0))

const newDemo = () => createDemo({ delay: 0, coverDelay: 0, telemetry: false })

/** A mode with its rows' CSV row numbers left out: they depend on where the mode sits in the file. */
const withoutRowNumbers = (m: ProfileView['modes'][number]) => ({
  ...m,
  rows: m.rows.map((f) => ({ ...f, row: f.row === null ? null : 0 })),
  settings: m.settings.map((x) => ({ ...x, row: 0 })),
})

const row = (v: ProfileView, input: string) => {
  const f = v.modes[0].rows.find((x) => x.inputs[0] === input && x.editable)
  if (!f) throw new Error(`there is no row ${input}`)
  return f
}

describe('the demo implements the whole interface', () => {
  it('it has one method per command, plus listen', () => {
    const { api } = newDemo()
    for (const method of Object.keys(COMMANDS)) {
      expect(typeof (api as unknown as Record<string, unknown>)[method], method).toBe('function')
    }
    expect(typeof api.listen).toBe('function')
  })
})

describe('data of the demo', () => {
  it('8 made-up games, only some with a cover', async () => {
    const { api } = newDemo()
    const games = await api.games()
    expect(games).toHaveLength(8)
    expect(games.some((j) => j.name.includes('Ō'))).toBe(true)
    expect(games.some((j) => j.name.length > 60)).toBe(true)
    const covers = await Promise.all(games.map((j) => api.cover(j.appid)))
    expect(covers.filter((c) => c === null).length).toBeGreaterThan(0)
    for (const c of covers.filter((c) => c !== null)) {
      expect(c).toMatch(/^data:image\/svg\+xml/)
    }
  })

  it('a new profile has the shape of the real one: 39 rows, 19 with an output, all supported and editable', async () => {
    const { api } = newDemo()
    const v = await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    // 23 inputs and 16 tube combinations, 3 of them from the template.
    expect(v.modes[0].rows).toHaveLength(39)
    expect(v.modes[0].rows.filter((f) => f.output !== null)).toHaveLength(19)
    expect(v.modes[0].rows.filter((f) => f.output !== null && f.supported)).toHaveLength(19)
    expect(v.modes[0].rows.filter((f) => !f.editable)).toHaveLength(0)
    expect(row(v, 'mp_right_sip').reason).toEqual({ code: 'sensor_not_fitted', sensor: 3 })
    expect(row(v, 'mp_right_sip').available).toBe(false)
    expect(row(v, 'lip').reason).toEqual({ code: 'lip_not_fitted' })
    // The template's `touch` row is not carried over: its gesture is free, and nothing is left to review.
    expect(row(v, 'mp_left_puff_soft').output).toBeNull()
    expect(v.findings).toEqual([])
    expect(await api.openProfile()).toBe('Perfil_1.csv')
  })

  it('the profile of the test game says «jump» on the center hard puff', async () => {
    const { api } = newDemo()
    const games = await api.games()
    const tree = games.find((j) => j.name === 'Árbol de Cristal')!
    expect(tree.has_profile).toBe(true)
    const v = await api.openGame(tree.appid)
    expect(row(v, 'mp_center_puff')).toMatchObject({ output: 'A', action: 'jump', supported: true })
  })
})

describe('edit and save', () => {
  it('assigning leaves changes; discard goes back to what was saved', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    expect(await api.hasChanges()).toBe(false)
    const v = await api.assign(await rev(api), 1, 'mp_center_puff', 'Y', null)
    expect(row(v, 'mp_center_puff').output).toBe('Y')
    expect(await api.hasChanges()).toBe(true)
    const d = (await api.discard())!
    expect(row(d, 'mp_center_puff').output).toBe('B')
    expect(await api.hasChanges()).toBe(false)
  })

  it('a tube combination is assigned, moved and removed, and every mode lists the 16', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    let v = await api.assign(await rev(api), 1, 'mp_left_center_puff', 'A', null)
    expect(row(v, 'mp_left_center_puff').output).toBe('A')
    const editable = v.modes[0].rows.filter((f) => f.editable).map((f) => f.inputs[0])
    expect(editable).toEqual([...INPUTS, ...COMBINATION_INPUTS])
    // The template's combinations are editable too.
    expect(row(v, 'mp_right_center_sip').output).toBe('right_stick')
    v = await api.moveRow(await rev(api), 1, row(v, 'mp_left_center_puff').row!, 'mp_left_center_puff', 'mp_triple_puff')
    expect(row(v, 'mp_left_center_puff').output).toBeNull()
    expect(row(v, 'mp_triple_puff').output).toBe('A')
    v = await api.removeRow(await rev(api), 1, row(v, 'mp_triple_puff').row!, 'mp_triple_puff')
    expect(row(v, 'mp_triple_puff').output).toBeNull()
    await expect(api.assign(await rev(api), 1, 'mp_right_mode_sip', 'A', null)).rejects.toMatchObject({ cause: { kind: 'invalid_input' } })
    const sip = row(v, 'mp_right_center_sip').row!
    await expect(api.moveRow(await rev(api), 1, sip, 'mp_right_center_sip', 'mp_right_mode_sip')).rejects.toMatchObject({ cause: { kind: 'invalid_input' } })
  })

  it('discard with no open profile gives null (there is no view to give) and does not fail', async () => {
    const { api } = newDemo()
    await expect(api.discard()).resolves.toBeNull()
  })

  it('setAdvanced rejects a value that is not a number, in English', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      await expect(api.setAdvanced('joy.dz', bad)).rejects.toMatchObject({
        kind: 'profile',
        text: '"joy.dz" must be a number',
      })
    }
    await expect(api.setAdvanced('joy.dz', 0.3)).resolves.toHaveProperty('groups')
  })

  it('an output the controller does not have cannot be assigned', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await expect(api.assign(await rev(api), 1, 'mp_center_puff', 'circle', null)).rejects.toMatchObject({ kind: 'profile' })
  })

  it('save asks to confirm the first time: the controller has the profile of another game', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.assign(await rev(api), 1, 'mp_center_puff', 'Y', null)
    const r = await api.save(false)
    expect(r).toEqual({ kind: 'needs_confirmation', replaces: 'El_Faro_del_Norte.csv', reason: { code: 'other_profile', name: 'El Faro del Norte' } })
    expect(await api.hasChanges()).toBe(true)
    expect(await api.save(true)).toEqual({ kind: 'done' })
    expect(await api.hasChanges()).toBe(false)
    const m = (await api.controllerState()) as Extract<ControllerState, { kind: 'connected' }>
    expect(m.profile).toBe('Perfil_1.csv')
    // The second time it is already its own: it does not ask.
    await api.assign(await rev(api), 1, 'mp_center_puff', 'dpad_N', null)
    expect(await api.save(false)).toEqual({ kind: 'done' })
  })

  it('with no controller nothing is saved', async () => {
    const { api, demo } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.assign(await rev(api), 1, 'mp_center_puff', 'Y', null)
    demo.setState('searching')
    expect(await api.save(false)).toEqual({ kind: 'no_controller' })
    expect(await api.hasChanges()).toBe(true)
  })

  it('it does not open another profile with unsaved changes', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.assign(await rev(api), 1, 'mp_center_puff', 'Y', null)
    await expect(api.newStandaloneProfile({ name: 'Perfil 2', platform: 'pc', cover: null })).rejects.toMatchObject({ kind: 'pending_changes' })
  })
})

describe('sensitivity', () => {
  it('it changes a preference and leaves it unsaved', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    const v = await api.setPref('puff_threshold', 45)
    expect(v.prefs.find((p) => p.name === 'puff_threshold')!.value).toBe(45)
    expect(await api.hasChanges()).toBe(true)
  })

  it('soft < hard < maximum, two points apart, and with the text of the core', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await expect(api.setPref('sip_threshold_soft', 39)).rejects.toEqual({
      kind: 'profile',
      text: 'The soft threshold for sip (39) must be at least 2 points below the hard one (40)',
      cause: { kind: 'order', reason: { code: 'not_below', chain: 'sip', lower: 'soft', lower_value: 39, upper: 'hard', upper_value: 40, gap: 2 } },
    })
    await api.setPref('sip_threshold_soft', 38)
  })

  it('out of range gives the error of the core', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await expect(api.setPref('sip_puff_delay_soft', 50)).rejects.toEqual({
      kind: 'profile',
      text: '50 is not valid for "sip_puff_delay_soft": it must be between 100 and 3000',
      // The same as data, so that the screen puts the label and range that are seen.
      cause: { kind: 'out_of_range', name: 'sip_puff_delay_soft', value: 50, min: 100, max: 3000 },
    })
  })
})

describe('what is unsaved: the view splits it between the profile and the controller values (16b M-1)', () => {
  const dirty = (v: ProfileView) => [v.profile_dirty, v.controller_dirty]

  it('like the core: a row and the sensitivity of the game belong to the profile, the default value of the controller belongs to prefs.csv', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    expect(dirty((await api.view())!)).toEqual([false, false])
    expect(dirty(await api.setPref('sip_puff_threshold', 45))).toEqual([true, false])
    expect(dirty(await api.setPref('sip_puff_maximum', 90, 'controller'))).toEqual([true, true])
    await api.save(true)
    expect(dirty((await api.view())!)).toEqual([false, false])
    expect(dirty(await api.setPref('sip_puff_maximum', 80, 'controller'))).toEqual([false, true])
    expect(dirty((await api.discard())!)).toEqual([false, false])
  })

  it('together they add up to what hasChanges says', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    const v = await api.setPref('sip_puff_threshold', 45)
    expect(v.profile_dirty || v.controller_dirty).toBe(await api.hasChanges())
  })
})

describe('the sensitivity belongs to each game (R51)', () => {
  const pref = (v: ProfileView, name: string) => v.prefs.find((p) => p.name === name)!

  it('by default it is changed in the game: the value is its own, the one of the controller is not touched', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    const before = pref((await api.view())!, 'sip_puff_threshold')
    expect(before).toMatchObject({ value: 40, origin: 'controller', controller_value: 40, default_value: 40, controller_factory_value: false })
    const v = await api.setPref('sip_puff_threshold', 50)
    expect(pref(v, 'sip_puff_threshold')).toMatchObject({ value: 50, origin: 'game', controller_value: 40 })
    expect(await api.hasChanges()).toBe(true)
  })

  it('the «controller» scope changes the default value and the games with no own row inherit it', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.setPref('sip_puff_threshold', 50) // this game's row
    const v = await api.setPref('sip_puff_threshold', 60, 'controller')
    expect(pref(v, 'sip_puff_threshold')).toMatchObject({ value: 50, origin: 'game', controller_value: 60 })
    // A preference with no own row takes the controller's new value.
    const w = await api.setPref('sip_puff_maximum', 90, 'controller')
    expect(pref(w, 'sip_puff_maximum')).toMatchObject({ value: 90, origin: 'controller', controller_value: 90 })
  })

  it('resetting in the game removes the row and inherits; on the controller it goes back to the factory one', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.setPref('sip_puff_threshold', 60, 'controller')
    await api.setPref('sip_puff_threshold', 50)
    const inherits = await api.resetPref('sip_puff_threshold')
    expect(pref(inherits, 'sip_puff_threshold')).toMatchObject({ value: 60, origin: 'controller', controller_value: 60 })
    const factory = await api.resetPref('sip_puff_threshold', 'controller')
    expect(pref(factory, 'sip_puff_threshold')).toMatchObject({ value: 40, controller_value: 40, default_value: 40 })
  })

  it('with no open profile nothing is edited in any scope', async () => {
    const { api } = newDemo()
    for (const scope of [undefined, 'game', 'controller'] as const) {
      await expect(api.setPref('sip_puff_threshold', 50, scope)).rejects.toMatchObject({ kind: 'no_open_profile' })
      await expect(api.resetPref('sip_puff_threshold', scope)).rejects.toMatchObject({ kind: 'no_open_profile' })
    }
  })

  it('the order is checked on what is effective in this profile, even if the controller alone is fine', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.setPref('sip_puff_threshold', 20) // this game's hard threshold, below the soft one about to be requested
    // The controller's value (30 with hard 40) is valid on its own, but in this game the hard one is 20.
    await expect(api.setPref('sip_puff_threshold_soft', 30, 'controller')).rejects.toMatchObject({
      kind: 'profile',
      text: expect.stringMatching(/\(30\).*\(20\)/),
    })
    // And the change was not applied.
    expect(pref((await api.view())!, 'sip_puff_threshold_soft')).toMatchObject({ value: 8, controller_value: 8 })
    // The controller's alone is also checked: 45 does not fit under the controller's hard threshold (40).
    await api.resetPref('sip_puff_threshold')
    await expect(api.setPref('sip_puff_threshold_soft', 45, 'controller')).rejects.toMatchObject({ kind: 'profile' })
  })

  it('the default value of the controller has to be valid on its own even if the game overrides it', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.setPref('sip_puff_threshold_soft', 6)
    await api.setPref('sip_puff_threshold', 60)
    await api.setPref('sip_puff_threshold_soft', 9, 'controller')
    // This game's effective value does not change (it has own rows), but the other games would inherit a soft threshold with no gap.
    await expect(api.setPref('sip_puff_threshold', 10, 'controller')).rejects.toMatchObject({ kind: 'profile' })
    expect(pref((await api.view())!, 'sip_puff_threshold')).toMatchObject({ value: 60, controller_value: 40 })
    const v = await api.setPref('sip_puff_threshold', 11, 'controller')
    expect(pref(v, 'sip_puff_threshold')).toMatchObject({ value: 60, controller_value: 11 })
  })

  it('the sensitivity of the game is saved with the profile and discarded with it', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.setPref('sip_puff_threshold', 50)
    await api.discard()
    expect(pref((await api.view())!, 'sip_puff_threshold')).toMatchObject({ value: 40, origin: 'controller' })
    await api.setPref('sip_puff_threshold', 50)
    expect(await api.save(true)).toEqual({ kind: 'done' })
    // Another profile sees the controller's value, not this game's; on returning, the row is still there.
    await api.newStandaloneProfile({ name: 'Perfil 2', platform: 'pc', cover: null })
    expect(pref((await api.view())!, 'sip_puff_threshold')).toMatchObject({ value: 40, origin: 'controller' })
    expect(await api.openProfile()).toBe('Perfil_2.csv')
    await api.openStandaloneProfile('Perfil_1.csv')
    expect(pref((await api.view())!, 'sip_puff_threshold')).toMatchObject({ value: 50, origin: 'game', controller_value: 40 })
  })

  it('with no prefs.csv on the controller everything is factory until the one of the controller is changed', async () => {
    const { api, demo } = newDemo()
    demo.setState('searching')
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    expect(pref((await api.view())!, 'sip_puff_threshold')).toMatchObject({ origin: 'factory', controller_factory_value: true })
    const v = await api.setPref('sip_puff_threshold', 55, 'controller')
    expect(pref(v, 'sip_puff_threshold')).toMatchObject({ value: 55, origin: 'controller', controller_factory_value: false })
  })
})

describe('a bad sensitivity row in the profile (DemoControl.setBadPrefRow)', () => {
  const pref = (v: ProfileView, name: string) => v.prefs.find((p) => p.name === name)!

  it('the view tells it in `problems` with the words of the core and emits the view; the value does not change', async () => {
    const { api, demo } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    const views: ProfileView[] = []
    api.listen('view', (v) => views.push(v))
    demo.setBadPrefRow('sip_threshold', 'abc')
    await turn()
    const v = (await api.view())!
    expect(pref(v, 'sip_threshold').problems).toEqual([{ code: 'invalid_row', text: 'abc', min: 0, max: 100 }])
    expect(prefProblemsText(es, pref(v, 'sip_threshold').problems)).toBe(
      'la fila de este perfil dice «abc», que no vale (tiene que ser un número entero de 0 a 100): el mando la ignora',
    )
    expect(pref(v, 'sip_threshold')).toMatchObject({ value: 0, origin: 'controller', problem_is_row_level: true })
    expect(pref(v, 'sip_puff_threshold').problems).toEqual([])
    expect(pref(v, 'sip_puff_threshold').problem_is_row_level).toBe(false)
    expect(views.at(-1)).toEqual(v)
    demo.setBadPrefRow('sip_threshold', null)
    expect(pref((await api.view())!, 'sip_threshold').problems).toEqual([])
    expect(pref((await api.view())!, 'sip_threshold').problem_is_row_level).toBe(false)
  })

  it('a problem of thresholds that do not fit is not row-level (`problem_is_row_level`), and if it comes with a bad row it is', async () => {
    const { api, demo } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    demo.setPrefProblem('sip_threshold', CONTROLLER_HARD_CLASH)
    let v = (await api.view())!
    expect(pref(v, 'sip_threshold')).toMatchObject({ problems: [CONTROLLER_HARD_CLASH], problem_is_row_level: false })
    demo.setBadPrefRow('sip_threshold', 'abc')
    v = (await api.view())!
    expect(pref(v, 'sip_threshold').problems).toContainEqual(CONTROLLER_HARD_CLASH)
    expect(pref(v, 'sip_threshold').problem_is_row_level).toBe(true)
  })

  it('resetting in the game removes it, and so does writing a new value; on the controller it does not touch it', async () => {
    const { api, demo } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    demo.setBadPrefRow('sip_threshold', 'abc')
    demo.setBadPrefRow('puff_threshold', 'x')
    await api.setPref('sip_threshold', 45, 'controller')
    expect(pref((await api.view())!, 'sip_threshold').problems).not.toEqual([])
    expect(pref(await api.resetPref('sip_threshold'), 'sip_threshold').problems).toEqual([])
    expect(pref(await api.setPref('puff_threshold', 50), 'puff_threshold').problems).toEqual([])
  })

  it('a value that is rejected does not remove the bad row', async () => {
    const { api, demo } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    demo.setBadPrefRow('sip_threshold_soft', 'abc')
    await expect(api.setPref('sip_threshold_soft', 39)).rejects.toMatchObject({ kind: 'profile' })
    expect(pref((await api.view())!, 'sip_threshold_soft').problems).not.toEqual([])
  })

  it('with no open profile it does nothing', async () => {
    const { demo } = newDemo()
    expect(() => demo.setBadPrefRow('sip_threshold', 'abc')).not.toThrow()
  })
})

describe('import and convert', () => {
  it('it imports a profile with PlayStation names already converted to Xbox, and says how many', async () => {
    const { api } = newDemo()
    const report = await api.importProfile('C:\\Users\\demo\\Downloads\\Racing_PS4.csv', null)
    // x, square, left_1, right_2, circle, triangle, select, ps3 and the right_3 of the sequence.
    expect(report.converted_to_xbox).toBe(9)
    expect(report.modes.flatMap((m) => [...m.supported, ...m.unsupported]).some((f) => f.reason?.code === 'playstation_output')).toBe(false)
    expect(report.modes[0].supported.find((f) => f.inputs[0] === 'mp_center_puff')?.output).toBe('A')
    expect(await api.openProfile()).toBe('Racing_PS4.csv')
    expect(await api.hasChanges()).toBe(true)
    expect((await api.view())!.modes[0].rows.some((f) => f.reason?.code === 'playstation_output')).toBe(false)
  })

  it('it reviews every mode, like the core: one does not run for not being USB, another runs only some rows', async () => {
    const { api } = newDemo()
    const report = await api.importProfile('C:\\Users\\demo\\Downloads\\Racing_PS4.csv', null)
    expect(report.modes.length).toBeGreaterThan(1)
    expect(report.modes.map((m) => m.n)).toEqual(report.modes.map((_, i) => i + 1))
    expect(report.uses_factory_profile).toBe(false)
    const notUsb = report.modes.filter((m) => m.state.code === 'not_usb')
    expect(notUsb.length).toBeGreaterThan(0)
    for (const m of notUsb) {
      expect(m.supported).toEqual([])
      expect(m.unsupported.length).toBeGreaterThan(0)
      expect(m.unsupported.every((f) => f.reason?.code === 'mode_not_usb')).toBe(true)
    }
    expect(report.modes.slice(1).some((m) => m.state.code === 'runs' && m.supported.length > 0 && m.unsupported.length > 0)).toBe(true)
    // Every row number is used once: the report lists them by row.
    const rows = report.modes.flatMap((m) => [...m.supported, ...m.unsupported].map((f) => f.row))
    expect(new Set(rows).size).toBe(rows.length)

    const view = (await api.view())!
    expect(view.uses_factory_profile).toBe(false)
    expect(view.modes.map((m) => [m.n, m.name, m.state])).toEqual(report.modes.map((m) => [m.n, m.name, m.state]))
    for (const [i, m] of view.modes.slice(1).entries()) {
      const inReport = report.modes[i + 1]
      // Every input has a row now: those with an output are the ones the report reviews.
      const assigned = m.rows.filter((f) => f.output !== null)
      expect(assigned.length).toBe(inReport.supported.length + inReport.unsupported.length)
      expect(assigned.filter((f) => f.reason === null).length).toBe(inReport.supported.length)
    }
  })

  it('a profile that arrives with PlayStation names without being imported is converted on request', async () => {
    const { api, demo } = newDemo()
    await api.importProfile('C:\\Users\\demo\\Downloads\\Racing_PS4.csv', null)
    demo.setPlayStationNames()
    const before = (await api.view())!
    expect(before.modes[0].rows.some((f) => f.reason?.code === 'playstation_output')).toBe(true)
    const after = await api.convertToXbox()
    expect(after.modes[0].rows.some((f) => f.reason?.code === 'playstation_output')).toBe(false)
  })

  it('each row says its function: `normal` except the one the imported profile marks otherwise, and assigning it turns it back to `normal`', async () => {
    const { api } = newDemo()
    await api.importProfile('C:\\Users\\demo\\Downloads\\Racing_PS4.csv', null)
    const v = (await api.view())!
    expect(v.modes[0].rows.length).toBeGreaterThan(10)
    // All rows carry the function; the one the imported profile marks `toggle` says so (the controller already executes it).
    expect(v.modes[0].rows.every((f) => typeof f.function === 'string' && f.function !== '')).toBe(true)
    expect(row(v, 'mp_center_puff_soft')).toMatchObject({ function: 'toggle', supported: true })
    expect(v.modes[0].rows.filter((f) => f.function !== 'normal').map((f) => f.inputs[0])).toEqual(['mp_center_puff_soft', 'mp_left_center_puff'])
    // Those that do nothing and those v1 does not edit carry it too; the tube combination is editable and carries its own.
    expect(row(v, 'mp_right_puff').function).toBe('normal')
    expect(row(v, 'mp_left_center_puff').function).toBe('pulse')
    expect(v.modes[0].rows.filter((f) => !f.editable).every((f) => f.function === 'normal')).toBe(true)
    // Assigning another output to that input removes the odd function, as in the core.
    expect(row(await api.assign(await rev(api), 1, 'mp_center_puff_soft', 'A', null), 'mp_center_puff_soft').function).toBe('normal')
  })

  it('it only imports .csv and .xlsx', async () => {
    const { api } = newDemo()
    await expect(api.importProfile('C:\\x\\profile.txt', null)).rejects.toEqual({
      kind: 'profile',
      text: 'files .txt cannot be imported; .csv or .xlsx is needed',
      cause: { kind: 'unsupported_format', extension: 'txt' },
    })
  })
})

describe('the profiles folder', () => {
  const DEFAULT = 'C:\\Users\\demo\\Documents\\configurator\\Profiles'
  const OTHER = 'C:\\Users\\demo\\Documents\\Claude\\Quad\\Profiles'

  it('it starts at the default one, and can be changed', async () => {
    const { api } = newDemo()
    expect(await api.profilesFolder()).toEqual({ path: DEFAULT, origin: 'default', can_change: true, notice: null })
  })

  it('changing it gives the new view, closes the open profile and each folder has its own', async () => {
    const { api } = newDemo()
    const tree = (await api.games()).find((j) => j.name === 'Árbol de Cristal')!
    await api.openGame(tree.appid)
    expect(await api.openProfile()).toBe('Arbol_de_Cristal.csv')

    const v = await api.changeProfilesFolder(OTHER)
    expect(v).toEqual({ path: OTHER, origin: 'setting', can_change: true, notice: null })
    expect(await api.profilesFolder()).toEqual(v)
    // The profile was closed, and the new folder has none: neither game ones nor game-less ones.
    expect(await api.openProfile()).toBeNull()
    expect(await api.view()).toBeNull()
    expect((await api.games()).every((j) => !j.has_profile)).toBe(true)
    expect(await api.standaloneProfiles()).toEqual([])

    // Going back to the old one recovers what was there: nothing was moved or deleted.
    await api.changeProfilesFolder(DEFAULT)
    expect((await api.games()).find((j) => j.appid === tree.appid)!.has_profile).toBe(true)
    expect((await api.standaloneProfiles()).map((p) => p.file)).toContain('Puff_tests.csv')
  })

  it('with unsaved changes it is not changed, and everything stays as it was', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.assign(await rev(api), 1, 'mp_center_puff', 'Y', null)
    await expect(api.changeProfilesFolder(OTHER)).rejects.toMatchObject({ kind: 'pending_changes' })
    expect((await api.profilesFolder()).path).toBe(DEFAULT)
    expect(await api.openProfile()).toBe('Perfil_1.csv')
  })

  it('with an unresolved cut-off save the folder is not changed, until the controller comes back', async () => {
    const { api, demo } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.assign(await rev(api), 1, 'mp_left_puff', 'dpad_N', null)
    demo.cutSave(true)
    await api.discard()
    await expect(api.changeProfilesFolder(OTHER)).rejects.toMatchObject({ kind: 'folder', text: expect.stringMatching(/connect the controller.*reopen the app/) })
    expect((await api.profilesFolder()).path).toBe(DEFAULT)
    demo.setState('connected')
    expect((await api.changeProfilesFolder(OTHER)).path).toBe(OTHER)
  })

  it('a folder set when opening the app is shown and cannot be changed', async () => {
    const { api, demo } = newDemo()
    demo.setFolder('argument')
    expect(await api.profilesFolder()).toEqual({ path: DEFAULT, origin: 'argument', can_change: false, notice: null })
    await expect(api.changeProfilesFolder(OTHER)).rejects.toMatchObject({
      kind: 'folder',
      text: 'the profiles folder was set by whoever installed the app: it cannot be changed from here',
    })
    expect((await api.profilesFolder()).path).toBe(DEFAULT)
    demo.setFolder('default')
    expect((await api.profilesFolder()).can_change).toBe(true)
  })

  it('the notice of the stored choice shows in the view and goes away on choosing another folder', async () => {
    const { api, demo } = newDemo()
    expect((await api.profilesFolder()).notice).toBeNull()
    const notice = { code: 'not_used', path: 'D:\\Mine' } as const
    demo.setFolderNotice(notice)
    expect((await api.profilesFolder()).notice).toEqual(notice)
    // A change that fails does not take it along.
    await expect(api.changeProfilesFolder('Profiles')).rejects.toMatchObject({ kind: 'folder' })
    expect((await api.profilesFolder()).notice).toEqual(notice)
    expect((await api.changeProfilesFolder(OTHER)).notice).toBeNull()
    expect((await api.profilesFolder()).notice).toBeNull()
  })

  it('a path that is not valid gives the «folder» error with its text', async () => {
    const { api } = newDemo()
    for (const path of ['', '   ', 'Profiles', '\\\\server\\folder', 'C:\\Profiles:stream']) {
      await expect(api.changeProfilesFolder(path), path).rejects.toMatchObject({ kind: 'folder' })
    }
    expect((await api.profilesFolder()).origin).toBe('default')
  })

  it('it notes it in the log', async () => {
    const { api } = newDemo()
    await api.changeProfilesFolder(OTHER)
    const log = await api.recentLog()
    expect(log.at(-1)).toMatchObject({ level: 'info', text: `profiles folder: ${OTHER}` })
  })
})

describe('events', () => {
  it('it notifies when the controller state changes and stops notifying on unsubscribing', async () => {
    const { api, demo } = newDemo()
    const seen: string[] = []
    const remove = await api.listen('controller', (m) => seen.push(m.kind))
    demo.setState('bench_firmware')
    await turn()
    remove()
    demo.setState('connected')
    await turn()
    expect(seen).toEqual(['bench_firmware'])
  })

  it('the telemetry of the demo brings the raw readings: [JOY_X, JOY_Y, PS1, PS2, REF], 12 bits', async () => {
    vi.useFakeTimers()
    try {
      const { api } = createDemo({ delay: 0, coverDelay: 0, telemetry: true })
      const samples: Telemetry[] = []
      const remove = await api.listen('telemetry', (t) => samples.push(t))
      await vi.advanceTimersByTimeAsync(1500)
      remove()
      expect(samples.length).toBeGreaterThan(10)
      for (const m of samples) {
        expect(m.raw).toHaveLength(5)
        for (const c of m.raw) {
          expect(Number.isInteger(c) && c >= 0 && c <= 4095, `${c}`).toBe(true)
        }
        // Joystick centred (the demo only moves it from 4.2 s on), and the +3V3 reference.
        expect(m.raw.slice(0, 2)).toEqual([2048, 2048])
        expect(m.raw[4]).toBe(2658)
        // PS1 and PS2: 2048 counts plus 819.2 per kPa.
        for (const i of [0, 1]) {
          expect(Math.abs(m.raw[2 + i]! - (2048 + m.kpa[i]! * 819.2))).toBeLessThanOrEqual(0.5 + 1e-6)
        }
      }
      // The 1.2 kPa puff from second 1.4 to 2.2 has to be noticeable on PS2.
      expect(Math.max(...samples.map((m) => m.raw[3]!))).toBeGreaterThan(2048 + 800)
    } finally {
      vi.useRealTimers()
    }
  })

  it('simulating the close emits close_requested', async () => {
    const { api, demo } = newDemo()
    let requested = 0
    await api.listen('close_requested', () => requested++)
    demo.simulateClose()
    await turn()
    expect(requested).toBe(1)
  })
})

describe('where the profile stands with respect to the controller (task 11e)', () => {
  const openTree = async (api: ReturnType<typeof newDemo>['api']) => {
    const tree = (await api.games()).find((j) => j.name === 'Árbol de Cristal')!
    return api.openGame(tree.appid)
  }

  it('opening tries nothing: the controller stores the profile of another game and the view says so, with the name of the game', async () => {
    const { api } = newDemo()
    const v = await openTree(api)
    expect(v.on_controller).toEqual({ kind: 'other', file: 'El_Faro_del_Norte.csv', name: 'El Faro del Norte' })
    expect(await api.hasChanges()).toBe(false)
    expect((await api.view())!.on_controller).toEqual(v.on_controller)
  })

  it('the view says whether the controller runs the factory profile: false by default, and the demo can set it', async () => {
    const { api, demo } = newDemo()
    const v = await openTree(api)
    expect(v.controller_runs_factory_profile).toBe(false)
    demo.setControllerAtFactory(true)
    expect((await api.view())!.controller_runs_factory_profile).toBe(true)
    // With no controller connected, the view says nothing about the controller.
    demo.setState('searching')
    expect((await api.view())!.controller_runs_factory_profile).toBe(false)
    demo.setState('connected')
    expect((await api.view())!.controller_runs_factory_profile).toBe(true)
    demo.setControllerAtFactory(false)
    expect((await api.view())!.controller_runs_factory_profile).toBe(false)
  })

  it('ps1TriggerPreset replies', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await expect(api.ps1TriggerPreset()).resolves.toHaveProperty('groups')
  })

  it('with the PC copy stale, save gives SavedWithoutPcCopy and the views say so', async () => {
    const { api, demo } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.assign(await rev(api), 1, 'mp_center_puff', 'Y', null)
    expect((await api.view())!.pc_copy_stale).toBe(false)
    expect((await api.advanced()).pc_copy_stale).toBe(false)
    demo.setPcCopyStale(true)
    expect((await api.view())!.pc_copy_stale).toBe(true)
    expect((await api.advanced()).pc_copy_stale).toBe(true)
    const r = await api.save(true)
    expect(r.kind).toBe('saved_without_pc_copy')
    if (r.kind === 'saved_without_pc_copy') {
      expect(r.cause).toMatchObject({ kind: 'io', reason: 'other' })
    }
    // The controller does have it: no unsaved changes remain.
    expect(await api.hasChanges()).toBe(false)
    demo.setPcCopyStale(false)
    expect((await api.view())!.pc_copy_stale).toBe(false)
  })

  it('the demo panel can set each case: nothing stored, the same profile, another version, another with a long name', async () => {
    const { api, demo } = newDemo()
    await openTree(api)
    const where = async () => (await api.view())!.on_controller
    demo.setSaved('none')
    expect(await where()).toEqual({ kind: 'no_profile' })
    demo.setSaved('this')
    expect(await where()).toEqual({ kind: 'saved' })
    demo.setSaved('other_version')
    expect(await where()).toEqual({ kind: 'other_version', file: 'Arbol_de_Cristal.csv', name: 'Árbol de Cristal' })
    demo.setSaved('long')
    const long = await where()
    expect(long.kind).toBe('other')
    expect(long.kind === 'other' && long.name.length).toBeGreaterThan(60)
    demo.setSaved('other')
    expect(await where()).toMatchObject({ kind: 'other', file: 'El_Faro_del_Norte.csv' })
  })

  it('«other» does not pick the profile itself: if the open one is the one the controller stores, it uses another file', async () => {
    const { api, demo } = newDemo()
    const faro = (await api.games()).find((j) => j.name === 'El Faro del Norte')!
    const v = await api.openGame(faro.appid)
    expect(v.on_controller).toEqual({ kind: 'saved' })
    demo.setSaved('other')
    expect(await api.view().then((x) => x!.on_controller)).toMatchObject({ kind: 'other', file: 'Arbol_de_Cristal.csv' })
  })

  it('a profile with no game comes out with the name of its file, without .csv and with spaces', async () => {
    const { api, demo } = newDemo()
    await api.openStandaloneProfile('Puff_tests.csv')
    demo.setSaved('other_version')
    expect((await api.view())!.on_controller).toEqual({ kind: 'other_version', file: 'Puff_tests.csv', name: 'Puff tests' })
  })

  it('tryOnController leaves it being tried, with unsaved changes, and discard gives back what was there', async () => {
    const { api } = newDemo()
    await openTree(api)
    const v = await api.tryOnController()
    expect(v.on_controller).toEqual({ kind: 'trying' })
    expect(await api.hasChanges()).toBe(true)
    // Idempotent.
    expect((await api.tryOnController()).on_controller).toEqual({ kind: 'trying' })
    const d = (await api.discard())!
    expect(d.on_controller).toMatchObject({ kind: 'other', file: 'El_Faro_del_Norte.csv' })
    expect(await api.hasChanges()).toBe(false)
  })

  it('try and save: the controller now stores it', async () => {
    const { api } = newDemo()
    await openTree(api)
    await api.tryOnController()
    expect(await api.save(true)).toEqual({ kind: 'done' })
    expect((await api.view())!.on_controller).toEqual({ kind: 'saved' })
    expect(await api.hasChanges()).toBe(false)
    // With the profile already stored, testing it sends it again (like the core): it stays being tested, unsaved.
    expect((await api.tryOnController()).on_controller).toEqual({ kind: 'trying' })
    expect(await api.hasChanges()).toBe(true)
    await api.discard()
    expect((await api.view())!.on_controller).toEqual({ kind: 'saved' })
  })

  it('an edit is tried live; with no controller there is nothing to compare with; on coming back, what is unsaved is tried again', async () => {
    const { api, demo } = newDemo()
    await openTree(api)
    expect((await api.assign(await rev(api), 1, 'mp_center_puff', 'Y', null)).on_controller).toEqual({ kind: 'trying' })
    demo.setState('searching')
    expect((await api.view())!.on_controller).toEqual({ kind: 'no_controller' })
    demo.setState('connected')
    expect((await api.view())!.on_controller).toEqual({ kind: 'trying' })
  })

  it('with no controller or no profile, tryOnController gives its error', async () => {
    const { api, demo } = newDemo()
    await expect(api.tryOnController()).rejects.toMatchObject({ kind: 'no_open_profile' })
    await openTree(api)
    demo.setState('searching')
    await expect(api.tryOnController()).rejects.toMatchObject({ kind: 'no_controller' })
    expect(await api.hasChanges()).toBe(false)
  })

  it('what was tried with no changes is lost on unplugging: on coming back, the profile is «other» again', async () => {
    const { api, demo } = newDemo()
    await openTree(api)
    await api.tryOnController()
    demo.setState('searching')
    expect(await api.hasChanges()).toBe(false)
    demo.setState('connected')
    expect((await api.view())!.on_controller).toMatchObject({ kind: 'other' })
  })

  it('changing what the controller stores or its state emits the new view with the new state', async () => {
    const { api, demo } = newDemo()
    await openTree(api)
    const views: string[] = []
    await api.listen('view', (v: ProfileView) => views.push(v.on_controller.kind))
    demo.setSaved('none')
    await turn()
    demo.setState('searching')
    await turn()
    expect(views).toEqual(['no_profile', 'no_controller'])
  })

  it('the drawing lights up with what the CONTROLLER runs: the other profile until the open one is tried', async () => {
    vi.useFakeTimers()
    try {
      const { api } = createDemo({ delay: 0, coverDelay: 0, telemetry: true })
      await openTree(api)
      const pads: Telemetry['pad'][] = []
      const remove = await api.listen('telemetry', (t) => pads.push(t.pad))
      // On the central puff, between the soft and hard thresholds, the Árbol de Cristal profile gives the left stick press and the
      // Faro one (what the controller stores) gives nothing.
      const Y = 0x0040
      await vi.advanceTimersByTimeAsync(4000)
      expect(pads.length).toBeGreaterThan(30)
      expect(pads.some((p) => (p.buttons & Y) !== 0), 'the controller stores another profile: it does not light the Y of this one').toBe(false)

      await api.tryOnController()
      pads.length = 0
      await vi.advanceTimersByTimeAsync(4000)
      expect(pads.some((p) => (p.buttons & Y) !== 0), 'being tried, the controller runs this one').toBe(true)

      await api.discard()
      pads.length = 0
      await vi.advanceTimersByTimeAsync(4000)
      expect(pads.some((p) => (p.buttons & Y) !== 0)).toBe(false)
      remove()
    } finally {
      vi.useRealTimers()
    }
  })

  it('trying is noted in the log', async () => {
    const { api } = newDemo()
    await openTree(api)
    await api.tryOnController()
    expect((await api.recentLog()).at(-1)).toMatchObject({ level: 'info', text: 'Arbol_de_Cristal.csv is being tested on the controller, unsaved' })
  })
})

describe('the name of the game and the factory profile in the controller state (task 14b)', () => {
  it('the replace dialog and the controller state carry the name of the game, with its apostrophe', async () => {
    const { api } = newDemo()
    const gwen = (await api.games()).find((j) => j.name === "Gwen's Garden")!
    await api.openGame(gwen.appid)
    await api.assign(await rev(api), 1, 'mp_center_puff', 'Y', null)
    // The controller stores the Faro: confirmation is needed, and the Faro is named.
    expect(await api.save(false)).toEqual({ kind: 'needs_confirmation', replaces: 'El_Faro_del_Norte.csv', reason: { code: 'other_profile', name: 'El Faro del Norte' } })
    expect(await api.save(true)).toEqual({ kind: 'done' })
    // Now it stores Gwen's: the file has no apostrophe, the game's name does.
    const controller = (await api.controllerState()) as Extract<ControllerState, { kind: 'connected' }>
    expect(controller.profile).toBe('Gwens_Garden.csv')
    expect(controller.profile_name).toBe("Gwen's Garden")
    // Another profile wants to be saved: the dialog says «Gwen's Garden», not «Gwens Garden».
    await api.openGame((await api.games()).find((j) => j.name === 'Árbol de Cristal')!.appid)
    await api.assign(await rev(api), 1, 'mp_center_puff', 'Y', null)
    expect(await api.save(false)).toEqual({ kind: 'needs_confirmation', replaces: 'Gwens_Garden.csv', reason: { code: 'other_profile', name: "Gwen's Garden" } })
  })

  it('setControllerAtFactory changes the controller state (with or without an open profile) and notifies it with its event', async () => {
    const { api, demo } = newDemo()
    const states: ControllerState[] = []
    await api.listen('controller', (e) => states.push(e))
    const atFactory = async () => ((await api.controllerState()) as Extract<ControllerState, { kind: 'connected' }>).at_factory
    expect(await atFactory()).toBe(false)
    demo.setControllerAtFactory(true)
    expect(await atFactory()).toBe(true)
    await turn()
    expect(states.at(-1)).toMatchObject({ kind: 'connected', at_factory: true })
    demo.setControllerAtFactory(false)
    await turn()
    expect(states.at(-1)).toMatchObject({ kind: 'connected', at_factory: false })
    // With no controller there is no factory profile to mention.
    demo.setState('searching')
    demo.setControllerAtFactory(true)
    expect((await api.controllerState()).kind).toBe('searching')
  })
})

describe('the revision of each view follows the core', () => {
  const STALE = { kind: 'profile', cause: { kind: 'grid', reason: { code: 'stale' } } }

  it('an edit that names a mode, from a view older than a mode removed, is refused and changes nothing', async () => {
    const { api } = newDemo()
    await api.importProfile('C:\\Users\\demo\\Downloads\\Racing_PS4.csv', null)
    const before = (await api.view())!
    expect(before.modes.length).toBeGreaterThan(2)
    const after = await api.removeMode(before.revision, 1)
    expect(after.revision).toBeGreaterThan(before.revision)
    // The same «remove mode 1» again (a double activation): it would remove what is now mode 1.
    await expect(api.removeMode(before.revision, 1)).rejects.toMatchObject(STALE)
    await expect(api.assign(before.revision, 1, 'mp_right_puff', 'B', null)).rejects.toMatchObject(STALE)
    expect(await api.view()).toEqual(after)
    // From the new view it goes.
    await api.removeMode(after.revision, 1)
  })

  it('edits that move no row or mode do not refuse each other, and rows moved refuse the row edits only', async () => {
    const { api } = newDemo()
    await api.importProfile('C:\\Users\\demo\\Downloads\\Racing_PS4.csv', null)
    const before = (await api.view())!
    const inMode2 = row({ modes: [before.modes[1]] } as ProfileView, 'mp_right_puff').row
    await api.assign(before.revision, 2, 'mp_right_puff', 'B', null)
    await api.setAction(before.revision, 2, 'B', 'extra')
    // A row added in mode 1 moves the rows of mode 2.
    await api.addOutput(before.revision, 1, 'mp_center_puff', 'X', null)
    const row2 = row({ modes: [(await api.view())!.modes[1]] } as ProfileView, 'mp_right_puff').row!
    expect(row2).not.toBe(inMode2)
    await expect(api.setFunctionAt(before.revision, 2, row2, 'mp_right_puff', 'toggle')).rejects.toMatchObject(STALE)
    await api.renameMode(before.revision, 2, 'Second')
  })

  it('a view never has a lower revision than the one before it, and a revision never given is refused', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    const first = (await api.view())!
    await expect(api.assign(first.revision + 1, 1, 'mp_right_puff', 'B', null)).rejects.toMatchObject(STALE)
    const edited = await api.assign(first.revision, 1, 'mp_right_puff', 'B', null)
    const undone = (await api.undo())!
    expect(edited.revision).toBeGreaterThan(first.revision)
    expect(undone.revision).toBeGreaterThan(edited.revision)
    // Undo may put back a mode or a row: whatever was asked for before it is refused.
    await expect(api.assign(edited.revision, 1, 'mp_right_puff', 'Y', null)).rejects.toMatchObject(STALE)
  })
})

describe('the modes of the demo follow the core', () => {
  it('the_mock_view_has_every_mode', async () => {
    const { api } = newDemo()
    const report = await api.importProfile('C:\\Users\\demo\\Downloads\\Racing_PS4.csv', null)
    const view = (await api.view())!
    expect(view.modes.map((m) => [m.n, m.name, m.state])).toEqual(report.modes.map((m) => [m.n, m.name, m.state]))
    // Each mode lists the controller's inputs first, editable, and then the rest.
    for (const m of view.modes) expect(m.rows.slice(0, INPUTS.length).every((f) => f.editable)).toBe(true)
  })

  it('the_mock_edits_the_mode_it_is_told', async () => {
    const { api } = newDemo()
    await api.importProfile('C:\\Users\\demo\\Downloads\\Racing_PS4.csv', null)
    const before = (await api.view())!
    const v = await api.assign(await rev(api), 2, 'mp_right_puff', 'B', 'extra')
    expect(row({ modes: [v.modes[1]] } as ProfileView, 'mp_right_puff')).toMatchObject({ output: 'B', action: 'extra' })
    // Mode 1 stays as it was, and so does mode 3.
    expect(row(v.modes[0] && { modes: [v.modes[0]] } as ProfileView, 'mp_right_puff').output).toBe(row({ modes: [before.modes[0]] } as ProfileView, 'mp_right_puff').output)
    // The other modes' rows keep their content; their CSV row numbers move with the rows before them.
    expect(withoutRowNumbers(v.modes[2])).toEqual(withoutRowNumbers(before.modes[2]))
    const inMode2 = row({ modes: [v.modes[1]] } as ProfileView, 'mp_right_puff').row!
    const f = await api.setFunctionAt(await rev(api), 2, inMode2, 'mp_right_puff', 'toggle')
    expect(row({ modes: [f.modes[1]] } as ProfileView, 'mp_right_puff').function).toBe('toggle')
    const r = await api.removeRow(await rev(api), 2, inMode2, 'mp_right_puff')
    expect(row({ modes: [r.modes[1]] } as ProfileView, 'mp_right_puff').output).toBeNull()
    // The mode-changing outputs can be assigned.
    const m = await api.assign(await rev(api), 2, 'mp_right_puff', 'increment_mode', null)
    expect(row({ modes: [m.modes[1]] } as ProfileView, 'mp_right_puff').output).toBe('increment_mode')
    await expect(api.assign(await rev(api), 9, 'mp_right_puff', 'B', null)).rejects.toMatchObject({
      kind: 'profile',
      cause: { kind: 'mode', reason: { code: 'not_found', mode: 9 } },
    })
  })

  it('a_new_mock_mode_is_for_usb_even_if_mode_1_is_not', async () => {
    const { api } = newDemo()
    await api.importProfile('C:\\Users\\demo\\Downloads\\Racing_PS4.csv', null)
    // Leave the Bluetooth mode as mode 1.
    await api.removeMode(await rev(api), 1)
    const alone = await api.removeMode(await rev(api), 1)
    expect(alone.modes[0].state).toMatchObject({ code: 'not_usb', channel: 'bluetooth' })
    const view = await api.addMode('Menus')
    expect(view.modes[1].state).toEqual({ code: 'runs' })
  })

  it('the_mock_mode_operations_follow_the_core_rules', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Modes', platform: 'pc', cover: null })
    const first = await api.addMode('  Menus  ')
    expect(first.modes.map((m) => [m.n, m.name])).toEqual([[1, null], [2, 'Menus']])
    expect(first.modes[1].rows.every((f) => f.output === null)).toBe(true)
    // A copy has the rows of its source, and a new name.
    const copy = await api.duplicateMode(await rev(api), 1, 'Copy')
    expect(copy.modes[2].name).toBe('Copy')
    expect(withoutRowNumbers(copy.modes[2]).rows).toEqual(withoutRowNumbers(copy.modes[0]).rows)
    const renamed = await api.renameMode(await rev(api), 2, '')
    expect(renamed.modes[1].name).toBeNull()
    // 40 characters are fine, 41 are not, and neither are control characters.
    await expect(api.renameMode(await rev(api), 2, 'x'.repeat(41))).rejects.toMatchObject({ cause: { kind: 'mode', reason: { code: 'invalid_name' } } })
    await expect(api.addMode('two\nlines')).rejects.toMatchObject({ cause: { kind: 'mode', reason: { code: 'invalid_name' } } })
    expect((await api.renameMode(await rev(api), 2, 'x'.repeat(40))).modes[1].name).toHaveLength(40)
    // Up to 16 modes.
    let v = copy
    for (let n = v.modes.length; n < 16; n++) v = await api.addMode(`M${n + 1}`)
    expect(v.modes).toHaveLength(16)
    await expect(api.addMode('One more')).rejects.toMatchObject({ cause: { kind: 'mode', reason: { code: 'too_many', max: 16 } } })
    await expect(api.duplicateMode(await rev(api), 1, 'One more')).rejects.toMatchObject({ cause: { kind: 'mode', reason: { code: 'too_many', max: 16 } } })
    // Not found, and the only mode cannot go.
    await expect(api.removeMode(await rev(api), 17)).rejects.toMatchObject({ cause: { kind: 'mode', reason: { code: 'not_found', mode: 17 } } })
    await expect(api.renameMode(await rev(api), 0, 'x')).rejects.toMatchObject({ cause: { kind: 'mode', reason: { code: 'not_found', mode: 0 } } })
    while (v.modes.length > 1) v = await api.removeMode(await rev(api), v.modes.length)
    await expect(api.removeMode(await rev(api), 1)).rejects.toMatchObject({ cause: { kind: 'mode', reason: { code: 'only_one' } } })
  })

  it('an action name is shared across modes with the same output', async () => {
    const { api } = newDemo()
    await api.importProfile('C:\\Users\\demo\\Downloads\\Racing_PS4.csv', null)
    // «acelerar» is mode 1's name for A (x converted): another output with it in mode 2 is refused.
    await expect(api.assign(await rev(api), 2, 'mp_right_puff', 'B', 'acelerar')).rejects.toMatchObject({ cause: { kind: 'action' } })
    const v = await api.assign(await rev(api), 2, 'mp_right_puff', 'A', 'acelerar')
    expect(v.modes[1].rows.find((f) => f.inputs[0] === 'mp_right_puff')?.action).toBe('acelerar')
  })
})

describe('the row commands, the mode settings and the sheet follow the core (CSV sheet, task 6)', () => {
  /** The rows that carry `input` alone with an output, in file order. */
  const rowsOf = (v: ProfileView, input: string, mode = 0) => v.modes[mode].rows.filter((f) => f.inputs.length === 1 && f.inputs[0] === input && f.output !== null)

  it('a gesture can have several outputs: addOutput adds a row and both are in the view', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    const v = await api.addOutput(await rev(api), 1, 'mp_center_puff', 'Y', 'second')
    const rows = rowsOf(v, 'mp_center_puff')
    expect(rows.map((f) => f.output)).toEqual(['B', 'Y'])
    expect(rows.every((f) => f.editable && f.row !== null)).toBe(true)
    expect(new Set(rows.map((f) => f.row)).size).toBe(2)
    expect(rows[1].action).toBe('second')
    // Another gesture keeps its one row, and the gesture with no row still shows once, with no row.
    expect(rowsOf(v, 'mp_left_sip_soft')).toHaveLength(1)
    const none = v.modes[0].rows.filter((f) => f.inputs[0] === 'mp_right_puff_soft')
    expect(none).toHaveLength(1)
    expect(none[0]).toMatchObject({ row: null, output: null, editable: true })
    // The review notes the gesture used twice on its first row.
    expect(v.findings).toContainEqual(
      expect.objectContaining({ code: 'gesture_twice', input: 'mp_center_puff', cell_row: rows[0].row }),
    )
  })

  it('removeRow removes only that row and refuses a row that moved', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    let v = await api.addOutput(await rev(api), 1, 'mp_center_puff', 'Y')
    const [first, second] = rowsOf(v, 'mp_center_puff')
    v = await api.removeRow(await rev(api), 1, second.row!, 'mp_center_puff')
    expect(rowsOf(v, 'mp_center_puff').map((f) => f.output)).toEqual(['B'])
    // That row number is no longer that gesture's, or is past the end.
    await expect(api.removeRow(await rev(api), 1, second.row!, 'mp_center_puff')).rejects.toMatchObject({
      cause: { kind: 'grid', reason: { code: 'row_moved', row: second.row } },
    })
    await expect(api.removeRow(await rev(api), 1, 9999, 'mp_center_puff')).rejects.toMatchObject({
      cause: { kind: 'grid', reason: { code: 'no_such_row', row: 9999 } },
    })
    // The blank line that ends the file isn't a row either, as in the core.
    const end = v.sheets[0].rows[v.sheets[0].rows.length - 1].row
    await expect(api.removeRow(await rev(api), 1, end, 'mp_center_puff')).rejects.toMatchObject({
      cause: { kind: 'grid', reason: { code: 'no_such_row', row: end } },
    })
    // Another gesture's row is refused with the first one's number too.
    await expect(api.removeRow(await rev(api), 1, first.row!, 'mp_center_sip')).rejects.toMatchObject({ cause: { kind: 'grid', reason: { code: 'row_moved' } } })
  })

  it('setOutputAt, setFunctionAt and setNoteAt change the row they name', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    let v = await api.addOutput(await rev(api), 1, 'mp_center_puff', 'Y')
    const [first, second] = rowsOf(v, 'mp_center_puff')
    v = await api.setOutputAt(await rev(api), 1, second.row!, 'mp_center_puff', 'X', 'dash')
    v = await api.setFunctionAt(await rev(api), 1, second.row!, 'mp_center_puff', 'pulse 300')
    v = await api.setNoteAt(await rev(api), 1, second.row!, 'mp_center_puff', ' hello ')
    const rows = rowsOf(v, 'mp_center_puff')
    expect(rows[0]).toMatchObject({ output: first.output, function: 'normal', note: null })
    expect(rows[1]).toMatchObject({ output: 'X', action: 'dash', function: 'pulse', params: '300', note: 'hello' })
    v = await api.setNoteAt(await rev(api), 1, second.row!, 'mp_center_puff', null)
    expect(rowsOf(v, 'mp_center_puff')[1].note).toBeNull()
    await expect(api.setOutputAt(await rev(api), 1, second.row!, 'mp_center_sip', 'X')).rejects.toMatchObject({ cause: { kind: 'grid', reason: { code: 'row_moved' } } })
    await expect(api.setFunctionAt(await rev(api), 1, second.row!, 'mp_center_puff', 'nonsense_fn')).rejects.toMatchObject({ cause: { kind: 'function' } })
    await expect(api.setNoteAt(await rev(api), 1, second.row!, 'mp_center_puff', 'a\nb')).rejects.toMatchObject({ cause: { kind: 'note', reason: { code: 'line_break' } } })
  })

  it('moveRow keeps what the destination already had', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    let v = await api.addOutput(await rev(api), 1, 'mp_center_puff', 'Y')
    const [, second] = rowsOf(v, 'mp_center_puff')
    const before = rowsOf(v, 'mp_center_sip').map((f) => f.output)
    v = await api.moveRow(await rev(api), 1, second.row!, 'mp_center_puff', 'mp_center_sip')
    expect(rowsOf(v, 'mp_center_puff').map((f) => f.output)).toEqual(['B'])
    expect(rowsOf(v, 'mp_center_sip').map((f) => f.output).sort()).toEqual([...before, 'Y'].sort())
  })

  it('moveRow refuses a gesture that already has that output, and says in which row', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await api.addOutput(await rev(api), 1, 'mp_center_puff', 'Y')
    let v = await api.addOutput(await rev(api), 1, 'mp_center_sip', 'Y')
    const of = (input: string) => rowsOf(v, input).find((f) => f.output === 'Y')!
    await expect(api.moveRow(await rev(api), 1, of('mp_center_puff').row!, 'mp_center_puff', 'mp_center_sip')).rejects.toMatchObject({
      cause: { kind: 'grid', reason: { code: 'already_there', row: of('mp_center_sip').row } },
    })
    // Nothing moved, and the row goes to a gesture that does not have it.
    v = (await api.view())!
    expect(rowsOf(v, 'mp_center_puff').map((f) => f.output)).toContain('Y')
    v = await api.moveRow(await rev(api), 1, of('mp_center_puff').row!, 'mp_center_puff', 'mp_right_sip')
    expect(rowsOf(v, 'mp_right_sip').map((f) => f.output)).toContain('Y')
  })

  it('a repeated input in a profile is editable on every row', async () => {
    const { api } = newDemo()
    await api.importProfile('C:\\Users\\demo\\Downloads\\Racing_PS4.csv', null)
    const v = await api.view()
    expect(v!.modes.flatMap((m) => m.rows).filter((f) => !f.editable && f.inputs.length === 1)).toHaveLength(0)
  })

  it('mode settings leave the rows: setModeSetting, the last row wins, the preference lists its modes', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    let v = await api.setModeSetting(await rev(api), 1, 'Mouse_Speed', 250)
    expect(v.modes[0].rows.some((f) => f.output === 'mouse_speed' || f.output === 'Mouse_Speed')).toBe(false)
    const setting = v.modes[0].settings.find((s) => s.name === 'mouse_speed')!
    expect(setting).toMatchObject({ value: '250', min: 0, max: 1000, reason: null })
    expect(setting.row).toBeGreaterThan(0)
    expect(setting.profile_value).toBe(100)
    expect(v.prefs.find((p) => p.name === 'mouse_speed')!.modes).toEqual([{ mode: 1, value: 250 }])
    // Setting it again changes that row; it does not add another.
    const again = await api.setModeSetting(await rev(api), 1, 'mouse_speed', 300)
    expect(again.modes[0].settings.filter((s) => s.name === 'mouse_speed')).toHaveLength(1)
    expect(again.modes[0].settings.find((s) => s.name === 'mouse_speed')!.row).toBe(setting.row)
    v = await api.removeModeSetting(await rev(api), 1, 'mouse_speed')
    expect(v.modes[0].settings).toEqual([])
    expect(v.prefs.find((p) => p.name === 'mouse_speed')!.modes).toEqual([])
    // Nothing to remove is not an error.
    await api.removeModeSetting(await rev(api), 1, 'mouse_speed')
    await expect(api.setModeSetting(await rev(api), 1, 'nonsense', 1)).rejects.toMatchObject({ cause: { kind: 'unknown_setting', name: 'nonsense' } })
    await expect(api.setModeSetting(await rev(api), 1, 'mouse_speed', 1001)).rejects.toMatchObject({
      cause: { kind: 'out_of_range', name: 'mouse_speed', value: 1001, min: 0, max: 1000 },
    })
    await expect(api.setModeSetting(await rev(api), 5, 'mouse_speed', 10)).rejects.toMatchObject({ cause: { kind: 'mode', reason: { code: 'not_found', mode: 5 } } })
  })

  it('a mode setting that leaves its thresholds out of order is refused with mode_order', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    // The profile's hard threshold is 40: a soft one of 39 is not at least 2 below it. Which values clash comes as data, like
    // the core's, and the interface says the mode with them.
    await expect(api.setModeSetting(await rev(api), 1, 'sip_puff_threshold_soft', 39)).rejects.toMatchObject({
      cause: {
        kind: 'mode_order',
        mode: 1,
        reason: {
          code: 'chain',
          problem: {
            code: 'not_below',
            lower: { name: 'sip_puff_threshold_soft', value: 39, origin: 'game' },
            upper: { name: 'sip_puff_threshold', value: 40 },
            gap: 2,
          },
        },
      },
    })
    // The sip's own threshold is the one that runs if it is not 0.
    await expect(api.setModeSetting(await rev(api), 1, 'sip_threshold', 9)).rejects.toMatchObject({
      cause: {
        kind: 'mode_order',
        reason: { problem: { code: 'not_below', lower: { name: 'sip_puff_threshold_soft', value: 8 }, upper: { name: 'sip_threshold', value: 9, origin: 'game' } } },
      },
    })
    const v = await api.setModeSetting(await rev(api), 1, 'sip_puff_threshold_soft', 20)
    expect(v.modes[0].settings[0]).toMatchObject({ name: 'sip_puff_threshold_soft', profile_value: 8 })
  })

  it('the sheets have one row per assignment and the file-name row is flagged', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    let v = await api.addOutput(await rev(api), 1, 'mp_center_puff', 'Y', 'second')
    v = await api.setModeSetting(await rev(api), 1, 'mouse_speed', 200)
    expect(v.sheets).toHaveLength(1)
    const sheet = v.sheets[0]
    expect(sheet).toMatchObject({ index: 0, kind: 'mode', mode: 1 })
    expect(sheet.rows.every((r) => r.cells.length === 12)).toBe(true)
    const named = sheet.rows.filter((r) => r.file_name_row)
    expect(named).toHaveLength(1)
    expect(named[0].cells[0]).toBe('Perfil_1.csv')
    // Row numbers are the ones the views carry, in order.
    const numbers = sheet.rows.map((r) => r.row)
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b))
    expect(new Set(numbers).size).toBe(numbers.length)
    const byRow = new Map(sheet.rows.map((r) => [r.row, r.cells]))
    const second = rowsOf(v, 'mp_center_puff')[1]
    expect(byRow.get(second.row!)).toEqual(['Y', 'normal', 'mp_center_puff', '', '', '', '', '', '', '', '', 'second'])
    expect(byRow.get(v.modes[0].settings[0].row)).toEqual(['mouse_speed', '', '200', '', '', '', '', '', '', '', '', ''])
    // One sheet row per assignment: every row the view shows is in the sheet.
    for (const f of v.modes[0].rows.filter((x) => x.row !== null)) expect(byRow.has(f.row!)).toBe(true)
  })

  it('a profile with several modes has one sheet per mode, numbered through the file', async () => {
    const { api } = newDemo()
    await api.importProfile('C:\\Users\\demo\\Downloads\\Racing_PS4.csv', null)
    const v = (await api.view())!
    expect(v.sheets.map((s) => [s.index, s.mode, s.name])).toEqual(v.modes.map((m, i) => [i, m.n, m.name ?? '']))
    for (const m of v.modes) {
      const rows = new Set(v.sheets[m.n - 1].rows.map((r) => r.row))
      for (const f of m.rows.filter((x) => x.row !== null)) expect(rows.has(f.row!)).toBe(true)
    }
    expect(v.sheets.flatMap((s) => s.rows).filter((r) => r.file_name_row)).toHaveLength(1)
  })

  it('the sheet is read-only in the demo and its vocabulary comes from the rows', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
    await expect(api.editSheet(await rev(api), { type: 'set_cell', row: 4, col: 0, value: 'Y' })).rejects.toThrow('the demo sheet is read-only')
    const vocabulary = await api.sheetVocabulary()
    expect(vocabulary.by_column).toHaveLength(12)
    expect(vocabulary.by_column[0].map((w) => w.word)).toContain('left_bumper')
    expect(vocabulary.by_column[2].map((w) => w.word)).toContain('mp_left_sip')
    expect(vocabulary.by_column.slice(0, 10).flat().every((w) => w.runs)).toBe(true)
  })

  it('the vocabulary says which words the controller does not run, and leaves them last', async () => {
    const { api, demo } = newDemo()
    await api.importProfile('C:\\Users\\demo\\Downloads\\Racing_PS4.csv', null)
    await api.setModeSetting(await rev(api), 1, 'mouse_speed', 200)
    // Back to the PlayStation names of the file, which the controller does not run.
    demo.setPlayStationNames()
    const vocabulary = await api.sheetVocabulary()
    const outputs = new Map(vocabulary.by_column[0].map((w) => [w.word, w.runs]))
    expect(outputs.get('square')).toBe(false)
    expect(outputs.get('increment_mode')).toBe(true)
    expect(outputs.get('mouse_speed')).toBe(true)
    // An action name is a text of the person's: the controller runs none.
    expect(vocabulary.by_column[11].length).toBeGreaterThan(0)
    expect(vocabulary.by_column[11].some((w) => w.runs)).toBe(false)
    for (const column of vocabulary.by_column) expect(column.map((w) => w.runs)).toEqual(column.map((w) => w.runs).sort((a, b) => Number(b) - Number(a)))
  })
})
