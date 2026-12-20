// The «Hoja CSV» view of the Editor: the open profile as its CSV holds it, one tab per sheet (`SheetTabs`), the buttons that
// change rows (`SheetToolbar`) and the grid (`SheetGrid`). Every change goes to the core as one sheet edit (`editSheet`),
// so the visual view shows it at once and Ctrl+Z undoes it like any other change.
//
// What it marks: the rows of a mode this controller doesn't run (an icon and why, not only a colour), the review's findings
// on their row number and, when the finding names it, on their cell (the icon of their severity and what they say), a mode
// the controller doesn't simply run (on its tab and above its sheet, as in the visual view), and, while the controller is
// running this profile in the mode on screen, the rows whose output it is sending (green, with an icon).
// In the mock-up it only shows: no cell opens and the buttons say why.
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Ban } from 'lucide-react'
import type { GridOp } from '@/api/generated/GridOp'
import type { ProfileView } from '@/api/generated/ProfileView'
import type { SheetView } from '@/api/generated/SheetView'
import { ModeStateNotice } from '@/components/ModeHeader'
import { useTexts } from '@/i18n/state'
import { activeOutputs } from '@/logic/controller'
import { findingText, modeFlaws } from '@/logic/findings'
import { useGameController } from '@/components/useGameController'
import { rowReasonText } from '@/logic/labels'
import { padOfSample, useTelemetrySelection } from '@/logic/telemetry'
import type { Telemetry } from '@/api/generated/Telemetry'
import { useAppState, useTelemetrySource } from '@/state'
import { FIRST_COLUMN } from './grid-nav'
import { emptySelection, pruneSelection, type RowSelection } from './selection'
import { SheetGrid, type SheetGridHandle } from './SheetGrid'
import { findingColumn, insertedRow, placeOf, sheetTabId, sheetWithRow, type Cursor, type RowIssue } from './sheet-model'
import { SheetTabs } from './SheetTabs'
import { SheetToolbar } from './SheetToolbar'

const PANEL_ID = 'sheet-panel'

/** Which sheet is on screen: a mode by its number (its place can change when modes are added or removed), any other by its place. */
interface Chosen {
  mode: number | null
  index: number
}

const chosenOf = (sheet: SheetView): Chosen => ({ mode: sheet.mode, index: sheet.index })

function placeOfSheet(chosen: Chosen, sheets: readonly SheetView[]): number {
  if (chosen.mode !== null) {
    const at = sheets.findIndex((s) => s.mode === chosen.mode)
    if (at >= 0) return at
  }
  return Math.min(Math.max(chosen.index, 0), sheets.length - 1)
}

/** The outputs the controller is sending now, as one text (the grid repaints only when it changes, not 30 times a second). */
const activeKey = (sample: Telemetry | null) => [...activeOutputs(padOfSample(sample))].sort().join(' ')
/** What is looked at while no row can light up: always the same, so nothing the controller sends repaints the sheet. */
const nothingActive = () => ''

interface Props {
  view: ProfileView
  /** Nothing can be changed (the mock-up). */
  readOnly: boolean
  /** The mode the visual view had on screen: its sheet shows first. */
  mode?: number
  /** The mode the controller runs if it runs this profile, as the visual view's tabs mark it; `null` if not. */
  controllerMode?: number | null
  /** A mode's tab was chosen: the visual view shows that mode when it comes back. */
  onMode?(n: number): void
}

export function SheetPanel({ view, readOnly, mode = 1, controllerMode = null, onMode }: Props) {
  const t = useTexts()
  const kind = useGameController()
  const id = useId()
  const readOnlyNoteId = `${id}-read-only`
  const editSheet = useAppState((s) => s.editSheet)
  const vocabulary = useAppState((s) => s.sheetVocabulary)
  const loadVocabulary = useAppState((s) => s.loadSheetVocabulary)
  const target = useAppState((s) => s.sheetTarget)
  const targetReached = useAppState((s) => s.sheetTargetReached)
  useEffect(() => {
    void loadVocabulary()
  }, [loadVocabulary])

  const sheets = view.sheets
  const [chosen, setChosen] = useState<Chosen>({ mode, index: 0 })
  const place = placeOfSheet(chosen, sheets)
  const sheet = sheets[place] as SheetView | undefined
  const order = useMemo(() => sheet?.rows.map((r) => r.row) ?? [], [sheet])
  const flaws = useMemo(() => modeFlaws(view.findings), [view.findings])
  const [cursor, setCursor] = useState<Cursor>(() => ({ row: sheet?.rows[0]?.row ?? -1, c: 0, index: 0 }))
  // The selection belongs to the rows it was made on: a view with other sheets (from an undo, say) voids it, so a number
  // never names a row the person did not select. An edit from here sets the one that follows it on the new rows.
  const [made, setMade] = useState<{ sel: RowSelection; sheets: readonly SheetView[] }>({ sel: emptySelection, sheets })
  const selection = made.sheets === sheets ? pruneSelection(made.sel, order) : emptySelection
  const setSelection = (sel: RowSelection) => setMade({ sel, sheets })
  const [focusSeq, setFocusSeq] = useState(0)

  // The edits take turns in the store, which does not send one that names rows by their number while another that can
  // move them is on its way (`rowsMoving`): it says so in a notice. `sent` gets the rows it is made on.
  const rowsMoving = useAppState((s) => s.rowsMoving)
  const rowsMoved = useAppState((s) => s.rowsMoved)
  const rowsMayMove = useAppState((s) => s.rowsMayMove)
  const isOnScreen = useAppState((s) => s.isOnScreen)
  const inform = useAppState((s) => s.inform)
  const grid = useRef<SheetGridHandle>(null)
  const run = (op: GridOp, sent?: (on: ProfileView | null) => void) => editSheet(op, undefined, sent)

  const showSheet = (index: number) => {
    const s = sheets[index]
    if (!s) return
    setChosen(chosenOf(s))
    setCursor({ row: s.rows[0]?.row ?? -1, c: 0, index: 0 })
    setSelection(emptySelection)
    if (s.mode !== null) onMode?.(s.mode)
  }
  /** The sheet a field still open went to with its row (the grid puts the active cell on it). */
  const followSheet = (s: SheetView) => {
    setChosen(chosenOf(s))
    setSelection(emptySelection)
    if (s.mode !== null) onMode?.(s.mode)
  }
  /**
   * Mode `n`'s sheet, by its number: what the mode buttons ask for. After «Añadir modo» or «Duplicar» the new mode is not yet
   * in `sheets` (the call comes back before this panel paints the new view); `placeOfSheet` finds it in the next one.
   */
  const showMode = (n: number) => {
    setChosen({ mode: n, index: chosen.index })
    setCursor({ row: -1, c: 0, index: 0 })
    setSelection(emptySelection)
    onMode?.(n)
  }

  // «Editar en la hoja» and «Ir»: the sheet that has the row, with the focus on it, or the sheet of a mode (a finding about the
  // whole mode), with the focus on its tab. Taken while rendering (the state follows the store's request), and forgotten in the
  // store afterwards, so it isn't taken again when the sheet shows another time.
  const [handled, setHandled] = useState<number | null>(null)
  const [tabFocus, setTabFocus] = useState<{ seq: number; id: string } | null>(null)
  if (target !== null && target.seq !== handled) {
    setHandled(target.seq)
    if (target.kind === 'row') {
      const s = sheetWithRow(sheets, target.row)
      if (s) {
        setChosen(chosenOf(s))
        setCursor({ row: target.row, c: target.col ?? FIRST_COLUMN, index: s.rows.findIndex((r) => r.row === target.row) })
        setMade({ sel: emptySelection, sheets })
        setFocusSeq((n) => n + 1)
      }
    } else {
      const s = sheets.find((sh) => sh.mode === target.mode)
      if (s) {
        setChosen(chosenOf(s))
        setCursor({ row: s.rows[0]?.row ?? -1, c: 0, index: 0 })
        setMade({ sel: emptySelection, sheets })
        setTabFocus({ seq: target.seq, id: sheetTabId(s) })
      }
    }
  }
  useEffect(() => {
    if (target === null) return
    const targetMode = target.kind === 'mode' ? target.mode : (sheetWithRow(sheets, target.row)?.mode ?? null)
    if (targetMode !== null && sheets.some((s) => s.mode === targetMode)) onMode?.(targetMode)
    targetReached()
  }, [target, sheets, targetReached, onMode])
  // The tab of the mode «Ir» went to takes the focus once it is painted selected.
  useEffect(() => {
    if (tabFocus === null) return
    document.getElementById(tabFocus.id)?.focus()
  }, [tabFocus])

  // The rows of a mode this controller doesn't run, with why.
  const modeView = sheet?.mode != null ? view.modes[sheet.mode - 1] : undefined
  const notRun = useMemo(() => {
    const out = new Map<number, string>()
    for (const r of modeView?.rows ?? []) {
      if (r.row === null || r.supported) continue
      out.set(r.row, r.reason ? t.sheet.marks.notRun(rowReasonText(t, r.reason)) : t.sheet.marks.legendNotRun)
    }
    return out
  }, [modeView, t])

  // The rows whose output the controller is sending, while it runs this profile in this sheet's mode. Otherwise what it sends
  // isn't looked at.
  const lit = modeView !== undefined && controllerMode === modeView.n
  const active = useTelemetrySelection(useTelemetrySource(), lit ? activeKey : nothingActive)
  const live = useMemo(() => {
    const out = new Set<number>()
    if (!lit || active === '') return out
    const sending = new Set(active.split(' '))
    for (const r of modeView?.rows ?? []) if (r.row !== null && r.output !== null && sending.has(r.output)) out.add(r.row)
    return out
  }, [lit, active, modeView])

  // The review's findings on this sheet's rows. A row this controller doesn't run is left out: its own mark (`notRun`) says
  // it, with the same reason.
  const findings = view.findings
  const issues = useMemo(() => {
    const out = new Map<number, RowIssue[]>()
    const rows = new Set(sheet?.rows.map((r) => r.row))
    for (const f of findings) {
      if (f.cell_row === null || !rows.has(f.cell_row) || f.code === 'row_not_runnable') continue
      const { what, why } = findingText(t, f, kind)
      const issue: RowIssue = { severity: f.severity, col: findingColumn(f), text: t.sheet.marks.finding(t.review[f.severity], what, why) }
      out.set(f.cell_row, [...(out.get(f.cell_row) ?? []), issue])
    }
    return out
  }, [findings, sheet, t, kind])

  if (!sheet) return null

  // What the toolbar acts on: the selected rows, or the row of the active cell.
  const r = placeOf(cursor, order)
  const targets = selection.rows.length > 0 ? [...selection.rows].sort((a, b) => a - b) : r >= 0 ? [order[r]] : []
  const fileNameIn = (rows: readonly number[]) => sheet.rows.some((sr) => sr.file_name_row && rows.includes(sr.row))
  const first = targets.length > 0 ? order.indexOf(targets[0]) : -1
  const last = targets.length > 0 ? order.indexOf(targets[targets.length - 1]) : -1
  const movable = targets.length > 0 && !fileNameIn(targets)
  // The file name's row stays where it is, right after the keyword's: the core refuses a row put before it or moved over it.
  const isFileName = (index: number) => sheet.rows[index]?.file_name_row === true
  // The active cell, if it can be edited: not a row number, nor the file name.
  const editable = r >= 0 && cursor.c !== FIRST_COLUMN && !(cursor.c === 0 && isFileName(r))

  /** After an edit from here: the active cell and the selection on the rows of the new view. */
  const after = (v: ProfileView | null, next: { cursor?: Cursor; rows?: number[] }) => {
    if (!v) return
    if (next.cursor) setCursor(next.cursor)
    const sel: RowSelection = next.rows ? { rows: next.rows, anchor: next.rows[0] ?? null } : emptySelection
    setMade({ sel, sheets: v.sheets })
  }
  const block = (start: number, length: number) => Array.from({ length }, (_, i) => start + i)

  const moveUp = async () => {
    const before = order[first - 1]
    const v = await run({ type: 'move_rows', rows: targets, before })
    const rows = block(before, targets.length)
    after(v, { cursor: { row: rows[0], c: cursor.c, index: first - 1 }, rows: selection.rows.length > 0 ? rows : undefined })
  }
  const moveDown = async () => {
    const before = order[last + 1] + 1
    const v = await run({ type: 'move_rows', rows: targets, before })
    const rows = block(before - targets.length, targets.length)
    after(v, { cursor: { row: rows[0], c: cursor.c, index: first + 1 }, rows: selection.rows.length > 0 ? rows : undefined })
  }
  const insert = async () => {
    const at = targets[targets.length - 1]
    const same = (s: SheetView) => (sheet.mode !== null ? s.mode === sheet.mode : s.index === sheet.index)
    // The rows it is made on: an edit ahead of it (a cell) may have changed them since it was asked for.
    let rowsBefore = sheet.rows
    const v = await run({ type: 'insert_row', after: at }, (on) => {
      rowsBefore = on?.sheets.find(same)?.rows ?? rowsBefore
    })
    // The core may put the row before the blank line that ends the sheet, not after it (`insertedRow`): the cursor goes to
    // the row it added, found in the new view.
    const rowsAfter = v?.sheets.find(same)?.rows ?? []
    const added = insertedRow(rowsBefore, rowsAfter, at)
    if (added === null) return
    after(v, { cursor: { row: added, c: Math.max(cursor.c, 0), index: rowsAfter.findIndex((r) => r.row === added) } })
  }
  const deleteRows = async (rows: number[]) => {
    const fileName = sheet.rows.find((sr) => sr.file_name_row && rows.includes(sr.row))
    if (fileName !== undefined) {
      // Delete with the file name's row among the selected ones: not sent, and why.
      inform((t) => t.errors.cause.grid.protected_cell(`A${fileName.row}`))
      return
    }
    const firstAt = order.indexOf([...rows].sort((a, b) => a - b)[0])
    const v = await run({ type: 'delete_rows', rows })
    after(v, { cursor: { row: -1, c: cursor.c, index: firstAt } })
  }

  const tabLabel = sheet.kind === 'preferences' ? t.sheet.preferences : sheet.mode !== null ? `${t.editor.mode(sheet.mode)}${sheet.name === '' ? '' : ` · ${sheet.name}`}` : sheet.name

  return (
    <div className="grid gap-3">
      <p className="help">{t.sheet.help}</p>
      {readOnly && (
        <p id={readOnlyNoteId} className="rounded-lg bg-pending-surface px-4 py-2.5 text-sm font-medium text-pending-text">
          {t.sheet.readOnly}
        </p>
      )}
      <SheetTabs
        sheets={sheets}
        modes={view.modes}
        selected={place}
        onSelect={showSheet}
        onSelectMode={showMode}
        controllerMode={controllerMode}
        flaws={flaws}
        panelId={PANEL_ID}
      />
      <div role="tabpanel" id={PANEL_ID} aria-labelledby={sheetTabId(sheet)} className="grid gap-2">
        {sheet.kind === 'other' && <p className="text-sm text-muted-foreground">{t.sheet.otherSheet}</p>}
        {modeView !== undefined && <ModeStateNotice state={modeView.state} />}
        <SheetToolbar
          readOnly={readOnly}
          readOnlyNoteId={readOnlyNoteId}
          canEdit={editable}
          canInsert={targets.length > 0 && !isFileName(last + 1)}
          canDelete={movable}
          canMoveUp={movable && first > 0 && !isFileName(first - 1)}
          canMoveDown={movable && last >= 0 && last < order.length - 1 && !isFileName(last + 1)}
          onEdit={() => grid.current?.editActive()}
          onInsert={() => void insert()}
          onDelete={() => void deleteRows(targets)}
          onMoveUp={() => void moveUp()}
          onMoveDown={() => void moveDown()}
          selected={selection.rows.length}
        />
        {notRun.size > 0 && (
          <p className="flex items-center gap-1.5 text-sm">
            <Ban aria-hidden="true" className="size-4 shrink-0 text-pending-text" />
            {t.sheet.marks.legendNotRun}
          </p>
        )}
        <SheetGrid
          handle={grid}
          sheet={sheet}
          sheets={sheets}
          rowsMoved={rowsMoved}
          label={tabLabel}
          vocabulary={vocabulary}
          readOnly={readOnly}
          rowsMoving={rowsMoving}
          rowsMayMove={rowsMayMove}
          onNotConfirmed={() => inform((t) => t.sheet.rowsMoving.confirmAgain)}
          // What was typed is nowhere else: behind an error, it waits for it to be closed.
          onLost={(why, cell, text) => inform((t) => t.sheet.rowsMoving[why](cell, text), true)}
          stillOpen={() => isOnScreen(view)}
          onSheet={followSheet}
          cursor={cursor}
          onCursor={setCursor}
          selection={selection}
          onSelection={setSelection}
          focusSeq={focusSeq}
          notRun={notRun}
          live={live}
          issues={issues}
          readOnlyNoteId={readOnlyNoteId}
          edit={run}
          deleteRows={(rows) => void deleteRows(rows)}
        />
      </div>
    </div>
  )
}
