// Adapted from qsprofiles/ui/src/editor/ListView.tsx (2026-12-09): the app's store and texts, a header with what each
// column means, the cell of the file name that can't be edited, the clipboard, the rows this controller doesn't run marked,
// the review's findings marked on their row number and their cell, and the row whose output the controller is sending lit
// up green. The active cell and the selection are kept by
// `SheetPanel`, which the toolbar shares.
//
// The rows of one sheet as a grid, like a spreadsheet: the columns A to L, the CSV row number at the start of each row, one
// tab stop (the active cell) and the arrows to move (`grid-nav.ts`). Enter or F2 edits a cell (and so does «Editar celda», in
// the toolbar, through the grid's `handle`), Enter commits and moves down, Tab commits and moves right, Esc cancels. The row
// numbers select rows (click, Ctrl, Shift: `selection.ts`); Esc clears the selection and Delete removes the selected rows.
// Ctrl+C copies the selected rows (or the cell) as tab-separated text, and Ctrl+V pastes such a block from the active cell (from
// column A on a row number), in one edit. The browser sends copy and paste to where the visible text selection starts, or to
// the page with none, not to a focused cell that isn't editable: they are heard on the document, while the focus is on this
// grid and not in a cell's field (which keeps its own).
//
// Rows and cells are addressed by their CSV row (`SheetRow.row`), never by their place on the screen: that is what the core
// edits and what the problems refer to.
//
// The edits take turns in the store, one after the other: a cell can be opened and typed in while the one before is on its
// way, and its edit waits its turn. While an edit that can move the rows' numbers is on its way (an undo, rows added or
// taken out), a cell confirmed keeps its field open with its text, and a notice asks to confirm it again. A field still open
// when the rows change goes with its row: the same number if the edit moves none (the store's `rowsMoved`), the row with the
// same content if it can (`followRow`), in whatever sheet it is now. If its row is gone the field closes and a notice says what was
// typed. Leaving the sheet (another tab, the visual view) writes what the field holds, or says it couldn't.
//
// A row (`GridRow`) paints again only when something of its own changes: the cursor, the telemetry or an edit elsewhere leave
// the other rows as they are.
import { memo, useEffect, useEffectEvent, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type Ref } from 'react'
import { Activity, Ban, Check } from 'lucide-react'
import { cn } from 'cn'
import type { GridOp } from '@/api/generated/GridOp'
import type { SheetRow } from '@/api/generated/SheetRow'
import type { SheetView } from '@/api/generated/SheetView'
import type { SheetVocabulary } from '@/api/generated/SheetVocabulary'
import { SEVERITY_ICON, SEVERITY_TONE, worse } from '@/components/severity'
import { useTexts } from '@/i18n/state'
import { formatClipboard, parseClipboard } from './clipboard'
import { FIRST_COLUMN, nextCell } from './grid-nav'
import { clickRow, emptySelection, type Modifiers, type RowSelection } from './selection'
import { SheetCell, type EditStart, type Move } from './SheetCell'
import { COLUMNS, LETTERS, extraInputsUnused, followRow, isExtraInput, placeOf, sameRow, sheetWithRow, type Cursor, type RowIssue } from './sheet-model'

/** What the panel asks of the grid. */
export interface SheetGridHandle {
  /** Opens the active cell for editing, like F2. Nothing on a row number, a locked cell or the mock-up. */
  editActive(): void
}

/** Why what a field held was not written: its row is gone, or the sheet was left while the rows were changing. */
export type LostText = 'rowGone' | 'notWritten'

interface SheetGridProps {
  handle: Ref<SheetGridHandle>
  sheet: SheetView
  /** All the sheets of the profile: a field still open follows its row to the sheet it is in now. */
  sheets: readonly SheetView[]
  /** The store's `rowsMoved` for `sheets`: the same as in the view before, the rows have the same numbers. */
  rowsMoved: number
  /** The name of the sheet, as its tab says it. */
  label: string
  vocabulary: SheetVocabulary | null
  /** Nothing can be changed (the mock-up). */
  readOnly: boolean
  /** An edit that can move the rows' numbers is on its way (the store's `rowsMoving`): the grid says it is busy. */
  rowsMoving: boolean
  /** The same, asked at the moment (a cell confirmed). */
  rowsMayMove(): boolean
  /** A cell confirmed while the rows are moving was not sent: its field stays open, and this says to confirm it again. */
  onNotConfirmed(): void
  /** What the field of `cell` («A5») held was not written, and the field is gone. */
  onLost(why: LostText, cell: string, text: string): void
  /** The profile on screen is still the one of `sheets`, asked at the moment (the sheet goes when another profile opens). */
  stillOpen(): boolean
  /** The open field's row is now in another sheet: that sheet has to be on screen. */
  onSheet(sheet: SheetView): void
  cursor: Cursor
  onCursor(next: Cursor): void
  selection: RowSelection
  onSelection(next: RowSelection): void
  /** Changes when the focus has to go to the active cell from outside («Editar en la hoja», «Ir» in the review). */
  focusSeq: number
  /** The rows this controller doesn't run, by CSV row, with what their mark says. */
  notRun: ReadonlyMap<number, string>
  /** The rows whose output the controller is sending now. */
  live: ReadonlySet<number>
  /** The review's findings on the sheet's rows, by CSV row. */
  issues: ReadonlyMap<number, readonly RowIssue[]>
  /** The id of the text that says the mock-up only shows the sheet. */
  readOnlyNoteId: string
  edit(op: GridOp): Promise<unknown>
  deleteRows(rows: number[]): void
}

/** The cell being edited: its CSV row and column, and how its field started. */
type Editing = EditStart & { row: number; col: number }

/** What a row asks of the grid. The object is the same for as long as the grid is there: it never makes a row paint again. */
interface RowActions {
  /** The focus reached this cell, or this row's number (`FIRST_COLUMN`). */
  focused(index: number, c: number): void
  headerClick(e: MouseEvent, index: number): void
  startEdit(index: number, col: number, start: EditStart): void
  commit(row: number, col: number, value: string, move: Move | 'blur'): boolean
  cancel(): void
  draft(value: string): void
  /** The element of a cell or a row number, when it appears and when it goes (`null`). */
  element(row: number, c: number, el: HTMLElement | null): void
}

const NO_ISSUES: readonly RowIssue[] = []
const noteIdOf = (base: string, what: string, row: number | string) => `${base}-${what}-${row}`
const fileNameNoteOf = (base: string) => `${base}-file-name`
const nameOf = (row: number, col: number) => `${LETTERS[col]}${row}`
const cellOf = (rows: readonly SheetRow[], row: number, col: number) => rows.find((r) => r.row === row)?.cells[col] ?? ''
const allRows = (sheets: readonly SheetView[]) => sheets.flatMap((s) => s.rows)

export function SheetGrid(props: SheetGridProps) {
  const { handle, sheet, sheets, rowsMoved, label, vocabulary, readOnly, rowsMoving, rowsMayMove, onNotConfirmed, onLost, stillOpen, onSheet, cursor, onCursor, selection, onSelection, focusSeq, notRun, live, issues, readOnlyNoteId, edit, deleteRows } = props
  const t = useTexts()
  const g = t.sheet.grid
  const id = useId()
  const order = sheet.rows.map((r) => r.row)
  // The cell being edited, also in a ref that changes at once (the events between two paints see it), and what its field holds.
  const [editing, setEditingState] = useState<Editing | null>(null)
  const editingRef = useRef<Editing | null>(null)
  const draft = useRef('')
  const setEditing = (next: Editing | null) => {
    editingRef.current = next
    setEditingState(next)
  }
  const grid = useRef<HTMLTableElement>(null)
  const cells = useRef(new Map<string, HTMLElement>())
  // Move the focus to the active cell after the next render (it moved, or an edit replaced the rows).
  const focusWanted = useRef(false)
  const focusSeen = useRef(0)
  // The focus is in the grid: if its cell disappears with a new view, it goes to the active cell.
  const inGrid = useRef(false)

  const r = placeOf(cursor, order)
  const pos = { r, c: cursor.c }
  const key = (row: number, c: number) => `${row}:${c}`
  const at = (index: number, c: number): Cursor => ({ row: order[index], c, index })
  const dims = () => ({ rows: order.length, columns: COLUMNS })
  const lockedAt = (index: number, col: number) => col === 0 && sheet.rows[index]?.file_name_row === true
  // Columns D to J are narrow while no row of this sheet uses them, and normal while one of them is being edited.
  const narrowInputs = extraInputsUnused(sheet.rows) && !(editing !== null && isExtraInput(editing.col))

  useEffect(() => {
    if (focusSeq !== focusSeen.current) {
      focusSeen.current = focusSeq
      focusWanted.current = true
    }
    if (pos.r < 0 || editing !== null) return
    const el = cells.current.get(key(order[pos.r], pos.c))
    if (!el) return
    const lost = inGrid.current && !grid.current?.contains(document.activeElement)
    if (focusWanted.current || lost) el.focus({ preventScroll: false })
    focusWanted.current = false
  })

  /**
   * The sheet `rows` is left with a field still open (it was confirmed while the rows were moving): what it holds is written,
   * or said if it still can't be.
   */
  const leaveField = (rows: readonly SheetRow[]) => {
    const open = editingRef.current
    if (open === null) return
    const text = draft.current
    setEditing(null)
    if (text === cellOf(rows, open.row, open.col)) return
    if (rowsMayMove()) onLost('notWritten', nameOf(open.row, open.col), text)
    else void edit({ type: 'set_cell', row: open.row, col: open.col, value: text })
  }

  // What was on screen before this render, to know what happened to the sheet of a field still open.
  const seen = useRef({ sheet, sheets, rowsMoved })
  const sheetChanged = useEffectEvent(() => {
    const before = seen.current
    seen.current = { sheet, sheets, rowsMoved }
    const open = editingRef.current
    if (open === null || before.sheet === sheet) return
    // The same profile and another sheet of it: its tab was chosen.
    if (before.sheets === sheets) {
      leaveField(before.sheet.rows)
      return
    }
    // An edit on its way changed the profile while the field was open (it was confirmed while the rows were moving, or is being
    // typed in): the field goes with its row, with what it holds, and the active cell with it. Looked for in the whole file: a
    // row can change sheet (a cell that starts or ends a mode) and a sheet can change number (a mode taken out before it).
    const row = before.rowsMoved === rowsMoved ? open.row : followRow(allRows(before.sheets), allRows(sheets), open.row)
    const now = row === null ? undefined : sheetWithRow(sheets, row)
    if (row === null || now === undefined) {
      // Its row is gone: never the one now in its place.
      const text = draft.current
      setEditing(null)
      if (text !== cellOf(before.sheet.rows, open.row, open.col)) onLost('rowGone', nameOf(open.row, open.col), text)
      return
    }
    if (row === open.row && now === sheet) return
    if (now !== sheet) {
      seen.current.sheet = now
      onSheet(now)
    }
    setEditing({ row, col: open.col, initial: draft.current, selectAll: false })
    onCursor({ row, c: open.col, index: now.rows.findIndex((r) => r.row === row) })
  })
  useLayoutEffect(() => {
    sheetChanged()
  }, [sheet, sheets, rowsMoved])

  // The visual view, or another screen: what the field holds is written too. Not if it is another profile's turn.
  const leaveGrid = useEffectEvent(() => {
    if (stillOpen()) leaveField(sheet.rows)
  })
  useLayoutEffect(() => () => leaveGrid(), [])

  const moveTo = (next: Cursor) => {
    onCursor(next)
    focusWanted.current = true
  }

  const select = (row: number, mods: Modifiers) => onSelection(clickRow(selection, row, mods, order))

  const startEdit = (index: number, col: number, start: EditStart) => {
    // A field still open (confirmed while the rows were moving) keeps what it holds: no other cell opens over it.
    if (readOnly || editingRef.current !== null || col === FIRST_COLUMN || lockedAt(index, col)) return
    onCursor(at(index, col))
    draft.current = start.initial
    setEditing({ row: order[index], col, ...start })
  }

  const focusField = () => grid.current?.querySelector<HTMLInputElement>('td input')?.focus()

  useImperativeHandle(handle, () => ({
    editActive() {
      if (editingRef.current !== null) focusField()
      else if (pos.r >= 0) startEdit(pos.r, pos.c, { initial: sheet.rows[pos.r].cells[pos.c] ?? '', selectAll: true })
    },
  }))

  /**
   * Commits an edit, which waits its turn in the store. `false` (the field stays open with its text, and a notice says to
   * confirm it again) while an edit that can move the rows' numbers is on its way: its row number could be another row's.
   */
  const commit = (row: number, col: number, value: string, move: Move | 'blur'): boolean => {
    // From a field that is no longer the one open (it moved with its row): nothing to do.
    const open = editingRef.current
    if (open === null || open.row !== row || open.col !== col) return true
    if (rowsMayMove()) {
      onNotConfirmed()
      return false
    }
    setEditing(null)
    const index = order.indexOf(row)
    if (move !== 'blur') {
      const keyOf = { down: 'ArrowDown', right: 'ArrowRight', left: 'ArrowLeft', stay: '' }[move]
      const next = nextCell({ r: index, c: col }, { key: keyOf, ctrl: false }, dims())
      moveTo(next ? at(next.r, Math.max(next.c, 0)) : at(index, col))
    }
    const old = sheet.rows[index]?.cells[col] ?? ''
    if (value !== old) void edit({ type: 'set_cell', row, col, value })
    return true
  }

  // A field confirmed while the rows were moving stays open: the focus that comes back to the grid goes to it, so no key
  // typed on a cell is lost while it is open.
  const onGridFocus = (e: FocusEvent<HTMLTableElement>) => {
    inGrid.current = true
    if (editingRef.current === null || e.target instanceof HTMLInputElement) return
    focusField()
  }

  const cancel = () => {
    setEditing(null)
    focusWanted.current = true
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTableElement>) => {
    if (editing !== null || pos.r < 0 || e.target instanceof HTMLInputElement) return
    const row = order[pos.r]
    const next = e.altKey || e.metaKey ? null : nextCell(pos, { key: e.key, ctrl: e.ctrlKey }, dims())
    if (next) {
      e.preventDefault()
      moveTo(at(next.r, next.c))
      return
    }
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey
    if (pos.c === FIRST_COLUMN && (e.key === ' ' || e.key === 'Enter')) {
      e.preventDefault()
      select(row, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey })
    } else if (e.key === ' ' && e.shiftKey && !e.altKey) {
      e.preventDefault()
      select(row, { ctrl: e.ctrlKey, shift: false })
    } else if ((e.key === 'Enter' || e.key === 'F2') && plain && !e.shiftKey) {
      e.preventDefault()
      startEdit(pos.r, pos.c, { initial: sheet.rows[pos.r].cells[pos.c] ?? '', selectAll: true })
    } else if (e.key === 'Escape' && selection.rows.length > 0) {
      e.preventDefault()
      onSelection(emptySelection)
    } else if (e.key === 'Delete' && selection.rows.length > 0) {
      e.preventDefault()
      if (!readOnly) deleteRows(selection.rows)
    } else if (e.key.length === 1 && plain && pos.c !== FIRST_COLUMN) {
      // Typing on a cell starts editing it with that character, as in a spreadsheet.
      e.preventDefault()
      startEdit(pos.r, pos.c, { initial: e.key, selectAll: false })
    }
  }

  // The clipboard: the selected rows (or, with none, the active cell, or the row of the active row number) as text separated
  // by tabs, the way a spreadsheet takes it; a block pasted on a cell goes from there, in one edit.
  const onCopy = useEffectEvent((e: ClipboardEvent) => {
    if (editing !== null || pos.r < 0 || !e.clipboardData) return
    const rowsCopied =
      selection.rows.length > 0 ? sheet.rows.filter((sr) => selection.rows.includes(sr.row))
      : pos.c === FIRST_COLUMN ? [sheet.rows[pos.r]]
      : null
    const block = rowsCopied ? rowsCopied.map((sr) => LETTERS.map((_, c) => sr.cells[c] ?? '')) : [[sheet.rows[pos.r].cells[pos.c] ?? '']]
    e.preventDefault()
    e.clipboardData.setData('text/plain', formatClipboard(block))
  })

  const onPaste = useEffectEvent((e: ClipboardEvent) => {
    if (editing !== null || pos.r < 0 || !e.clipboardData) return
    e.preventDefault()
    if (readOnly) return
    const block = parseClipboard(e.clipboardData.getData('text/plain'))
    if (block.length === 0) return
    // On a row number, from its column A: whole rows copied from here come with the twelve columns.
    void edit({ type: 'paste', row: order[pos.r], col: Math.max(pos.c, 0), cells: block })
  })

  // Heard on the document (see the top of the file): only while the focus is on a cell or row number of this grid.
  useEffect(() => {
    const ours = (e: ClipboardEvent) => {
      const focused = document.activeElement
      return !e.defaultPrevented && focused !== null && !(focused instanceof HTMLInputElement) && grid.current?.contains(focused) === true
    }
    const copy = (e: ClipboardEvent) => {
      if (ours(e)) onCopy(e)
    }
    const paste = (e: ClipboardEvent) => {
      if (ours(e)) onPaste(e)
    }
    document.addEventListener('copy', copy)
    document.addEventListener('paste', paste)
    return () => {
      document.removeEventListener('copy', copy)
      document.removeEventListener('paste', paste)
    }
  }, [])

  const onRowHeaderClick = (e: MouseEvent, index: number) => {
    select(order[index], { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey })
    moveTo(at(index, FIRST_COLUMN))
  }

  // What the rows call, through an object that never changes: it goes to the functions of the last render on screen.
  const handlers: RowActions = {
    focused: (index, c) => onCursor(at(index, c)),
    headerClick: onRowHeaderClick,
    startEdit,
    commit,
    cancel,
    draft: (value) => {
      draft.current = value
    },
    element: (row, c, el) => {
      if (el) cells.current.set(key(row, c), el)
      else cells.current.delete(key(row, c))
    },
  }
  const latest = useRef(handlers)
  useLayoutEffect(() => {
    latest.current = handlers
  })
  const [actions] = useState<RowActions>(() => ({
    focused: (...a) => latest.current.focused(...a),
    headerClick: (...a) => latest.current.headerClick(...a),
    startEdit: (...a) => latest.current.startEdit(...a),
    commit: (...a) => latest.current.commit(...a),
    cancel: () => latest.current.cancel(),
    draft: (...a) => latest.current.draft(...a),
    element: (...a) => latest.current.element(...a),
  }))

  const noteId = (what: string, row: number | string) => noteIdOf(id, what, row)
  const meanings = [
    { text: t.sheet.columns.output, span: 1 },
    { text: t.sheet.columns.function, span: 1 },
    { text: t.sheet.columns.inputs, span: 8 },
    { text: t.sheet.columns.notes, span: 1 },
    { text: t.sheet.columns.action, span: 1 },
  ]
  const isMode = sheet.kind === 'mode'

  return (
    <div className="grid gap-2">
      <p id={`${id}-help`} className="help">
        {g.help}
      </p>
      <div className="overflow-x-auto rounded-md border bg-card">
        <table
          ref={grid}
          role="grid"
          aria-label={g.label(label)}
          aria-describedby={readOnly ? `${id}-help ${readOnlyNoteId}` : `${id}-help`}
          aria-multiselectable={true}
          aria-readonly={readOnly || undefined}
          aria-busy={rowsMoving}
          onKeyDown={onKeyDown}
          onFocus={onGridFocus}
          onBlur={(e) => {
            const target = e.target
            const to = e.relatedTarget
            // A cell that leaves the page (its row deleted) takes the focus with it: that is not leaving the grid.
            queueMicrotask(() => {
              if ((to !== null || target.isConnected) && !grid.current?.contains(document.activeElement)) inGrid.current = false
            })
          }}
          className="border-separate border-spacing-0 text-left"
        >
          <thead>
            <tr role="row">
              <th
                role="columnheader"
                scope="col"
                rowSpan={isMode ? 2 : 1}
                className="sticky left-0 z-10 border-r border-b bg-muted px-2 py-1 text-xs font-medium text-muted-foreground"
              >
                {g.rowColumn}
              </th>
              {LETTERS.map((l, col) => {
                const narrow = narrowInputs && isExtraInput(col)
                return (
                  <th
                    key={l}
                    role="columnheader"
                    scope="col"
                    aria-label={g.column(l)}
                    data-narrow={narrow ? 'true' : undefined}
                    className={cn('border-r border-b bg-muted px-1.5 py-1 text-xs font-semibold', narrow ? 'w-8 min-w-8' : 'min-w-24')}
                  >
                    {l}
                  </th>
                )
              })}
            </tr>
            {/* What each column of a mode holds, under its letter. The other sheets (preferences) use the columns for other things. */}
            {isMode && (
              <tr role="row">
                {meanings.map((m) => (
                  <th key={m.text} role="columnheader" scope="colgroup" colSpan={m.span} className="border-r border-b bg-muted px-1.5 py-1 text-xs font-medium text-muted-foreground">
                    {m.text}
                  </th>
                ))}
              </tr>
            )}
          </thead>
          <tbody>
            {sheet.rows.map((sr, index) => (
              <GridRow
                key={sr.row}
                sr={sr}
                index={index}
                activeColumn={pos.r === index ? pos.c : null}
                editing={editing !== null && editing.row === sr.row ? editing : null}
                selected={selection.rows.includes(sr.row)}
                notRun={notRun.has(sr.row)}
                lit={live.has(sr.row)}
                found={issues.get(sr.row) ?? NO_ISSUES}
                vocabulary={vocabulary}
                preferences={sheet.kind === 'preferences'}
                idBase={id}
                actions={actions}
              />
            ))}
          </tbody>
        </table>
      </div>
      {/* What the marks' descriptions say: hidden, read through `aria-describedby`. */}
      <div hidden>
        <span id={fileNameNoteOf(id)}>{g.fileName}</span>
        {[...notRun].map(([row, why]) => (
          <span key={row} id={noteId('not-run', row)}>
            {why}
          </span>
        ))}
        {[...issues].flatMap(([row, found]) => [
          <span key={row} id={noteId('finding', row)}>
            {found.map((n) => n.text).join(' ')}
          </span>,
          ...LETTERS.flatMap((_, col) => {
            const inCell = found.filter((n) => n.col === col)
            return inCell.length === 0 ? [] : [
                <span key={`${row}-${col}`} id={noteId('finding', `${row}-${col}`)}>
                  {inCell.map((n) => n.text).join(' ')}
                </span>,
              ]
          }),
        ])}
        {[...live].map((row) => (
          <span key={row} id={noteId('live', row)}>
            {t.sheet.marks.live}
          </span>
        ))}
      </div>
      {sheet.rows.length === 0 && <p className="text-muted-foreground">{g.noRows}</p>}
    </div>
  )
}

interface GridRowProps {
  sr: SheetRow
  /** Its place in the sheet, from 0. */
  index: number
  /** The column of the active cell, if it is in this row (`FIRST_COLUMN`: its number). */
  activeColumn: number | null
  /** The cell being edited, if it is in this row. */
  editing: Editing | null
  selected: boolean
  /** The controller doesn't run it: it carries the mark, and its description (by id) says why. */
  notRun: boolean
  /** The controller is sending its output now. */
  lit: boolean
  found: readonly RowIssue[]
  vocabulary: SheetVocabulary | null
  /** It is in the `Preferences` sheet, whose column A isn't an output. */
  preferences: boolean
  /** What the ids of the notes begin with (`noteIdOf`). */
  idBase: string
  actions: RowActions
}

/** Every view brings its rows as new objects: a row that holds the same is the same one. */
const sameRowProps = (a: GridRowProps, b: GridRowProps) =>
  (Object.keys(b) as (keyof GridRowProps)[]).every((k) =>
    k === 'sr' ? a.sr.row === b.sr.row && a.sr.file_name_row === b.sr.file_name_row && sameRow(a.sr, b.sr) : Object.is(a[k], b[k]),
  )

const GridRow = memo(function GridRow({ sr, index, activeColumn, editing, selected, notRun, lit, found, vocabulary, preferences, idBase, actions }: GridRowProps) {
  const t = useTexts()
  const g = t.sheet.grid
  const noteId = (what: string, row: number | string) => noteIdOf(idBase, what, row)
  const Found = found.length > 0 ? SEVERITY_ICON[found.map((n) => n.severity).reduce(worse)] : null
  const described = [notRun && noteId('not-run', sr.row), found.length > 0 && noteId('finding', sr.row), lit && noteId('live', sr.row)]
    .filter(Boolean)
    .join(' ')
  return (
    <tr role="row" aria-selected={selected} className={cn(selected ? 'bg-selection' : lit && 'bg-success-surface')}>
      <th
        ref={(el) => actions.element(sr.row, FIRST_COLUMN, el)}
        role="rowheader"
        scope="row"
        aria-label={g.rowHeader(sr.row)}
        aria-describedby={described || undefined}
        tabIndex={activeColumn === FIRST_COLUMN ? 0 : -1}
        onFocus={() => actions.focused(index, FIRST_COLUMN)}
        onMouseDown={(e) => e.shiftKey && e.preventDefault()}
        onClick={(e) => actions.headerClick(e, index)}
        className={cn(
          'sticky left-0 z-10 cursor-pointer border-r border-b px-1.5 py-1 text-right font-mono text-xs tabular-nums select-none focus-visible:-outline-offset-2',
          selected ? 'bg-selection font-semibold'
          : lit ? 'border-l-4 border-l-active bg-success-surface font-semibold text-success-text'
          : 'bg-muted text-muted-foreground',
        )}
      >
        <span className="inline-flex items-center gap-1">
          {/* Selected, not run and being sent: each one has a mark, not only another colour. */}
          <span className="inline-flex size-3.5">{selected && <Check aria-hidden="true" className="size-3.5" />}</span>
          {notRun && <Ban aria-hidden="true" data-mark="not-run" className="size-3.5 text-pending-text" />}
          {Found && (
            <Found
              aria-hidden="true"
              data-mark="finding"
              className={cn('size-3.5', SEVERITY_TONE[found.map((n) => n.severity).reduce(worse)])}
            />
          )}
          {lit && <Activity aria-hidden="true" data-mark="live" className="size-3.5" />}
          {sr.row}
        </span>
      </th>
      {LETTERS.map((letter, col) => {
        const inCell = found.filter((n) => n.col === col)
        return (
          <SheetCell
            key={letter}
            row={sr.row}
            letter={letter}
            value={sr.cells[col] ?? ''}
            active={activeColumn === col}
            editing={editing !== null && editing.col === col ? editing : null}
            words={vocabulary?.by_column[col] ?? []}
            markNotRun={!preferences || col !== 0}
            locked={sr.file_name_row && col === 0 ? { noteId: fileNameNoteOf(idBase) } : undefined}
            issue={
              inCell.length > 0
                ? { severity: inCell.map((n) => n.severity).reduce(worse), noteId: noteId('finding', `${sr.row}-${col}`) }
                : undefined
            }
            cellRef={(el) => actions.element(sr.row, col, el)}
            onFocus={() => actions.focused(index, col)}
            onStartEdit={() => actions.startEdit(index, col, { initial: sr.cells[col] ?? '', selectAll: true })}
            onCommit={(value, move) => actions.commit(sr.row, col, value, move)}
            onDraft={actions.draft}
            onCancel={actions.cancel}
          />
        )
      })}
    </tr>
  )
}, sameRowProps)
