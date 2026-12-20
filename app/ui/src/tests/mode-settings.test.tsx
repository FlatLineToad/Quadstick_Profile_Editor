// The «Solo en este modo» block of a mode's tab: the settings the mode changes while it is active (rows `name,,value` of
// its sheet), and the note the sensitivity, which is the whole profile's, gives under a preference a mode changes. In the
// demo, «Árbol de Cristal» has one mode; a second one is added for these tests. Its mouse speed is 100, its LED
// brightness 75 % and its mouse curve «Mixta».
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import axe from 'axe-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModeSettingView } from '@/api/generated/ModeSettingView'
import type { ProfileView } from '@/api/generated/ProfileView'
import { es } from '@/i18n/catalogs/es'
import { MODE_SETTINGS } from '@/logic/capabilities'
import { rowReasonText } from '@/logic/labels'
import { capitalize } from '@/logic/text'
import { goTo, mountApp, openAdvancedGroup, openTree } from './helpers'

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
})

const SPEED = es.sensitivity.prefs.mouse_speed.name
const CURVE = es.sensitivity.prefs.mouse_response_curve.name
const BRIGHTNESS = es.sensitivity.prefs.brightness.name
const PERCENT = es.sensitivity.units.percent
/** What the controls of the block are called in mode 2: the setting and its mode (the sensitivity has the same settings on the same screen). */
const inMode2Name = (setting: string) => es.modeSettings.inModeAria(setting, 2)

type App = Awaited<ReturnType<typeof mountApp>>

/** The tree profile open, with a second mode, and that mode's tab on screen. */
async function inMode2(): Promise<App> {
  const app = await mountApp()
  await openTree(app.user)
  await app.store.getState().addMode('')
  await app.user.click(await screen.findByRole('tab', { name: /^Modo 2/ }))
  return app
}

const block = () => screen.queryByRole('region', { name: es.modeSettings.title })
const addButton = () => screen.getByRole('button', { name: es.modeSettings.addAria(2) })
/** The line of a setting in the block, by its preference. */
const entry = (name: string) => document.querySelector<HTMLElement>(`[data-mode-setting="${name}"]`)

/** «Añadir ajuste», the setting chosen by its label, «Añadir». */
async function add(app: App, label: string) {
  await app.user.click(addButton())
  const b = block()!
  await app.user.selectOptions(within(b).getByRole('combobox', { name: es.modeSettings.settingAria(2) }), label)
  await app.user.click(within(b).getByRole('button', { name: es.modeSettings.confirmAddAria(2) }))
}

/** Adds the mouse speed and gives it `value` in its field, with Enter. */
async function speedAt(app: App, value: string) {
  await add(app, SPEED)
  const field = await within(block()!).findByRole('textbox', { name: inMode2Name(SPEED) })
  await app.user.clear(field)
  await app.user.type(field, `${value}{Enter}`)
  return field
}

const settingsOf = async (app: App, mode: number) => (await app.api.view())!.modes[mode - 1].settings

describe('the «Solo en este modo» block', () => {
  it('does not show in a mode with no settings: only «Añadir ajuste», named after its mode', async () => {
    await inMode2()
    expect(block()).toBeNull()
    expect(screen.queryByRole('heading', { name: es.modeSettings.title })).toBeNull()
    expect(addButton()).toHaveTextContent(es.modeSettings.add)
  })

  it('«Velocidad del ratón» = 200 in mode 2 shows in the block with what the rest of the profile runs, and only in mode 2', async () => {
    const app = await inMode2()
    await add(app, SPEED)
    // Its name on the screen is the setting's, and its accessible name says the mode too.
    expect(within(entry('mouse_speed')!).getByText(SPEED)).toBeVisible()
    // It comes with the profile's value, and the focus goes to its field, to change it.
    const field = await within(block()!).findByRole('textbox', { name: inMode2Name(SPEED) })
    expect(field).toHaveValue('100')
    await waitFor(() => expect(field).toHaveFocus())
    await app.user.clear(field)
    await app.user.type(field, '200{Enter}')
    await waitFor(async () => expect(await settingsOf(app, 2)).toEqual([expect.objectContaining({ name: 'mouse_speed', value: '200' })]))
    expect(field).toHaveValue('200')
    expect(within(entry('mouse_speed')!).getByText(es.modeSettings.elsewhere('100'))).toBeVisible()
    expect(await settingsOf(app, 1)).toEqual([])
    // A setting the mode already has is not offered again.
    await app.user.click(addButton())
    const options = within(within(block()!).getByRole('combobox', { name: es.modeSettings.settingAria(2) })).getAllByRole('option')
    expect(options.map((o) => o.textContent)).not.toContain(SPEED)
    expect(options).toHaveLength(25)
    await app.user.click(within(block()!).getByRole('button', { name: es.modeSettings.cancel }))
    expect(addButton()).toHaveFocus()
  })

  it('the sensitivity, which is the whole profile’s, says under the preference what mode 2 gives it', async () => {
    const app = await inMode2()
    await speedAt(app, '200')
    await waitFor(async () => expect(await settingsOf(app, 2)).toHaveLength(1))
    await goTo(app.user, es.nav.advanced)
    await screen.findByRole('heading', { level: 2, name: 'Tubo izquierdo' })
    const group = await openAdvancedGroup(app.user, 'Joystick')
    const row = group.querySelector<HTMLElement>('[data-sensitivity="mouse_speed"]')!
    expect(within(row).getByText(es.sensitivity.block.inMode(2, '200'))).toBeVisible()
    // The field reads it too.
    const note = within(row).getByText(es.sensitivity.block.inMode(2, '200'))
    expect(within(row).getByRole('textbox').getAttribute('aria-describedby')).toContain(note.id)
  })

  it('in the editor’s sensitivity block, a percentage carries its unit and the «same in every mode» line says modes may change it', async () => {
    const app = await inMode2()
    expect(screen.getByText(es.sensitivity.sameInAllModes)).toBeVisible()
    expect(await app.store.getState().setModeSetting(2, 'brightness', 50)).toBe(true)
    const row = await waitFor(() => {
      const r = document.querySelector<HTMLElement>('section [data-sensitivity="brightness"]')
      expect(r).not.toBeNull()
      return r!
    })
    expect(await within(row).findByText(es.sensitivity.block.inMode(2, `50${PERCENT}`))).toBeVisible()
    expect(screen.queryByText(es.sensitivity.sameInAllModes)).toBeNull()
    expect(screen.getByText(es.sensitivity.exceptInModes)).toBeVisible()
    // And the block of mode 2 names the setting as the sensitivity does, with the profile's value and its unit.
    expect(within(entry('brightness')!).getByText(BRIGHTNESS)).toBeVisible()
    expect(within(entry('brightness')!).getByText(es.modeSettings.elsewhere(`75${PERCENT}`))).toBeVisible()
  })

  it('«salvo…» needs a row of the block with its note: a setting that has no row there leaves «the same in every mode»', async () => {
    const app = await inMode2()
    expect(await app.store.getState().setModeSetting(2, 'mouse_speed', 200)).toBe(true)
    await waitFor(() => expect(entry('mouse_speed')).not.toBeNull())
    // The mouse speed is on «Avanzado»: nothing in this block changes with the mode.
    expect(screen.getByText(es.sensitivity.sameInAllModes)).toBeVisible()
    expect(screen.queryByText(es.sensitivity.exceptInModes)).toBeNull()
  })

  it('the picker follows the settings the mode gets while it is open: «Añadir» adds the one it shows, never one the mode has', async () => {
    const app = await inMode2()
    await app.user.click(addButton())
    const combo = () => within(block()!).getByRole<HTMLSelectElement>('combobox', { name: es.modeSettings.settingAria(2) })
    await app.user.selectOptions(combo(), SPEED)
    // Meanwhile the mode gets that setting from somewhere else (the sheet, Ctrl+Y).
    expect(await app.store.getState().setModeSetting(2, 'mouse_speed', 200)).toBe(true)
    await waitFor(() => expect(entry('mouse_speed')).not.toBeNull())
    // The list no longer offers it, and what it shows is what «Añadir» adds: the first one the mode lacks.
    const options = within(combo()).getAllByRole('option')
    expect(options.map((o) => o.textContent)).not.toContain(SPEED)
    expect(combo().value).toBe(Object.keys(MODE_SETTINGS)[0])
    await app.user.click(within(block()!).getByRole('button', { name: es.modeSettings.confirmAddAria(2) }))
    await waitFor(async () => expect((await settingsOf(app, 2)).map((x) => x.name)).toContain(Object.keys(MODE_SETTINGS)[0]))
    // The speed set meanwhile keeps its value.
    expect((await settingsOf(app, 2)).find((x) => x.name === 'mouse_speed')?.value).toBe('200')
  })

  it('1001 shows the range error with the setting’s name and changes nothing', async () => {
    const app = await inMode2()
    await speedAt(app, '200')
    await waitFor(async () => expect(await settingsOf(app, 2)).toEqual([expect.objectContaining({ value: '200' })]))
    const field = within(block()!).getByRole('textbox', { name: inMode2Name(SPEED) })
    await app.user.clear(field)
    await app.user.type(field, '1001{Enter}')
    const message = es.errors.cause.outOfRange(1001, SPEED, 0, 1000, '')
    expect(await within(entry('mouse_speed')!).findByText(message)).toBeVisible()
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveValue('1001')
    expect(await settingsOf(app, 2)).toEqual([expect.objectContaining({ value: '200' })])
  })

  it('a threshold that leaves the mode’s out of order is refused, with the mode and the values that clash, and changes nothing', async () => {
    const app = await inMode2()
    const SOFT = es.sensitivity.prefs.sip_puff_threshold_soft.name
    await add(app, SOFT)
    const field = await within(block()!).findByRole('textbox', { name: inMode2Name(SOFT) })
    const own = (field as HTMLInputElement).value
    await app.user.clear(field)
    await app.user.type(field, '99{Enter}')
    // The profile's hard threshold is below it.
    const alert = await within(entry('sip_puff_threshold_soft')!).findByRole('alert')
    expect(alert).toHaveTextContent(/modo 2/)
    expect(alert).toHaveTextContent(es.sensitivity.problems.value(SOFT, 99, es.sensitivity.problems.origins.game))
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(await settingsOf(app, 2)).toEqual([expect.objectContaining({ name: 'sip_puff_threshold_soft', value: own })])
  })

  it('«Quitar» removes the setting: the block goes, the focus lands on «Añadir ajuste», and the notice can undo it', async () => {
    const app = await inMode2()
    await speedAt(app, '200')
    await waitFor(async () => expect(await settingsOf(app, 2)).toHaveLength(1))
    await app.user.click(within(block()!).getByRole('button', { name: es.modeSettings.removeAria(SPEED, 2) }))
    await waitFor(() => expect(block()).toBeNull())
    expect(await settingsOf(app, 2)).toEqual([])
    await waitFor(() => expect(addButton()).toHaveFocus())
    expect(await screen.findByText(es.notices.removedSetting(SPEED, 2))).toBeInTheDocument()
    await app.user.click(screen.getByRole('button', { name: new RegExp(`^${es.notices.undo}`) }))
    await waitFor(async () => expect(await settingsOf(app, 2)).toEqual([expect.objectContaining({ name: 'mouse_speed', value: '200' })]))
    expect(await screen.findByRole('region', { name: es.modeSettings.title })).toBeVisible()
  })

  it('«Quitar» pressed twice before the view comes back sends one removal', async () => {
    const app = await inMode2()
    await speedAt(app, '200')
    await waitFor(async () => expect(await settingsOf(app, 2)).toHaveLength(1))
    const remove = vi.spyOn(app.api, 'removeModeSetting')
    const button = within(block()!).getByRole('button', { name: es.modeSettings.removeAria(SPEED, 2) })
    fireEvent.click(button)
    fireEvent.click(button)
    await waitFor(() => expect(block()).toBeNull())
    expect(remove).toHaveBeenCalledTimes(1)
  })

  it('a setting with options is chosen from them, like in the sensitivity', async () => {
    const app = await inMode2()
    await add(app, CURVE)
    const select = await within(block()!).findByRole('combobox', { name: inMode2Name(CURVE) })
    expect(select).toHaveDisplayValue('Mixta')
    expect(within(entry('mouse_response_curve')!).getByText(es.modeSettings.elsewhere('Mixta'))).toBeVisible()
    await app.user.selectOptions(select, 'Progresiva')
    await waitFor(async () => expect(await settingsOf(app, 2)).toEqual([expect.objectContaining({ name: 'mouse_response_curve', value: '2' })]))
  })

  it('the option chosen stays on screen while its edit is on its way, and the one before comes back if it is refused', async () => {
    const app = await inMode2()
    await add(app, CURVE)
    const select = await within(block()!).findByRole('combobox', { name: inMode2Name(CURVE) })
    const real = app.api.setModeSetting.bind(app.api)
    let answer!: () => void
    const held = new Promise<void>((r) => (answer = r))
    const set = vi.spyOn(app.api, 'setModeSetting').mockImplementation(async (...args) => {
      await held
      return real(...args)
    })
    await app.user.selectOptions(select, 'Progresiva')
    await waitFor(() => expect(set).toHaveBeenCalledTimes(1))
    // The core has not answered: the list doesn't go back to the value of before meanwhile.
    expect(select).toHaveDisplayValue('Progresiva')
    answer()
    await waitFor(async () => expect(await settingsOf(app, 2)).toEqual([expect.objectContaining({ value: '2' })]))
    expect(select).toHaveDisplayValue('Progresiva')

    set.mockRejectedValue({ kind: 'internal', text: 'no' })
    await app.user.selectOptions(select, 'Mixta')
    expect(await within(entry('mouse_response_curve')!).findByRole('alert')).toBeVisible()
    expect(select).toHaveDisplayValue('Progresiva')
  })

  it('a value the file has that the controller does not apply shows its error, and the field what can be corrected', async () => {
    const app = await inMode2()
    const bad = (name: string, value: string, min: number, max: number, profile: number): ModeSettingView => ({
      row: 9,
      name,
      value,
      min,
      max,
      reason: { code: 'invalid_setting_value', min, max },
      profile_value: profile,
    })
    app.store.setState((s) => ({
      view: {
        ...s.view!,
        modes: s.view!.modes.map((m) =>
          m.n === 2 ? { ...m, settings: [bad('mouse_speed', '1500', 0, 1000, 100), bad('brightness', 'mucho', 0, 100, 75)] } : m,
        ),
      } satisfies ProfileView,
    }))
    const reason = (min: number, max: number) =>
      es.sensitivity.block.problem(capitalize(rowReasonText(es, { code: 'invalid_setting_value', min, max })))
    const speed = await waitFor(() => {
      const e = entry('mouse_speed')
      expect(e).not.toBeNull()
      return e!
    })
    expect(within(speed).getByText(reason(0, 1000))).toBeVisible()
    // An out-of-range number is shown as it is written; a text that is not a number, with the profile's value and what the file says.
    expect(within(speed).getByRole('textbox', { name: inMode2Name(SPEED) })).toHaveValue('1500')
    expect(within(speed).getByRole('textbox', { name: inMode2Name(SPEED) })).toHaveAttribute('aria-invalid', 'true')
    const brightness = entry('brightness')!
    expect(within(brightness).getByText(reason(0, 100))).toBeVisible()
    expect(within(brightness).getByRole('textbox', { name: inMode2Name(BRIGHTNESS) })).toHaveValue('75')
    expect(within(brightness).getByText(es.modeSettings.written('mucho'))).toBeVisible()
  })

  it('axe finds nothing in the block, with a setting and the setting picker open', async () => {
    const app = await inMode2()
    await speedAt(app, '200')
    await waitFor(async () => expect(await settingsOf(app, 2)).toHaveLength(1))
    await app.user.click(addButton())
    const r = await axe.run(block()!, { rules: { 'color-contrast': { enabled: false } } })
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(' | ')}`)).toEqual([])
  })
})
