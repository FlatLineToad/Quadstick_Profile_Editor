// Adapted from qsprofiles/ui/src/editor/ListView.tsx (2026-12-09): the app's store and texts, a header with what each
// column means, the cell of the file name that can't be edited, the clipboard, the rows this controller doesn't run marked,
// the review's findings marked on their row number and their cell, and the row whose output the controller is sending lit
// up green. The active cell and the selection are kept by
// `SheetPanel`, which the toolbar shares.
//
// The rows of one sheet as a grid, like a spreadsheet: the columns A to L, the CSV row number at the start of each row, one
// tab stop (the active cell) and the arrows to move (`grid-nav.ts`). Enter or F2 edits a cell, Enter commits and moves down,
// Tab commits and moves right, Esc cancels. The row numbers select rows (click, Ctrl, Shift: `selection.ts`); Esc clears the
// selection and Delete removes the selected rows. Ctrl+C copies the selected rows (or the cell) as tab-separated text, and
// Ctrl+V pastes such a block from the active cell, in one edit. The browser sends copy and paste to where the visible text
// selection starts, or to the page with none, not to a focused cell that isn't editable: they are heard on the document, while
// the focus is on this grid and not in a cell's field (which keeps its own).
//
// Rows and cells are addressed by their CSV row (`SheetRow.row`), never by their place on the screen: that is what the core
// edits and what the problems refer to.
//
// The edits take turns in the store, one after the other: a cell can be opened and typed in while the one before is on its
// way, and its edit waits its turn. While an edit that can move the rows' numbers is on its way (an undo, rows added or
// taken out), a cell confirmed keeps its field open with its text, and a notice asks to confirm it again; if that edit
// moves the cell's row, the field goes with it (`followRow`).
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { Activity, Ban, Check } from 'lucide-react'
import { cn } from 'cn'
import type { GridOp } from '@/api/generated/GridOp'
import type { SheetView } from '@/api/generated/SheetView'
import type { SheetVocabulary } from '@/api/generated/SheetVocabulary'
import { SEVERITY_ICON, SEVERITY_TONE, worse } from '@/components/severity'
import { useTexts } from '@/i18n/state'
import { formatClipboard, parseClipboard } from './clipboard'
import { FIRST_COLUMN, nextCell } from './grid-nav'
import { clickRow, emptySelection, type Modifiers, type RowSelection } from './selection'
import { SheetCell, type EditStart, type Move } from './SheetCell'
import { COLUMNS, LETTERS, extraInputsUnused, followRow, isExtraInput, placeOf, type Cursor, type RowIssue } from './sheet-model'

interface SheetGridProps {
  sheet: SheetView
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

export function SheetGrid(props: SheetGridProps) {
  const { sheet, label, vocabulary, readOnly, rowsMoving, rowsMayMove, onNotConfirmed, cursor, onCursor, selection, onSelection, focusSeq, notRun, live, issues, readOnlyNoteId, edit, deleteRows } = props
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

  // An edit on its way changed the rows while a field was open (it was confirmed while they were moving, or is being typed
  // in): the field goes with its row, with what it holds, and the active cell with it.
  const sheetSeen = useRef(sheet)
  useLayoutEffect(() => {
    const before = sheetSeen.current
    sheetSeen.current = sheet
    const open = editingRef.current
    if (before === sheet || open === null) return
    const sameSheet = before.kind === sheet.kind && before.mode === sheet.mode && before.index === sheet.index
    const row = sameSheet ? followRow(before.rows, sheet.rows, open.row) : null
    if (row === null) {
      setEditing(null)
      return
    }
    if (row === open.row) return
    setEditing({ row, col: open.col, initial: draft.current, selectAll: false })
    const index = sheet.rows.findIndex((r) => r.row === row)
    onCursor({ row, c: open.col, index })
  }, [sheet, onCursor])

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
    grid.current?.querySelector<HTMLInputElement>('td input')?.focus()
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
    if (editing !== null || pos.r < 0 || pos.c === FIRST_COLUMN || !e.clipboardData) return
    e.preventDefault()
    if (readOnly) return
    const block = parseClipboard(e.clipboardData.getData('text/plain'))
    if (block.length === 0) return
    void edit({ type: 'paste', row: order[pos.r], col: pos.c, cells: block })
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

  const refFor = (row: number, c: number) => (el: HTMLElement | null) => {
    if (el) cells.current.set(key(row, c), el)
    else cells.current.delete(key(row, c))
  }

  const noteId = (what: string, row: number | string) => `${id}-${what}-${row}`
  const fileNameNote = `${id}-file-name`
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
            {sheet.rows.map((sr, index) => {
              const selected = selection.rows.includes(sr.row)
              const why = notRun.get(sr.row)
              const lit = live.has(sr.row)
              const found = issues.get(sr.row) ?? []
              const Found = found.length > 0 ? SEVERITY_ICON[found.map((n) => n.severity).reduce(worse)] : null
              const described = [
                why !== undefined && noteId('not-run', sr.row),
                found.length > 0 && noteId('finding', sr.row),
                lit && noteId('live', sr.row),
              ]
                .filter(Boolean)
                .join(' ')
              return (
                <tr key={sr.row} role="row" aria-selected={selected} className={cn(selected ? 'bg-selection' : lit && 'bg-success-surface')}>
                  <th
                    ref={refFor(sr.row, FIRST_COLUMN)}
                    role="rowheader"
                    scope="row"
                    aria-label={g.rowHeader(sr.row)}
                    aria-describedby={described || undefined}
                    tabIndex={pos.r === index && pos.c === FIRST_COLUMN ? 0 : -1}
                    onFocus={() => onCursor(at(index, FIRST_COLUMN))}
                    onMouseDown={(e) => e.shiftKey && e.preventDefault()}
                    onClick={(e) => onRowHeaderClick(e, index)}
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
                      {why !== undefined && <Ban aria-hidden="true" data-mark="not-run" className="size-3.5 text-pending-text" />}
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
                    const isEditing = editing !== null && editing.row === sr.row && editing.col === col
                    const locked = lockedAt(index, col)
                    const inCell = found.filter((n) => n.col === col)
                    return (
                      <SheetCell
                        key={letter}
                        row={sr.row}
                        letter={letter}
                        value={sr.cells[col] ?? ''}
                        active={pos.r === index && pos.c === col}
                        editing={isEditing ? editing : null}
                        words={vocabulary?.by_column[col] ?? []}
                        markNotRun={sheet.kind !== 'preferences' || col !== 0}
                        locked={locked ? { noteId: fileNameNote } : undefined}
                        issue={
                          inCell.length > 0
                            ? { severity: inCell.map((n) => n.severity).reduce(worse), noteId: noteId('finding', `${sr.row}-${col}`) }
                            : undefined
                        }
                        cellRef={refFor(sr.row, col)}
                        onFocus={() => onCursor(at(index, col))}
                        onStartEdit={() => startEdit(index, col, { initial: sr.cells[col] ?? '', selectAll: true })}
                        onCommit={(value, move) => commit(sr.row, col, value, move)}
                        onDraft={(value) => {
                          draft.current = value
                        }}
                        onCancel={cancel}
                      />
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {/* What the marks' descriptions say: hidden, read through `aria-describedby`. */}
      <div hidden>
        <span id={fileNameNote}>{g.fileName}</span>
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
