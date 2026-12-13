// What the sheet copies and pastes: text separated by tabs, a row per line, as Excel and Google Sheets put it on the
// clipboard. A cell with a tab, a line break or a quote goes between quotes, its quotes doubled; a quote anywhere else
// is text. Pure: the grid reads and writes the clipboard.

/**
 * The quoted cell that starts at `at` (a `"`), if it is one: its text, and where what follows it starts. It is one only if
 * its closing quote ends the cell (a tab, a line break or the end follows); otherwise the quote is text.
 */
function quoted(text: string, at: number): { value: string; end: number } | null {
  let value = ''
  for (let i = at + 1; i < text.length; i++) {
    if (text[i] !== '"') {
      value += text[i]
      continue
    }
    if (text[i + 1] === '"') {
      value += '"'
      i++
      continue
    }
    const next = text[i + 1]
    return next === undefined || next === '\t' || next === '\r' || next === '\n' ? { value, end: i + 1 } : null
  }
  return null
}

/** The cells of a block copied from a spreadsheet, row by row. A line break at the very end adds no row. */
export function parseClipboard(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let start = true
  const endCell = () => {
    row.push(cell)
    cell = ''
    start = true
  }
  const endRow = () => {
    endCell()
    rows.push(row)
    row = []
  }
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (start && ch === '"') {
      const q = quoted(text, i)
      if (q) {
        cell = q.value
        i = q.end
        start = false
        continue
      }
    }
    start = false
    if (ch === '\t') {
      endCell()
      i++
    } else if (ch === '\r' || ch === '\n') {
      endRow()
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1
    } else {
      cell += ch
      i++
    }
  }
  if (!start || row.length > 0) endRow()
  return rows
}

/** A block of cells as a spreadsheet takes it from the clipboard: the inverse of `parseClipboard`. */
export function formatClipboard(cells: string[][]): string {
  const quote = (v: string) => (/[\t\r\n"]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v)
  return cells.map((row) => row.map(quote).join('\t')).join('\r\n')
}
