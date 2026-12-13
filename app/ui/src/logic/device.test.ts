import { describe, expect, it } from 'vitest'
import type { Fitted } from '@/api/generated/Fitted'
import type { RowView } from '@/api/generated/RowView'
import type { Telemetry } from '@/api/generated/Telemetry'
import { inputOf } from './labels'
import { ANCHORS, inputLit, partFitted, partOf, partRows, PARTS } from './device'

const row = (input: string, editable = true): RowView => ({
  row: null,
  inputs: [input],
  output: null,
  action: null,
  note: null,
  function: 'normal',
  params: '',
  available: true,
  supported: true,
  reason: null,
  editable,
})

const sample = (part: Partial<Telemetry>): Telemetry => ({
  t: 0,
  raw: [],
  kpa: [0, 0, 0, 0],
  pct: [0, 0, 0, 0],
  lvl: [0, 0, 0, 0],
  joy: [0, 0],
  lip: 0,
  pad: { buttons: 0, lt: 0, rt: 0, lx: 0, ly: 0, rx: 0, ry: 0 },
  mode: 1,
  ...part,
})

describe('the parts of the mouthpiece view', () => {
  it('lists a tube from soft puff to soft sip, only the editable rows', () => {
    const rows = ['mp_center_sip_soft', 'mp_center_sip', 'mp_center_puff', 'mp_center_puff_soft', 'mp_left_puff', 'lip'].map((i) => row(i))
    expect(partRows([...rows, row('mp_center_puff', false)], 'center').map(inputOf)).toEqual([
      'mp_center_puff_soft',
      'mp_center_puff',
      'mp_center_sip',
      'mp_center_sip_soft',
    ])
  })

  it('lists the joystick as up, down, left, right and the lip soft first', () => {
    const rows = ['right', 'left', 'down', 'up', 'lip', 'lip_soft'].map((i) => row(i))
    expect(partRows(rows, 'joystick').map(inputOf)).toEqual(['up', 'down', 'left', 'right'])
    expect(partRows(rows, 'lip').map(inputOf)).toEqual(['lip_soft', 'lip'])
  })

  it('knows what is not fitted; with no controller everything counts as fitted', () => {
    const fitted: Fitted = { ps: [true, true, false, true], lip: false, joy: true }
    expect(partFitted('right', fitted)).toBe(false)
    expect(partFitted('side', fitted)).toBe(true)
    expect(partFitted('lip', fitted)).toBe(false)
    expect(partFitted('inJack', fitted)).toBe(false)
    expect(partFitted('inJack', null)).toBe(true)
  })

  it('lights a tube gesture only at its own level and direction', () => {
    const soft = sample({ lvl: [0, 1, 0, 0] })
    expect(inputLit('mp_center_puff_soft', soft)).toBe(true)
    expect(inputLit('mp_center_puff', soft)).toBe(false)
    expect(inputLit('mp_center_sip_soft', soft)).toBe(false)
    expect(inputLit('mp_left_puff_soft', soft)).toBe(false)
    expect(inputLit('right_sip', sample({ lvl: [0, 0, 0, -2] }))).toBe(true)
  })

  it('lights the joystick, the lip and the IN jack from their readings', () => {
    expect(inputLit('up', sample({ joy: [0, 0.9] }))).toBe(true)
    expect(inputLit('down', sample({ joy: [0, 0.9] }))).toBe(false)
    expect(inputLit('left', sample({ joy: [-0.6, 0] }))).toBe(true)
    expect(inputLit('lip', sample({ lip: 0.5 }))).toBe(true)
    expect(inputLit('lip_soft', sample({ lip: 1 }))).toBe(false)
    expect(inputLit('digital_in_2', sample({ jacks: { din: 2 } as Telemetry['jacks'] }))).toBe(true)
    expect(inputLit('digital_in_1', sample({ jacks: { din: 2 } as Telemetry['jacks'] }))).toBe(false)
    expect(inputLit('lip', null)).toBe(false)
  })

  it('places on the photo every part but the IN jack and the tube combinations', () => {
    expect(PARTS.filter((p) => !ANCHORS[p])).toEqual(['inJack', 'combinations'])
  })
})

describe('the tube combinations in the mouthpiece view', () => {
  it('belong to the combinations part; the single tubes and the rest keep theirs', () => {
    expect(partOf('mp_left_center_sip')).toBe('combinations')
    expect(partOf('mp_triple_puff_soft')).toBe('combinations')
    expect(partOf('mp_center_sip')).toBe('center')
    expect(partOf('right_puff')).toBe('side')
    expect(partOf('digital_in_1')).toBe('inJack')
    expect(partOf('kb_a')).toBeNull()
  })

  it('are listed by combination, left + center first and the three tubes last, each from soft puff to soft sip', () => {
    const inputs = ['mp_triple_sip', 'mp_left_center_sip_soft', 'mp_left_right_puff', 'mp_left_center_puff', 'mp_right_center_puff_soft', 'mp_left_sip']
    expect(partRows(inputs.map((i) => row(i)), 'combinations').map(inputOf)).toEqual([
      'mp_left_center_puff',
      'mp_left_center_sip_soft',
      'mp_right_center_puff_soft',
      'mp_left_right_puff',
      'mp_triple_sip',
    ])
  })

  it('count as fitted while one combination has all its tubes', () => {
    expect(partFitted('combinations', { ps: [false, true, true, true], lip: true, joy: true })).toBe(true)
    expect(partFitted('combinations', { ps: [true, false, false, true], lip: true, joy: true })).toBe(false)
  })

  it('light when all their tubes go the same way, at the level of the lowest one', () => {
    expect(inputLit('mp_left_center_puff', sample({ lvl: [2, 2, 0, 0] }))).toBe(true)
    expect(inputLit('mp_left_center_puff_soft', sample({ lvl: [2, 1, 0, 0] }))).toBe(true)
    expect(inputLit('mp_left_center_puff', sample({ lvl: [2, 1, 0, 0] }))).toBe(false)
    expect(inputLit('mp_left_center_puff_soft', sample({ lvl: [1, 0, 0, 0] }))).toBe(false)
    expect(inputLit('mp_right_center_sip', sample({ lvl: [0, -2, -2, 0] }))).toBe(true)
    expect(inputLit('mp_left_right_sip', sample({ lvl: [-2, 2, -2, 0] }))).toBe(true)
    expect(inputLit('mp_triple_puff', sample({ lvl: [2, 2, -2, 0] }))).toBe(false)
  })
})
