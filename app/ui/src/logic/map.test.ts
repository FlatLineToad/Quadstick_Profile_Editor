// @vitest-environment node
//
// The controller map logic: which sensor each gesture is (PS1 to PS4), its strength, when an output is
// proportional, the text of each label, and which button is on and how much.
import { describe, expect, it } from 'vitest'
import type { RowView } from '@/api/generated/RowView'
import type { Pad } from '@/api/generated/Pad'
import { OUTPUTS } from './capabilities'
import { outputGestures } from './controller'
import {
  litControl,
  isProportional,
  isAnalogOutput,
  outputStatus,
  inputGesture,
  outputLevel,
  outputPill,
  accessibleText,
  gestureText,
} from './map'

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

describe('which sensor, direction and strength each gesture is', () => {
  it('the left tube is PS1, the center one PS2, the right one PS3 and the side one PS4', () => {
    expect(inputGesture('mp_left_puff')).toMatchObject({ sensor: 1 })
    expect(inputGesture('mp_center_puff')).toMatchObject({ sensor: 2 })
    expect(inputGesture('mp_right_puff')).toMatchObject({ sensor: 3 })
    expect(inputGesture('right_puff')).toMatchObject({ sensor: 4 })
  })
  it('sip and puff, and soft (with «_soft») or hard', () => {
    expect(inputGesture('mp_left_sip')).toMatchObject({ direction: 'sip', level: 'hard' })
    expect(inputGesture('mp_center_sip_soft')).toMatchObject({ direction: 'sip', level: 'soft' })
    expect(inputGesture('mp_right_puff_soft')).toMatchObject({ direction: 'puff', level: 'soft' })
    expect(inputGesture('right_sip_soft')).toMatchObject({ sensor: 4, direction: 'sip', level: 'soft' })
  })
  it('the lip, the joystick and what is not known belong to no pressure sensor', () => {
    for (const e of ['lip', 'left', 'right', 'up', 'down', 'mp_left_puff mp_left_sip', 'something']) {
      expect(inputGesture(e), e).toMatchObject({ sensor: null, direction: null, level: null })
    }
  })
})

describe('the text of a gesture, with the tube and the strength written out', () => {
  it('«Center ▲ hard puff»: the tube, the direction arrow and the two words', () => {
    expect(gestureText(inputGesture('mp_center_puff'))).toBe('Central ▲ Soplo fuerte')
    expect(gestureText(inputGesture('mp_left_sip_soft'))).toBe('Izquierdo ▼ Sorbo suave')
    expect(gestureText(inputGesture('right_puff_soft'))).toBe('Lateral ▲ Soplo suave')
    expect(gestureText(inputGesture('mp_right_sip'))).toBe('Derecho ▼ Sorbo fuerte')
  })
  it('the lip and the joystick, with their usual name', () => {
    expect(gestureText(inputGesture('lip'))).toBe('Labio')
    expect(gestureText(inputGesture('left'))).toBe('Joystick ←')
    expect(gestureText(inputGesture('up'))).toBe('Joystick ↑')
  })
})

describe('proportional output: a hard pressure gesture on a trigger or an axis', () => {
  it('the triggers and the stick directions are analog; the buttons and the D-pad are not', () => {
    for (const s of ['left_trigger', 'right_trigger', 'left_joy_up', 'right_joy_left', 'right_joy_down']) {
      expect(isAnalogOutput(s), s).toBe(true)
    }
    for (const s of ['A', 'left_bumper', 'left_stick', 'dpad_N', 'back', 'guide']) expect(isAnalogOutput(s), s).toBe(false)
  })
  it('the hard gesture is (it follows the pressure between the hard threshold and the maximum)', () => {
    expect(isProportional('mp_left_puff', 'right_trigger')).toBe(true)
    expect(isProportional('mp_center_sip', 'left_joy_up')).toBe(true)
    expect(isProportional('right_puff', 'left_trigger')).toBe(true)
  })
  it('the soft one is not (it delivers the whole output), nor on a button, nor the lip or the joystick', () => {
    expect(isProportional('mp_left_puff_soft', 'right_trigger')).toBe(false)
    expect(isProportional('mp_left_puff', 'A')).toBe(false)
    expect(isProportional('mp_left_puff', 'dpad_N')).toBe(false)
    expect(isProportional('lip', 'left_trigger')).toBe(false)
    expect(isProportional('left', 'left_joy_left')).toBe(false)
  })
  it('a hard tube combination is too (the firmware gives the lowest of its tubes), and a soft one is not', () => {
    expect(isProportional('mp_left_center_puff', 'left_trigger')).toBe(true)
    expect(isProportional('mp_triple_sip', 'right_joy_down')).toBe(true)
    expect(isProportional('mp_left_center_puff_soft', 'left_trigger')).toBe(false)
    expect(isProportional('mp_left_right_puff', 'A')).toBe(false)
    expect(isProportional('mp_right_mode_sip', 'left_trigger')).toBe(false)
  })
})

describe('the label of a button (the pill of the map)', () => {
  it('with no gestures there is no label', () => {
    expect(outputPill('A', [], false)).toBeNull()
  })
  it('one gesture: its text, the sensor and the strength to paint, and nothing else', () => {
    expect(outputPill('A', [f('mp_center_puff', 'A')], false)).toEqual({
      output: 'A',
      text: 'Central ▲ Soplo fuerte',
      sensor: 2,
      level: 'hard',
      proportional: false,
      off: null,
      behavior: null,
    })
  })
  it('it carries the behaviour of its first gesture when it is a known one other than «normal»', () => {
    expect(outputPill('A', [f('mp_center_puff', 'A', { function: 'toggle' })], false)?.behavior).toBe('toggle')
    expect(outputPill('A', [f('mp_center_puff', 'A', { function: 'duty' }), f('lip', 'A', { function: 'toggle' })], false)?.behavior).toBe('duty')
    expect(outputPill('A', [f('mp_center_puff', 'A'), f('lip', 'A', { function: 'toggle' })], false)?.behavior).toBeNull()
    expect(outputPill('A', [f('mp_center_puff', 'A', { function: 'sideways' })], false)?.behavior).toBeNull()
  })
  it('on a stick or the D-pad it carries the part in front («↑», «Click»)', () => {
    expect(outputPill('left_joy_up', [f('up', 'left_joy_up')], true)?.text).toBe('↑ Joystick ↑')
    expect(outputPill('left_stick', [f('mp_left_sip', 'left_stick')], true)?.text).toBe('Pulsar Izquierdo ▼ Sorbo fuerte')
    expect(outputPill('dpad_E', [f('right_puff_soft', 'dpad_E')], true)?.text).toBe('→ Lateral ▲ Soplo suave')
  })
  it('with several gestures it shows the first (in the order of the tubes) and «+N»', () => {
    const p = outputPill('A', [f('mp_left_sip', 'A'), f('mp_center_puff', 'A'), f('lip', 'A')], false)
    expect(p?.text).toBe('Izquierdo ▼ Sorbo fuerte +2')
    expect(p?.sensor).toBe(1)
    expect(outputPill('A', [f('mp_left_sip', 'A'), f('lip', 'A')], false)?.text).toBe('Izquierdo ▼ Sorbo fuerte +1')
  })
  it('a trigger with a hard gesture is proportional; with a soft one, it is not', () => {
    expect(outputPill('right_trigger', [f('mp_left_puff', 'right_trigger')], false)?.proportional).toBe(true)
    expect(outputPill('right_trigger', [f('mp_left_puff_soft', 'right_trigger')], false)?.proportional).toBe(false)
  })
  it('the lip and the joystick have no sensor or strength (the map paints them with the brand colour)', () => {
    expect(outputPill('A', [f('lip', 'A')], false)).toMatchObject({ text: 'Labio', sensor: null, level: null })
  })
})

describe('a gesture this controller does not run is marked as off', () => {
  it('a sensor that is not fitted: «not mounted»; a gesture that does not run: «doesn’t run»', () => {
    const notFitted = f('mp_right_puff', 'left_trigger', { available: false, reason: { code: 'sensor_not_fitted', sensor: 3 } })
    expect(outputPill('left_trigger', [notFitted], false)).toMatchObject({ text: 'Derecho ▲ Soplo fuerte', sensor: 3, off: 'not_fitted' })
    const doesNotRun = f('mp_left_puff', 'A', { supported: false, reason: { code: 'unsupported_function' } })
    expect(outputPill('A', [doesNotRun], false)).toMatchObject({ off: 'does_not_run' })
    // If it fails both things, what matters is that it is not executed.
    const both = f('mp_left_puff', 'A', { supported: false, available: false })
    expect(outputPill('A', [both], false)?.off).toBe('does_not_run')
    expect(outputPill('A', [f('mp_left_puff', 'A')], false)?.off).toBeNull()
  })
  it('the first gesture decides (those the controller can do go first): with a good one behind a bad one, the good one rules', () => {
    const bad = f('mp_right_puff', 'A', { available: false })
    const ok = f('mp_left_puff', 'A')
    const order = outputGestures([bad, ok]).get('A')!
    expect(order[0]).toBe(ok)
    expect(outputPill('A', order, false)?.off).toBeNull()
    // Even if its tube would put it first: the one that is not executed, last.
    const doesNotRun = f('mp_left_sip', 'A', { supported: false })
    const other = f('mp_center_puff', 'A')
    expect(outputGestures([doesNotRun, other]).get('A')![0]).toBe(other)
  })
  it('the accessible name says so, with the reason from the core when it is something other than «not mounted»', () => {
    const notFitted = f('mp_right_puff', 'left_trigger', { available: false, reason: { code: 'sensor_not_fitted', sensor: 3 } })
    expect(accessibleText('left_trigger', [notFitted])).toBe('Soplo fuerte · derecho, proporcional, no montado')
    const doesNotRun = f('mp_left_puff', 'A', { supported: false, reason: { code: 'unsupported_function' } })
    expect(accessibleText('A', [doesNotRun])).toBe('Soplo fuerte · izquierdo, no se ejecuta: función no admitida en esta versión')
    expect(accessibleText('A', [f('mp_left_puff', 'A', { supported: false, reason: null })])).toBe('Soplo fuerte · izquierdo, no se ejecuta')
  })
})

describe('what a screen reader reads of the gesture of a button', () => {
  it('the gesture with its usual name, which already says the tube (without the PSn of the board)', () => {
    expect(accessibleText('A', [f('mp_center_puff', 'A')])).toBe('Soplo fuerte · central')
    expect(accessibleText('A', [f('lip', 'A')])).toBe('Labio')
  })
  it('says it is proportional and how many more there are', () => {
    expect(accessibleText('right_trigger', [f('mp_left_puff', 'right_trigger')])).toBe('Soplo fuerte · izquierdo, proporcional')
    expect(accessibleText('A', [f('mp_left_sip', 'A'), f('lip', 'A')])).toBe('Sorbo fuerte · izquierdo, y 1 más')
    expect(accessibleText('left_trigger', [f('mp_right_puff', 'left_trigger'), f('lip', 'left_trigger'), f('up', 'left_trigger')])).toBe(
      'Soplo fuerte · derecho, proporcional, y 2 más',
    )
  })
  it('says the behaviour right after the gesture, when it is not the normal one', () => {
    expect(accessibleText('A', [f('mp_center_puff', 'A', { function: 'toggle' })])).toBe('Soplo fuerte · central, Conmutar')
    expect(accessibleText('right_trigger', [f('mp_left_puff', 'right_trigger', { function: 'repeat' }), f('lip', 'right_trigger')])).toBe(
      'Soplo fuerte · izquierdo, Repetir, proporcional, y 1 más',
    )
    expect(accessibleText('A', [f('mp_center_puff', 'A', { function: 'normal' })])).toBe('Soplo fuerte · central')
  })
  it('with no gestures, nothing', () => {
    expect(accessibleText('A', [])).toBeNull()
  })
})

describe('which button is lit and how much', () => {
  it('lit if the telemetry sends it or if it is being tried with the mouse or the keyboard; otherwise, with a gesture or free', () => {
    const gestures = new Map([['A', [f('lip', 'A')]]])
    const active = new Set(['B'])
    expect(outputStatus('A', gestures, active, null)).toBe('assigned')
    expect(outputStatus('B', gestures, active, null)).toBe('lit')
    expect(outputStatus('X', gestures, active, null)).toBe('free')
    expect(outputStatus('X', gestures, active, 'X')).toBe('lit')
    expect(outputStatus('A', gestures, active, 'X')).toBe('assigned')
  })
  it('the buttons are all or nothing', () => {
    expect(outputLevel('A', { ...rest, buttons: 0x1000 }, null)).toBe(1)
    expect(outputLevel('A', rest, null)).toBe(0)
    expect(outputLevel('dpad_N', { ...rest, buttons: 0x0001 }, null)).toBe(1)
  })
  it('a trigger follows how far it is pressed (0 to 255) from 5 %', () => {
    expect(outputLevel('left_trigger', { ...rest, lt: 255 }, null)).toBe(1)
    expect(outputLevel('left_trigger', { ...rest, lt: 128 }, null)).toBeCloseTo(0.502, 2)
    expect(outputLevel('right_trigger', { ...rest, rt: 12 }, null)).toBe(0)
    expect(outputLevel('right_trigger', { ...rest, rt: 13 }, null)).toBeCloseTo(13 / 255, 3)
  })
  it('a stick direction follows how far the axis tilts, only towards its side', () => {
    expect(outputLevel('left_joy_right', { ...rest, lx: 16384 }, null)).toBeCloseTo(0.5, 2)
    expect(outputLevel('left_joy_left', { ...rest, lx: 16384 }, null)).toBe(0)
    expect(outputLevel('left_joy_left', { ...rest, lx: -32767 }, null)).toBe(1)
    // The XInput axis reaches -32768: it does not go past 1.
    expect(outputLevel('left_joy_left', { ...rest, lx: -32768 }, null)).toBe(1)
    expect(outputLevel('right_joy_up', { ...rest, ry: 32767 }, null)).toBe(1)
    expect(outputLevel('right_joy_down', { ...rest, ry: -32767 }, null)).toBe(1)
    expect(outputLevel('right_joy_up', { ...rest, ry: 1000 }, null)).toBe(0)
  })
  it('trying with the mouse or the keyboard lights at maximum; with no controller, there is nothing else', () => {
    expect(outputLevel('left_trigger', null, 'left_trigger')).toBe(1)
    expect(outputLevel('left_trigger', null, 'A')).toBe(0)
    expect(outputLevel('A', null, null)).toBe(0)
    expect(outputLevel('left_trigger', { ...rest, lt: 128 }, 'left_trigger')).toBe(1)
  })
  it('every output of the controller can be seen lit at full', () => {
    const all: Pad = { buttons: 0xffff, lt: 255, rt: 255, lx: 32767, ly: 32767, rx: 32767, ry: 32767 }
    const leftDown: Pad = { buttons: 0, lt: 0, rt: 0, lx: -32767, ly: -32767, rx: -32767, ry: -32767 }
    const silent = OUTPUTS.filter((s) => outputLevel(s, all, null) === 0 && outputLevel(s, leftDown, null) === 0)
    expect([...silent]).toEqual([])
  })
  it('a control (several outputs) is lit if any of them is', () => {
    const levels = (m: Record<string, number>) => (s: string) => m[s] ?? 0
    expect(litControl(['left_stick', 'left_joy_up'], levels({ left_joy_up: 0.3 }))).toBe(true)
    expect(litControl(['left_stick', 'left_joy_up'], levels({ A: 1 }))).toBe(false)
  })
})
