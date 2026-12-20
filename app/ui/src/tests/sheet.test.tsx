// The «Hoja CSV» view of the Editor: the open profile as a spreadsheet, row by row as its CSV holds it, edited through
// the core's sheet edits and in step with the visual editor. Over a small core that edits like the real one
// (`sheet-core.ts`), and over the demo for what the mock-up allows (looking, not changing).
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '@/App'
import { es } from '@/i18n/catalogs/es'
import type { Finding } from '@/api/generated/Finding'
import type { Telemetry } from '@/api/generated/Telemetry'
import { formatClipboard } from '@/components/sheet/clipboard'
import { composeNotice, createAppContext } from '@/state'
import { padFromOutputs } from '@/logic/controller'
import { findingText } from '@/logic/findings'
import { briefLabel, modeStateText, rowReasonText } from '@/logic/labels'
import { createTelemetrySource } from '@/logic/telemetry'
import { gesture, goTo, mountApp, openTree } from './helpers'
import { SheetCore, SMALL_CSV, sheetPlatform } from './sheet-core'

afterEach(() => cleanup())

type User = ReturnType<typeof userEvent.setup>

/** Mounts the app over the small core and opens its profile (the demo's «Árbol de Cristal», with the core's rows). */
async function mountSheetApp(core = new SheetCore()) {
  const platform = sheetPlatform(core)
  const user = userEvent.setup()
  const source = createTelemetrySource((publish) => {
    publish(0)
    return 1
  })
  const context = createAppContext(platform, source)
  render(<App platform={platform} context={context} />)
  await screen.findAllByText(es.shortStatus.connected)
  await openTree(user)
  return { core, user, platform, store: context.store, source }
}

/** A sample of the controller sending `outputs` in mode `mode`. */
const sample = (outputs: string[], mode: number): Telemetry => ({
  t: 1,
  raw: [2048, 2048, 2048, 2048, 2048],
  kpa: [0, 0, 0, 0],
  pct: [0, 0, 0, 0],
  lvl: [0, 0, 0, 0],
  joy: [0, 0],
  lip: 0,
  pad: padFromOutputs(outputs),
  mode,
})

/** Shows the sheet with the switch next to the profile's name, and gives its grid. */
async function showSheet(user: User): Promise<HTMLElement> {
  await user.click(screen.getByRole('button', { name: es.sheet.surface.sheet }))
  return screen.findByRole('grid')
}

const cell = (grid: HTMLElement, ref: RegExp | string) =>
  within(grid).getByRole('gridcell', { name: typeof ref === 'string' ? new RegExp(`^${ref}\\b`) : ref })
const rowHeader = (grid: HTMLElement, row: number) => within(grid).getByRole('rowheader', { name: es.sheet.grid.rowHeader(row) })
const button = (name: string) => screen.getByRole('button', { name })
const sheetTab = (name: RegExp) => screen.getByRole('tab', { name })

/** The small CSV with mode two for Bluetooth: a mode this controller doesn't run. */
const BLUETOOTH_CSV = SMALL_CSV.replace('XBox Outputs,Function,usb\nY', 'XBox Outputs,Function,bluetooth\nY')

/** A clipboard event as the browser sends it with no text selected: to the page, not to the focused cell. */
function clipboardOnPage(type: 'copy' | 'paste', text = '') {
  const data = new Map<string, string>([['text/plain', text]])
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: { setData: (kind: string, value: string) => data.set(kind, value), getData: (kind: string) => data.get(kind) ?? '' },
  })
  act(() => {
    document.body.dispatchEvent(event)
  })
  return { event, text: () => data.get('text/plain') }
}

/** The notices region (what was done): drawn over the content, at the bottom of the screen. */
const notices = () => document.querySelector<HTMLElement>('[data-region="notices"]')!
/** The errors region: at the top of the content, until it is closed. */
const errors = () => document.querySelector<HTMLElement>('[data-region="errors"]')!

/** What the sheet says of a finding on its row number or its cell. */
const findingNote = (f: Finding) => {
  const { what, why } = findingText(es, f)
  return es.sheet.marks.finding(es.review[f.severity], what, why)
}

describe('the sheet view', () => {
  it('the_switch_remembers_the_sheet', async () => {
    const { user } = await mountSheetApp()
    expect(button(es.sheet.surface.visual)).toHaveAttribute('aria-pressed', 'true')
    await showSheet(user)
    expect(button(es.sheet.surface.sheet)).toHaveAttribute('aria-pressed', 'true')
    // With the sheet, no drawing, no live pressure and no sensitivity.
    expect(screen.queryByRole('group', { name: es.deviceView.drawing })).toBeNull()
    expect(screen.queryByRole('heading', { name: es.sensitivity.live })).toBeNull()
    expect(localStorage.getItem('editor-surface')).toBe('sheet')

    // Another screen and back: still the sheet.
    await goTo(user, es.nav.games)
    await goTo(user, es.nav.editor)
    expect(await screen.findByRole('grid')).toBeInTheDocument()

    // The app again (another session): still the sheet.
    cleanup()
    await mountSheetApp()
    expect(await screen.findByRole('grid')).toBeInTheDocument()
    expect(button(es.sheet.surface.sheet)).toHaveAttribute('aria-pressed', 'true')
  })

  it('columns_have_letters_and_meanings', async () => {
    const { user } = await mountSheetApp()
    const grid = await showSheet(user)
    for (const letter of 'ABCDEFGHIJKL') {
      expect(within(grid).getByRole('columnheader', { name: es.sheet.grid.column(letter) })).toHaveTextContent(letter)
    }
    const meaning = (name: string) => within(grid).getByRole('columnheader', { name })
    expect(meaning(es.sheet.columns.output)).toBeInTheDocument()
    expect(meaning(es.sheet.columns.function)).toBeInTheDocument()
    // «Entradas» goes over C to J.
    expect(meaning(es.sheet.columns.inputs)).toHaveAttribute('colspan', '8')
    expect(meaning(es.sheet.columns.notes)).toBeInTheDocument()
    expect(meaning(es.sheet.columns.action)).toBeInTheDocument()
  })

  it('columns D to J are narrow in a sheet where no row uses them, and normal while one is edited', async () => {
    const { user } = await mountSheetApp()
    let grid = await showSheet(user)
    const narrow = (g: HTMLElement) =>
      'ABCDEFGHIJKL'.split('').filter((l) => within(g).getByRole('columnheader', { name: es.sheet.grid.column(l) }).dataset.narrow === 'true').join('')
    // Mode one has a sequence in D (row 7): normal width.
    expect(narrow(grid)).toBe('')

    await user.click(within(screen.getByRole('tablist', { name: es.sheet.tabsLabel })).getAllByRole('tab')[1])
    grid = screen.getByRole('grid')
    expect(narrow(grid)).toBe('DEFGHIJ')
    // The letters stay.
    expect(within(grid).getByRole('columnheader', { name: es.sheet.grid.column('E') })).toHaveTextContent('E')

    // Editing E12: normal while the field is open, and after, since row 12 now uses E.
    await user.click(cell(grid, 'E12'))
    await user.keyboard('{Enter}')
    expect(narrow(grid)).toBe('')
    await user.keyboard('mp_right_sip{Enter}')
    await waitFor(() => expect(cell(screen.getByRole('grid'), 'E12')).toHaveAccessibleName(es.sheet.grid.cell('E', 12, 'mp_right_sip')))
    expect(narrow(screen.getByRole('grid'))).toBe('')

    // The preferences sheet uses D for its descriptions.
    await user.click(screen.getByRole('tab', { name: es.sheet.preferences }))
    expect(narrow(screen.getByRole('grid'))).toBe('')
  })

  it('every_sheet_has_a_tab_and_rows_keep_their_csv_number', async () => {
    const { user } = await mountSheetApp()
    let grid = await showSheet(user)
    const tabs = within(screen.getByRole('tablist', { name: es.sheet.tabsLabel })).getAllByRole('tab')
    expect(tabs).toHaveLength(3)
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
    expect(tabs[2]).toHaveTextContent(es.sheet.preferences)
    // The first sheet starts at row 1.
    expect(within(grid).getAllByRole('rowheader')[0]).toHaveAccessibleName(es.sheet.grid.rowHeader(1))

    await user.click(tabs[1])
    grid = screen.getByRole('grid')
    expect(within(grid).getAllByRole('rowheader')[0]).toHaveAccessibleName(es.sheet.grid.rowHeader(9))
    expect(cell(grid, 'A12')).toHaveAccessibleName(es.sheet.grid.cell('A', 12, 'Y'))

    await user.click(screen.getByRole('tab', { name: es.sheet.preferences }))
    grid = screen.getByRole('grid')
    expect(within(grid).getAllByRole('rowheader')[0]).toHaveAccessibleName(es.sheet.grid.rowHeader(14))
    expect(cell(grid, 'A17')).toHaveAccessibleName(es.sheet.grid.cell('A', 17, 'mouse_speed'))
  })

  it('the_demo_sheet_is_read_only', async () => {
    const { user, api } = await mountApp()
    const edit = vi.spyOn(api, 'editSheet')
    await openTree(user)
    const grid = await showSheet(user)
    expect(grid).toHaveAttribute('aria-readonly', 'true')
    await user.click(cell(grid, 'A4'))
    await user.keyboard('{Enter}')
    expect(within(grid).queryByRole('combobox')).toBeNull()
    await user.keyboard('x')
    expect(within(grid).queryByRole('combobox')).toBeNull()
    const { editCell, insertRow, deleteRows, moveUp, moveDown } = es.sheet.toolbar
    for (const name of [editCell, insertRow, deleteRows, moveUp, moveDown]) {
      const b = button(name)
      expect(b).toHaveAttribute('aria-disabled', 'true')
      expect(b).toHaveAccessibleDescription(es.sheet.readOnly)
      await user.click(b)
    }
    expect(within(grid).queryByRole('combobox')).toBeNull()
    await user.click(rowHeader(grid, 5))
    await user.keyboard('{Delete}')
    expect(edit).not.toHaveBeenCalled()
  })

  it('«Editar celda» opens the active cell, like F2, and is off on what cannot be edited', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    expect(grid).not.toHaveAttribute('aria-readonly')
    await user.click(cell(grid, 'A4'))
    expect(button(es.sheet.toolbar.editCell)).not.toHaveAttribute('aria-disabled')
    await user.click(button(es.sheet.toolbar.editCell))
    const field = within(grid).getByRole<HTMLInputElement>('combobox', { name: es.sheet.grid.editLabel('A', 4) })
    expect(field).toHaveFocus()
    expect(field).toHaveValue('A')
    // With its text selected, as with F2: what is typed takes its place.
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 1])
    await user.keyboard('Y{Enter}')
    await waitFor(() => expect(core.ops).toEqual([{ type: 'set_cell', row: 4, col: 0, value: 'Y' }]))

    // The file name's cell, and a row number: there is nothing to open.
    for (const el of [cell(screen.getByRole('grid'), 'A2'), rowHeader(screen.getByRole('grid'), 5)]) {
      await user.click(el)
      expect(button(es.sheet.toolbar.editCell)).toHaveAttribute('aria-disabled', 'true')
      await user.click(button(es.sheet.toolbar.editCell))
      expect(within(screen.getByRole('grid')).queryByRole('combobox')).toBeNull()
    }
    expect(core.ops).toHaveLength(1)
  })

  it('a_cell_edit_shows_in_the_visual_editor', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    await user.click(cell(grid, 'A4'))
    await user.keyboard('{Enter}')
    const field = within(grid).getByRole('combobox', { name: es.sheet.grid.editLabel('A', 4) })
    await user.clear(field)
    await user.type(field, 'Y{Enter}')
    expect(core.ops).toEqual([{ type: 'set_cell', row: 4, col: 0, value: 'Y' }])
    await waitFor(() => expect(cell(screen.getByRole('grid'), 'A4')).toHaveAccessibleName(es.sheet.grid.cell('A', 4, 'Y')))
    // Enter confirms and goes down.
    expect(cell(screen.getByRole('grid'), 'A5')).toHaveFocus()

    await user.click(button(es.sheet.surface.visual))
    const card = document.querySelector('[data-input="mp_center_puff"]')
    expect(card).toHaveTextContent(briefLabel('Y'))
  })

  it('ctrl_z_inside_a_cell_does_not_undo_the_profile', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    await user.click(cell(grid, 'B5'))
    await user.keyboard('{Enter}')
    const field = within(grid).getByRole('combobox', { name: es.sheet.grid.editLabel('B', 5) })
    await user.type(field, 'x')
    await user.keyboard('{Control>}z{/Control}{Control>}y{/Control}')
    expect(core.undos).toBe(0)
    expect(core.redos).toBe(0)
    expect(field).toHaveFocus()
    // Outside a cell the keys are the profile's.
    await user.keyboard('{Escape}')
    expect(within(grid).queryByRole('combobox')).toBeNull()
    await user.keyboard('{Control>}z{/Control}')
    await waitFor(() => expect(core.undos).toBe(1))
  })

  it('paste_sends_one_grid_op', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    await user.click(cell(grid, 'A4'))
    await user.paste('Y\tnormal\r\nB\tnormal\r\n')
    expect(core.ops).toEqual([
      {
        type: 'paste',
        row: 4,
        col: 0,
        cells: [
          ['Y', 'normal'],
          ['B', 'normal'],
        ],
      },
    ])
    await waitFor(() => expect(cell(screen.getByRole('grid'), 'A4')).toHaveAccessibleName(es.sheet.grid.cell('A', 4, 'Y')))
  })

  it('copy_and_paste_reach_the_grid_from_the_page', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    // A cell: its text.
    await user.click(cell(grid, 'A4'))
    const one = clipboardOnPage('copy')
    expect(one.event.defaultPrevented).toBe(true)
    expect(one.text()).toBe('A')
    // A selected row: the row, all its columns.
    await user.click(rowHeader(grid, 5))
    expect(clipboardOnPage('copy').text()).toBe(formatClipboard([['B', 'normal', 'mp_center_sip', '', '', '', '', '', '', '', '', '']]))
    // A paste from the page goes from the active cell, in one edit.
    await user.click(cell(grid, 'A4'))
    clipboardOnPage('paste', 'Y\tnormal')
    expect(core.ops).toEqual([{ type: 'paste', row: 4, col: 0, cells: [['Y', 'normal']] }])
    await waitFor(() => expect(cell(screen.getByRole('grid'), 'A4')).toHaveAccessibleName(es.sheet.grid.cell('A', 4, 'Y')))
  })

  it('a paste with the focus on a row number goes in from its column A', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    await user.click(rowHeader(grid, 5))
    clipboardOnPage('paste', 'Y\tnormal')
    expect(core.ops).toEqual([{ type: 'paste', row: 5, col: 0, cells: [['Y', 'normal']] }])
    await waitFor(() => expect(cell(screen.getByRole('grid'), 'A5')).toHaveAccessibleName(es.sheet.grid.cell('A', 5, 'Y')))
  })

  it('a paste over the file name’s cell changes nothing and says why', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    const before = JSON.stringify(core.grid)
    // From the row above, over A2 too.
    await user.click(cell(grid, 'A1'))
    clipboardOnPage('paste', 'Profile Name\nother.csv')
    await waitFor(() => expect(errors()).toHaveTextContent(es.errors.cause.grid.protected_cell('A2')))
    expect(JSON.stringify(core.grid)).toBe(before)
    expect(cell(screen.getByRole('grid'), 'A2')).toHaveAccessibleName(es.sheet.grid.readOnlyCell('A', 2, 'small.csv'))
  })

  it('copy_and_paste_are_left_alone_in_a_cell_field_and_outside_the_grid', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    // In the field that edits a cell, the field's own copy and paste.
    await user.click(cell(grid, 'A4'))
    await user.keyboard('{Enter}')
    expect(within(grid).getByRole('combobox')).toHaveFocus()
    const inField = clipboardOnPage('copy')
    expect(inField.event.defaultPrevented).toBe(false)
    expect(inField.text()).toBe('')
    expect(clipboardOnPage('paste', 'Y').event.defaultPrevented).toBe(false)
    await user.keyboard('{Escape}')
    // With the focus out of the grid, nothing.
    button(es.sheet.surface.sheet).focus()
    expect(clipboardOnPage('copy').event.defaultPrevented).toBe(false)
    clipboardOnPage('paste', 'Y')
    expect(core.ops).toEqual([])
  })

  it('the_file_name_cell_cannot_be_edited', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    const fileName = cell(grid, 'A2')
    expect(fileName).toHaveAccessibleName(es.sheet.grid.readOnlyCell('A', 2, 'small.csv'))
    await user.click(fileName)
    await user.keyboard('{Enter}')
    expect(within(grid).queryByRole('combobox')).toBeNull()
    await user.keyboard('{F2}x')
    expect(within(grid).queryByRole('combobox')).toBeNull()
    await user.keyboard('{Delete}')
    expect(core.ops).toEqual([])
    // Its row's other cells are the profile's.
    await user.keyboard('{ArrowRight}{Enter}')
    expect(within(grid).getByRole('combobox', { name: es.sheet.grid.editLabel('B', 2) })).toHaveFocus()
  })

  it('the file name’s row cannot be deleted, nor can a row go before it: nothing is sent', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    const { insertRow, deleteRows, moveUp, moveDown } = es.sheet.toolbar
    const off = () => [insertRow, deleteRows, moveUp, moveDown].filter((name) => button(name).getAttribute('aria-disabled') === 'true')
    // Its own row selected, and Delete.
    await user.click(rowHeader(grid, 2))
    expect(off()).toEqual([deleteRows, moveUp, moveDown])
    await user.keyboard('{Delete}')
    expect(notices()).toHaveTextContent(es.errors.cause.grid.protected_cell('A2'))
    // The row above can't get one after it, nor go down; the row below can't go up.
    await user.click(rowHeader(grid, 1))
    expect(off()).toEqual([insertRow, moveUp, moveDown])
    await user.click(button(insertRow))
    await user.click(button(moveDown))
    await user.click(rowHeader(grid, 3))
    expect(off()).toEqual([moveUp])
    await user.click(button(moveUp))
    await user.click(rowHeader(grid, 4))
    expect(off()).toEqual([])
    expect(core.ops).toEqual([])
  })

  it('fixed_rows_open_the_sheet_at_their_row', async () => {
    const { user } = await mountSheetApp()
    // The sequence on row 7 is a row the visual editor doesn't change.
    const fixed = await screen.findByRole('region', { name: es.fixedRows.title })
    await user.click(within(fixed).getByRole('button', { name: es.fixedRows.editInSheetAria(7) }))
    const grid = await screen.findByRole('grid')
    expect(button(es.sheet.surface.sheet)).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(rowHeader(grid, 7)).toHaveFocus())
  })

  it('rows_this_controller_does_not_run_are_marked', async () => {
    const { user } = await mountSheetApp()
    const grid = await showSheet(user)
    const irPlay = rowHeader(grid, 6)
    expect(irPlay.querySelector('svg')).not.toBeNull()
    expect(irPlay).toHaveAccessibleDescription(es.sheet.marks.notRun(rowReasonText(es, { code: 'unsupported_output' })))
    // A row it runs carries no mark.
    expect(rowHeader(grid, 4).querySelector('svg')).toBeNull()
    // The legend says what the mark means, in words.
    expect(screen.getByText(es.sheet.marks.legendNotRun)).toBeVisible()
  })

  it('findings_are_marked_on_their_row_and_their_cell', async () => {
    const core = new SheetCore()
    const warning: Finding = {
      severity: 'warning',
      mode: 1,
      input: null,
      cell_row: 5,
      code: 'validator',
      problem: { cell_row: 5, cell: 'C5', is_error: false, code: 'row_without_output' },
    }
    const serious: Finding = {
      severity: 'serious',
      mode: 1,
      input: null,
      cell_row: 4,
      code: 'validator',
      problem: { cell_row: 4, cell: 'B4', is_error: true, code: 'row_without_output' },
    }
    const note: Finding = { severity: 'note', mode: 1, input: 'mp_center_puff', cell_row: 4, code: 'gesture_twice', outputs: ['A', 'B'] }
    core.extraFindings = [warning, serious, note]
    const { user } = await mountSheetApp(core)
    const grid = await showSheet(user)

    // The row number: the icon of its worst finding, and what each one says.
    expect(rowHeader(grid, 5).querySelector('[data-mark="finding"]')).not.toBeNull()
    expect(rowHeader(grid, 5)).toHaveAccessibleDescription(findingNote(warning))
    expect(rowHeader(grid, 4)).toHaveAccessibleDescription(`${findingNote(serious)} ${findingNote(note)}`)
    // The cell, when the finding names it: an icon of its severity, not only a colour, and what it says.
    const c5 = cell(grid, 'C5')
    expect(c5.querySelector('[data-issue-mark="warning"]')).not.toBeNull()
    expect(c5).toHaveAccessibleDescription(findingNote(warning))
    expect(c5).not.toHaveAttribute('aria-invalid')
    const b4 = cell(grid, 'B4')
    expect(b4.querySelector('[data-issue-mark="serious"]')).not.toBeNull()
    expect(b4).toHaveAttribute('aria-invalid', 'true')
    expect(b4).toHaveAccessibleDescription(findingNote(serious))
    // A finding with no cell marks only its row.
    expect(cell(grid, 'A4').querySelector('[data-issue-mark]')).toBeNull()
    // A row this controller doesn't run keeps its own mark, not a second one for the same thing.
    expect(rowHeader(grid, 6).querySelector('[data-mark="finding"]')).toBeNull()
    expect(rowHeader(grid, 6)).toHaveAccessibleDescription(es.sheet.marks.notRun(rowReasonText(es, { code: 'unsupported_output' })))
  })

  it('a_mode_the_controller_does_not_run_is_marked_on_its_sheet_tab', async () => {
    const { user, store, source } = await mountSheetApp(new SheetCore(BLUETOOTH_CSV))
    await showSheet(user)
    // The same marks as the visual view's tabs: the warning, in words for screen readers.
    expect(sheetTab(new RegExp(`^Modo 2 · Mode two ${es.editor.modes.warning}$`))).toBeVisible()
    expect(sheetTab(/^Modo 1 · Mode one$/)).toBeVisible()
    await user.click(sheetTab(/^Modo 2/))
    // Above its sheet, why, as the visual view says it.
    expect(screen.getByText(modeStateText(es, { code: 'not_usb', channel: 'bluetooth' })!)).toBeVisible()

    // «En el mando» on the mode the controller runs, while it runs this profile.
    act(() => store.setState({ view: { ...store.getState().view!, on_controller: { kind: 'saved' } } }))
    act(() => source.publish(sample([], 1)))
    expect(sheetTab(/^Modo 1/)).toHaveTextContent(es.editor.modes.onController)
    expect(sheetTab(/^Modo 2/)).not.toHaveTextContent(es.editor.modes.onController)
  })

  it('the_row_being_sent_lights_up_while_the_controller_runs_this_profile', async () => {
    const { user, store, source } = await mountSheetApp()
    const grid = await showSheet(user)
    // Not on the controller: nothing lights up, whatever it sends.
    act(() => source.publish(sample(['A'], 1)))
    expect(rowHeader(grid, 4)).not.toHaveAccessibleDescription(es.sheet.marks.live)

    act(() => store.setState({ view: { ...store.getState().view!, on_controller: { kind: 'saved' } } }))
    act(() => source.publish(sample(['A'], 1)))
    expect(rowHeader(grid, 4)).toHaveAccessibleDescription(es.sheet.marks.live)
    // A mark, not only the colour.
    expect(rowHeader(grid, 4).querySelector('[data-mark="live"]')).not.toBeNull()
    expect(rowHeader(grid, 5)).not.toHaveAccessibleDescription(es.sheet.marks.live)

    // The controller in another mode: this sheet's rows don't light up.
    act(() => source.publish(sample(['A'], 2)))
    expect(rowHeader(grid, 4)).not.toHaveAccessibleDescription(es.sheet.marks.live)
    // Released: off.
    act(() => source.publish(sample([], 1)))
    expect(rowHeader(grid, 4).querySelector('[data-mark="live"]')).toBeNull()
  })

  it('toolbar_buttons_work_without_right_click', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    await user.click(rowHeader(grid, 5))
    await user.click(button(es.sheet.toolbar.moveUp))
    await waitFor(() => expect(core.ops).toHaveLength(1))
    await user.click(button(es.sheet.toolbar.moveDown))
    await waitFor(() => expect(core.ops).toHaveLength(2))
    await user.click(button(es.sheet.toolbar.insertRow))
    await waitFor(() => expect(core.ops).toHaveLength(3))
    await user.click(button(es.sheet.toolbar.deleteRows))
    await waitFor(() => expect(core.ops).toHaveLength(4))
    expect(core.ops).toEqual([
      { type: 'move_rows', rows: [5], before: 4 },
      { type: 'move_rows', rows: [4], before: 6 },
      { type: 'insert_row', after: 5 },
      { type: 'delete_rows', rows: [6] },
    ])
    // Deleting asks nothing: its notice says what went and puts it back.
    await waitFor(() => expect(notices()).toHaveTextContent(es.notices.deletedRows(1)))
    await user.click(within(notices()).getByRole('button', { name: es.notices.undo }))
    await waitFor(() => expect(core.undos).toBe(1))
  })

  it('reaching a finding’s row from the review in the sheet view', async () => {
    const { user } = await mountSheetApp()
    await showSheet(user)
    await user.click(screen.getByRole('button', { name: es.review.count(2) }))
    const review = screen.getByRole('region', { name: es.review.title })
    // The second finding is the sequence on row 7.
    await user.click(within(review).getAllByRole('button', { name: es.review.goTo })[1])
    await waitFor(() => expect(rowHeader(screen.getByRole('grid'), 7)).toHaveFocus())
  })

  it('going to a finding about a whole mode opens its sheet', async () => {
    const { user } = await mountSheetApp(new SheetCore(BLUETOOTH_CSV))
    await showSheet(user)
    expect(sheetTab(/^Modo 1/)).toHaveAttribute('aria-selected', 'true')
    await user.click(screen.getByRole('button', { name: es.review.count(3) }))
    const review = screen.getByRole('region', { name: es.review.title })
    await user.click(within(review).getByRole('button', { name: es.review.goTo, description: es.findings.mode_not_running.what }))
    await waitFor(() => expect(sheetTab(/^Modo 2/)).toHaveFocus())
    expect(sheetTab(/^Modo 2/)).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('grid')).toHaveAccessibleName(es.sheet.grid.label('Modo 2 · Mode two'))
  })

  it('a_row_inserted_at_the_end_of_a_sheet_takes_the_cursor_before_its_blank_line', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    // Row 8 is the blank line that ends mode 1: the core puts the new row before it.
    await user.click(rowHeader(grid, 8))
    await user.click(button(es.sheet.toolbar.insertRow))
    await waitFor(() => expect(core.ops).toEqual([{ type: 'insert_row', after: 8 }]))
    await waitFor(() => expect(within(screen.getByRole('grid')).getAllByRole('row')).toHaveLength(2 + 9))
    expect(core.grid[7]).toEqual(['', ''])
    expect(core.grid[8]).toEqual([])
    // The active cell is the new row's, not the blank line's.
    const after = screen.getByRole('grid')
    expect(cell(after, 'A8')).toHaveAttribute('tabindex', '0')
    expect(cell(after, 'A9')).toHaveAttribute('tabindex', '-1')
    // Typing there writes in the sheet, not in the line that ends it.
    cell(after, 'A8').focus()
    await user.keyboard('Y{Enter}')
    await waitFor(() => expect(core.ops.at(-1)).toEqual({ type: 'set_cell', row: 8, col: 0, value: 'Y' }))
  })

  it('a_mode_added_or_duplicated_from_the_sheet_shows_its_sheet', async () => {
    const { user } = await mountSheetApp()
    await showSheet(user)
    await user.click(button(es.editor.modes.add))
    const dialog = await screen.findByRole('dialog', { name: es.editor.modes.nameTitleAdd })
    await user.type(within(dialog).getByRole('textbox'), 'Menus{Enter}')
    await waitFor(() => expect(sheetTab(/^Modo 3 · Menus$/)).toHaveAttribute('aria-selected', 'true'))
    expect(screen.getByRole('grid')).toHaveAccessibleName(es.sheet.grid.label('Modo 3 · Menus'))

    await user.click(button(es.editor.modes.duplicate))
    await user.click(await screen.findByRole('button', { name: es.editor.modes.accept }))
    await waitFor(() => expect(sheetTab(/^Modo 4/)).toHaveAttribute('aria-selected', 'true'))
    expect(screen.getAllByRole('tab', { selected: true })).toHaveLength(1)
  })

  it('the switch can be pressed while a notice is up: the notice does not cover the header', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    await user.click(rowHeader(grid, 5))
    await user.click(button(es.sheet.toolbar.deleteRows))
    await waitFor(() => expect(notices()).toHaveTextContent(es.notices.deletedRows(1)))
    expect(core.ops).toHaveLength(1)
    // The notice is drawn over the bottom of the screen, after it in the page: the header row (title, switch) is above.
    const region = notices()
    const header = screen.getByRole('group', { name: es.sheet.surface.label })
    expect(header.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(region.className.split(/\s+/)).toEqual(expect.arrayContaining(['absolute', 'bottom-0']))
    await user.click(button(es.sheet.surface.visual))
    expect(button(es.sheet.surface.visual)).toHaveAttribute('aria-pressed', 'true')
  })

  it('axe finds nothing in the sheet view, also with a cell being edited', { timeout: 60_000 }, async () => {
    const { user } = await mountSheetApp()
    const grid = await showSheet(user)
    const check = async (what: string) => {
      const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })
      expect(r.violations.map((v) => `${what}: ${v.id} ${v.nodes.map((n) => n.html.slice(0, 160)).join(' | ')}`)).toEqual([])
    }
    await check('the sheet')
    await user.click(cell(grid, 'A4'))
    await user.keyboard('{Enter}l')
    await check('a cell being edited, with its suggestions')
    await act(async () => {})
  })

  it('axe finds nothing with findings on the cells, in a mode that does not run, nor with two outputs on one gesture', { timeout: 60_000 }, async () => {
    const core = new SheetCore(BLUETOOTH_CSV.replace('B,normal,mp_center_sip', 'B,normal,mp_center_puff'))
    const inCell = (severity: Finding['severity'], cellName: string): Finding => ({
      severity,
      mode: 1,
      input: null,
      cell_row: Number(cellName.slice(1)),
      code: 'validator',
      problem: { cell_row: Number(cellName.slice(1)), cell: cellName, is_error: severity === 'serious', code: 'row_without_output' },
    })
    core.extraFindings = [inCell('serious', 'B4'), inCell('warning', 'C5')]
    const { user } = await mountSheetApp(core)
    const check = async (what: string) => {
      const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })
      expect(r.violations.map((v) => `${what}: ${v.id} ${v.nodes.map((n) => n.html.slice(0, 160)).join(' | ')}`)).toEqual([])
    }
    // The visual view, with the panel of the gesture that has two outputs.
    await gesture(user, 'Soplo fuerte · tubo central')
    await check('the visual view, with two outputs on one gesture')
    const grid = await showSheet(user)
    expect(cell(grid, 'B4')).toHaveAttribute('aria-invalid', 'true')
    await check('the sheet, with findings on its cells')
    await user.click(sheetTab(/^Modo 2/))
    expect(screen.getByText(modeStateText(es, { code: 'not_usb', channel: 'bluetooth' })!)).toBeVisible()
    await check('the sheet of a mode that does not run')
  })
})

describe('edits while another one is on its way', () => {
  it('typing on while a cell edit is on its way loses no key, and both edits reach the core in order', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    const release = core.hold('editSheet')
    await user.click(cell(grid, 'A4'))
    // Typing on a cell opens it with that key; Enter confirms and goes down.
    await user.keyboard('Y{Enter}')
    // The first edit has not come back: the next cell still opens and takes every key.
    await user.keyboard('Za{Enter}')
    expect(core.ops).toEqual([])
    release()
    await waitFor(() =>
      expect(core.ops).toEqual([
        { type: 'set_cell', row: 4, col: 0, value: 'Y' },
        { type: 'set_cell', row: 5, col: 0, value: 'Za' },
      ]),
    )
    // One after the other: the second went out once the first was back.
    expect(core.peak).toBe(1)
    await waitFor(() => expect(cell(screen.getByRole('grid'), 'A5')).toHaveAccessibleName(es.sheet.grid.cell('A', 5, 'Za')))
    expect(cell(screen.getByRole('grid'), 'A4')).toHaveAccessibleName(es.sheet.grid.cell('A', 4, 'Y'))
    expect(cell(screen.getByRole('grid'), 'A6')).toHaveFocus()
  })

  it('a paste that fits in its sheet waits for a cell edit on its way, and is then sent', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    const release = core.hold('editSheet')
    await user.click(cell(grid, 'A4'))
    await user.keyboard('Y{Enter}')
    await user.paste('B\tnormal')
    expect(notices()).not.toHaveTextContent(es.sheet.rowsMoving.notDone)
    release()
    await waitFor(() =>
      expect(core.ops).toEqual([
        { type: 'set_cell', row: 4, col: 0, value: 'Y' },
        { type: 'paste', row: 5, col: 0, cells: [['B', 'normal']] },
      ]),
    )
    expect(core.peak).toBe(1)
  })

  it('a cell confirmed while an undo is on its way stays open with its text, follows its row and is written there', async () => {
    const { user, core, store } = await mountSheetApp()
    let grid = await showSheet(user)
    // A row inserted after row 4: B goes from row 5 to row 6.
    await user.click(rowHeader(grid, 4))
    await user.click(button(es.sheet.toolbar.insertRow))
    await waitFor(() => expect(cell(screen.getByRole('grid'), 'C6')).toHaveAccessibleName(es.sheet.grid.cell('C', 6, 'mp_center_sip')))
    expect(core.ops).toEqual([{ type: 'insert_row', after: 4 }])
    grid = screen.getByRole('grid')
    // Ctrl+Z (on a cell, not in a field) takes the row out again. While it is on its way, C6 is typed in and confirmed.
    const release = core.hold('undo')
    await user.click(cell(grid, 'C6'))
    await user.keyboard('{Control>}z{/Control}')
    await waitFor(() => expect(store.getState().rowsMoving).toBe(true))
    await user.keyboard('lip{Enter}')
    // Not written: the rows are still changing. The field keeps its text and the focus, and the notice says why.
    const field = within(screen.getByRole('grid')).getByRole('combobox', { name: es.sheet.grid.editLabel('C', 6) })
    expect(field).toHaveValue('lip')
    expect(field).toHaveFocus()
    expect(notices()).toHaveTextContent(es.sheet.rowsMoving.confirmAgain)
    expect(core.ops).toHaveLength(1)
    release()
    // B is back on row 5: the field goes with it, with its text and the focus.
    const moved = await within(screen.getByRole('grid')).findByRole('combobox', { name: es.sheet.grid.editLabel('C', 5) })
    expect(moved).toHaveValue('lip')
    expect(moved).toHaveFocus()
    expect(core.undos).toBe(1)
    await user.keyboard('{Enter}')
    await waitFor(() => expect(core.ops.at(-1)).toEqual({ type: 'set_cell', row: 5, col: 2, value: 'lip' }))
    expect(core.grid[4]).toEqual(['B', 'normal', 'lip'])
    // The row now on 6 (the infrared one) is as it was.
    expect(core.grid[5]).toEqual(['ir_play', 'normal', 'lip'])
    expect(core.grid).toHaveLength(17)
  })

  it('a field open while a cell edit ahead of it goes out stays on its row, even if that leaves two rows alike', async () => {
    // Row 5 has only its output, and row 6 nothing: once A5 is emptied, the two hold the same.
    const tied = ['Profile Name,,Mode one', 'small.csv', 'XBox Outputs,Function,usb', 'A,normal,mp_center_puff', 'B', ',', 'X,normal,lip', ''].join('\n')
    const { user, core } = await mountSheetApp(new SheetCore(tied))
    const grid = await showSheet(user)
    const release = core.hold('editSheet')
    await user.click(cell(grid, 'A5'))
    await user.keyboard('{Enter}')
    await user.clear(within(grid).getByRole('combobox'))
    await user.keyboard('{Enter}')
    // The next cell is being typed in when the first edit comes back: a cell moves no row.
    await user.keyboard('Y')
    release()
    await waitFor(() => expect(cell(screen.getByRole('grid'), 'A5')).toHaveAccessibleName(es.sheet.grid.cell('A', 5, '')))
    const field = within(screen.getByRole('grid')).getByRole('combobox', { name: es.sheet.grid.editLabel('A', 6) })
    expect(field).toHaveValue('Y')
    expect(field).toHaveFocus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(core.ops.at(-1)).toEqual({ type: 'set_cell', row: 6, col: 0, value: 'Y' }))
  })

  it('a suggestion taken while the rows are changing stays in the field, to be confirmed again', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    const release = core.hold('editSheet')
    await user.click(rowHeader(grid, 7))
    await user.click(button(es.sheet.toolbar.insertRow))
    await user.click(cell(screen.getByRole('grid'), 'C5'))
    await user.keyboard('li{ArrowDown}{Enter}')
    expect(notices()).toHaveTextContent(es.sheet.rowsMoving.confirmAgain)
    const field = within(screen.getByRole('grid')).getByRole('combobox', { name: es.sheet.grid.editLabel('C', 5) })
    // The word chosen, not the two letters typed to find it; and its list is closed.
    expect(field).toHaveValue('lip')
    expect(field).toHaveAttribute('aria-expanded', 'false')
    release()
    await waitFor(() => expect(core.grid).toHaveLength(18))
    await waitFor(() => expect(within(screen.getByRole('grid')).getAllByRole('rowheader')).toHaveLength(9))
    await user.click(field)
    await user.keyboard('{Enter}')
    await waitFor(() => expect(core.ops.at(-1)).toEqual({ type: 'set_cell', row: 5, col: 2, value: 'lip' }))
  })

  it('a field whose row an edit ahead deletes closes, and a notice says what was typed and where', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    const release = core.hold('editSheet')
    await user.click(rowHeader(grid, 5))
    await user.click(button(es.sheet.toolbar.deleteRows))
    await user.click(cell(screen.getByRole('grid'), 'C5'))
    await user.keyboard('lip{Enter}')
    expect(within(screen.getByRole('grid')).getByRole('combobox')).toHaveValue('lip')
    release()
    await waitFor(() => expect(notices()).toHaveTextContent(es.sheet.rowsMoving.rowGone('C5', 'lip')))
    expect(within(screen.getByRole('grid')).queryByRole('combobox')).toBeNull()
    // Nothing is written in the row that took its place.
    expect(core.ops).toEqual([{ type: 'delete_rows', rows: [5] }])
    expect(core.grid[4]).toEqual(['ir_play', 'normal', 'lip'])
  })

  describe.each([
    ['another sheet’s tab', () => sheetTab(/^Modo 2/)],
    ['the visual view', () => button(es.sheet.surface.visual)],
  ])('leaving for %s with a field still open', (_, way) => {
    /** A row being inserted after row 7, and A4 typed in and left (confirmed) meanwhile: its field stays open. */
    async function withAnOpenField() {
      const app = await mountSheetApp()
      const grid = await showSheet(app.user)
      const release = app.core.hold('editSheet')
      await app.user.click(rowHeader(grid, 7))
      await app.user.click(button(es.sheet.toolbar.insertRow))
      await app.user.click(cell(screen.getByRole('grid'), 'A4'))
      await app.user.keyboard('Y')
      await app.user.click(screen.getByText(es.sheet.help))
      expect(notices()).toHaveTextContent(es.sheet.rowsMoving.confirmAgain)
      expect(within(screen.getByRole('grid')).getByRole('combobox')).toHaveValue('Y')
      return { ...app, release }
    }

    it('writes what it holds once the rows are still', async () => {
      const { user, core, release } = await withAnOpenField()
      release()
      await waitFor(() => expect(within(screen.getByRole('grid')).getAllByRole('rowheader')).toHaveLength(9))
      expect(within(screen.getByRole('grid')).getByRole('combobox')).toHaveValue('Y')
      await user.click(way())
      await waitFor(() =>
        expect(core.ops).toEqual([
          { type: 'insert_row', after: 7 },
          { type: 'set_cell', row: 4, col: 0, value: 'Y' },
        ]),
      )
      expect(screen.queryByRole('combobox', { name: es.sheet.grid.editLabel('A', 4) })).toBeNull()
    })

    it('says it was not written if the rows are still changing', async () => {
      const { user, core, release } = await withAnOpenField()
      await user.click(way())
      expect(notices()).toHaveTextContent(es.sheet.rowsMoving.notWritten('A4', 'Y'))
      release()
      await waitFor(() => expect(core.grid).toHaveLength(18))
      expect(core.ops).toEqual([{ type: 'insert_row', after: 7 }])
      expect(core.grid[3][0]).toBe('A')
    })
  })

  it('Ctrl+Z twice in a row undoes twice, one step after the other', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    await user.click(cell(grid, 'A4'))
    await user.keyboard('Y{Enter}')
    await waitFor(() => expect(cell(screen.getByRole('grid'), 'A4')).toHaveAccessibleName(es.sheet.grid.cell('A', 4, 'Y')))
    await user.keyboard('Z{Enter}')
    await waitFor(() => expect(cell(screen.getByRole('grid'), 'A5')).toHaveAccessibleName(es.sheet.grid.cell('A', 5, 'Z')))
    const release = core.hold('undo')
    await user.keyboard('{Control>}z{/Control}{Control>}z{/Control}')
    release()
    await waitFor(() => expect(core.undos).toBe(2))
    // The second went out once the first was back.
    expect(core.peak).toBe(1)
    await waitFor(() => expect(cell(screen.getByRole('grid'), 'A4')).toHaveAccessibleName(es.sheet.grid.cell('A', 4, 'A')))
    expect(cell(screen.getByRole('grid'), 'A5')).toHaveAccessibleName(es.sheet.grid.cell('A', 5, 'B'))
    expect(core.grid[3][0]).toBe('A')
    expect(core.grid[4][0]).toBe('B')
  })

  it('a Delete or a paste while the rows are changing is not done, and the notice says so', async () => {
    const { user, core } = await mountSheetApp()
    const grid = await showSheet(user)
    const release = core.hold('editSheet')
    await user.click(rowHeader(grid, 5))
    await user.click(button(es.sheet.toolbar.insertRow))
    // The row header again (the focus went to the button), and Delete.
    await user.click(rowHeader(screen.getByRole('grid'), 5))
    await user.keyboard('{Delete}')
    expect(notices()).toHaveTextContent(es.sheet.rowsMoving.notDone)
    // A paste on a cell, too.
    await user.click(button(es.notices.close))
    await user.click(cell(screen.getByRole('grid'), 'A4'))
    await user.paste('Y')
    expect(notices()).toHaveTextContent(es.sheet.rowsMoving.notDone)
    // And «Borrar filas».
    await user.click(button(es.notices.close))
    await user.click(rowHeader(screen.getByRole('grid'), 5))
    await user.click(button(es.sheet.toolbar.deleteRows))
    expect(notices()).toHaveTextContent(es.sheet.rowsMoving.notDone)
    release()
    await waitFor(() => expect(core.grid).toHaveLength(18))
    expect(core.ops).toEqual([{ type: 'insert_row', after: 5 }])
  })

  it('a Delete not done while an undo is on its way is said again after the undo notice, so it is the one left', async () => {
    const { user, core, store } = await mountSheetApp()
    const grid = await showSheet(user)
    await user.click(rowHeader(grid, 4))
    await user.click(button(es.sheet.toolbar.insertRow))
    await waitFor(() => expect(core.grid).toHaveLength(18))
    const release = core.hold('undo')
    await user.click(cell(screen.getByRole('grid'), 'C6'))
    await user.keyboard('{Control>}z{/Control}')
    await waitFor(() => expect(store.getState().rowsMoving).toBe(true))
    await user.click(rowHeader(screen.getByRole('grid'), 5))
    await user.keyboard('{Delete}')
    expect(notices()).toHaveTextContent(es.sheet.rowsMoving.notDone)
    // What is posted from here on, in order.
    const said: string[] = []
    const stop = store.subscribe((now, before) => {
      if (now.notice && now.notice !== before.notice) said.push(composeNotice(now.notice.text, es))
    })
    release()
    await waitFor(() => expect(said).toEqual([es.notices.undone, es.sheet.rowsMoving.notDone]))
    stop()
    expect(notices()).toHaveTextContent(es.sheet.rowsMoving.notDone)
    // Only the undo reached the core: the row inserted is gone, and nothing was deleted.
    expect(core.undos).toBe(1)
    expect(core.grid).toHaveLength(17)
    expect(core.ops).toEqual([{ type: 'insert_row', after: 4 }])
  })
})
