// Translations plan, phase 3 (F3.6, F3.7, F3.9): the Editor, the controller map, the sensitivity block and the logic follow
// a change of language without remounting. The other tests run in Spanish (`tests/setup.ts`); these change to English inside
// the test (and `setup.ts` sets Spanish again before the next one).
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { createDemo } from '@/api/demo'
import type { RowView } from '@/api/generated/RowView'
import { errorText } from '@/api/errors'
import { ControllerMap } from '@/components/Gamepad'
import { setLanguageForTests } from '@/i18n/state'
import { en } from '@/i18n/catalogs/en'
import { es } from '@/i18n/catalogs/es'
import { AppContext, createAppContext } from '@/state'
import { capitalize } from '@/logic/text'
import { inputGesture, gestureText } from '@/logic/map'
import { createTelemetrySource } from '@/logic/telemetry'
import { openTree, mountApp } from './helpers'

afterEach(cleanup)

const f = (input: string, output: string | null): RowView => ({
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
})

describe('F3.6: the Editor and the controller map follow the active language', () => {
  it('the controller map changes language once painted: its name, the controls and the legend', () => {
    const platform = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
    const source = createTelemetrySource((publish) => {
      publish(0)
      return 1
    })
    render(
      <AppContext.Provider value={createAppContext(platform, source)}>
        <ControllerMap rows={[f('mp_left_sip', 'A'), f('right_sip', 'left_stick')]} chosen={null} onChoose={() => {}} />
      </AppContext.Provider>,
    )
    const drawing = screen.getByRole('group', { name: es.xboxController.title })
    const nameLS = () => drawing.querySelector('[data-control="LS"] text')?.textContent
    expect(nameLS()).toBe(es.xboxController.leftStick)
    act(() => setLanguageForTests('en'))
    expect(screen.getByRole('group', { name: en.xboxController.title })).toBe(drawing)
    expect(nameLS()).toBe(en.xboxController.leftStick)
    expect(screen.getByText(en.xboxController.legend.directions)).toBeInTheDocument()
    act(() => setLanguageForTests('es'))
    expect(nameLS()).toBe(es.xboxController.leftStick)
  })

  it('the Editor changes language with the profile open, without losing focus', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const live = screen.getByRole('heading', { level: 2, name: es.sensitivity.live })
    const title = screen.getByRole('heading', { level: 2, name: es.deviceView.title })
    const button = within(screen.getByRole('group', { name: es.deviceView.drawing })).getByRole('button', { name: es.deviceView.mouthpiece })
    button.focus()
    act(() => setLanguageForTests('en'))
    expect(screen.getByRole('heading', { level: 2, name: en.sensitivity.live })).toBe(live)
    expect(screen.getByRole('heading', { level: 2, name: en.deviceView.title })).toBe(title)
    expect(button).toHaveTextContent(en.deviceView.mouthpiece)
    expect(button).toHaveFocus()
    act(() => setLanguageForTests('es'))
    expect(live).toHaveTextContent(es.sensitivity.live)
  })
})

describe('F3.7: Sensitivity follows the active language', () => {
  it('the block, the name of each slider and the error of a field already typed change language, without losing focus', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const title = screen.getByRole('heading', { level: 2, name: es.sensitivity.block.title })
    const nameEs = capitalize(es.sensitivity.controlAria(es.sensitivity.sip, es.sensitivity.levels.soft))
    const soft = screen.getByRole('slider', { name: nameEs })
    const field = soft.closest('[data-sensitivity]')!.querySelector<HTMLInputElement>('input:not([type="range"])')!
    await user.clear(field)
    await user.type(field, 'abc{Enter}')
    const alert = await screen.findByText(capitalize(es.field.notANumber('abc')))
    expect(field).toHaveFocus()
    act(() => setLanguageForTests('en'))
    expect(screen.getByRole('heading', { level: 2, name: en.sensitivity.block.title })).toBe(title)
    const nameEn = capitalize(en.sensitivity.controlAria(en.sensitivity.sip, en.sensitivity.levels.soft))
    expect(screen.getByRole('slider', { name: nameEn })).toBe(soft)
    // The field's error was composed in Spanish when typed: it is the same node, now in English.
    expect(alert).toHaveTextContent(capitalize(en.field.notANumber('abc')))
    expect(field).toHaveFocus()
    act(() => setLanguageForTests('es'))
    expect(alert).toHaveTextContent(capitalize(es.field.notANumber('abc')))
  })
})

describe('F3.9: the logic and the API compose in the active language', () => {
  it('gestureText: in Spanish as always; in English, in the glossary order («hard puff»)', () => {
    const puff = inputGesture('mp_center_puff')
    const sip = inputGesture('right_sip_soft')
    expect(gestureText(puff)).toBe('Central ▲ Soplo fuerte')
    expect(gestureText(sip)).toBe('Lateral ▼ Sorbo suave')
    act(() => setLanguageForTests('en'))
    expect(gestureText(puff)).toBe('Center ▲ hard puff')
    expect(gestureText(sip)).toBe('Side ▼ soft sip')
    // The lip and the joystick keep the name they already have, now in English too.
    expect(gestureText(inputGesture('lip'))).toBe(en.shortInputs.lip ?? en.inputs.lip)
  })

  it('a core error with a cause is explained in the active language, with the same error', () => {
    const error = { kind: 'io', text: 'os error 2', cause: { kind: 'io', reason: 'not_found' } }
    expect(errorText(error, { file: 'Okami.csv' })).toBe(es.errors.cause.ioNotFound('Okami.csv'))
    act(() => setLanguageForTests('en'))
    expect(errorText(error, { file: 'Okami.csv' })).toBe(en.errors.cause.ioNotFound('Okami.csv'))
    expect(errorText({ kind: 'link', text: ' ' })).toBe(en.errors.kind.link)
  })
})
