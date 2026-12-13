// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { RowView } from '@/api/generated/RowView'
import type { Pad } from '@/api/generated/Pad'
import { OUTPUTS } from './capabilities'
import { shortGesture, outputGestures, gestureOptions, padFromOutputs, activeOutput, activeOutputs, outputText, outputsText } from './controller'

const rest: Pad = { buttons: 0, lt: 0, rt: 0, lx: 0, ly: 0, rx: 0, ry: 0 }

const f = (input: string, output: string | null, extra: Partial<RowView> = {}): RowView => ({
  row: null,
  inputs: input.split(' '),
  output,
  action: null,
  note: null,
  function: 'normal',
  params: '',
  available: true,
  supported: true,
  reason: null,
  editable: true,
  ...extra,
})

describe('which output is being sent (pad of the telemetry)', () => {
  it('the buttons come from the wButtons bits of XInput', () => {
    expect(activeOutput('A', { ...rest, buttons: 0x1000 })).toBe(true)
    expect(activeOutput('B', { ...rest, buttons: 0x1000 })).toBe(false)
    expect(activeOutput('dpad_W', { ...rest, buttons: 0x0004 })).toBe(true)
    expect(activeOutput('guide', { ...rest, buttons: 0x0400 })).toBe(true)
    expect(activeOutput('left_stick', { ...rest, buttons: 0x0040 })).toBe(true)
  })
  it('the triggers (0 to 255) count from 5 %', () => {
    expect(activeOutput('left_trigger', { ...rest, lt: 12 })).toBe(false)
    expect(activeOutput('left_trigger', { ...rest, lt: 13 })).toBe(true)
    expect(activeOutput('right_trigger', { ...rest, rt: 255 })).toBe(true)
  })
  it('the sticks (±32767) count from 5 % in their direction', () => {
    expect(activeOutput('left_joy_right', { ...rest, lx: 2000 })).toBe(true)
    expect(activeOutput('left_joy_left', { ...rest, lx: 2000 })).toBe(false)
    expect(activeOutput('left_joy_left', { ...rest, lx: -32767 })).toBe(true)
    expect(activeOutput('right_joy_up', { ...rest, ry: 32767 })).toBe(true)
    expect(activeOutput('right_joy_down', { ...rest, ry: -1000 })).toBe(false)
  })
  it('with no telemetry nothing is lit', () => {
    expect(activeOutputs(null).size).toBe(0)
  })
  it('every output of the controller can be seen lit', () => {
    const all: Pad = { buttons: 0xffff, lt: 255, rt: 255, lx: 32767, ly: 32767, rx: 32767, ry: 32767 }
    const leftAndDown: Pad = { buttons: 0, lt: 0, rt: 0, lx: -32767, ly: -32767, rx: -32767, ry: -32767 }
    const lit = new Set([...activeOutputs(all), ...activeOutputs(leftAndDown)])
    expect([...OUTPUTS].filter((s) => !lit.has(s))).toEqual([])
  })
})

describe('the pad that comes out of some outputs at full (like the simulator)', () => {
  it('each output lights exactly its button, trigger or direction', () => {
    for (const s of OUTPUTS) {
      expect([...activeOutputs(padFromOutputs([s]))], s).toEqual([s])
    }
  })
  it('they add up: A and LT at once; left and right of the same stick cancel out', () => {
    expect([...activeOutputs(padFromOutputs(['A', 'left_trigger']))].sort()).toEqual(['A', 'left_trigger'])
    expect(activeOutputs(padFromOutputs(['left_joy_left', 'left_joy_right'])).size).toBe(0)
  })
})

describe('which gesture activates each button', () => {
  it('short names of the gestures', () => {
    expect(shortGesture('mp_center_puff')).toBe('Soplo fuerte · central')
    expect(shortGesture('mp_left_sip_soft')).toBe('Sorbo suave · izquierdo')
    expect(shortGesture('right_puff')).toBe('Soplo fuerte · lateral')
    expect(shortGesture('left')).toBe('Joystick ←')
    expect(shortGesture('lip')).toBe('Labio')
  })

  it('gathers the editable rows of each output: first those the controller can do', () => {
    const rows = [
      f('mp_right_sip', 'A', { available: false, reason: { code: 'sensor_not_fitted', sensor: 3 } }),
      f('mp_center_puff', 'A'),
      f('mp_left_sip', 'B'),
      f('mp_left_center_sip', 'A', { editable: false }),
      f('lip', null),
    ]
    const g = outputGestures(rows)
    expect(g.get('A')!.map((x) => x.inputs[0])).toEqual(['mp_center_puff', 'mp_right_sip'])
    expect(g.get('B')!.map((x) => x.inputs[0])).toEqual(['mp_left_sip'])
    expect(g.has('X')).toBe(false)
  })

  it('«operational» needs both things: a gesture that is not fitted or one that does not run goes last even if its tube would put it first', () => {
    // The one that is not done is that of a tube that comes earlier (the left one) and the one that is, of a tube that comes later (the right one): by
    // natural order the first would come out, and only the controller being able to do the second changes that.
    const notFitted = f('mp_left_sip', 'A', { available: false, reason: { code: 'sensor_not_fitted', sensor: 1 } })
    const doesNotRun = f('mp_left_puff', 'A', { supported: false, reason: { code: 'unsupported_function' } })
    const both = f('mp_left_sip_soft', 'A', { available: false, supported: false })
    const does = f('mp_right_puff', 'A')
    for (const bad of [notFitted, doesNotRun, both]) {
      expect(outputGestures([bad, does]).get('A')!.map((x) => x.inputs[0]), bad.inputs[0]).toEqual(['mp_right_puff', bad.inputs[0]])
      expect(outputGestures([does, bad]).get('A')!.map((x) => x.inputs[0]), bad.inputs[0]).toEqual(['mp_right_puff', bad.inputs[0]])
    }
    // Among those not done, and among those that are, the order of the tubes rules.
    expect(outputGestures([doesNotRun, notFitted]).get('A')!.map((x) => x.inputs[0])).toEqual(['mp_left_sip', 'mp_left_puff'])
    const also = f('mp_center_sip', 'A')
    expect(outputGestures([does, also]).get('A')!.map((x) => x.inputs[0])).toEqual(['mp_center_sip', 'mp_right_puff'])
  })

  it('the label of the button: the first gesture and «+N» if there are more', () => {
    expect(outputText([])).toBeNull()
    expect(outputText([f('mp_center_puff', 'A')])).toBe('Soplo fuerte · central')
    expect(outputText([f('mp_center_puff', 'A'), f('lip', 'A'), f('up', 'A')])).toBe('Soplo fuerte · central +2')
  })
})

describe('choosing a gesture for a button (the other way round)', () => {
  it('lists every editable gesture, says which are in use and which already activate that button', () => {
    const rows = [
      f('mp_center_puff', 'A', { action: 'jump' }),
      f('mp_left_sip', 'B'),
      f('mp_right_sip', null, { available: false, reason: { code: 'sensor_not_fitted', sensor: 3 } }),
      f('mp_left_center_sip', 'Y', { editable: false }),
    ]
    const o = gestureOptions(rows, 'A')
    expect(o.map((x) => x.input)).toEqual(['mp_left_sip', 'mp_center_puff', 'mp_right_sip'])
    expect(o.find((x) => x.input === 'mp_center_puff')).toMatchObject({ alreadyThere: true, outputs: [{ output: 'A', action: 'jump' }] })
    expect(o.find((x) => x.input === 'mp_left_sip')).toMatchObject({ alreadyThere: false, outputs: [{ output: 'B', action: null }] })
    expect(o.find((x) => x.input === 'mp_right_sip')).toMatchObject({ outputs: [], reason: { code: 'sensor_not_fitted', sensor: 3 } })
  })

  it('lists a gesture with several outputs once, with all of them in file order', () => {
    const rows = [f('mp_center_puff', 'A', { action: 'jump', row: 4 }), f('mp_left_sip', 'B', { row: 5 }), f('mp_center_puff', 'left_bumper', { row: 6 })]
    const o = gestureOptions(rows, 'left_bumper')
    expect(o.map((x) => x.input)).toEqual(['mp_left_sip', 'mp_center_puff'])
    expect(o.find((x) => x.input === 'mp_center_puff')).toMatchObject({
      alreadyThere: true,
      outputs: [
        { output: 'A', action: 'jump' },
        { output: 'left_bumper', action: null },
      ],
    })
    expect(outputsText(o.find((x) => x.input === 'mp_center_puff')!.outputs)).toBe('A (jump) · LB')
  })
})
