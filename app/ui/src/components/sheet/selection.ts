// Copied from qsprofiles/ui/src/editor/selection.ts (2026-12-09).
// Which rows of the sheet are selected, by CSV row number, and how a click (plain, Ctrl, Shift) changes that. Pure:
// the list view keeps the state and asks here.

/** The selected CSV rows (ascending) and the anchor of the next Shift range. */
export interface RowSelection {
  rows: number[]
  anchor: number | null
}

export const emptySelection: RowSelection = { rows: [], anchor: null }

export interface Modifiers {
  ctrl: boolean
  shift: boolean
}

const ascending = (rows: Iterable<number>) => [...new Set(rows)].sort((a, b) => a - b)

/**
 * The selection after a click on `row`. `order` is the sheet's CSV rows in the order they are shown (a Shift range
 * covers the rows shown between the anchor and `row`).
 */
export function clickRow(sel: RowSelection, row: number, mods: Modifiers, order: readonly number[]): RowSelection {
  if (mods.shift && sel.anchor !== null && order.includes(sel.anchor) && order.includes(row)) {
    const [from, to] = [order.indexOf(sel.anchor), order.indexOf(row)].sort((a, b) => a - b)
    const range = order.slice(from, to + 1)
    return { rows: ascending(mods.ctrl ? [...sel.rows, ...range] : range), anchor: sel.anchor }
  }
  if (mods.ctrl && !mods.shift) {
    const rows = sel.rows.includes(row) ? sel.rows.filter((r) => r !== row) : [...sel.rows, row]
    return { rows: ascending(rows), anchor: row }
  }
  return { rows: [row], anchor: row }
}

/** The selection without the rows that are no longer in the sheet (after an edit replaced the view). */
export function pruneSelection(sel: RowSelection, order: readonly number[]): RowSelection {
  const rows = sel.rows.filter((r) => order.includes(r))
  const anchor = sel.anchor !== null && order.includes(sel.anchor) ? sel.anchor : null
  return rows.length === sel.rows.length && anchor === sel.anchor ? sel : { rows, anchor }
}
