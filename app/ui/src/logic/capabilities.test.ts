// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { assignableInput, combinationOf, COMBINATION_INPUTS, EXTRA_INPUTS, EXTRA_OUTPUTS, INPUTS, KEYBOARD, MODE_SETTINGS, modeSetting, modeSettingValueOk, OUTPUTS, runsInput, runsOutput } from './capabilities'

const json = JSON.parse(
  readFileSync(new URL('../../../protocol/capabilities_v1.json', import.meta.url), 'utf8'),
) as {
  inputs: string[]
  outputs: string[]
  extra_inputs: string[]
  extra_outputs: string[]
  keyboard: string[]
  mode_settings: Record<string, [number, number]>
}

describe('capabilities of the v1 controller', () => {
  it('the selectable outputs are exactly those of capabilities_v1.json', () => {
    expect([...OUTPUTS]).toEqual(json.outputs)
  })
  it('the inputs are exactly those of capabilities_v1.json', () => {
    expect([...INPUTS]).toEqual(json.inputs)
  })
  it('what the controller runs beyond the editor is exactly that of capabilities_v1.json', () => {
    expect([...EXTRA_INPUTS]).toEqual(json.extra_inputs)
    expect([...EXTRA_OUTPUTS]).toEqual(json.extra_outputs)
    expect([...KEYBOARD]).toEqual(json.keyboard)
    expect(MODE_SETTINGS).toEqual(json.mode_settings)
  })
  it('the 16 tube combinations can be assigned, and nothing else of the extra inputs', () => {
    expect(COMBINATION_INPUTS).toHaveLength(16)
    expect(COMBINATION_INPUTS[0]).toBe('mp_left_center_sip')
    expect(COMBINATION_INPUTS[15]).toBe('mp_triple_puff_soft')
    expect(assignableInput('mp_triple_puff')).toBe(true)
    expect(assignableInput('mp_left_sip')).toBe(true)
    for (const no of ['mp_right_mode_sip', 'MP_LEFT_CENTER_SIP', 'NE', 'lip_soft', 'constant', '']) expect(assignableInput(no), no).toBe(false)
  })
  it('says which tube combination an input is, with its tubes from left to right and its sensors', () => {
    expect(combinationOf('mp_right_center_sip_soft')).toEqual({ group: 'centerRight', prefix: 'mp_right_center', sensors: [2, 3] })
    expect(combinationOf('mp_triple_puff')?.sensors).toEqual([1, 2, 3])
    expect(combinationOf('mp_left_right_sip')?.group).toBe('leftRight')
    for (const no of ['mp_left_sip', 'mp_right_mode_sip', 'MP_LEFT_CENTER_SIP', 'mp_left_center_blow', 'mp_triple_sip_softer', 'lip']) {
      expect(combinationOf(no), no).toBeNull()
    }
    expect(COMBINATION_INPUTS.every((i) => combinationOf(i) !== null)).toBe(true)
    expect(EXTRA_INPUTS.filter((i) => combinationOf(i) !== null)).toEqual(COMBINATION_INPUTS)
  })
  it('reads tokens and values like the core', () => {
    expect(runsInput('mp_left_center_puff') && runsInput('NE_inner') && runsInput('lip')).toBe(true)
    expect(runsInput('ne') || runsInput('Constant')).toBe(false)
    expect(runsOutput('kb_a') && runsOutput('mouse_left') && runsOutput('increment_mode') && runsOutput('A')).toBe(true)
    expect(runsOutput('kb_A') || runsOutput('kb_') || runsOutput('mouse_speed') || runsOutput('touch')).toBe(false)
    expect(modeSetting('Mouse_Speed')).toEqual(json.mode_settings.mouse_speed)
    expect(modeSetting('digital_out_1')).toBeNull()
    const range = [0, 250] as const
    expect(['0', '250', '+200', '007'].every((v) => modeSettingValueOk(range, [v]))).toBe(true)
    expect(['251', '-1', '20.5', '2e2', 'abc', ''].some((v) => modeSettingValueOk(range, [v]))).toBe(false)
    expect(modeSettingValueOk(range, ['1', '2'])).toBe(false)
  })
})
