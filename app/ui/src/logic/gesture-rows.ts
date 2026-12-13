// The rows of a gesture. A gesture can have several rows in a mode, one per output (the controller runs them all), in
// file order; the row commands take each one by its CSV row (`RowView.row`). A gesture with no output has one row in the
// view with `row` `null`, which is no row of the file.
import type { RowView } from '@/api/generated/RowView'
import { inputOf } from './labels'

/** The editable rows of the gesture that are rows of the file (each with its output), in file order. */
export function rowsOf(rows: readonly RowView[], input: string): RowView[] {
  return rows.filter((f) => f.editable && f.row !== null && inputOf(f) === input)
}

/**
 * The editable rows grouped by gesture, the gestures in the order they first come, each with its rows in their order:
 * those of the file if it has any (`rowsOf`), otherwise the one the view gives a gesture with no output.
 */
export function byGesture(rows: readonly RowView[]): { input: string; rows: RowView[] }[] {
  const groups = new Map<string, RowView[]>()
  for (const f of rows) {
    if (!f.editable) continue
    const input = inputOf(f)
    groups.set(input, [...(groups.get(input) ?? []), f])
  }
  return [...groups].map(([input, all]) => {
    const inFile = all.filter((f) => f.row !== null)
    return { input, rows: inFile.length > 0 ? inFile : all.slice(0, 1) }
  })
}
