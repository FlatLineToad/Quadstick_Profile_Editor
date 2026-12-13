// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { RowReason } from '@/api/generated/RowReason'
import { en } from '@/i18n/catalogs/en'
import { es } from '@/i18n/catalogs/es'
import { LANGUAGES } from '@/i18n/languages'
import { COMBINATION_INPUTS, EXTRA_INPUTS, EXTRA_OUTPUTS, INPUTS, OUTPUTS } from './capabilities'
import { shortGesture } from './controller'
import { setLanguageForTests, texts } from '@/i18n/state'
import {
  inputLabelOf,
  modeSettingLabel,
  outputLabelOf,
  orderInGroup,
  CATEGORIES,
  categoryOf,
  isPlayStationReason,
  isPlayStationOutput,
  rowReasonText,
  shortLabel,
  inputOf,
  inputLabel,
  inputsLabel,
  outputLabel,
  inputGroup,
  GROUPS,
} from './labels'

describe('labels of the inputs', () => {
  it('each input of the controller has a plain name', () => {
    for (const e of INPUTS) {
      expect(inputLabel(e).known, e).toBe(true)
    }
  })
  it('so do the inputs it runs and the editor does not assign, in every language: never «input this controller does not have»', () => {
    // Baldur's Gate 3 (factory profile) uses `lip_soft`: the report showed a row the controller runs as unknown.
    for (const { code, catalog } of LANGUAGES) {
      for (const e of [...INPUTS, ...EXTRA_INPUTS]) {
        const label = inputLabelOf(catalog, e)
        expect(label.known, `${code} ${e}`).toBe(true)
        expect(label.text, `${code} ${e}`).not.toMatch(/_/)
      }
    }
  })
  it('the joystick zones, the lip held part way and the inputs with no gesture, with the agreed names', () => {
    expect(inputLabel('N').text).toBe('Joystick a fondo · arriba')
    expect(inputLabel('SW').text).toBe('Joystick a fondo · abajo a la izquierda')
    expect(inputLabel('E_inner').text).toBe('Joystick a medias · a la derecha')
    expect(inputLabel('any_direction').text).toBe('Joystick hacia cualquier lado')
    expect(inputLabel('center').text).toBe('Joystick en el centro')
    expect(inputLabel('constant').text).toBe('Siempre, sin gesto')
    expect(inputLabel('lip_soft').text).toBe('Labio a medias')
    expect(inputLabelOf(en, 'NE_inner').text).toBe('Joystick part way · up and right')
    expect(inputLabelOf(en, 'lip_soft').text).toBe('Lip part way')
  })
  it('uses the agreed names', () => {
    expect(inputLabel('mp_center_puff').text).toBe('Soplo fuerte · tubo central')
    expect(inputLabel('mp_left_sip_soft').text).toBe('Sorbo suave · tubo izquierdo')
    expect(inputLabel('mp_right_sip').text).toBe('Sorbo fuerte · tubo derecho')
    expect(inputLabel('right_puff_soft').text).toBe('Soplo suave · tubo lateral')
    expect(inputLabel('lip').text).toBe('Labio')
    expect(inputLabel('left').text).toBe('Joystick a la izquierda')
    expect(inputLabel('up').text).toBe('Joystick arriba')
  })
  it('the two-tube combinations have a name too', () => {
    expect(inputLabel('mp_left_center_sip').text).toBe('Sorbo fuerte · tubos izquierdo y central')
    expect(inputLabel('mp_right_center_puff').text).toBe('Soplo fuerte · tubos central y derecho')
  })
  it('a sequence joins the names of each step, with the separator of the language (the core sends the list: R5)', () => {
    expect(inputsLabel(['mp_left_sip', 'lip']).text).toBe('Sorbo fuerte · tubo izquierdo, luego Labio')
    expect(inputsLabel(['mp_left_sip', 'lip']).known).toBe(true)
    expect(inputsLabel(['lip']).text).toBe(inputLabel('lip').text)
    expect(inputsLabel(['mp_left_sip', 'weird']).known).toBe(false)
  })
  it('the input of a row for comparing: the only one, or a sequence that matches none', () => {
    expect(inputOf({ inputs: ['lip'] })).toBe('lip')
    expect(inputOf({ inputs: ['mp_left_sip', 'lip'] })).not.toBe('mp_left_sip')
    expect(inputOf({ inputs: ['mp_left_sip', 'lip'] })).not.toContain('luego')
  })
  it('what is unknown does not show the internal name', () => {
    const e = inputLabel('mouse_wheel_thing')
    expect(e.known).toBe(false)
    expect(e.text).not.toContain('mouse_wheel_thing')
  })
  it('groups by tube', () => {
    expect(inputGroup('mp_left_puff_soft')).toBe('left')
    expect(inputGroup('mp_center_sip')).toBe('center')
    expect(inputGroup('mp_right_sip')).toBe('right')
    expect(inputGroup('right_puff')).toBe('side')
    expect(inputGroup('lip')).toBe('lip')
    expect(inputGroup('down')).toBe('joystick')
    expect(inputGroup('digital_in_1')).toBe('inJack')
    expect(inputGroup('digital_in_2')).toBe('inJack')
    expect(orderInGroup('digital_in_1')).toBeLessThan(orderInGroup('digital_in_2'))
    expect(inputGroup('mp_left_center_sip')).toBe('leftCenter')
    expect(inputGroup('mp_right_center_puff_soft')).toBe('centerRight')
    expect(inputGroup('mp_left_right_puff')).toBe('leftRight')
    expect(inputGroup('mp_triple_sip_soft')).toBe('triple')
    expect(inputGroup('mp_right_mode_sip')).toBe('other')
  })
  it('the tube combinations go between the side tube and the lip', () => {
    expect(GROUPS.slice(3, 9)).toEqual(['side', 'leftCenter', 'centerRight', 'leftRight', 'triple', 'lip'])
  })
  it('the 16 combinations have a long and a short label in both languages', () => {
    for (const language of ['en', 'es'] as const) {
      setLanguageForTests(language)
      for (const i of COMBINATION_INPUTS) {
        expect(inputLabel(i).known, `${language} ${i}`).toBe(true)
        expect(texts().shortInputs[i], `${language} ${i}`).toBeTruthy()
        expect(shortGesture(i)).toBe(texts().shortInputs[i])
      }
    }
  })
})

describe('labels of the outputs', () => {
  it('the categories share out the 25 outputs, and the two that change mode, without repeating any', () => {
    const all = CATEGORIES.flatMap((c) => c.outputs)
    expect(new Set(all).size).toBe(all.length)
    expect([...all].sort()).toEqual([...OUTPUTS, 'increment_mode', 'decrement_mode'].sort())
  })
  it('each output has a long and a short name', () => {
    for (const s of OUTPUTS) {
      expect(outputLabel(s).known, s).toBe(true)
      expect(shortLabel(s).length, s).toBeGreaterThan(0)
    }
  })
  it('uses the agreed names', () => {
    expect(outputLabel('A').text).toBe('A')
    expect(outputLabel('left_bumper').text).toBe('LB (parachoques izquierdo)')
    expect(outputLabel('left_stick').text).toBe('Pulsar stick izquierdo')
    expect(outputLabel('right_stick').text).toBe('Pulsar stick derecho')
    expect(outputLabel('back').text).toBe('Atrás')
    expect(outputLabel('start').text).toBe('Inicio')
    expect(outputLabel('guide').text).toBe('Botón Xbox')
    expect(outputLabel('left_trigger').text).toBe('LT (gatillo izquierdo)')
    expect(outputLabel('right_joy_up').text).toBe('Stick derecho arriba')
    expect(outputLabel('dpad_W').text).toBe('Cruceta izquierda')
  })
  it('knows which category each output is in', () => {
    expect(categoryOf('B')).toBe('buttons')
    expect(categoryOf('right_trigger')).toBe('triggers')
    expect(categoryOf('left_joy_down')).toBe('leftStick')
    expect(categoryOf('right_joy_left')).toBe('rightStick')
    expect(categoryOf('dpad_N')).toBe('dpad')
    expect(categoryOf('circle')).toBeNull()
  })
  it('recognises the PlayStation outputs, which are case-sensitive', () => {
    expect(isPlayStationOutput('circle')).toBe(true)
    expect(isPlayStationOutput('x')).toBe(true)
    expect(isPlayStationOutput('X')).toBe(false)
    expect(isPlayStationOutput('start')).toBe(false)
    expect(outputLabel('circle').text).toBe('Círculo')
  })
  it('what is unknown does not show the internal name', () => {
    // A misspelt key of a real profile: the controller does not have it.
    for (const output of ['kb_left_shi', 'mouse_wheel_thing']) {
      const s = outputLabel(output)
      expect(s.known, output).toBe(false)
      expect(s.text, output).toBe(es.unknownOutput)
      expect(s.text, output).not.toContain(output)
    }
  })
})

describe('the keyboard and the mouse, which the controller runs', () => {
  // Every key the 316 factory profiles of the QuadStick use (2026-12-04), but the misspelt ones (`kb_left_shi`).
  const USED_KEYS = [
    'left_shift', 'left_control', 'w', 's', 'left_alt', 'left_gui', 'tab', 'escape', 'v', 'a', 'c', 'space', 'delete',
    'q', 'enter', '0', 'x', '8', 'd', 'f1', 'g', 'backspace', 'e', 'f', 'r', 'keypad_plus', 'z', 't', 'dot', 'o', 'h',
    'k', '1', 'f5', '3', 'm', '2', '4', 'b', 'right_arrow', 'left_arrow', 'up_arrow', '5', 'down_arrow', 'y',
    'right_shift', 'l', '7', '9', 'p', 'i', '6', 'grave_accent_and_tilde', 'slash', 'semicolon', 'f7', 'apostrophe',
    'f6', 'n', 'f2', 'right_alt', 'u', 'f4', 'page_up', 'page_down', 'keypad_tab', 'j', 'home', 'f8', 'right_control',
    'f10', 'pause', 'f3', 'comma', 'end', 'f12', 'minus', 'opening_bracket', 'closing_bracket', 'keypad_asterisk',
    'caps_lock', 'keypad_0', 'keypad_6', 'insert', 'f9', 'keypad_minus', 'keypad_7', 'keypad_5', 'equal', 'backslash',
    'num_lock', 'keypad_9', 'keypad_4', 'f11', 'printscreen', 'non_us_backslash_and_pipe', 'keypad_slash',
    'keypad_dot', 'keypad_3', 'keypad_1',
  ]
  const MOUSE = EXTRA_OUTPUTS.filter((s) => s.startsWith('mouse_'))

  it('the mouse and the keys the profiles use have a plain name in every language, never the internal one', () => {
    for (const { code } of LANGUAGES) {
      setLanguageForTests(code)
      for (const s of [...MOUSE, ...USED_KEYS.map((k) => `kb_${k}`)]) {
        const label = outputLabel(s)
        expect(label.known, `${code} ${s}`).toBe(true)
        expect(label.text, `${code} ${s}`).not.toBe(texts().unknownOutput)
        expect(label.text, `${code} ${s}`).not.toContain('_')
      }
    }
    setLanguageForTests('es')
  })
  it('uses the agreed names', () => {
    expect(outputLabel('kb_a').text).toBe('Tecla A')
    expect(outputLabel('kb_8').text).toBe('Tecla 8')
    expect(outputLabel('kb_f5').text).toBe('Tecla F5')
    expect(outputLabel('kb_left_control').text).toBe('Tecla Ctrl izquierda')
    expect(outputLabel('kb_tab').text).toBe('Tecla Tab')
    expect(outputLabel('kb_keypad_plus').text).toBe('Tecla + del teclado numérico')
    expect(outputLabel('kb_keypad_enter').text).toBe('Tecla Intro del teclado numérico')
    expect(outputLabel('kb_keypad_7').text).toBe('Tecla 7 del teclado numérico')
    expect(outputLabel('mouse_left_button').text).toBe('Clic izquierdo')
    expect(outputLabel('mouse_left').text).toBe('Ratón a la izquierda')
    expect(outputLabel('mouse_wheel_up').text).toBe('Rueda del ratón arriba')
    setLanguageForTests('en')
    expect(outputLabel('kb_left_control').text).toBe('Left Ctrl key')
    expect(outputLabel('kb_a').text).toBe('A key')
    expect(outputLabel('mouse_left_button').text).toBe('Left click')
    setLanguageForTests('es')
  })
  it('a key the controller has but the interface does not name is «another key», with no internal name', () => {
    const label = outputLabel('kb_international1')
    expect(label.known).toBe(false)
    expect(label.text).toBe(es.keyboard.other)
    expect(label.text).not.toContain('international')
  })
  it('the catalog `t` names them too (the review findings pass theirs)', () => {
    expect(outputLabelOf(en, 'kb_left_control').text).toBe('Left Ctrl key')
  })
})

describe('a row that sets a preference while its mode is active', () => {
  const row = (output: string, inputs: string[], reason: RowReason | null = null) => ({ output, inputs, reason })

  it('says the preference and its value, not a gesture and an output', () => {
    const label = modeSettingLabel(row('mouse_speed', ['550']))
    expect(label).toEqual({ text: 'Velocidad del ratón: 550 en este modo', known: true })
    expect(modeSettingLabel(row('deflection_multiplier_up', ['126']))?.text).toBe('Ganancia hacia arriba: 126 en este modo')
  })
  it('a preference with options says the option', () => {
    expect(modeSettingLabel(row('mouse_response_curve', ['1']))?.text).toBe('Curva del ratón: Mixta en este modo')
    // A value out of its options is shown as it is (the row's reason says it is not valid).
    expect(modeSettingLabel(row('mouse_response_curve', ['7'], { code: 'invalid_setting_value', min: 0, max: 2 }))?.text).toBe(
      'Curva del ratón: 7 en este modo',
    )
  })
  it('a QuadStick setting this version does not run has a generic name', () => {
    const label = modeSettingLabel(row('enable_rumble', ['1'], { code: 'unsupported_setting' }))
    expect(label).toEqual({ text: es.modeSettingRow(es.otherSetting, '1'), known: false })
    expect(label?.text).not.toContain('enable_rumble')
  })
  it('a gesture row is not a setting', () => {
    expect(modeSettingLabel(row('A', ['mp_left_sip']))).toBeNull()
    expect(modeSettingLabel(row('kb_a', ['mp_left_sip']))).toBeNull()
    expect(modeSettingLabel({ output: null, inputs: ['mp_left_sip'], reason: null })).toBeNull()
  })
  it('in English', () => {
    setLanguageForTests('en')
    expect(modeSettingLabel(row('mouse_speed', ['550']))?.text).toBe('Mouse speed: 550 in this mode')
    setLanguageForTests('es')
  })
})

describe('reasons from the core, readable', () => {
  // The core sends the reason as data (phase 5 R4); with `es` the screen says what the core used to write, with the Xbox
  // output by its plain name (what the UI used to do on the core's sentence).
  it('replaces the internal name of the equivalent output with its plain name', () => {
    expect(rowReasonText(es, { code: 'playstation_output', xbox: 'left_bumper' })).toBe(
      'salida de PlayStation; en este mando equivale a «LB (parachoques izquierdo)»',
    )
    expect(rowReasonText(es, { code: 'playstation_output', xbox: 'A' })).toBe(
      'salida de PlayStation; en este mando equivale a «A»',
    )
  })
  it('leaves the rest as it comes', () => {
    expect(rowReasonText(es, { code: 'sensor_not_fitted', sensor: 3 })).toBe('sensor 3 no montado')
    expect(rowReasonText(es, { code: 'playstation_output', xbox: 'something_odd' })).toBe('salida de PlayStation; en este mando equivale a «something_odd»')
  })
  it('each code says what the core used to say', () => {
    expect(rowReasonText(es, { code: 'unsupported_setting' })).toBe('ajuste del perfil no admitido en esta versión')
    expect(rowReasonText(es, { code: 'invalid_setting_value', min: 0, max: 1000 })).toBe(
      'valor no válido: el mando admite un número entero de 0 a 1000',
    )
    expect(rowReasonText(es, { code: 'unsupported_sequence' })).toBe('secuencia de entradas no admitida en esta versión')
    expect(rowReasonText(es, { code: 'unsupported_input' })).toBe('entrada no admitida en esta versión')
    expect(rowReasonText(es, { code: 'unsupported_function' })).toBe('función no admitida en esta versión')
    expect(rowReasonText(es, { code: 'unsupported_output' })).toBe('salida no admitida en esta versión')
    expect(rowReasonText(es, { code: 'lip_not_fitted' })).toBe('labio no montado')
    expect(rowReasonText(es, { code: 'joystick_not_fitted' })).toBe('joystick no montado')
  })
  it('recognises the PlayStation reason by its code', () => {
    expect(isPlayStationReason({ code: 'playstation_output', xbox: 'B' })).toBe(true)
    expect(isPlayStationReason({ code: 'sensor_not_fitted', sensor: 3 })).toBe(false)
    expect(isPlayStationReason(null)).toBe(false)
  })
})
