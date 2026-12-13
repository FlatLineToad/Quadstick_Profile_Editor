// What the screen deduces from a view: the rows that changed against the saved mode.
import { describe, expect, it } from 'vitest'
import type { ModeView } from '@/api/generated/ModeView'
import { changedRows } from './view'

// A gesture with no output is no row of the file: its `row` is `null`.
const rowOf = (input: string, output: string | null, action: string | null = null, editable = true) =>
  ({ row: output === null ? null : 1, inputs: [input], output, action, editable }) as unknown as ModeView['rows'][number]
const modeOf = (...rows: ModeView['rows']): ModeView => ({ n: 1, name: null, state: { code: 'runs' }, rows, settings: [] })

describe('changedRows', () => {
  it('marks_the_rows_whose_output_differs_from_the_saved_mode', () => {
    const base = modeOf(rowOf('mp_center_puff', 'A'), rowOf('mp_center_sip', 'B'))
    const mode = modeOf(rowOf('mp_center_puff', 'A'), rowOf('mp_center_sip', 'X'))
    expect([...changedRows(mode, base)]).toHaveLength(1)
  })

  it('marks_every_row_with_an_output_when_the_saved_view_has_no_such_mode', () => {
    const mode = modeOf(rowOf('mp_center_puff', 'A'), rowOf('mp_center_sip', null), rowOf('x', 'B', null, false))
    expect([...changedRows(mode, null)]).toHaveLength(1)
  })
})
