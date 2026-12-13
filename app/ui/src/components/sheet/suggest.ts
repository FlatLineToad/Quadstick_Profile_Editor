// Copied from qsprofiles/ui/src/editor/suggest.ts (2026-12-09).
// What the autocomplete of a cell offers: the column's words that start with what is typed, then the ones that
// contain it, ignoring case. Free text is always allowed: this only suggests.

/** At most this many suggestions are shown (a column's list can have hundreds of words). */
export const SUGGESTION_LIMIT = 50

export function suggestions(words: readonly string[], query: string, limit = SUGGESTION_LIMIT): string[] {
  const q = query.toLowerCase()
  const prefix: string[] = []
  const inside: string[] = []
  for (const w of words) {
    const lw = w.toLowerCase()
    if (lw.startsWith(q)) prefix.push(w)
    else if (lw.includes(q)) inside.push(w)
  }
  const found = [...prefix, ...inside]
  if (found.length === 1 && found[0].toLowerCase() === q) return []
  return found.slice(0, limit)
}
