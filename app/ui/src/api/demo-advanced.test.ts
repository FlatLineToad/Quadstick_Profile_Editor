// @vitest-environment node
//
// The mock-up's advanced settings (`demo-advanced.ts`) and `Demo`'s: the same table as the core, and the
// same behaviour as `profiles::advanced` in what the screen needs. They belong to the OPEN profile (design change of
// 2026-10-26): with no open profile there is nothing to see or change.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createDemo } from './demo'
import { DemoAdvancedEditing, generalPrefsOf, PARAMS, NO_GENERAL_PREFS } from './demo-advanced'
import type { AdvancedView } from './generated/AdvancedView'
import type { ParamView } from './generated/ParamView'
import { advancedReasonsText, titleOf } from '@/logic/advanced'
import { problemText } from '@/logic/problems'
import { texts as catalog } from '@/i18n/state'
import { es } from '@/i18n/catalogs/es'
import type { AdvancedReason } from './generated/AdvancedReason'

/** The reasons of a row as the screen writes them in Spanish (the mock-up sends them as data, like the core). */
const reason = (f: { key: string; reasons: AdvancedReason[] }) => advancedReasonsText(es, f.key, f.reasons)

const newDemo = () => createDemo({ delay: 0, coverDelay: 0, telemetry: false })

/** A mock-up with an open profile that has no game. */
async function withProfile() {
  const d = newDemo()
  await d.api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
  return d
}

/** The same, without a controller: there are no controller preferences and everything that is not own is factory. */
async function withProfileNoController() {
  const d = newDemo()
  d.demo.setState('searching')
  await d.api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
  return d
}

const param = (v: AdvancedView, key: string): ParamView => {
  const p = v.groups.flatMap((g) => g.params).find((x) => x.key === key)
  if (!p) throw new Error(`there is no ${key}`)
  return p
}

describe('the parameter table of the mock-up', () => {
  it('is exactly the one of the core (`cargo test` checks params.json against profiles::params)', () => {
    const fromCore = JSON.parse(readFileSync(new URL('./generated/params.json', import.meta.url), 'utf8')) as unknown
    // If it fails: the `profiles` table changed and the change has to be carried over to `demo-advanced.ts`.
    expect(JSON.parse(JSON.stringify(PARAMS))).toEqual(fromCore)
  })

  it('has 58 parameters in six groups', async () => {
    expect(PARAMS).toHaveLength(58)
    const { api } = await withProfile()
    const v = await api.advanced()
    expect(v.open_profile).toBe(true)
    // The title is the catalog's, by the group (phase 5 R1): with `es`, the same as the core used to send.
    expect(v.groups.map((g) => titleOf(catalog(), g.group))).toEqual(['Tubo izquierdo', 'Tubo central', 'Tubo derecho', 'Tubo lateral', 'Joystick', 'Autocero'])
    expect(v.groups.flatMap((g) => g.params)).toHaveLength(58)
    expect(v.has_own_values).toBe(false)
    expect(v.saved).toBe(true)
    expect(v.warnings).toEqual([])
  })
})

describe('with no open profile there are no advanced settings', () => {
  it('the view comes empty and the editing commands give no_open_profile', async () => {
    const { api } = newDemo()
    const v = await api.advanced()
    expect(v).toMatchObject({ open_profile: false, groups: [], has_own_values: false, saved: true, warnings: [] })
    for (const command of [
      () => api.setAdvanced('joy.dz', 0.4),
      () => api.ps1TriggerPreset(),
      () => api.resetAdvanced({ all: true }),
    ]) {
      await expect(command()).rejects.toMatchObject({ kind: 'no_open_profile' })
    }
    expect(await api.hasChanges()).toBe(false)
  })
})

describe('own values, origin and kPa', () => {
  it('from the factory everything has the firmware value; an own value changes the effective one, the origin and the kPa', async () => {
    const { api } = await withProfileNoController()
    const before = param(await api.advanced(), 'ps1.puff.soft')
    expect(before).toMatchObject({ own: null, saved: null, effective: 8, origin: 'factory', default_value: 8 })
    // 8 % of 2 kPa.
    expect(before.kpa).toBe(0.16)

    const v = await api.setAdvanced('ps1.puff.soft', 12)
    const p = param(v, 'ps1.puff.soft')
    expect(p).toMatchObject({ own: 12, saved: null, effective: 12, origin: 'own', kpa: 0.24 })
    expect(v.has_own_values).toBe(true)
    expect(v.saved).toBe(false)
    // The own full scale changes the kPa of all the sensor's thresholds.
    const v2 = await api.setAdvanced('ps1.fs', 1)
    expect(param(v2, 'ps1.puff.soft').kpa).toBe(0.12)
    expect(param(v2, 'ps1.fs').kpa).toBeNull()
    // The other sensors are not touched.
    expect(param(v2, 'ps2.puff.soft').effective).toBe(8)
  })

  it('the general ones come from the controller preferences even if the open profile has no changes', async () => {
    // With a controller that stores a profile (and its prefs.csv): like the core, the preferences count.
    const withIt = await withProfile()
    expect(param(await withIt.api.advanced(), 'ps1.puff.soft')).toMatchObject({ effective: 8, origin: 'general' })
    // With no controller, and no changes, there is no prefs.csv to speak of: it is the factory one.
    const without = await withProfileNoController()
    expect(param(await without.api.advanced(), 'ps1.puff.soft').origin).toBe('factory')
    // And as soon as this game's sensitivity is changed, what is effective is this profile's even with no controller.
    await without.api.setPref('sip_puff_threshold_soft', 10)
    expect(param(await without.api.advanced(), 'ps1.puff.soft')).toMatchObject({ effective: 10, origin: 'general', own: null })
  })

  it('with the profile preferences changed, the threshold comes out as «general» and the release is half of it', async () => {
    const { api } = await withProfile()
    await api.setPref('sip_puff_threshold_soft', 10)
    const v = await api.advanced()
    expect(param(v, 'ps1.puff.soft')).toMatchObject({ effective: 10, origin: 'general', own: null })
    // The general release is half the soft.
    expect(param(v, 'ps1.puff.release')).toMatchObject({ effective: 5, origin: 'general' })
    // The own value overrides the general one.
    expect(param(await api.setAdvanced('ps1.puff.soft', 14), 'ps1.puff.soft')).toMatchObject({ effective: 14, origin: 'own' })
  })

  it('a change of the preferences that leaves the own thresholds out of order is rejected', async () => {
    const { api } = await withProfile()
    await api.setAdvanced('ps2.puff.hard', 30)
    await expect(api.setPref('sip_puff_threshold_soft', 31)).rejects.toMatchObject({
      kind: 'profile',
      text: expect.stringContaining('center tube'),
    })
    const view = (await api.view())!
    expect(view.prefs.find((p) => p.name === 'sip_puff_threshold_soft')!.value).toBe(8)
    await expect(api.setPref('sip_puff_threshold_soft', 20)).resolves.toBeDefined()
  })

  it('generalPrefsOf uses the own value of the direction if it is not 0 and the shared one if it is 0', () => {
    const g = generalPrefsOf({
      sip_puff_threshold_soft: 8,
      sip_puff_threshold: 40,
      sip_puff_maximum: 70,
      puff_threshold_soft: 12,
      puff_threshold: 0,
      puff_maximum: 0,
      sip_threshold_soft: 0,
      sip_threshold: 0,
      sip_maximum: 0,
      sip_puff_delay_soft: 1300,
      joystick_deflection_minimum: 8,
      joystick_deflection_maximum: 25,
    })
    expect(g.puff).toEqual({ soft: 12, hard: 40, max: 70 })
    expect(g.sip).toEqual({ soft: 8, hard: 40, max: 70 })
    expect(g.delay).toBe(1300)
  })
})

describe('errors in English, like the ones of the core', () => {
  it('out of range, not a whole number and not 0 or 1', async () => {
    const { api } = await withProfile()
    await expect(api.setAdvanced('ps1.puff.soft', 120)).rejects.toMatchObject({
      kind: 'profile',
      text: '120 % is not valid for "Soft threshold for puff on the left tube": it must be between 0 % and 100 %',
    })
    await expect(api.setAdvanced('ps1.fs', 3)).rejects.toMatchObject({
      text: '3 kPa is not valid for "Maximum pressure on the left tube": it must be between 0.1 kPa and 2 kPa',
    })
    await expect(api.setAdvanced('az.n', 1.5)).rejects.toMatchObject({ text: '"Startup samples" must be a whole number' })
    await expect(api.setAdvanced('joy.invx', 2)).rejects.toMatchObject({ text: expect.stringContaining('it must be between') })
    await expect(api.setAdvanced('does.not.exist', 1)).rejects.toMatchObject({ kind: 'profile' })
    // Nothing changed.
    expect((await api.advanced()).has_own_values).toBe(false)
  })

  it('the order release < soft < hard < maximum, with the message of the core and without changing anything', async () => {
    const { api } = await withProfile()
    await expect(api.setAdvanced('ps1.puff.soft', 40)).rejects.toMatchObject({
      kind: 'profile',
      text: 'The soft threshold for puff on the left tube (40 %) must be at least 1 point below the hard threshold (40 %)',
    })
    await expect(api.setAdvanced('ps1.sip.hard', 5)).rejects.toMatchObject({
      text: 'The soft threshold for sip on the left tube (8 %) must be at least 1 point below the hard threshold (5 %)',
    })
    expect(param(await api.advanced(), 'ps1.puff.soft').own).toBeNull()
  })

  it('the effective soft does not go below 2 (R44)', async () => {
    const { api } = await withProfile()
    await api.setAdvanced('ps1.puff.release', 0)
    await expect(api.setAdvanced('ps1.puff.soft', 1)).rejects.toMatchObject({
      text: expect.stringContaining('must be 2 % or more'),
    })
    await expect(api.setAdvanced('ps1.puff.soft', 2)).resolves.toBeDefined()
  })

})

describe('reset and the preset', () => {
  it('the PS1 preset sets 3/6/12/60 on puff and sip, and only on PS1', async () => {
    const { api } = await withProfile()
    const v = await api.ps1TriggerPreset()
    for (const direction of ['puff', 'sip']) {
      expect([`release`, `soft`, `hard`, `max`].map((k) => param(v, `ps1.${direction}.${k}`).own)).toEqual([3, 6, 12, 60])
    }
    expect(param(v, 'ps2.puff.soft').own).toBeNull()
    expect(v.saved).toBe(false)
  })

  it('the view says whether the PS1 preset would change an own threshold already set, like the core', async () => {
    const { api } = await withProfile()
    expect((await api.advanced())!.trigger_preset_overwrites_values).toBe(false)
    // Each of the four thresholds, in puff and in sip, with a different value than the preset's: it would overwrite.
    for (const [key, value] of [
      ['ps1.puff.release', 4],
      ['ps1.puff.soft', 10],
      ['ps1.puff.hard', 30],
      ['ps1.puff.max', 80],
      ['ps1.sip.release', 4],
      ['ps1.sip.soft', 10],
      ['ps1.sip.hard', 30],
      ['ps1.sip.max', 80],
    ] as const) {
      await api.resetAdvanced({ all: true })
      expect((await api.advanced())!.trigger_preset_overwrites_values).toBe(false)
      const v = await api.setAdvanced(key, value)
      expect(v.trigger_preset_overwrites_values, key).toBe(true)
    }
    // With the preset applied, it no longer overwrites anything.
    expect((await api.ps1TriggerPreset()).trigger_preset_overwrites_values).toBe(false)
  })

  it('it does not overwrite if the own value is already the one of the preset, if it belongs to another sensor or another parameter, or if it has not been set', async () => {
    const { api } = await withProfile()
    await api.setAdvanced('ps1.puff.soft', 6)
    await api.setAdvanced('ps1.sip.release', 3)
    await api.setAdvanced('ps1.sip.hard', 12)
    await api.setAdvanced('ps2.puff.soft', 10)
    await api.setAdvanced('ps2.puff.hard', 30)
    await api.setAdvanced('joy.dz', 0.4)
    expect((await api.advanced())!.trigger_preset_overwrites_values).toBe(false)
  })

  it('with no open profile it overwrites nothing', async () => {
    const { api } = newDemo()
    expect((await api.advanced())!.trigger_preset_overwrites_values).toBe(false)
  })

  it('reset a value, a group and everything', async () => {
    const { api } = await withProfileNoController()
    await api.setAdvanced('joy.dz', 0.4)
    await api.setAdvanced('joy.expo', 1.5)
    await api.setAdvanced('az.n', 100)
    let v = await api.resetAdvanced({ key: 'joy.dz' })
    // With no controller there is no prefs.csv to speak of (even if the profile is edited): the usual 0.32, the factory one.
    expect(param(v, 'joy.dz')).toMatchObject({ own: null, effective: 0.32, origin: 'factory' })
    expect(param(v, 'joy.expo').own).toBe(1.5)
    v = await api.resetAdvanced({ group: { kind: 'joystick' } })
    expect(param(v, 'joy.expo').own).toBeNull()
    expect(param(v, 'az.n').own).toBe(100)
    v = await api.resetAdvanced({ all: true })
    expect(v.has_own_values).toBe(false)
    await expect(api.resetAdvanced({ all: false })).rejects.toMatchObject({ kind: 'profile' })
    await expect(api.resetAdvanced({ group: { kind: 'sensor', n: 7 } })).rejects.toMatchObject({ kind: 'profile' })
  })
})

describe('save and discard: the advanced settings go with the profile', () => {
  it('saving carries the profile with its settings: it marks what is saved and removes what is unsaved', async () => {
    const { api } = await withProfile()
    await api.setAdvanced('joy.dz', 0.4)
    expect(await api.hasChanges()).toBe(true)
    // The controller stores another game's profile: saving asks to confirm, as with any profile.
    expect(await api.save(false)).toMatchObject({ kind: 'needs_confirmation', replaces: 'El_Faro_del_Norte.csv' })
    expect(await api.save(true)).toEqual({ kind: 'done' })
    const v = await api.advanced()
    expect(v.saved).toBe(true)
    expect(v.has_own_values).toBe(true)
    expect(param(v, 'joy.dz')).toMatchObject({ own: 0.4, saved: 0.4 })
    expect(await api.hasChanges()).toBe(false)
    expect((await api.view())!.on_controller).toEqual({ kind: 'saved' })
    // A new change is marked as different from what is stored.
    const v2 = await api.setAdvanced('joy.dz', 0.5)
    expect(param(v2, 'joy.dz')).toMatchObject({ own: 0.5, saved: 0.4 })
  })

  it('with no controller nothing is saved', async () => {
    const { api, demo } = await withProfile()
    await api.setAdvanced('joy.dz', 0.4)
    demo.setState('searching')
    expect(await api.save(false)).toEqual({ kind: 'no_controller' })
    expect((await api.advanced()).saved).toBe(false)
  })

  it('discard throws away the advanced settings with the profile, and with no open profile gives null', async () => {
    const { api } = await withProfile()
    await api.setAdvanced('joy.dz', 0.4)
    const view = await api.discard()
    expect(view).not.toBeNull()
    const v = await api.advanced()
    expect(v.has_own_values).toBe(false)
    expect(v.saved).toBe(true)
    expect(await api.hasChanges()).toBe(false)
    await expect(newDemo().api.discard()).resolves.toBeNull()
  })

  it('with unsaved advanced changes another profile cannot be opened; once saved, each profile has its own', async () => {
    const { api } = await withProfile()
    await api.setAdvanced('joy.dz', 0.4)
    await expect(api.newStandaloneProfile({ name: 'Other', platform: 'pc', cover: null })).rejects.toMatchObject({ kind: 'pending_changes' })
    await api.save(true)
    await api.newStandaloneProfile({ name: 'Other', platform: 'pc', cover: null })
    expect(param(await api.advanced(), 'joy.dz').own).toBeNull()
    await api.openStandaloneProfile('Perfil_1.csv')
    expect(param(await api.advanced(), 'joy.dz').own).toBe(0.4)
  })
})

describe('importing a profile with advanced settings', () => {
  it('the rows come in as own values and the report tells row by row what was not valid', async () => {
    const { api } = await withProfile()
    const report = await api.importProfile('C:\\Users\\demo\\settings.csv', null)
    // The mock-up sends codes, like the core (phase 5 R2); the catalog writes the sentence: with `es`, the same as before.
    const texts = report.problems.map((p) => ({ text: problemText(catalog(), p), is_error: p.is_error }))
    // A value out of range and an ambiguous integer are errors of their row; the repeated one, the fraction and the key of another
    // version, warnings.
    expect(texts).toContainEqual({ text: expect.stringContaining('ps2.puff.hard: 120 %'), is_error: true })
    expect(texts).toContainEqual({ text: expect.stringContaining('ps2.puff.delay: «1,000» es ambiguo'), is_error: true })
    // The repeated key is collapsed into the last row (which is also normalised: the decimal comma becomes a point).
    expect(texts).toContainEqual({
      text: 'joy.dz: la clave aparecía 2 veces: se queda solo la última fila; el valor «0,35» se guarda como 0.35',
      is_error: false,
    })
    expect(texts).toContainEqual({ text: expect.stringContaining('ps2.puff.release: parece una fracción (0,12)'), is_error: false })
    expect(texts).toContainEqual({ text: expect.stringContaining('ps5.puff.soft: esta versión de la app no conoce este ajuste'), is_error: false })
    const v = await api.advanced()
    expect(param(v, 'ps1.puff.soft').own).toBe(12)
    expect(param(v, 'joy.dz').own).toBe(0.35)
    expect(param(v, 'ps2.puff.hard').own).toBeNull()
    expect(param(v, 'ps2.puff.delay').own).toBeNull()
    // The bad rows stay in the profile and go to the controller: the view lists them until that setting is reset.
    expect(v.problems).toHaveLength(2)
    expect(v.problems[0].key).toBe('ps2.puff.hard')
    expect(reason(v.problems[0])).toMatch(/^120 %/)
    expect(v.problems[1]).toMatchObject({ key: 'ps2.puff.delay' })
    expect(reason(v.problems[1])).toMatch(/^«1,000» es ambiguo/)
    // What was imported is not stored: neither in the profile nor in its advanced settings.
    expect(v.saved).toBe(false)
    expect(param(v, 'ps1.puff.soft').saved).toBeNull()
    expect(await api.hasChanges()).toBe(true)
    // And it is stored with the profile.
    await api.save(true)
    expect(param(await api.advanced(), 'ps1.puff.soft')).toMatchObject({ own: 12, saved: 12 })
  })
})

describe('the editing', () => {
  it('dirty, clear and discard', () => {
    const e = new DemoAdvancedEditing()
    expect(e.isDirty()).toBe(false)
    e.set('joy.dz', 0.4, NO_GENERAL_PREFS)
    expect(e.isDirty()).toBe(true)
    e.discard()
    expect(e.isDirty()).toBe(false)
    e.set('joy.dz', 0.4, NO_GENERAL_PREFS)
    e.clear()
    expect(e.isDirty()).toBe(false)
    expect(e.toRecord()).toEqual({ 'joy.dz': 0.4 })
    expect(DemoAdvancedEditing.fromOwn(e.toRecord()).isDirty()).toBe(false)
    expect(DemoAdvancedEditing.fromOwn(e.toRecord()).ownValue('joy.dz')).toBe(0.4)
    expect(DemoAdvancedEditing.fromOwn(undefined).own.size).toBe(0)
  })

  it('reading rows warns about a fraction and does not warn about a decimal shaped like thousands; in the ADC counts and in any whole number it is an error', () => {
    const { report, editing } = DemoAdvancedEditing.fromRows(
      [
        ['az.maxdev', '1,200'],
        ['az.band', '1.200'],
        ['az.step', '2.500'],
        ['joy.dz', '0.250'],
        ['ps1.hyst', '1.5'],
        ['az.n', '1.200'],
        ['joy.expo', '1.125'],
        ['ps1.fs', '1.200'],
        ['ps2.puff.hard', '12.500'],
        ['ps2.puff.soft', '0.12'],
        ['led0.on', '1'],
        ['ps5.puff.soft', '3'],
      ],
      10,
    )
    // The three ADC counts are integers, like `az.n`: «1.200» is ambiguous and is not read as 1.2.
    for (const k of ['az.maxdev', 'az.band', 'az.step', 'az.n']) expect(editing.ownValue(k)).toBeUndefined()
    expect(report.errors.map((f) => [f.row, f.key])).toEqual([
      [10, 'az.maxdev'],
      [11, 'az.band'],
      [12, 'az.step'],
      [15, 'az.n'],
    ])
    expect(reason(report.errors[0])).toBe(
      '«1,200» es ambiguo en «Distancia máxima al cero guardado»: no se sabe si son mil o uno con tres decimales; escríbelo sin separadores (1200)',
    )
    // Decimals that a thousand does not fit are read as they are and do not warn (`ps2.puff.hard` is only normalised).
    expect(editing.ownValue('joy.expo')).toBe(1.125)
    expect(editing.ownValue('ps1.fs')).toBe(1.2)
    expect(report.warnings.map((f) => [f.key, reason(f)])).toEqual([
      ['ps2.puff.soft', 'parece una fracción (0,12) y no un porcentaje (12)'],
      ['ps5.puff.soft', 'esta versión de la app no conoce este ajuste: se deja como está'],
    ])
  })

  it('the ADC counts have to be whole numbers also when reading the sheet', () => {
    const { report, editing } = DemoAdvancedEditing.fromRows(
      [
        ['az.maxdev', '120.5'],
        ['az.band', '6,5'],
        ['az.step', '0.5'],
      ],
      1,
    )
    for (const k of ['az.maxdev', 'az.band', 'az.step']) expect(editing.ownValue(k)).toBeUndefined()
    expect(report.errors.map((f) => [f.key, reason(f)])).toEqual([
      ['az.maxdev', '«Distancia máxima al cero guardado» tiene que ser un número entero'],
      ['az.band', '«Banda de lectura plana» tiene que ser un número entero'],
      ['az.step', '«Salto máximo de re-cero» tiene que ser un número entero'],
    ])
    const ok = DemoAdvancedEditing.fromRows(
      [
        ['az.maxdev', '120.0'],
        ['az.band', '6'],
        ['az.step', '0'],
      ],
      1,
    )
    expect([ok.editing.ownValue('az.maxdev'), ok.editing.ownValue('az.band'), ok.editing.ownValue('az.step')]).toEqual([120, 6, 0])
    expect(ok.report.errors).toEqual([])
    // «120.0» is not the canonical form of an integer: it is stored as 120.
    expect(ok.report.warnings.map((f) => [f.key, reason(f)])).toEqual([['az.maxdev', 'el valor «120.0» se guarda como 120']])
  })

  it('R48: the decimal comma, the %, the «sí» and the name in upper case are read the same, and it says how they are stored', () => {
    const { report, editing } = DemoAdvancedEditing.fromRows(
      [
        ['joy.dz', '0,4'],
        ['ps1.puff.soft', '12 %'],
        ['joy.invx', 'sí'],
        ['PS2.PUFF.SOFT ', ' 9 '],
        ['joy.half', '0.250'],
        ['ps1.hyst', '1e-1'],
      ],
      10,
    )
    expect(editing.ownValue('joy.dz')).toBe(0.4)
    expect(editing.ownValue('ps1.puff.soft')).toBe(12)
    expect(editing.ownValue('joy.invx')).toBe(1)
    expect(editing.ownValue('ps2.puff.soft')).toBe(9)
    expect(report.errors).toEqual([])
    // One note per row that changes; `0.250` is already a decimal with a point and is not touched.
    expect(report.warnings.map((f) => [f.row, f.key, reason(f)])).toEqual([
      [10, 'joy.dz', 'el valor «0,4» se guarda como 0.4'],
      [11, 'ps1.puff.soft', 'el valor «12 %» se guarda como 12'],
      [12, 'joy.invx', 'el valor «sí» se guarda como 1'],
      [13, 'ps2.puff.soft', 'el nombre «PS2.PUFF.SOFT» se guarda como ps2.puff.soft; el valor llevaba espacios de más'],
      // The engine reads a strict grammar (no exponent): `1e-1` is stored as `0.1`.
      [15, 'ps1.hyst', 'el valor «1e-1» se guarda como 0.1'],
    ])
  })

  it('R48: with a repeated key the last row wins; if it is bad, it goes back to its default with its error', () => {
    const good = DemoAdvancedEditing.fromRows(
      [
        ['ps1.puff.soft', 'abc'],
        ['ps1.puff.soft', '15'],
      ],
      10,
    )
    expect(good.editing.ownValue('ps1.puff.soft')).toBe(15)
    expect(good.report.errors).toEqual([])
    expect(good.editing.problems()).toEqual([])
    const bad = DemoAdvancedEditing.fromRows(
      [
        ['ps1.puff.soft', '12'],
        ['ps1.puff.soft', 'abc'],
      ],
      10,
    )
    expect(bad.editing.ownValue('ps1.puff.soft')).toBeUndefined()
    expect(bad.report.errors.map((f) => [f.row, f.key])).toEqual([[11, 'ps1.puff.soft']])
    expect(bad.editing.problems()).toEqual([
      { key: 'ps1.puff.soft', reasons: [{ code: 'not_a_number', text: 'abc' }] },
    ])
    // Setting a value, or resetting that setting, removes the bad row; resetting another does not.
    const other = bad.editing.clone()
    other.reset({ key: 'ps2.puff.soft' }, NO_GENERAL_PREFS)
    expect(other.problems()).toHaveLength(1)
    other.reset({ key: 'ps1.puff.soft' }, NO_GENERAL_PREFS)
    expect(other.problems()).toEqual([])
    const fixed = bad.editing.clone()
    fixed.set('ps1.puff.soft', 20, NO_GENERAL_PREFS)
    expect(fixed.problems()).toEqual([])
    const group = bad.editing.clone()
    group.reset({ group: { kind: 'sensor', n: 1 } }, NO_GENERAL_PREFS)
    expect(group.problems()).toEqual([])
    const all = bad.editing.clone()
    all.reset({ all: true }, NO_GENERAL_PREFS)
    expect(all.problems()).toEqual([])
  })

  it('a change of the general ones that leaves the own thresholds wrong gives an error', () => {
    const e = new DemoAdvancedEditing()
    e.set('ps2.puff.hard', 30, NO_GENERAL_PREFS)
    expect(() => e.checkGeneralChange(NO_GENERAL_PREFS, generalPrefsOf({ sip_puff_threshold_soft: 31 }))).toThrow()
    expect(() => e.checkGeneralChange(NO_GENERAL_PREFS, generalPrefsOf({ sip_puff_threshold_soft: 20 }))).not.toThrow()
  })
})
