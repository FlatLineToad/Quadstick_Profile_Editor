// Copied from qsprofiles/ui/src/editor/selection.test.ts (2026-12-09).
import { describe, expect, it } from 'vitest'
import { clickRow, emptySelection, pruneSelection, type RowSelection } from './selection'

const ORDER = [3, 4, 5, 6, 7]
const sel = (rows: number[], anchor: number | null): RowSelection => ({ rows, anchor })

describe('row selection', () => {
  it('a plain click selects only that row and makes it the anchor', () => {
    expect(clickRow(sel([3, 4], 3), 6, { ctrl: false, shift: false }, ORDER)).toEqual(sel([6], 6))
  })

  it('Ctrl toggles one row and moves the anchor', () => {
    expect(clickRow(sel([3], 3), 5, { ctrl: true, shift: false }, ORDER)).toEqual(sel([3, 5], 5))
    expect(clickRow(sel([3, 5], 5), 3, { ctrl: true, shift: false }, ORDER)).toEqual(sel([5], 3))
  })

  it('Shift selects the range from the anchor, in either direction, keeping the anchor', () => {
    expect(clickRow(sel([4], 4), 6, { ctrl: false, shift: true }, ORDER)).toEqual(sel([4, 5, 6], 4))
    expect(clickRow(sel([6], 6), 4, { ctrl: false, shift: true }, ORDER)).toEqual(sel([4, 5, 6], 6))
  })

  it('Shift without an anchor selects just the row; Ctrl+Shift adds the range to what was selected', () => {
    expect(clickRow(emptySelection, 5, { ctrl: false, shift: true }, ORDER)).toEqual(sel([5], 5))
    expect(clickRow(sel([3, 6], 6), 7, { ctrl: true, shift: true }, ORDER)).toEqual(sel([3, 6, 7], 6))
  })

  it('the rows are always in ascending CSV order', () => {
    expect(clickRow(sel([7], 7), 3, { ctrl: true, shift: false }, ORDER).rows).toEqual([3, 7])
  })

  it('pruning drops rows that are gone, and the anchor with them', () => {
    expect(pruneSelection(sel([3, 9], 9), ORDER)).toEqual(sel([3], null))
    expect(pruneSelection(sel([3, 4], 4), ORDER)).toEqual(sel([3, 4], 4))
  })
})
