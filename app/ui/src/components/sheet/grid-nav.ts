// Copied from qsprofiles/ui/src/editor/grid-nav.ts (2026-12-09).
// Moving the active cell of the list view with the keyboard. Pure: positions are visual (`r` is the row's index in
// the sheet, `c` the column, with `FIRST_COLUMN` for the row header).

/** The column of the row headers: left of column A. */
export const FIRST_COLUMN = -1

export interface Position {
  r: number
  c: number
}

export interface Dimensions {
  rows: number
  columns: number
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

/** Where `key` takes the active cell, or `null` if it is not a navigation key. */
export function nextCell(pos: Position, key: { key: string; ctrl: boolean }, dims: Dimensions): Position | null {
  const lastRow = dims.rows - 1
  const lastColumn = dims.columns - 1
  const at = (r: number, c: number): Position => ({ r: clamp(r, 0, lastRow), c: clamp(c, FIRST_COLUMN, lastColumn) })
  switch (key.key) {
    case 'ArrowDown':
      return at(pos.r + 1, pos.c)
    case 'ArrowUp':
      return at(pos.r - 1, pos.c)
    case 'ArrowRight':
      return at(pos.r, pos.c + 1)
    case 'ArrowLeft':
      return at(pos.r, pos.c - 1)
    case 'Home':
      return key.ctrl ? at(0, 0) : at(pos.r, 0)
    case 'End':
      return key.ctrl ? at(lastRow, lastColumn) : at(pos.r, lastColumn)
    default:
      return null
  }
}
