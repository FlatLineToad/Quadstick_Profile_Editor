// Copied from qsprofiles/ui/src/editor/grid-nav.test.ts (2026-12-09).
import { describe, expect, it } from 'vitest'
import { FIRST_COLUMN, nextCell } from './grid-nav'

const dims = { rows: 4, columns: 12 }
const key = (k: string, ctrl = false) => ({ key: k, ctrl })

describe('grid navigation', () => {
  it('the arrows move one cell and stop at the edges', () => {
    expect(nextCell({ r: 1, c: 2 }, key('ArrowDown'), dims)).toEqual({ r: 2, c: 2 })
    expect(nextCell({ r: 1, c: 2 }, key('ArrowUp'), dims)).toEqual({ r: 0, c: 2 })
    expect(nextCell({ r: 1, c: 2 }, key('ArrowRight'), dims)).toEqual({ r: 1, c: 3 })
    expect(nextCell({ r: 1, c: 2 }, key('ArrowLeft'), dims)).toEqual({ r: 1, c: 1 })
    expect(nextCell({ r: 3, c: 11 }, key('ArrowDown'), dims)).toEqual({ r: 3, c: 11 })
    expect(nextCell({ r: 0, c: 11 }, key('ArrowRight'), dims)).toEqual({ r: 0, c: 11 })
    expect(nextCell({ r: 0, c: FIRST_COLUMN }, key('ArrowLeft'), dims)).toEqual({ r: 0, c: FIRST_COLUMN })
  })

  it('left of column A is the row header', () => {
    expect(nextCell({ r: 2, c: 0 }, key('ArrowLeft'), dims)).toEqual({ r: 2, c: FIRST_COLUMN })
  })

  it('Home and End go to the ends of the row; with Ctrl, to the first and last cell', () => {
    expect(nextCell({ r: 2, c: 5 }, key('Home'), dims)).toEqual({ r: 2, c: 0 })
    expect(nextCell({ r: 2, c: 5 }, key('End'), dims)).toEqual({ r: 2, c: 11 })
    expect(nextCell({ r: 2, c: 5 }, key('Home', true), dims)).toEqual({ r: 0, c: 0 })
    expect(nextCell({ r: 2, c: 5 }, key('End', true), dims)).toEqual({ r: 3, c: 11 })
  })

  it('any other key is not navigation', () => {
    expect(nextCell({ r: 0, c: 0 }, key('a'), dims)).toBeNull()
    expect(nextCell({ r: 0, c: 0 }, key('Enter'), dims)).toBeNull()
  })
})
