// What the screen deduces from a `ProfileView`.
import type { RowReason } from '@/api/generated/RowReason'
import type { ProfileView } from '@/api/generated/ProfileView'
import type { ModeView } from '@/api/generated/ModeView'
import type { RowView } from '@/api/generated/RowView'
import { byGesture } from './gesture-rows'
import { isPlayStationReason, isPlayStationOutput } from './labels'

/** The profile has outputs with PlayStation names (or the core says so in a reason). */
export function hasPlayStation(rows: readonly { output: string | null; reason: RowReason | null }[]): boolean {
  return rows.some((f) => isPlayStationReason(f.reason) || (f.output !== null && isPlayStationOutput(f.output)))
}

/** The `id` of a mode's tab in the Editor: the panel points to it with `aria-labelledby`. */
export const modeTabId = (n: number): string => `mode-tab-${n}`

/** The longest name of a mode, in characters (what the core accepts). */
export const MAX_MODE_NAME = 40

/** Whether a name (already trimmed) is one the core takes: at most 40 characters and no control characters. */
export const validModeName = (name: string): boolean => [...name].length <= MAX_MODE_NAME && !/\p{Cc}/u.test(name)

/** The rows of every mode of the view, in order. */
export function allRows(view: Pick<ProfileView, 'modes'>): RowView[] {
  return view.modes.flatMap((m) => m.rows)
}

/**
 * The editable inputs of a mode whose rows are not the saved ones (`base`: the same mode as it was saved; `null` if the
 * saved view has no such mode). A gesture has changed if the list of its rows, in order, with their output, function,
 * parameters, action name and note, is not the saved list: an output added or removed counts, the rows that only moved
 * down in the file do not.
 */
export function changedRows(mode: ModeView, base: ModeView | null): Set<string> {
  const changed = new Set<string>()
  const saved = new Map(base ? byGesture(base.rows).map((g) => [g.input, key(g.rows)]) : [])
  for (const g of byGesture(mode.rows)) {
    // A mode the saved view doesn't have (added or duplicated): every gesture with an output is a change.
    if (!base) {
      if (g.rows.some((f) => f.row !== null)) changed.add(g.input)
      continue
    }
    if (key(g.rows) !== (saved.get(g.input) ?? key([]))) changed.add(g.input)
  }
  return changed
}

/** What is compared of a gesture's rows: those of the file, in order (the one with no output the view adds is none). */
function key(rows: readonly RowView[]): string {
  return JSON.stringify(rows.filter((f) => f.row !== null).map((f) => [f.output, f.function, f.params, f.action, f.note]))
}
