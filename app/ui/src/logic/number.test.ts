// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { clampTo, decimalsOf, format, readNumber, sameValue, round } from './number'

const decimal = { integer: false, unit: '' }
const integer = { integer: true, unit: '' }

describe('readNumber', () => {
  it('accepts a decimal comma or point', () => {
    expect(readNumber('12,5', decimal)).toEqual({ ok: true, value: 12.5 })
    expect(readNumber('12.5', decimal)).toEqual({ ok: true, value: 12.5 })
    expect(readNumber(',5', decimal)).toEqual({ ok: true, value: 0.5 })
    expect(readNumber('7,', decimal)).toEqual({ ok: true, value: 7 })
    expect(readNumber('  40  ', decimal)).toEqual({ ok: true, value: 40 })
    expect(readNumber('-0,5', decimal)).toEqual({ ok: true, value: -0.5 })
    expect(readNumber('−2', decimal)).toEqual({ ok: true, value: -2 })
  })

  it('strips the trailing unit, attached or with a space, and case-insensitively', () => {
    expect(readNumber('12 %', { integer: false, unit: '%' })).toEqual({ ok: true, value: 12 })
    expect(readNumber('12%', { integer: false, unit: '%' })).toEqual({ ok: true, value: 12 })
    expect(readNumber('0,5 kpa', { integer: false, unit: 'kPa' })).toEqual({ ok: true, value: 0.5 })
    expect(readNumber('1300 ms', { integer: true, unit: 'ms' })).toEqual({ ok: true, value: 1300 })
  })

  it('rejects what is not a number, with its reason', () => {
    expect(readNumber('', decimal)).toEqual({ ok: false, reason: 'empty' })
    expect(readNumber('   ', decimal)).toEqual({ ok: false, reason: 'empty' })
    expect(readNumber('%', { integer: false, unit: '%' })).toEqual({ ok: false, reason: 'empty' })
    for (const bad of ['abc', '12a', '1e3', '1,2,3', '1.2.3', '--1', '0x10', 'NaN', 'Infinity', '12 34', '.', ',']) {
      expect(readNumber(bad, decimal), bad).toEqual({ ok: false, reason: 'not_number' })
    }
  })

  it('in an integer there are no decimals, nor «1.300»', () => {
    expect(readNumber('1300', integer)).toEqual({ ok: true, value: 1300 })
    expect(readNumber('12,5', integer)).toEqual({ ok: false, reason: 'not_integer' })
    expect(readNumber('1.300', integer)).toEqual({ ok: false, reason: 'not_integer' })
    expect(readNumber('1,000', integer)).toEqual({ ok: false, reason: 'not_integer' })
    // A sign does not turn a thousands separator into a decimal (UIS-08): «-1,000» is not -1.
    expect(readNumber('-1,000', integer)).toEqual({ ok: false, reason: 'not_integer' })
    expect(readNumber('+1.000', integer)).toEqual({ ok: false, reason: 'not_integer' })
    expect(readNumber('−2.500', integer)).toEqual({ ok: false, reason: 'not_integer' })
    expect(readNumber('-12,0', integer)).toEqual({ ok: true, value: -12 })
    // «12,0» is an integer written with a decimal: it is valid.
    expect(readNumber('12,0', integer)).toEqual({ ok: true, value: 12 })
  })

  it('minus zero is zero', () => {
    const r = readNumber('-0', decimal)
    expect(r.ok && Object.is(r.value, 0)).toBe(true)
  })
})

describe('format', () => {
  it('writes with a comma, without noise and without a thousands separator', () => {
    expect(format(0.4)).toBe('0,4')
    expect(format(1300)).toBe('1300')
    expect(format(65535)).toBe('65535')
    expect(format(0.1 + 0.2)).toBe('0,3')
    expect(format(1.125)).toBe('1,125')
    expect(format(0.123456)).toBe('0,1235')
    expect(format(-0.5)).toBe('-0,5')
    expect(format(Number.NaN)).toBe('')
  })

  it('what is formatted reads back the same', () => {
    for (const v of [0, 0.05, 0.4, 1.125, 12.5, 100, 4095, 65535]) {
      const r = readNumber(format(v), decimal)
      expect(r.ok && r.value).toBe(v)
    }
  })
})

describe('numeric helpers', () => {
  it('decimalsOf counts the decimals of a step', () => {
    expect(decimalsOf(1)).toBe(0)
    expect(decimalsOf(0.5)).toBe(1)
    expect(decimalsOf(0.05)).toBe(2)
    expect(decimalsOf(50)).toBe(0)
  })

  it('round, sameValue and clampTo', () => {
    expect(round(0.1 + 0.2, 2)).toBe(0.3)
    expect(sameValue(0.1 + 0.2, 0.3)).toBe(true)
    expect(sameValue(0.3, 0.31)).toBe(false)
    expect(clampTo(150, 0, 100)).toBe(100)
    expect(clampTo(-3, 0, 100)).toBe(0)
    expect(clampTo(40, 0, 100)).toBe(40)
  })
})
