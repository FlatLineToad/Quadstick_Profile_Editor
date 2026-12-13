// @vitest-environment node
// Which controller the game sees, by the profile's platform, and the names its buttons have on it.
import { describe, expect, it } from 'vitest'
import { en } from '@/i18n/catalogs/en'
import { es } from '@/i18n/catalogs/es'
import { LANGUAGES } from '@/i18n/languages'
import { OUTPUTS } from './capabilities'
import { CONTROLLER_KINDS, controllerOf } from './game-controller'
import { gameControllerTexts, outputLabelOf } from './labels'

describe('the controller of each platform', () => {
  it('PS5 → DualSense, Switch → Switch 2 Pro, and Xbox, PC or none → the Xbox one', () => {
    expect(controllerOf('ps5')).toBe('dualsense')
    expect(controllerOf('switch')).toBe('switch')
    expect(controllerOf('xbox')).toBe('xbox')
    expect(controllerOf('pc')).toBe('xbox')
    expect(controllerOf(null)).toBe('xbox')
    expect(controllerOf(undefined)).toBe('xbox')
  })
})

describe('the names of the buttons on each controller', () => {
  it('on the PS5 one, the face buttons are its symbols and the shoulders L1/L2', () => {
    expect(outputLabelOf(es, 'A', 'dualsense').text).toBe('Cruz (✕)')
    expect(outputLabelOf(es, 'Y', 'dualsense').text).toBe('Triángulo (△)')
    expect(outputLabelOf(es, 'left_bumper', 'dualsense').text).toBe('L1')
    expect(outputLabelOf(es, 'right_trigger', 'dualsense').text).toBe('R2')
    expect(outputLabelOf(en, 'guide', 'dualsense').text).toBe('PS button')
  })
  it('on the Switch one they go by position: the bottom button (the profile’s A) is B, and the shoulders are L/ZL', () => {
    expect(outputLabelOf(es, 'A', 'switch').text).toBe('B')
    expect(outputLabelOf(es, 'B', 'switch').text).toBe('A')
    expect(outputLabelOf(es, 'X', 'switch').text).toBe('Y')
    expect(outputLabelOf(es, 'Y', 'switch').text).toBe('X')
    expect(outputLabelOf(es, 'left_trigger', 'switch').text).toBe('ZL')
    expect(outputLabelOf(es, 'guide', 'switch').text).toBe('Botón HOME')
  })
  it('what the PS5 and Switch ones do not rename (the sticks, the D-pad) keeps the Xbox name, and the Xbox one is unchanged', () => {
    for (const kind of ['dualsense', 'switch'] as const) {
      expect(outputLabelOf(es, 'dpad_N', kind).text).toBe(outputLabelOf(es, 'dpad_N').text)
      expect(outputLabelOf(es, 'left_joy_up', kind).text).toBe(outputLabelOf(es, 'left_joy_up').text)
    }
    expect(outputLabelOf(es, 'A', 'xbox')).toEqual(outputLabelOf(es, 'A'))
  })
  it('in every language, every output has a known name on every controller, and the renamed ones are only outputs', () => {
    for (const { code, catalog } of LANGUAGES) {
      for (const kind of CONTROLLER_KINDS) {
        for (const o of OUTPUTS) expect(outputLabelOf(catalog, o, kind).known, `${code} ${kind} ${o}`).toBe(true)
      }
      for (const kind of ['dualsense', 'switch'] as const) {
        const c = catalog.gameControllers[kind]
        for (const o of [...Object.keys(c.outputs), ...Object.keys(c.briefOutputs)]) expect(OUTPUTS, `${code} ${kind} ${o}`).toContain(o)
      }
    }
  })
  it('the drawing’s button, the title and the note: the Switch one says that its buttons go by position', () => {
    expect(gameControllerTexts(es, 'xbox')).toEqual({ name: es.deviceView.xbox, title: es.xboxController.title, note: null })
    expect(gameControllerTexts(es, 'dualsense').title).toBe('El mando de PS5 que ve el juego')
    expect(gameControllerTexts(es, 'switch').note).toMatch(/posición/)
  })
})
