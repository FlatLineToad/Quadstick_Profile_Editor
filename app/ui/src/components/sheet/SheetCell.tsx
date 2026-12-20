// Adapted from qsprofiles/ui/src/editor/Cell.tsx (2026-12-09): the app's texts, its vocabulary (each word says whether this
// controller runs it), a cell that cannot be edited (the file name, which the app manages), and the review's severities and
// icons for a finding in the cell.
//
// One cell of the sheet: its text, or the field that edits it. Its accessible name says its column, its CSV row and what it
// holds. The text is the profile's (a third party's): it is shown as text, never as HTML. A cell with a finding of the review
// is marked with the icon of its severity (not only a colour) and a description that names it; a serious one also makes it
// `aria-invalid`.
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref } from 'react'
import { Lock } from 'lucide-react'
import { cn } from 'cn'
import type { Severity } from '@/api/generated/Severity'
import type { VocabWord } from '@/api/generated/VocabWord'
import { SEVERITY_ICON } from '@/components/severity'
import { useTexts } from '@/i18n/state'
import { Autocomplete } from './Autocomplete'

/** A finding of the review in a cell: its severity (the worst, if there are more) and the element that says what it is. */
export interface CellIssue {
  severity: Severity
  noteId: string
}

/** Where the active cell goes after a commit: down (Enter), right (Tab), left (Shift+Tab), or nowhere. */
export type Move = 'down' | 'right' | 'left' | 'stay'

/** How the editing of a cell started: with Enter, F2 or a double click (the text is selected), or with a typed key. */
export interface EditStart {
  initial: string
  selectAll: boolean
}

interface CellProps {
  row: number
  letter: string
  value: string
  active: boolean
  editing: EditStart | null
  words: readonly VocabWord[]
  /** The words this controller doesn't run are marked in the suggestions. */
  markNotRun: boolean
  /** The cell can't be edited (the file name); `noteId` names the element that says why. */
  locked?: { noteId: string }
  issue?: CellIssue
  cellRef: Ref<HTMLTableCellElement>
  onFocus(): void
  onStartEdit(): void
  /**
   * The value to commit and where the active cell goes; `blur`: the focus left on its own, it is not moved. `false`: not
   * committed (an edit that renumbers rows is under way), the field stays with its text.
   */
  onCommit(value: string, move: Move | 'blur'): boolean
  onCancel(): void
  /** What the field holds, at each change: the grid keeps it, to open the field again on another row with it. */
  onDraft(value: string): void
}

export function SheetCell({ row, letter, value, active, editing, words, markNotRun, locked, issue, cellRef, onFocus, onStartEdit, onCommit, onCancel, onDraft }: CellProps) {
  const t = useTexts()
  const g = t.sheet.grid
  const Mark = issue ? SEVERITY_ICON[issue.severity] : null
  const describedBy = [locked?.noteId, issue?.noteId].filter((x) => x !== undefined).join(' ')
  return (
    <td
      ref={cellRef}
      role="gridcell"
      // While it is edited, the field inside has its own name.
      aria-label={editing !== null ? undefined : locked ? g.readOnlyCell(letter, row, value) : g.cell(letter, row, value)}
      aria-readonly={locked ? true : undefined}
      aria-invalid={issue?.severity === 'serious' ? true : undefined}
      aria-describedby={describedBy === '' ? undefined : describedBy}
      tabIndex={active ? 0 : -1}
      onFocus={(e) => {
        if (e.target === e.currentTarget) onFocus()
      }}
      onDoubleClick={onStartEdit}
      className={cn(
        'relative h-8 max-w-56 border-r border-b px-0 py-0 font-mono text-sm focus-visible:-outline-offset-2',
        editing === null && 'truncate px-1.5',
        locked && 'bg-muted pr-6 text-muted-foreground',
        issue && editing === null && (locked ? 'pr-11' : 'pr-5'),
        issue?.severity === 'serious' && 'bg-error-surface text-error-text',
        issue?.severity === 'warning' && 'bg-pending-surface text-pending-text',
      )}
    >
      {editing === null ? value : (
        <CellEditor row={row} letter={letter} start={editing} words={words} markNotRun={markNotRun} onCommit={onCommit} onCancel={onCancel} onDraft={onDraft} />
      )}
      {/* The cell that can't be edited says so with a mark, not only a colour. */}
      {locked && <Lock aria-hidden="true" className="pointer-events-none absolute top-2 right-1.5 size-3.5" />}
      {Mark && editing === null && (
        // Beside the lock in the file name's cell (a finding about the file name), in the corner elsewhere.
        <Mark
          aria-hidden="true"
          data-issue-mark={issue!.severity}
          className={cn('pointer-events-none absolute size-3.5', locked ? 'top-2 right-6' : 'top-1 right-1')}
        />
      )}
    </td>
  )
}

interface CellEditorProps {
  row: number
  letter: string
  start: EditStart
  words: readonly VocabWord[]
  markNotRun: boolean
  onCommit: CellProps['onCommit']
  onCancel(): void
  onDraft: CellProps['onDraft']
}

function CellEditor({ row, letter, start, words, markNotRun, onCommit, onCancel, onDraft }: CellEditorProps) {
  const t = useTexts()
  const [draft, setDraft] = useState(start.initial)
  // Once committed or cancelled, the field's own blur (when it leaves the page) is not a second commit. Nor is the blur of a
  // field taken off the page (its row went, or the field moved with it to another row): it is marked before it goes.
  const done = useRef(false)
  useLayoutEffect(() => {
    // (Set again on mounting: StrictMode takes it off and puts it back once.)
    done.current = false
    return () => {
      done.current = true
    }
  }, [])
  const finish = (f: () => boolean | void) => {
    if (done.current) return
    done.current = f() !== false
  }
  const change = (value: string) => {
    setDraft(value)
    onDraft(value)
  }
  /**
   * Commits `value`, which may be a word of the suggestions and not what was typed: the field holds it first, so that if the
   * edit can't go yet (the field stays open) it is that word that stays, not the letters typed to find it.
   */
  const take = (value: string, move: Move) => {
    if (value !== draft) change(value)
    finish(() => onCommit(value, move))
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>, chosen: string) => {
    if (e.key === 'Enter' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault()
      take(chosen, 'down')
    } else if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault()
      take(chosen, e.shiftKey ? 'left' : 'right')
    } else if (e.key === 'Escape') {
      e.preventDefault()
      // The grid's Esc (clear the selection) is not this one.
      e.stopPropagation()
      finish(onCancel)
    }
  }

  return (
    <Autocomplete
      label={t.sheet.grid.editLabel(letter, row)}
      listLabel={t.sheet.grid.suggestions(letter)}
      value={draft}
      words={words}
      markNotRun={markNotRun}
      selectAll={start.selectAll}
      onChange={change}
      onKey={onKey}
      onPick={(word) => take(word, 'stay')}
      onBlur={() => finish(() => onCommit(draft, 'blur'))}
    />
  )
}
