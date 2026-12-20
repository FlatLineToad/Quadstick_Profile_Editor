// The screen and component tests, over the demo.
//
// The editor is a single page. A gesture's editor is a line of its part's panel in the mouthpiece view, with the plain
// name of the gesture in `data-input-name` (`gesture()` opens it); the Xbox drawing is the other view (`xboxDrawing()`).
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import axe from 'axe-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import type { ImportReport } from '@/api/generated/ImportReport'
import type { ReportRow } from '@/api/generated/ReportRow'
import type { Telemetry } from '@/api/generated/Telemetry'
import { rowsOf } from '@/logic/gesture-rows'
import { padFromOutputs } from '@/logic/controller'
import type { RowReason } from '@/api/generated/RowReason'
import { openTree, openAdvanced, openAdvancedGroup, discardConfirming, row, gesture, goTo, mountApp, xboxDrawing, clickStandalone, clickImport } from './helpers'

afterEach(() => cleanup())

/** «Modo 2 · Menus»: how a mode is named on screen (the number, and the name if it has one). */
const modeName = (n: number, name: string | null) => (name === null ? es.editor.mode(n) : `${es.editor.mode(n)} · ${name}`)

/** Chooses an output for a gesture with the selector's two clicks (category and output). */
async function chooseOutput(user: Awaited<ReturnType<typeof mountApp>>['user'], name: string, output: RegExp) {
  await user.click(within(await gesture(user, name)).getByRole('button', { name: /Cambiar/ }))
  const selector = await screen.findByRole('dialog')
  await user.click(within(selector).getByRole('button', { name: es.outputSelector.categories.buttons }))
  await user.click(within(selector).getByRole('button', { name: output }))
}

/** The Xbox drawing (shown first if the mouthpiece one is on screen). */
const drawing = xboxDrawing
const drawingButton = (output: string) => drawing().querySelector<SVGGElement>(`[data-output="${output}"]`)!

describe('editor', () => {
  it('the editor shows the action: the row of the center tube says «A (jump)»', async () => {
    const { user } = await mountApp()
    await openTree(user)
    expect(await gesture(user, 'Soplo fuerte · tubo central')).toHaveTextContent('A (jump)')
  })

  it('not available with a visible reason: the sip of the right tube says «sensor 3 not mounted»', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const reason = within(await gesture(user, 'Sorbo fuerte · tubo derecho')).getByText(/sensor 3 no montado/)
    expect(reason).toBeVisible()
    expect(reason.closest('[title]')).toBeNull()
  })

  it('changes bar: «Save» disabled on opening; after choosing an output with two clicks it is enabled', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const bar = screen.getByRole('region', { name: es.changesBar.region })
    const save = within(bar).getByRole('button', { name: es.changesBar.save })
    const discard = within(bar).getByRole('button', { name: es.changesBar.discard })
    expect(save).toBeDisabled()
    expect(discard).toBeDisabled()
    await chooseOutput(user, 'Sorbo fuerte · tubo central', /^Y(\s|$)/)
    await waitFor(() => expect(save).toBeEnabled())
    expect(discard).toBeEnabled()
    expect(within(bar).getByText(es.changesBar.pending)).toBeInTheDocument()
  })

  it('changes bar: with no open profile it is not shown in Games nor in Controller; with an open profile it is shown in all', async () => {
    const { user } = await mountApp()
    const region = () => screen.queryByRole('region', { name: es.changesBar.region })
    expect(region()).toBeNull() // starts in Games, with no profile
    await goTo(user, es.nav.controller)
    expect(region()).toBeNull()
    await goTo(user, es.nav.games)
    await openTree(user)
    expect(region()).not.toBeNull()
    await goTo(user, es.nav.controller)
    expect(region()).not.toBeNull() // with an open profile, the unsaved changes stay in view
  })

  it('marks the cells changed since what was saved, and stops marking them on discarding', async () => {
    const { user } = await mountApp()
    await openTree(user)
    expect(screen.queryByText(es.editor.changed)).toBeNull()
    await chooseOutput(user, 'Sorbo fuerte · tubo central', /^Y(\s|$)/)
    await waitFor(() => expect(within(row('Sorbo fuerte · tubo central')).getByText(es.editor.changed)).toBeVisible())
    expect(screen.getAllByText(es.editor.changed)).toHaveLength(1)
    await discardConfirming(user)
    await waitFor(() => expect(screen.queryByText(es.editor.changed)).toBeNull())
  })

  it('selector without keyboard: B is chosen with clicks only', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await chooseOutput(user, 'Soplo fuerte · tubo central', /^Pulsar stick derecho/)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(row('Soplo fuerte · tubo central')).toHaveTextContent('Pulsar stick derecho'))
  })

  it('the import converts the PlayStation names; a profile that arrives with them otherwise offers «Convert to Xbox names»', async () => {
    const { user, demo, store } = await mountApp()
    await goTo(user, es.nav.games)
    await clickImport({ user, store })
    await screen.findByRole('heading', { name: es.importExport.reportTitle })
    expect(screen.getByText(es.importExport.convertedOnImport(9))).toBeVisible()
    expect(screen.queryByText(/salida de PlayStation/)).toBeNull()
    await goTo(user, es.nav.editor)
    expect(screen.queryByText(/salida de PlayStation/)).toBeNull()
    act(() => demo.setPlayStationNames())
    expect(await screen.findByText(es.editor.playstationTitle)).toBeVisible()
    // Each row says it in its part's panel: the central puff (A) arrives as the cross.
    expect(within(await gesture(user, 'Soplo fuerte · tubo central')).getByText(/salida de PlayStation; en este mando equivale a/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: es.editor.convert }))
    await waitFor(() => expect(screen.queryByText(/salida de PlayStation/)).toBeNull())
  })
})

describe('the import report, mode by mode', () => {
  const r = (row: number, inputs: string[], output: string, reason: RowReason | null = null): ReportRow => ({ row, inputs, output, reason })
  /** Mode 1 runs 2 of 3 rows, mode 2 is a Bluetooth one with 2 rows, mode 3 runs its row and mode 4 the controller misreads. */
  const report = (usesFactory: boolean): ImportReport => ({
    modes: [
      {
        n: 1,
        name: 'Normal',
        state: { code: 'runs' },
        supported: [r(4, ['mp_center_puff'], 'A'), r(5, ['mp_center_sip'], 'B')],
        unsupported: [r(6, ['mp_left_sip', 'mp_left_puff'], 'Y', { code: 'unsupported_sequence' })],
      },
      {
        n: 2,
        name: 'Menus',
        state: { code: 'not_usb', channel: 'bluetooth' },
        supported: [],
        unsupported: [r(11, ['mp_center_puff'], 'A', { code: 'mode_not_usb' }), r(12, ['right_sip'], 'increment_mode', { code: 'mode_not_usb' })],
      },
      { n: 3, name: null, state: { code: 'runs' }, supported: [r(17, ['mp_center_sip'], 'X')], unsupported: [] },
      { n: 4, name: 'Extra', state: { code: 'misread' }, supported: [], unsupported: [r(22, ['mp_center_puff'], 'Y', { code: 'mode_misread' })] },
    ],
    uses_factory_profile: usesFactory,
    problems: [],
    converted_to_xbox: 0,
  })

  async function showReport(rep: ImportReport) {
    const app = await mountApp({}, (p) => {
      vi.spyOn(p.api, 'importProfile').mockResolvedValue(rep)
    })
    await goTo(app.user, es.nav.games)
    await clickImport(app)
    await screen.findByRole('heading', { name: es.importExport.reportTitle })
    return app
  }

  it('mode 1 is open with its two lists, the other modes fold, and the Bluetooth warning shows without unfolding', async () => {
    const { user } = await showReport(report(false))
    // The summary counts the modes the controller loads (1, 2 and 3), not the one it misreads.
    expect(screen.getByText(es.importExport.summary(3, 6, 3))).toBeVisible()

    const mode1 = screen.getByRole('heading', { level: 3, name: `${modeName(1, 'Normal')} — ${es.importExport.modeCount(2, 3)}` })
    expect(mode1).toBeVisible()
    const lists = within(mode1.closest('section')!)
    expect(lists.getByRole('heading', { level: 4, name: `${es.importExport.supportedTitle} (2)` })).toBeVisible()
    expect(lists.getByRole('heading', { level: 4, name: `${es.importExport.unsupportedTitle} (1)` })).toBeVisible()
    expect(lists.getByText(es.rowReasons.unsupported_sequence)).toBeVisible()

    // Mode 2 is folded, with its count and its warning in the line that shows.
    expect(screen.getByText(es.importExport.modeCount(0, 2), { exact: false })).toBeVisible()
    const warning = screen.getByText(es.modeStates.not_usb('bluetooth'))
    expect(warning).toBeVisible()
    const mode2 = warning.closest('details')!
    expect(mode2).not.toHaveAttribute('open')
    const reasons = within(mode2).getAllByText(es.rowReasons.mode_not_usb)
    expect(reasons).toHaveLength(2)
    for (const reason of reasons) expect(reason).not.toBeVisible()
    await user.click(within(mode2).getByText(modeName(2, 'Menus')))
    for (const reason of reasons) expect(reason).toBeVisible()

    // A mode with no name is called by its number; the misread one shows its warning instead of the count.
    expect(screen.getByText(modeName(3, null))).toBeVisible()
    const misread = screen.getByText(es.modeStates.misread)
    expect(misread).toBeVisible()
    expect(misread.closest('details')).toHaveTextContent(modeName(4, 'Extra'))
    expect(misread.closest('summary')).not.toHaveTextContent(es.importExport.modeCount(0, 1))
  })

  it('each mode has its heading and its region, with names that do not repeat, also with two folded modes open (axe)', async () => {
    const { user } = await showReport(report(false))
    for (const name of [modeName(2, 'Menus'), modeName(4, 'Extra')]) await user.click(screen.getByText(name))
    const report_ = screen.getByRole('region', { name: es.importExport.reportTitle })
    // One h3 per mode, and each list heading under the heading of its own mode.
    const h3 = within(report_).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
    for (const [n, name] of [[1, 'Normal'], [2, 'Menus'], [3, null], [4, 'Extra']] as const) {
      expect(h3.filter((text) => text?.startsWith(modeName(n, name))), `mode ${n}`).toHaveLength(1)
    }
    const outline = [...report_.querySelectorAll('h3, h4')].map((h) => `${h.tagName} ${h.textContent}`)
    const underMode4 = outline.slice(outline.findIndex((l) => l.startsWith(`H3 ${modeName(4, 'Extra')}`)) + 1)
    expect(underMode4.slice(0, 2)).toEqual([`H4 ${es.importExport.supportedTitle} (0)`, `H4 ${es.importExport.unsupportedTitle} (1)`])
    // The regions inside the report are the modes, each named by its heading: no two with the same name.
    const nameOf = (r: HTMLElement) =>
      (r.getAttribute('aria-labelledby') ?? '')
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent?.trim())
        .join(' ')
    const regions = within(report_).getAllByRole('region').map(nameOf)
    expect(regions).toHaveLength(4)
    expect(new Set(regions).size).toBe(regions.length)
    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ')).join(' | ')}`)).toEqual([])
  })

  it('a mode 1 that is not for USB shows no mode warning: the factory sentence and the channel error say it', async () => {
    const rep = report(true)
    rep.modes[0] = {
      ...rep.modes[0],
      state: { code: 'not_usb', channel: 'none' },
      supported: [],
      unsupported: [...rep.modes[0].supported, ...rep.modes[0].unsupported].map((f) => ({ ...f, reason: { code: 'mode_not_usb' } })),
    }
    rep.problems = [{ cell_row: 3, cell: 'C3', is_error: true, code: 'mode1_channel', row: 3, channel: 'none' }]
    await showReport(rep)
    expect(screen.getByText(es.importExport.factorySummary)).toBeVisible()
    expect(screen.getByText(es.problems.mode1_channel(3, 'none'), { exact: false })).toBeVisible()
    expect(screen.queryByText(es.modeStates.not_usb('none'))).toBeNull()
    // The Bluetooth mode 2 still carries its own warning.
    expect(screen.getByText(es.modeStates.not_usb('bluetooth'))).toBeVisible()
  })

  it('when the controller misreads mode 1 and loads no mode, the summary points at the errors instead of «0 of 0»', async () => {
    const rep = report(false)
    rep.modes = rep.modes.map((m) => ({
      ...m,
      state: { code: 'misread' },
      supported: [],
      unsupported: [...m.supported, ...m.unsupported].map((f) => ({ ...f, reason: { code: 'mode_misread' } })),
    }))
    rep.problems = [{ cell_row: 2, cell: 'A2', is_error: true, code: 'mode1_unrecognized', row: 2, cell_text: 'profile name', other_row: 9 }]
    await showReport(rep)
    expect(screen.getByText(es.importExport.misreadSummary)).toBeVisible()
    expect(screen.queryByText(es.importExport.summary(0, 0, 0))).toBeNull()
    expect(screen.queryByText(es.importExport.factorySummary)).toBeNull()
    expect(screen.getByText(es.problems.mode1_unrecognized(2, 'profile name', 9), { exact: false })).toBeVisible()
  })

  it('keys, the mouse and the settings of a mode have their names: never «output this controller does not have» for a row it runs', async () => {
    // As in the Baldur's Gate 3 profile of the factory library (2026-12-04).
    await showReport({
      modes: [
        {
          n: 1,
          name: 'Mouse Mode',
          state: { code: 'runs' },
          supported: [
            r(4, ['right_puff'], 'kb_l'),
            r(5, ['right_puff'], 'kb_left_gui'),
            r(6, ['lip'], 'mouse_left_button'),
            r(7, ['left'], 'mouse_left'),
            r(8, ['50'], 'joystick_deflection_maximum'),
            r(9, ['550'], 'mouse_speed'),
          ],
          unsupported: [r(10, ['circle'], 'kb_tab', { code: 'unsupported_input' })],
        },
      ],
      uses_factory_profile: false,
      problems: [],
      converted_to_xbox: 0,
    })
    const mode1 = within(screen.getByRole('heading', { level: 3, name: new RegExp(modeName(1, 'Mouse Mode')) }).closest('section')!)
    for (const name of ['Tecla L', 'Tecla Windows izquierda', 'Clic izquierdo', 'Ratón a la izquierda']) {
      expect(mode1.getByText(name)).toBeVisible()
    }
    expect(mode1.getByText(es.modeSettingRow('Recorrido del joystick', '50'))).toBeVisible()
    expect(mode1.getByText(es.modeSettingRow('Velocidad del ratón', '550'))).toBeVisible()
    // The rows it runs never say the controller lacks their input or their output.
    const supported = mode1.getByRole('heading', { level: 4, name: `${es.importExport.supportedTitle} (6)` }).parentElement!
    expect(supported).not.toHaveTextContent(es.unknownOutput)
    expect(supported).not.toHaveTextContent(es.unknownInput)
    // The row it does not run keeps saying why: its input is a PlayStation button.
    expect(mode1.getByText(es.rowReasons.unsupported_input)).toBeVisible()
  })

  it('when the controller would run the factory profile, the summary says so instead of the count', async () => {
    await showReport(report(true))
    expect(screen.getByText(es.importExport.factorySummary)).toBeVisible()
    expect(screen.queryByText(es.importExport.summary(3, 6, 3))).toBeNull()
    // The lists by mode are still shown.
    expect(screen.getByRole('heading', { level: 3, name: `${modeName(1, 'Normal')} — ${es.importExport.modeCount(2, 3)}` })).toBeVisible()
  })
})

describe('modes in the editor', () => {
  async function importedInEditor() {
    const app = await mountApp()
    await goTo(app.user, es.nav.games)
    await clickImport(app)
    await screen.findByRole('heading', { name: es.importExport.reportTitle })
    await goTo(app.user, es.nav.editor)
    return app
  }
  type User = Awaited<ReturnType<typeof mountApp>>['user']
  const tabs = () => within(screen.getByRole('tablist', { name: es.editor.modes.tabsLabel })).getAllByRole('tab')
  const tab = (n: number, name: string | null = null) => screen.getByRole('tab', { name: new RegExp(`^${modeName(n, name)}`) })
  // What the tab of a mode just added says too: nothing leads to it yet.
  const notReached = es.editor.modes.flaws.mode_unreachable
  const selectedTab = () => tabs().find((x) => x.getAttribute('aria-selected') === 'true')!
  const press = (user: User, name: string) => user.click(screen.getByRole('button', { name }))
  const nameField = () => screen.getByRole('textbox', { name: es.editor.modes.nameLabel })

  it('the_tabs_switch_map_table_and_fixed_rows', async () => {
    const { user } = await importedInEditor()
    expect(selectedTab()).toHaveTextContent(modeName(1, null))
    const sensitivity = screen.getByRole('heading', { level: 2, name: es.sensitivity.block.title }).closest('section')!
    const before = sensitivity.textContent
    await user.click(tab(2, 'Drive with joystick'))
    expect(selectedTab()).toHaveTextContent(modeName(2, 'Drive with joystick'))
    expect(await gesture(user, 'Soplo fuerte · tubo central')).toHaveTextContent('RT (accelerate)')
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName(new RegExp(modeName(2, 'Drive with joystick')))
    expect(within(screen.getByRole('tabpanel')).getByText(es.rowReasons.unsupported_sequence)).toBeVisible()
    expect(screen.getByRole('heading', { level: 2, name: es.sensitivity.block.title }).closest('section')!.textContent).toBe(before)
    // The sensitivity is the profile's, outside the mode's panel.
    expect(screen.getByRole('tabpanel')).not.toContainElement(sensitivity)
    expect(within(sensitivity).getByText(es.sensitivity.sameInAllModes)).toBeVisible()
  })

  it('editing_mode_2_leaves_mode_1_alone', async () => {
    const { user, store } = await importedInEditor()
    // An import has nothing saved to compare with: take the imported profile as what is saved.
    act(() => store.setState({ base: store.getState().view }))
    const one = (await gesture(user, 'Sorbo fuerte · tubo central')).textContent
    await user.click(tab(2, 'Drive with joystick'))
    await chooseOutput(user, 'Sorbo fuerte · tubo central', /^Y(\s|$)/)
    await waitFor(() => expect(within(row('Sorbo fuerte · tubo central')).getByText(es.editor.changed)).toBeVisible())
    await user.click(tab(1))
    expect((await gesture(user, 'Sorbo fuerte · tubo central')).textContent).toBe(one)
    expect(screen.queryByText(es.editor.changed)).toBeNull()
  })

  it('an_edit_from_the_button_panel_goes_to_the_mode_on_screen', async () => {
    const { user, api } = await importedInEditor()
    const remove = vi.spyOn(api, 'removeRow')
    const setFunction = vi.spyOn(api, 'setFunctionAt')
    await user.click(tab(2, 'Drive with joystick'))
    // The gesture's row in mode 2: the edits name it by its number.
    const at = rowsOf((await api.view())!.modes[1].rows, 'mp_center_puff')[0].row
    await user.click(within(drawing()).getByRole('button', { name: /^RT/ }))
    const detail = screen.getByRole('region', { name: /RT/ })
    await user.selectOptions(within(detail).getByRole('combobox', { name: /^Comportamiento/ }), 'toggle')
    expect(setFunction).toHaveBeenCalledWith(expect.any(Number), 2, at, 'mp_center_puff', 'toggle')
    await user.click(within(detail).getByRole('button', { name: /^Quitar/ }))
    expect(remove).toHaveBeenCalledWith(expect.any(Number), 2, at, 'mp_center_puff')
  })

  it('the_mode_change_outputs_are_offered', async () => {
    const { user } = await importedInEditor()
    await user.click(within(await gesture(user, 'Sorbo fuerte · tubo central')).getByRole('button', { name: /Cambiar/ }))
    const selector = await screen.findByRole('dialog')
    await user.click(within(selector).getByRole('button', { name: es.outputSelector.categories.mode }))
    expect(within(selector).getByRole('button', { name: new RegExp(es.outputs.decrement_mode!) })).toBeVisible()
    await user.click(within(selector).getByRole('button', { name: new RegExp(es.outputs.increment_mode!) }))
    await waitFor(() => expect(row('Sorbo fuerte · tubo central')).toHaveTextContent(es.briefOutputs.increment_mode!))
  })

  it('adding_renaming_duplicating_and_removing_a_mode', async () => {
    const { user } = await importedInEditor()
    await press(user, es.editor.modes.add)
    const dialog = await screen.findByRole('dialog', { name: es.editor.modes.nameTitleAdd })
    await user.type(within(dialog).getByRole('textbox'), 'Menus 2{Enter}')
    await waitFor(() => expect(tabs()).toHaveLength(4))
    expect(selectedTab()).toHaveTextContent(modeName(4, 'Menus 2'))

    await press(user, es.editor.modes.rename)
    expect(nameField()).toHaveValue('Menus 2')
    await user.clear(nameField())
    await user.keyboard('{Enter}')
    await waitFor(() => expect(selectedTab()).toHaveTextContent(`Modo 4 ${notReached}`))

    // The mode with no name proposes nothing; one with a name proposes «name (copy)».
    await press(user, es.editor.modes.duplicate)
    expect(nameField()).toHaveValue('')
    await user.click(screen.getByRole('button', { name: es.editor.modes.accept }))
    await waitFor(() => expect(tabs()).toHaveLength(5))
    expect(selectedTab()).toHaveTextContent(`Modo 5 ${notReached}`)

    // A mode with no rows is removed without asking, and the one before is shown.
    await press(user, es.editor.modes.remove)
    await waitFor(() => expect(tabs()).toHaveLength(4))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(selectedTab()).toHaveTextContent(`Modo 4 ${notReached}`)
    expect(selectedTab()).toHaveFocus()

    await user.click(tab(2, 'Drive with joystick'))
    await press(user, es.editor.modes.duplicate)
    expect(nameField()).toHaveValue(es.editor.modes.copyOf('Drive with joystick'))
    await user.click(screen.getByRole('button', { name: es.editor.modes.cancel }))
    expect(screen.getByRole('button', { name: es.editor.modes.duplicate })).toHaveFocus()

    await press(user, es.editor.modes.remove)
    const ask = await screen.findByRole('alertdialog', { name: es.editor.modes.removeTitle(modeName(2, 'Drive with joystick')) })
    expect(ask).toHaveTextContent(es.editor.modes.removeText(7))
    await user.click(within(ask).getByRole('button', { name: es.editor.modes.remove }))
    await waitFor(() => expect(tabs()).toHaveLength(3))
    expect(selectedTab()).toHaveTextContent(/^Modo 1$/)
  })

  it('the_name_dialog_refuses_a_long_name_next_to_the_field', async () => {
    const { user, api } = await importedInEditor()
    const add = vi.spyOn(api, 'addMode')
    await press(user, es.editor.modes.add)
    const dialog = await screen.findByRole('dialog', { name: es.editor.modes.nameTitleAdd })
    await user.type(within(dialog).getByRole('textbox'), 'x'.repeat(41))
    await user.keyboard('{Enter}')
    const field = within(dialog).getByRole('textbox')
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(within(dialog).getByText(es.errors.cause.mode.invalid_name)).toBeVisible()
    expect(field).toHaveAccessibleDescription(`${es.editor.modes.nameHelp} ${es.errors.cause.mode.invalid_name}`)
    // The error is announced on its own, and the help is said once.
    expect(within(dialog).getByRole('alert')).toHaveTextContent(es.errors.cause.mode.invalid_name)
    expect(within(dialog).getAllByText(es.editor.modes.nameHelp)).toHaveLength(1)
    expect(screen.getByRole('dialog')).toBeVisible()
    expect(add).not.toHaveBeenCalled()
  })

  it('add_is_disabled_with_16_modes_and_says_why', async () => {
    const { user, store } = await importedInEditor()
    const view = store.getState().view!
    const modes = Array.from({ length: 16 }, (_, i) => ({ ...view.modes[0], n: i + 1, name: null }))
    act(() => store.setState({ view: { ...view, modes } }))
    expect(screen.getByRole('button', { name: es.editor.modes.add })).toBeDisabled()
    expect(screen.getByText(es.editor.modes.addLimit(16))).toBeVisible()
    act(() => store.setState({ view: { ...view, modes: modes.slice(0, 1) } }))
    expect(screen.getByRole('button', { name: es.editor.modes.remove })).toBeDisabled()
    expect(screen.queryByText(es.editor.modes.addLimit(16))).toBeNull()
    expect(screen.queryByText(es.sensitivity.sameInAllModes)).toBeNull()
    void user
  })

  it('the_map_is_off_on_a_tab_that_is_not_the_controllers', async () => {
    const { user, store, telemetry } = await importedInEditor()
    const view = store.getState().view!
    act(() => store.setState({ view: { ...view, on_controller: { kind: 'trying' } } }))
    const sample = (mode: number): Telemetry => ({
      t: 1,
      raw: [],
      kpa: [0, 0, 0, 0],
      pct: [0, 0, 0, 0],
      lvl: [0, 0, 0, 0],
      joy: [0, 0],
      lip: 0,
      pad: padFromOutputs(['A']),
      mode,
    })
    act(() => telemetry.publish(sample(1)))
    await waitFor(() => expect(drawingButton('A')).toHaveAttribute('data-level', '1.00'))
    expect(screen.queryByText(es.editor.modes.lightsElsewhere(1))).toBeNull()
    expect(tab(1)).toHaveTextContent(es.editor.modes.onController)

    await user.click(tab(2, 'Drive with joystick'))
    await waitFor(() => expect(drawingButton('A')).toHaveAttribute('data-level', '0.00'))
    expect(screen.getByText(es.editor.modes.lightsElsewhere(1))).toBeVisible()
    expect(tab(2, 'Drive with joystick')).not.toHaveTextContent(es.editor.modes.onController)

    act(() => telemetry.publish(sample(2)))
    await waitFor(() => expect(tab(2, 'Drive with joystick')).toHaveTextContent(es.editor.modes.onController))
    expect(drawingButton('A')).toHaveAttribute('data-level', '1.00')
    expect(screen.queryByText(es.editor.modes.lightsElsewhere(2))).toBeNull()

    // With the controller running another profile, no tab is its.
    act(() => store.setState({ view: { ...store.getState().view!, on_controller: { kind: 'no_profile' } } }))
    expect(screen.queryByText(es.editor.modes.onController)).toBeNull()
    expect(drawingButton('A')).toHaveAttribute('data-level', '1.00')
  })

  it('a_name_the_core_refuses_shows_its_error_next_to_the_field', async () => {
    const { user, api } = await importedInEditor()
    const refuse = { kind: 'profile', text: 'refused', cause: { kind: 'mode', reason: { code: 'too_many', max: 16 } } }
    vi.spyOn(api, 'addMode').mockRejectedValue(refuse)
    await press(user, es.editor.modes.add)
    const dialog = await screen.findByRole('dialog', { name: es.editor.modes.nameTitleAdd })
    await user.type(within(dialog).getByRole('textbox'), 'Otro{Enter}')
    const field = within(dialog).getByRole('textbox')
    await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'))
    expect(within(dialog).getByText(new RegExp(es.errors.cause.mode.too_many(16)))).toBeVisible()
    expect(field).toHaveAccessibleDescription(new RegExp(es.errors.cause.mode.too_many(16)))
    expect(within(dialog).getByRole('alert')).toHaveTextContent(new RegExp(es.errors.cause.mode.too_many(16)))
    expect(within(dialog).getAllByText(es.editor.modes.nameHelp)).toHaveLength(1)
    expect(screen.getByRole('dialog')).toBeVisible()
    // Typing again clears it.
    await user.type(field, 'x')
    expect(field).toHaveAttribute('aria-invalid', 'false')
  })

  it('a_duplicated_mode_marks_its_rows_as_changed', async () => {
    const { user, store } = await importedInEditor()
    act(() => store.setState({ base: store.getState().view }))
    await user.click(tab(2, 'Drive with joystick'))
    expect(screen.queryByText(es.editor.changed)).toBeNull()
    await press(user, es.editor.modes.duplicate)
    await user.click(screen.getByRole('button', { name: es.editor.modes.accept }))
    await waitFor(() => expect(tabs()).toHaveLength(4))
    expect(within(await gesture(user, 'Soplo fuerte · tubo central')).getByText(es.editor.changed)).toBeVisible()
  })

  it('the_copy_name_is_cut_to_fit_40_characters', async () => {
    const { user } = await importedInEditor()
    const long = 'abcdefghij'.repeat(3) + 'ABCDEFGH'
    expect([...long]).toHaveLength(38)
    await user.click(tab(2, 'Drive with joystick'))
    await press(user, es.editor.modes.rename)
    await user.clear(nameField())
    await user.type(nameField(), `${long}{Enter}`)
    await waitFor(() => expect(selectedTab()).toHaveTextContent(long))
    await press(user, es.editor.modes.duplicate)
    const proposed = (nameField() as HTMLInputElement).value
    expect([...proposed].length).toBeLessThanOrEqual(40)
    expect(proposed).not.toBe(long)
    expect(proposed.startsWith(long.slice(0, 20))).toBe(true)
    expect(proposed.endsWith(es.editor.modes.copyOf(''))).toBe(true)
    await user.keyboard('{Enter}')
    await waitFor(() => expect(tabs()).toHaveLength(4))
  })

  it('a_removal_the_core_refuses_after_the_confirmation_leaves_the_focus_on_the_tab', async () => {
    const { user, api } = await importedInEditor()
    vi.spyOn(api, 'removeMode').mockRejectedValue({
      kind: 'profile',
      text: 'refused',
      cause: { kind: 'mode', reason: { code: 'not_found', mode: 2 } },
    })
    await user.click(tab(2, 'Drive with joystick'))
    await press(user, es.editor.modes.remove)
    const ask = await screen.findByRole('alertdialog')
    await user.click(within(ask).getByRole('button', { name: es.editor.modes.remove }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(tabs()).toHaveLength(3)
    await waitFor(() => expect(selectedTab()).toHaveFocus())
    expect(selectedTab()).toHaveTextContent(modeName(2, 'Drive with joystick'))
  })

  it('discarding_a_new_mode_leaves_the_last_existing_one_selected', async () => {
    const { user } = await importedInEditor()
    const addOne = async () => {
      await press(user, es.editor.modes.add)
      await screen.findByRole('dialog', { name: es.editor.modes.nameTitleAdd })
      await user.keyboard('{Enter}')
    }
    // A saved profile with 4 modes, then a 5th that is thrown away.
    await addOne()
    await waitFor(() => expect(tabs()).toHaveLength(4))
    await user.click(screen.getByRole('button', { name: es.changesBar.save }))
    // The demo controller stores another game's profile: replacing it is confirmed.
    const replace = await screen.findByRole('alertdialog')
    await user.click(within(replace).getByRole('button', { name: es.dialogs.replace.replace }))
    await screen.findByText(es.changesBar.saved)
    await addOne()
    await waitFor(() => expect(tabs()).toHaveLength(5))
    expect(selectedTab()).toHaveTextContent(`Modo 5 ${notReached}`)
    await discardConfirming(user)
    await waitFor(() => expect(tabs()).toHaveLength(4))
    expect(selectedTab()).toBe(tabs()[3])
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName(/^Modo 4/)
    expect(await gesture(user, 'Soplo fuerte · tubo central')).toBeVisible()
    expect(screen.queryAllByRole('alert').filter((a) => a.textContent)).toEqual([])
  })

  it.each([5, 0])('a controller mode with no tab (%i) is no datum: the map stays lit and no tab is marked', async (mode) => {
    const { user, store, telemetry } = await importedInEditor()
    const view = store.getState().view!
    act(() => store.setState({ view: { ...view, on_controller: { kind: 'trying' } } }))
    act(() =>
      telemetry.publish({ t: 1, raw: [], kpa: [0, 0, 0, 0], pct: [0, 0, 0, 0], lvl: [0, 0, 0, 0], joy: [0, 0], lip: 0, pad: padFromOutputs(['A']), mode }),
    )
    for (const n of [1, 2, 3]) {
      await user.click(tabs()[n - 1])
      await waitFor(() => expect(drawingButton('A')).toHaveAttribute('data-level', '1.00'))
      expect(screen.queryByText(new RegExp(es.editor.modes.lightsElsewhere(mode).slice(0, 20)))).toBeNull()
    }
    expect(screen.queryByText(es.editor.modes.onController)).toBeNull()
  })

  it('after_adding_the_16th_mode_the_focus_is_on_its_tab', async () => {
    const { user, api, store } = await importedInEditor()
    const view = store.getState().view!
    const sixteen = { ...view, modes: Array.from({ length: 16 }, (_, i) => ({ ...view.modes[0], n: i + 1, name: null })) }
    vi.spyOn(api, 'addMode').mockResolvedValue(sixteen)
    act(() => store.setState({ view: { ...view, modes: sixteen.modes.slice(0, 15) } }))
    await press(user, es.editor.modes.add)
    await screen.findByRole('dialog', { name: es.editor.modes.nameTitleAdd })
    await user.keyboard('{Enter}')
    await waitFor(() => expect(tabs()).toHaveLength(16))
    expect(screen.getByRole('button', { name: es.editor.modes.add })).toBeDisabled()
    await waitFor(() => expect(tabs()[15]).toHaveFocus())
  })

  it('opening_another_profile_goes_back_to_mode_1', async () => {
    const { user, store } = await importedInEditor()
    await user.click(tab(3, 'Menus'))
    expect(selectedTab()).toHaveTextContent(modeName(3, 'Menus'))
    // Another profile opened while the Editor stays on screen.
    act(() => store.setState({ openProfile: 'Other.csv', profileName: 'Other' }))
    expect(selectedTab()).toHaveTextContent(modeName(1, null))
    await user.click(tab(3, 'Menus'))
    await goTo(user, es.nav.games)
    await user.click(await screen.findByRole('button', { name: /^Árbol de Cristal/ }))
    const change = await screen.findByRole('alertdialog', { name: es.dialogs.switchProfile.title })
    await user.click(within(change).getByRole('button', { name: es.dialogs.switchProfile.discardAndContinue }))
    await screen.findByRole('heading', { level: 1, name: 'Árbol de Cristal' })
    expect(selectedTab()).toHaveTextContent(modeName(1, null))
  })

  it('a_mode_that_is_not_for_usb_shows_its_warning_with_its_tab', async () => {
    const { user } = await importedInEditor()
    expect(tab(3, 'Menus')).toHaveTextContent(es.editor.modes.warning)
    await user.click(tab(3, 'Menus'))
    expect(within(screen.getByRole('main')).getByText(es.modeStates.not_usb('bluetooth'))).toBeVisible()
  })

  it('has_no_axe_violations_in_the_editor_with_the_tabs', async () => {
    const { user } = await importedInEditor()
    for (const n of [1, 2, 3]) {
      await user.click(tabs()[n - 1])
      const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })
      expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(' ')).join(' | ')}`), `mode ${n}`).toEqual([])
    }
  }, 20_000)

  it('a profile with a single mode that the controller would replace with the factory one says so once, at the top', async () => {
    const { store } = await importedInEditor()
    const view = store.getState().view!
    act(() => store.setState({ view: { ...view, uses_factory_profile: true, modes: view.modes.slice(0, 1) } }))
    expect(screen.getAllByText(es.editor.factoryProfile)).toHaveLength(1)
    expect(screen.getByText(es.editor.factoryProfile)).toBeVisible()
    // And it goes away once the profile is fixed.
    act(() => store.setState({ view: { ...view, uses_factory_profile: false, modes: view.modes.slice(0, 1) } }))
    expect(screen.queryByText(es.editor.factoryProfile)).toBeNull()
  })
})

describe('the controller drawing', () => {
  it('next to each button it says, in writing, which gesture triggers it', async () => {
    const { user } = await mountApp()
    await openTree(user)
    expect(within(drawing()).getByText('Central ▲ Soplo fuerte')).toBeInTheDocument()
    // A's gesture carries «jump» as what it does in the game: the drawing says it with the name.
    expect(drawingButton('A')).toHaveAttribute('aria-label', es.xboxController.buttonAria(es.xboxController.nameWithAction('A', 'jump'), 'Soplo fuerte · central'))
    expect(drawingButton('A')).toHaveAttribute('data-status', 'assigned')
    expect(drawingButton('guide')).toHaveAttribute('data-status', 'free')
  })

  it('if several gestures trigger it, it shows the first (in the order of the tubes) and «+N»', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await chooseOutput(user, 'Sorbo suave · tubo central', /^A(\s|$)/)
    // The pill may wrap onto two lines (one `<text>` each) at the default drawing width: its lines are read together.
    const pill = () => [...drawing().querySelectorAll('[data-chip="A"] .map-pill-text')].map((l) => l.textContent).join(' ')
    await waitFor(() => expect(pill()).toBe('Central ▼ Sorbo suave +1'))
  })

  it('a click on a button opens its panel: what triggers it and «Remove»', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await user.click(drawingButton('A'))
    const panel = screen.getByRole('region', { name: 'A' })
    expect(within(panel).getByText(es.outputDetail.triggeredBy)).toBeVisible()
    expect(within(panel).getByRole('group', { name: es.outputDetail.gestureAria('Soplo fuerte · tubo central') })).toBeVisible()
    expect(within(panel).getByRole('textbox', { name: es.outputDetail.action })).toHaveValue('jump')
    await user.click(within(panel).getByRole('button', { name: es.outputDetail.removeAria('Soplo fuerte · tubo central', 'A') }))
    await waitFor(() => expect(within(panel).getByText(es.outputDetail.noGesture)).toBeVisible())
    expect(drawingButton('A')).toHaveAttribute('data-status', 'free')
  })

  it('what a button does in the game: written in its panel, the drawing shows «B - Attack»; emptied, it goes away', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await user.click(drawingButton('B'))
    const panel = screen.getByRole('region', { name: 'B' })
    const field = within(panel).getByRole('textbox', { name: es.outputDetail.action })
    // In the mock-up, B dodges.
    expect(field).toHaveValue('dodge')
    expect(field).toHaveAccessibleDescription(es.outputDetail.actionHelp)
    const name = () => [...drawing().querySelectorAll('[data-control="B"] .map-name')].map((l) => l.textContent).join(' ')
    expect(name()).toBe(es.xboxController.nameWithAction('B', 'dodge'))

    await user.clear(field)
    await user.type(field, 'Attack{Enter}')
    await waitFor(() => expect(name()).toBe(es.xboxController.nameWithAction('B', 'Attack')))
    expect(drawingButton('B').getAttribute('aria-label')).toContain(es.xboxController.nameWithAction('B', 'Attack'))
    expect(field).toHaveValue('Attack')

    // Optional: emptied and left, the name goes away.
    await user.clear(field)
    await user.tab()
    await waitFor(() => expect(name()).toBe('B'))
  })

  it('what a button does in the game: Escape goes back to what is saved, and a name of another button says why', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await user.click(drawingButton('B'))
    const panel = screen.getByRole('region', { name: 'B' })
    const field = within(panel).getByRole('textbox', { name: es.outputDetail.action })
    await user.type(field, ' fast{Escape}')
    expect(field).toHaveValue('dodge')

    // «jump» is what A does: B cannot have it.
    await user.clear(field)
    await user.type(field, 'jump{Enter}')
    expect(await within(panel).findByRole('alert')).toHaveTextContent(es.errors.cause.action.name_taken('jump'))
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveValue('jump')
    expect(drawing().querySelector('[data-control="B"] .map-name')).toHaveTextContent(es.xboxController.nameWithAction('B', 'dodge'))
  })

  it('what a button does in the game: without a gesture there is nowhere to keep it, and the field says so', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await user.click(drawingButton('guide'))
    const field = within(screen.getByRole('region', { name: 'Botón Xbox' })).getByRole('textbox', { name: es.outputDetail.action })
    expect(field).toBeDisabled()
    expect(field).toHaveAccessibleDescription(es.outputDetail.actionNoGesture)
  })

  it('on the sticks and the d-pad, what a direction does in the game goes below its pill', async () => {
    const { user } = await mountApp()
    await openTree(user)
    // The left stick's press carries «curarse» in the mock-up.
    const below = [...drawing().querySelectorAll('[data-chip="left_stick"] .map-extra')].map((l) => l.textContent).join(' ')
    expect(below).toBe('curarse')
    expect(drawing().querySelector('[data-control="LS"] .map-name')).toHaveTextContent(es.xboxController.leftStick)
  })

  it('the gesture selector: if the whole list does not fit in the window, first the tube and then the gesture, without a scroll bar', async () => {
    // Jsdom lays nothing out: the dialog is made taller than it may be, as in a small window or with large text.
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.dataset.slot === 'dialog-content' ? 900 : 0
    })
    const client = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.dataset.slot === 'dialog-content' ? 600 : 0
    })
    try {
      const { user } = await mountApp()
      await openTree(user)
      await user.click(drawingButton('guide'))
      await user.click(within(screen.getByRole('region', { name: 'Botón Xbox' })).getByRole('button', { name: es.outputDetail.chooseGesture }))
      const selector = await screen.findByRole('dialog', { name: es.gestureSelector.title('Botón Xbox') })
      const tubes = within(selector).getByRole('group', { name: es.gestureSelector.groupsAria })
      // The first tube is shown: its gestures, and not those of the others.
      expect(within(tubes).getByRole('button', { name: es.editor.groups.left })).toHaveAttribute('aria-pressed', 'true')
      expect(within(selector).queryByRole('button', { name: /^Sorbo suave · tubo central/ })).toBeNull()
      await user.click(within(tubes).getByRole('button', { name: es.editor.groups.center }))
      // On screen, only the gesture (the tube is the category); its name still says it all.
      const option = within(selector).getByRole('button', { name: 'Sorbo suave Ahora: Inicio (pause) · tubo central' })
      expect(option.querySelector('.sr-only')).toHaveTextContent('· tubo central')
      await user.click(option)
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await waitFor(() => expect(drawingButton('guide')).toHaveAttribute('data-status', 'assigned'))
    } finally {
      height.mockRestore()
      client.mockRestore()
    }
  })

  it('no dialog scrolls sideways: what does not fit reflows instead', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await user.click(drawingButton('guide'))
    await user.click(within(screen.getByRole('region', { name: 'Botón Xbox' })).getByRole('button', { name: es.outputDetail.chooseGesture }))
    const selector = await screen.findByRole('dialog')
    expect(selector).toHaveClass('overflow-x-hidden')
    // With room for the whole list (jsdom lays nothing out, so it always "fits"), every tube is seen at once.
    expect(within(selector).queryByRole('group', { name: es.gestureSelector.groupsAria })).toBeNull()
    expect(within(selector).getByRole('heading', { name: es.editor.groups.joystick })).toBeInTheDocument()
  })

  it('an unassigned button: «Choose a gesture» lists the gestures, says which ones are in use, and adds the button to one with one click', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await user.click(drawingButton('guide'))
    const panel = screen.getByRole('region', { name: 'Botón Xbox' })
    expect(within(panel).getByText(es.outputDetail.noGesture)).toBeVisible()
    await user.click(within(panel).getByRole('button', { name: es.outputDetail.chooseGesture }))
    const selector = await screen.findByRole('dialog', { name: es.gestureSelector.title('Botón Xbox') })
    // The name carries what is seen in full, the state included (WCAG 2.5.3): before it went as a description.
    const option = within(selector).getByRole('button', { name: 'Sorbo suave Ahora: Inicio (pause) · tubo central' })
    expect(option).not.toHaveAttribute('aria-describedby')
    await user.click(option)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(drawingButton('guide')).toHaveAttribute('data-status', 'assigned'))
    // The gesture keeps what it did: it now does both.
    expect(drawingButton('start')).toHaveAttribute('data-status', 'assigned')
    const both = await gesture(user, 'Sorbo suave · tubo central')
    expect(both).toHaveTextContent('Inicio')
    expect(both).toHaveTextContent('Xbox')
  })
})

describe('thresholds', () => {
  it('«+» raises by one, it is tried on the controller and leaves unsaved changes', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    const set = vi.spyOn(api, 'setPref')
    const name = es.sensitivity.controlAria(es.sensitivity.sip, es.sensitivity.levels.soft)
    await user.click(screen.getByRole('button', { name: es.sensitivity.raise(name) }))
    expect(screen.getByRole('slider', { name: /^Umbral del sorbo suave$/ })).toHaveValue('9')
    await waitFor(() => expect(set).toHaveBeenCalledWith('sip_threshold_soft', 9, 'game'))
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).toBeEnabled())
  })

  it('if the core does not accept it, it shows its explanation and returns to the value of the controller', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const soft = screen.getByRole('slider', { name: /^Umbral del sorbo suave$/ })
    // A click on the slider track, almost at the hard one (40): the two points are not left.
    fireEvent.change(soft, { target: { value: '39' } })
    // The same words also go to the log, which is on screen (D-10: every error is noted): the alert is the one with the role.
    const alert = await screen.findByText(/El umbral suave del sorbo \(39\) tiene que quedar/, { selector: '[role="alert"]' })
    expect(alert).toHaveAttribute('role', 'alert')
    expect(soft).toHaveValue('8')
  })

  it('on leaving the editor with a change waiting, it is sent at once', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    const set = vi.spyOn(api, 'setPref')
    fireEvent.change(screen.getByRole('slider', { name: /^Umbral del soplo fuerte$/ }), { target: { value: '50' } })
    expect(set).not.toHaveBeenCalled()
    await goTo(user, es.nav.controller)
    expect(set).toHaveBeenCalledWith('puff_threshold', 50, 'game')
  })
})

describe('closing the window', () => {
  it('closing with changes asks: «Discard and close» and «Go back»', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    await chooseOutput(user, 'Sorbo fuerte · tubo central', /^Y(\s|$)/)
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).toBeEnabled())
    await act(async () => demo.simulateClose())
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(es.dialogs.close.title)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: es.dialogs.close.discardAndClose })).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: es.dialogs.close.goBack }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  })
})

describe('saving', () => {
  it('the first time it names the profile of the controller that is replaced', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await chooseOutput(user, 'Sorbo fuerte · tubo central', /^Y(\s|$)/)
    const save = screen.getByRole('button', { name: es.changesBar.save })
    await waitFor(() => expect(save).toBeEnabled())
    await user.click(save)
    const dialog = await screen.findByRole('alertdialog')
    // The controller's profile is named as it is shown (El_Faro_del_Norte.csv → «El Faro del Norte»).
    expect(dialog).toHaveTextContent(es.dialogs.replace.text('El Faro del Norte', 'Árbol de Cristal'))
    await user.click(within(dialog).getByRole('button', { name: es.dialogs.replace.replace }))
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).toBeDisabled())
  })
})

describe('accessibility (axe; contrast is measured by tests/contrast.test.tsx, jsdom does not compute colors)', () => {
  async function noViolations(where: string) {
    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })
    const summary = r.violations.map((v) => `${where} · ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
    expect(summary).toEqual([])
  }
  async function closeDialog(user: Awaited<ReturnType<typeof mountApp>>['user'], button: string) {
    const d = screen.getByRole(screen.queryByRole('alertdialog') ? 'alertdialog' : 'dialog')
    await user.click(within(d).getByRole('button', { name: button }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  }

  it('the four screens, the panels and the dialogs', async () => {
    const { user, demo, store } = await mountApp()
    await screen.findByRole('heading', { level: 1, name: es.games.title })
    await noViolations('Games')

    await openTree(user)
    await noViolations('Editor')
    await user.click(drawingButton('guide'))
    await noViolations('Editor with a button chosen')
    await user.click(within(screen.getByRole('region', { name: 'Botón Xbox' })).getByRole('button', { name: es.outputDetail.chooseGesture }))
    await screen.findByRole('dialog')
    await noViolations('Gesture selector')
    await closeDialog(user, es.gestureSelector.cancel)
    await user.click(within(await gesture(user, 'Sorbo fuerte · tubo central')).getByRole('button', { name: /Cambiar/ }))
    await screen.findByRole('dialog')
    await noViolations('Output selector')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: es.outputSelector.categories.buttons }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Y(\s|$)/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).toBeEnabled())
    await noViolations('Editor with changes')

    await user.click(screen.getByRole('button', { name: es.changesBar.save }))
    await screen.findByRole('alertdialog')
    await noViolations('Replace dialog')
    await closeDialog(user, es.dialogs.replace.cancel)

    await act(async () => demo.simulateClose())
    await screen.findByRole('alertdialog')
    await noViolations('Close dialog')
    await closeDialog(user, es.dialogs.close.goBack)

    await clickStandalone(user, 'Puff tests')
    await screen.findByRole('alertdialog')
    await noViolations('Switch profile dialog')
    await closeDialog(user, es.dialogs.switchProfile.goBack)

    await act(async () => demo.setState('searching'))
    await user.click(screen.getByRole('button', { name: es.changesBar.save }))
    await screen.findByRole('alertdialog')
    await noViolations('No controller dialog')
    await closeDialog(user, es.dialogs.noController.goBack)

    await goTo(user, es.nav.controller)
    for (const state of ['searching', 'bench_firmware', 'incompatible', 'error'] as const) {
      await act(async () => demo.setState(state))
      await screen.findByText(es.controllerNotice[state].title)
      await noViolations(`Controller: ${state}`)
    }
    await act(async () => demo.setState('connected'))
    await waitFor(() => expect(screen.queryByText(es.controllerNotice.error.title)).toBeNull())
    await noViolations('Controller connected')

    await discardConfirming(user)
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).toBeDisabled())
    await goTo(user, es.nav.games)
    await noViolations('Import and export, without report')
    await clickImport({ user, store })
    await screen.findByRole('heading', { name: es.importExport.reportTitle })
    await noViolations('Import report')

    await goTo(user, es.nav.editor)
    // The imported profile has a Bluetooth mode: its tab carries the warning.
    for (const n of [2, 3]) {
      await user.click(within(screen.getByRole('tablist', { name: es.editor.modes.tabsLabel })).getAllByRole('tab')[n - 1])
      await noViolations(`Editor of an imported profile, mode ${n}`)
    }
  }) // no explicit timeout, so it gets the global 60 s: axe over four screens takes about 13 s alone and more in a parallel run (an explicit 20 s failed there)
})

describe('accessibility of what is new in task 14b (axe)', () => {
  async function noViolations(where: string) {
    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })
    const summary = r.violations.map((v) => `${where} · ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
    expect(summary).toEqual([])
  }

  it('Advanced (collapsed, with open groups, with an error and with the dialog), the notices and the import report', async () => {
    const { user, demo, store } = await mountApp()
    await openAdvanced(user)
    await noViolations('Advanced, groups collapsed')

    await openAdvancedGroup(user, 'Tubo izquierdo')
    await openAdvancedGroup(user, 'Joystick')
    await openAdvancedGroup(user, 'Autocero')
    await noViolations('Advanced, groups open')

    const soft = screen.getByRole('textbox', { name: 'Umbral suave del soplo del tubo izquierdo: valor' })
    await user.clear(soft)
    await user.type(soft, '40{Enter}')
    await screen.findByText(/tiene que quedar al menos 1 punto por debajo/)
    await noViolations('Advanced, with an order error')
    await user.keyboard('{Escape}')


    // The triggers preset would override the soft threshold that was just set: it asks first.
    const soft10 = () => screen.getByRole('textbox', { name: 'Umbral suave del soplo del tubo izquierdo: valor' })
    await user.clear(soft10())
    await user.type(soft10(), '10{Enter}')
    await waitFor(() => expect(soft10()).toHaveValue('10'))
    await user.click(screen.getByRole('button', { name: es.advanced.preset.button }))
    await screen.findByRole('alertdialog', { name: es.dialogs.triggerPreset.title })
    await noViolations('Advanced, trigger preset dialog')
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: es.dialogs.triggerPreset.cancel }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())

    await user.clear(screen.getByRole('textbox', { name: 'Zona muerta: valor' }))
    await user.type(screen.getByRole('textbox', { name: 'Zona muerta: valor' }), '0,4{Enter}')
    await user.click(screen.getByRole('button', { name: es.advanced.resetAll }))
    await screen.findByRole('alertdialog')
    await noViolations('Advanced, reset dialog')
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: es.dialogs.reset.cancel }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await discardConfirming(user)
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).toBeDisabled())

    // The persistent notices: factory profile and PC copy.
    await act(async () => demo.setControllerAtFactory(true))
    await goTo(user, es.nav.controller)
    await screen.findByText(es.factory.title)
    await noViolations('Controller, with the factory notice')
    await act(async () => demo.setPcCopyStale(true))
    await user.click(screen.getByRole('button', { name: es.nav.advanced }))
    await screen.findByText(es.pcCopy.title)
    await noViolations('Advanced, with the PC copy notice')

    await goTo(user, es.nav.games)
    await clickImport({ user, store })
    await screen.findByRole('heading', { name: es.importExport.reportTitle })
    await noViolations('Import and export, with the import report (which carries the advanced settings)')
  }, 30_000)
})

describe('accessibility of what is new in task 15b (axe)', () => {
  async function noViolations(where: string) {
    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })
    const summary = r.violations.map((v) => `${where} · ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
    expect(summary).toEqual([])
  }

  it('Advanced with no profile, with the load error, and with an imported profile with rows that are not valid', async () => {
    const empty = await mountApp()
    await goTo(empty.user, es.nav.advanced)
    await screen.findByRole('heading', { level: 2, name: es.advanced.noProfileTitle })
    await noViolations('Advanced, with no open profile')
    cleanup()

    const fails = await mountApp({}, (p) => {
      vi.spyOn(p.api, 'advanced').mockRejectedValue({ kind: 'link', text: 'the controller does not reply', cause: { kind: 'link', reason: { code: 'no_reply_in_time' } } })
    })
    await openTree(fails.user)
    await goTo(fails.user, es.nav.advanced)
    await screen.findByText(es.advanced.loadError)
    await noViolations('Advanced, with the load error')
    cleanup()

    const { user, store } = await mountApp()
    await goTo(user, es.nav.games)
    await clickImport({ user, store })
    await screen.findByRole('heading', { level: 2, name: es.importExport.reportTitle })
    await noViolations('Import and export, with the report and its advanced settings')
    await goTo(user, es.nav.advanced)
    await screen.findByRole('region', { name: es.advanced.problemsTitle(2) })
    await openAdvancedGroup(user, 'Tubo izquierdo')
    await openAdvancedGroup(user, 'Tubo central')
    await noViolations('Advanced, with the rows that are not valid flagged and marked')
  }, 30_000)
})
