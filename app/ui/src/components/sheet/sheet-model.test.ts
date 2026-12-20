// What the sheet's pieces share: where a finding is, which row «Insertar fila» added, and where a row went after an edit.
import { describe, expect, it } from 'vitest'
import type { Finding } from '@/api/generated/Finding'
import type { SheetRow } from '@/api/generated/SheetRow'
import { extraInputsUnused, findingColumn, followRow, insertedRow } from './sheet-model'

const rows = (...lines: string[]): SheetRow[] =>
  lines.map((line, i) => ({ row: 20 + i, cells: Array.from({ length: 12 }, (_, c) => line.split(',')[c] ?? ''), file_name_row: false }))

const validator = (cell: string): Finding => ({
  severity: 'warning',
  mode: 1,
  input: null,
  cell_row: 5,
  code: 'validator',
  problem: { cell_row: 5, cell, is_error: false, code: 'row_without_output' },
})

describe('findingColumn', () => {
  it('a validator problem gives the column of its cell', () => {
    expect(findingColumn(validator('A5'))).toBe(0)
    expect(findingColumn(validator('C5'))).toBe(2)
    expect(findingColumn(validator('L5'))).toBe(11)
  })

  it('no column past L, for a cell with no column, or for a finding about a row', () => {
    expect(findingColumn(validator('M5'))).toBeNull()
    expect(findingColumn(validator('AA5'))).toBeNull()
    expect(findingColumn(validator(''))).toBeNull()
    const row: Finding = { severity: 'serious', mode: 1, input: null, cell_row: 6, code: 'row_not_runnable', reason: { code: 'unsupported_output' } }
    expect(findingColumn(row)).toBeNull()
  })
})

describe('insertedRow', () => {
  it('a row inserted between two rows is the one after the row asked for', () => {
    expect(insertedRow(rows('kw', 'A', 'B'), rows('kw', 'A', '', 'B'), 21)).toBe(22)
  })

  it('a row inserted at the end of a sheet goes before its blank line, not after it', () => {
    // The core put it after A (23), before the blank line that ends the sheet: the new row is 24, and 25 is that blank line.
    const before = rows('kw', 'file', 'hdr', 'A', '')
    expect(insertedRow(before, rows('kw', 'file', 'hdr', 'A', '', ''), 24)).toBe(24)
  })

  it('in the sheet’s head, right after the row asked for, even next to an empty row', () => {
    // After the empty row of mode 2's head (21): the core leaves it where it was asked, before the header.
    const before = rows('kw', '', 'hdr', 'Y', '')
    expect(insertedRow(before, rows('kw', '', '', 'hdr', 'Y', ''), 21)).toBe(22)
  })

  it('nothing added, nothing found', () => {
    expect(insertedRow(rows('kw', 'A'), rows('kw', 'A'), 21)).toBeNull()
  })
})

describe('followRow', () => {
  it('the same rows: the same number', () => {
    expect(followRow(rows('kw', 'A', 'B'), rows('kw', 'A', 'B'), 21)).toBe(21)
  })

  it('a row added or taken out before it moves its number by one', () => {
    expect(followRow(rows('kw', 'A', 'B'), rows('kw', '', 'A', 'B'), 22)).toBe(23)
    expect(followRow(rows('kw', 'X', 'A', 'B'), rows('kw', 'A', 'B'), 23)).toBe(22)
  })

  it('a row whose cells changed stays where it was', () => {
    expect(followRow(rows('kw', 'A', 'B', 'C'), rows('kw', 'A', 'Y', 'C'), 22)).toBe(22)
  })

  it('a row moved to another place goes there', () => {
    expect(followRow(rows('kw', 'A', 'B', 'C'), rows('kw', 'B', 'C', 'A'), 21)).toBe(23)
  })

  it('among equal rows, the one in the same place of its run', () => {
    expect(followRow(rows('kw', '', '', 'A'), rows('kw', 'Z', '', '', 'A'), 22)).toBe(23)
  })

  it('a row taken out is nowhere: never the one now in its place, nor the last one', () => {
    expect(followRow(rows('kw', 'A', 'B', 'C'), rows('kw', 'A', 'C'), 22)).toBeNull()
    expect(followRow(rows('kw', 'A', 'B'), rows('kw', 'A'), 22)).toBeNull()
    // Two rows between A and D, one left and changed: it can't be told which of the two it is.
    expect(followRow(rows('kw', 'A', 'B', 'C', 'D'), rows('kw', 'A', 'Y', 'D'), 22)).toBeNull()
  })

  it('no rows, or a row that was not there: nowhere', () => {
    expect(followRow(rows('kw', 'A'), [], 21)).toBeNull()
    expect(followRow(rows('kw', 'A'), rows('kw', 'A'), 30)).toBeNull()
  })
})

describe('extraInputsUnused', () => {
  const row = (cells: string[]): SheetRow => ({ row: 1, cells: [...cells, ...Array(12 - cells.length).fill('')], file_name_row: false })
  it('is true when no row has anything in D to J, spaces aside', () => {
    expect(extraInputsUnused([row(['A', 'normal', 'lip']), row(['', '', '', '  ', '', '', '', '', '', ' ', 'a note', 'x'])])).toBe(true)
    expect(extraInputsUnused([])).toBe(true)
  })
  it('is false when one row has something in one of them', () => {
    expect(extraInputsUnused([row(['A', 'normal', 'lip']), row(['X', 'normal', 'mp_left_sip', '', '', '', '', '', '', 'mp_right_sip'])])).toBe(false)
    expect(extraInputsUnused([row(['Preference', 'Value', 'Units', 'Description'])])).toBe(false)
  })
})
