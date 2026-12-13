import { describe, expect, it } from 'vitest'
import { formatClipboard, parseClipboard } from './clipboard'

describe('parseClipboard', () => {
  it('splits rows on line breaks and cells on tabs, with a quoted cell that holds a line break', () => {
    expect(parseClipboard('a\tb\r\nc\t"d\ne"\r\n')).toEqual([
      ['a', 'b'],
      ['c', 'd\ne'],
    ])
  })

  it('reads a doubled quote inside a quoted cell as one quote', () => {
    expect(parseClipboard('"x""y"')).toEqual([['x"y']])
  })

  it('a trailing line break adds no row', () => {
    expect(parseClipboard('a\n')).toEqual([['a']])
    expect(parseClipboard('a\r\n')).toEqual([['a']])
    expect(parseClipboard('a\tb')).toEqual([['a', 'b']])
  })

  it('keeps empty cells and empty rows in the middle', () => {
    expect(parseClipboard('a\t\tc\n\nd')).toEqual([['a', '', 'c'], [''], ['d']])
  })

  it('a quote in the middle of a cell is text, as Excel writes it unquoted', () => {
    expect(parseClipboard('say "hi"\tx')).toEqual([['say "hi"', 'x']])
  })

  it('nothing on the clipboard is no cells', () => {
    expect(parseClipboard('')).toEqual([])
  })
})

describe('formatClipboard', () => {
  it('joins cells with tabs and rows with CRLF, quoting the ones that need it', () => {
    expect(formatClipboard([['a', 'b'], ['c', 'd\ne']])).toBe('a\tb\r\nc\t"d\ne"')
    expect(formatClipboard([['x"y']])).toBe('"x""y"')
    expect(formatClipboard([['a\tb']])).toBe('"a\tb"')
  })

  it('is the inverse of parseClipboard', () => {
    const cells = [
      ['A', 'normal', 'mp_center_puff'],
      ['note, with a comma', 'two\nlines', 'a "quote"'],
      ['', '', ''],
    ]
    expect(parseClipboard(formatClipboard(cells))).toEqual(cells)
  })
})
