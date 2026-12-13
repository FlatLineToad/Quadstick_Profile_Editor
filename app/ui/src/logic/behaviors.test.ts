// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { cells, validCell, composeCell, FUNCTIONS } from './behaviors'

const json = JSON.parse(readFileSync(new URL('../../../protocol/capabilities_v1.json', import.meta.url), 'utf8')) as { functions: string[] }

describe('the functions of the v1 controller', () => {
  it('are exactly those of capabilities_v1.json', () => {
    expect(FUNCTIONS.map((d) => d.name)).toEqual(json.functions)
  })

  it('a cell is valid as the firmware reads it', () => {
    for (const ok of ['', 'normal', 'toggle', 'pulse', 'pulse 300', 'pulse 300 2', 'repeat 10 0', 'delay_on 300', 'greater_than 60 40', 'less_than 100']) {
      expect(validCell(ok), ok).toBe(true)
    }
    for (const bad of ['macro', 'pulse 0', 'pulse 16384', 'pulse 1 2 3', 'pulse 1,5', 'pulse -1', 'pulse 0x10', 'delay_on 300 0', 'less_than 101', 'toggle 1', 'normal 2']) {
      expect(validCell(bad), bad).toBe(false)
    }
  })

  it('composes the cell with the default values where they are missing', () => {
    expect(composeCell('normal', ['5'])).toBe('normal')
    expect(composeCell('pulse', ['', ''])).toBe('pulse')
    expect(composeCell('pulse', ['300', ''])).toBe('pulse 300')
    expect(composeCell('pulse', ['', '3'])).toBe('pulse 100 3')
    expect(composeCell('less_than', ['40', '9'])).toBe('less_than 40')
    expect(cells('100  3')).toEqual(['100', '3'])
  })
})
