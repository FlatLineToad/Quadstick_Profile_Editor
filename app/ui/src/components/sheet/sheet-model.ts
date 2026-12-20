// What the sheet's pieces share and isn't a component: its columns, where its active cell is, its tabs' ids, where a finding is,
// which row «Insertar fila» added and where a row went after an edit, if it is still there.
import type { Finding } from '@/api/generated/Finding'
import type { Severity } from '@/api/generated/Severity'
import type { SheetRow } from '@/api/generated/SheetRow'
import type { SheetView } from '@/api/generated/SheetView'
import { modeTabId } from '@/logic/view'

/** The columns of the sheet, A to L (the core's `COLUMNS`). */
export const COLUMNS = 12
export const LETTERS = Array.from({ length: COLUMNS }, (_, i) => String.fromCharCode(65 + i))

/**
 * Columns D to J: a row's 2nd to 8th input, for a QuadStick sequence. Few profiles use them, and our firmware skips those rows, so
 * a sheet where no row has anything there shows them narrow (`extraInputsUnused`). They can't go: K and L must stay K and L.
 */
export const EXTRA_INPUTS = { first: 3, last: 9 } as const
export const isExtraInput = (col: number) => col >= EXTRA_INPUTS.first && col <= EXTRA_INPUTS.last

/** Whether no row of the sheet has anything (spaces aside) in columns D to J: the sheet decides for all seven at once. */
export function extraInputsUnused(rows: readonly SheetRow[]): boolean {
  return rows.every((r) => r.cells.every((v, col) => !isExtraInput(col) || v.trim() === ''))
}

/** The active cell: its CSV row and column (`FIRST_COLUMN`: the row header), and its place in the sheet for when that row is gone. */
export interface Cursor {
  row: number
  c: number
  index: number
}

/** The place in the sheet of the active cell: its CSV row if it is still there, otherwise the place it had (or the last row). */
export function placeOf(cursor: Cursor, order: readonly number[]): number {
  if (order.length === 0) return -1
  const at = order.indexOf(cursor.row)
  return at >= 0 ? at : Math.min(Math.max(cursor.index, 0), order.length - 1)
}

/** The id of a sheet's tab: a mode's is the one the visual editor's tabs use (the mode buttons take the focus back to it). */
export const sheetTabId = (sheet: SheetView) => (sheet.mode !== null ? modeTabId(sheet.mode) : `sheet-tab-${sheet.index}`)

/** The sheet that has CSV row `row`, if any. */
export const sheetWithRow = (sheets: readonly SheetView[], row: number) => sheets.find((s) => s.rows.some((r) => r.row === row))

/** A finding of the review on a row of the sheet: its severity, its cell's column if it says (`findingColumn`), and what it says. */
export interface RowIssue {
  severity: Severity
  col: number | null
  text: string
}

/**
 * The column (from 0) a finding is in, when it says: a validator problem names its cell («C5»). The others are about a row
 * or a mode. `null` if it doesn't say, or the cell is past L.
 */
export function findingColumn(f: Finding): number | null {
  if (f.code !== 'validator') return null
  const letters = /^([A-Z]+)\d+$/.exec(f.problem.cell)?.[1]
  if (letters === undefined || letters.length !== 1) return null
  const col = letters.charCodeAt(0) - 65
  return col < COLUMNS ? col : null
}

const emptyRow = (r: SheetRow | undefined) => r !== undefined && r.cells.every((c) => c === '')
/** Whether two rows hold the same, whatever their numbers. */
export const sameRow = (a: SheetRow, b: SheetRow) => a.cells.length === b.cells.length && a.cells.every((v, i) => v === b.cells[i])

/**
 * The CSV row of the row «Insertar fila» added after row `asked`, from the sheet's rows before and after the edit; `null` if
 * the edit didn't add exactly one. The core may not put it right after `asked`: after the empty lines that end a sheet, it
 * goes before them (`insertion_point` in `sheet.rs`), never into the sheet's keyword, file-name and header rows. The rows
 * before and after only say that much up to a run of empty rows (the sheet shows `,` and an empty line alike): the new row
 * is somewhere in that run, and the core's rule says where.
 */
export function insertedRow(before: readonly SheetRow[], after: readonly SheetRow[], asked: number): number | null {
  const n = before.length
  if (after.length !== n + 1 || n === 0) return null
  // Where the rows can have gone in: after the rows that start the same and before the ones that end the same.
  let head = 0
  while (head < n && sameRow(before[head], after[head])) head++
  let tail = 0
  while (tail < n && sameRow(before[n - 1 - tail], after[n - tail])) tail++
  // The core's rule: back from `asked` over the empty rows of the sheet's body (from its keyword's row + 3).
  const body = before[0].row + 3
  let at = asked
  while (at >= body && emptyRow(before.find((r) => r.row === at))) at--
  const guess = before.findIndex((r) => r.row === at) + 1
  const k = Math.min(Math.max(guess, n - tail), head)
  return after[k].row
}

/**
 * Where row `row` of `before` is in `after`, the same rows after an edit that may have added, taken out or moved some (an
 * undo): the CSV row of the same row, matched by what it holds (the longest common run of the two lists). A row that changed
 * is placed by its neighbours: in the place it had between the rows matched around it. A row with nothing equal around it,
 * but equal to a single row left over in `after`, moved there. `null` if the row was taken out (there are fewer rows than
 * before between its neighbours: never the neighbour's number), or if `row` is not in `before`.
 */
export function followRow(before: readonly SheetRow[], after: readonly SheetRow[], row: number): number | null {
  const from = before.findIndex((r) => r.row === row)
  if (from < 0 || after.length === 0) return null
  const key = (r: SheetRow) => JSON.stringify(r.cells)
  const a = before.map(key)
  const b = after.map(key)
  const n = a.length
  const m = b.length
  // common[i][j]: the longest common run of a[i..] and b[j..].
  const common = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1])
  }
  const match = new Array<number>(n).fill(-1)
  const taken = new Array<boolean>(m).fill(false)
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (a[i] === b[j]) {
      match[i] = j
      taken[j] = true
      i++
      j++
    } else if (common[i + 1][j] >= common[i][j + 1]) i++
    else j++
  }
  if (match[from] >= 0) return after[match[from]].row
  const same = b.flatMap((k, j) => (k === a[from] && !taken[j] ? [j] : []))
  if (same.length === 1) return after[same[0]].row
  let p = from - 1
  while (p >= 0 && match[p] < 0) p--
  let q = from + 1
  while (q < n && match[q] < 0) q++
  const lo = p >= 0 ? match[p] + 1 : 0
  const hi = q < n ? match[q] - 1 : m - 1
  // Fewer rows than before in the gap: one of them went, and it can't be told which one stayed.
  if (hi - lo + 1 < q - p - 1) return null
  return after[lo + (from - p - 1)].row
}
