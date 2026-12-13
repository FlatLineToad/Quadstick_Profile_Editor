// Translations plan, phase 5, task R6 (D-10): the errors the core used to send as Spanish sentences now arrive as a cause
// (code and parameters), and the screen writes the sentence from the active catalog. The core's `text` only goes to the
// log; what the operating system or the controller say travels as an untranslated `detail`, which is only shown under
// «Detalles técnicos». The other tests run in Spanish; these change to English inside the test.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '@/App'
import { createDemo } from '@/api/demo'
import { folderNoticeText, errorText } from '@/api/errors'
import type { ErrorCause } from '@/api/generated/ErrorCause'
import { ControllerNotice } from '@/components/ControllerNotice'
import { setLanguageForTests, texts } from '@/i18n/state'
import { en } from '@/i18n/catalogs/en'
import { es } from '@/i18n/catalogs/es'
import { prefsConflictsText } from '@/logic/prefs'
import { createTelemetrySource } from '@/logic/telemetry'
import { AppContext, createAppContext } from '@/state'

afterEach(cleanup)

const error = (kind: string, cause: ErrorCause) => ({ kind, text: 'log text', cause })

describe('R6: the core errors are written from their cause', () => {
  it('with «es», they say the same as the core used to say', () => {
    expect(errorText(error('folder', { kind: 'folder', reason: { code: 'network_path' } }))).toBe(
      'las carpetas de red (\\\\servidor\\carpeta) no se admiten todavía: elige una carpeta de un disco del PC',
    )
    expect(errorText(error('slots', { kind: 'slots', reason: { code: 'slot_out_of_range', n: 9, max: 5 } }))).toBe(
      'la ranura 9 no existe: el mando tiene las ranuras 1 a 5',
    )
    expect(errorText(error('internal', { kind: 'internal', reason: { code: 'slots_not_read' } }))).toBe(
      'fallo interno de la app: las ranuras del mando no se han leído',
    )
    expect(errorText(error('link', { kind: 'link', reason: { code: 'no_reply_in_time' } }))).toBe('el mando no ha contestado a tiempo')
    expect(errorText(error('link', { kind: 'frame', reason: { code: 'ok_not_0_or_1' } }))).toBe(
      'respuesta del mando ilegible: mensaje mal formado: `ok` no es 0 ni 1',
    )
  })

  it('what the system or the controller say does not show in the message', () => {
    const rejection = error('link', { kind: 'link', reason: { code: 'device_rejected', err: 'busy', detail: 'I am busy' } })
    expect(errorText(rejection)).toBe('el mando ha rechazado la orden: busy')
    const noPlace = error('link', { kind: 'link', reason: { code: 'device_no_room', detail: 'they do not fit' } })
    expect(errorText(noPlace)).toBe(es.errors.cause.link.device_no_room)
    expect(errorText(noPlace)).not.toContain('they do not fit')
    const json = error('link', { kind: 'frame', reason: { code: 'not_json', detail: 'expected value at line 1' } })
    expect(errorText(json)).toBe('respuesta del mando ilegible: no es JSON')
    const disk = error('folder', { kind: 'folder', reason: { code: 'not_writable', detail: 'Access is denied. (os error 5)' } })
    expect(errorText(disk)).not.toMatch(/os error|Access is denied/)
  })

  it('in English, each cause gives its English sentence', () => {
    act(() => setLanguageForTests('en'))
    expect(errorText(error('slots', { kind: 'slots', reason: { code: 'hold_out_of_range', value: 100, min: 500, max: 5000 } }))).toBe(
      en.errors.cause.slots.hold_out_of_range(100, 500, 5000),
    )
    expect(errorText(error('link', { kind: 'frame', reason: { code: 'chunk_too_big' } }))).toBe(
      `unreadable reply from the controller: ${en.errors.cause.frame.chunk_too_big}`,
    )
    expect(errorText({ kind: 'no_controller', text: 'there is no connected controller that can be configured' })).toBe(en.errors.kind.no_controller)
  })
})

describe('R6.4: the controller notice with a connection error', () => {
  function paint() {
    const platform = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
    const ctx = createAppContext(platform, createTelemetrySource())
    render(
      <AppContext.Provider value={ctx}>
        <ControllerNotice />
      </AppContext.Provider>,
    )
    return ctx
  }

  it('says why with the catalog words, and what the controller said only under «Technical details»; it changes language once painted', async () => {
    const ctx = paint()
    await act(async () => {
      ctx.store.setState({ controller: { kind: 'error', cause: { kind: 'link', reason: { code: 'device_rejected', err: 'busy', detail: 'I am busy' } } } })
    })
    const detail = screen.getByText(es.controllerNotice.details('El mando ha rechazado la orden: busy'))
    expect(screen.getByText(es.technicalDetails)).toBeInTheDocument()
    expect(screen.getByText('I am busy')).toBeInTheDocument()

    act(() => setLanguageForTests('en'))
    expect(detail).toHaveTextContent(en.controllerNotice.details('The controller rejected the command: busy'))
    expect(screen.getByText(en.technicalDetails)).toBeInTheDocument()
    // What the controller says is not translated.
    expect(screen.getByText('I am busy')).toBeInTheDocument()
  })

  it('the busy port says the port and what to close, without «Technical details»', async () => {
    const ctx = paint()
    await act(async () => {
      ctx.store.setState({ controller: { kind: 'error', cause: { kind: 'port_busy', port: 'COM5' } } })
    })
    expect(screen.getByText(es.controllerNotice.details('El mando está enchufado (COM5), pero otro programa tiene abierto su puerto: cierra la web de banco, el monitor serie o el programa que lo use'))).toBeInTheDocument()
    expect(screen.queryByText(es.technicalDetails)).toBeNull()
  })
})

describe('R6.5: the notice about the saved folder choice', () => {
  it('it is written from its code, in each language', () => {
    expect(folderNoticeText({ code: 'unreadable', default_used: false })).toBe(
      'No se pudo leer la elección de carpeta guardada (fichero de ajustes dañado o de otra versión).',
    )
    expect(folderNoticeText({ code: 'invalid', path: 'Profiles', reason: { code: 'not_absolute' }, default_used: true })).toBe(
      `La elección guardada (Profiles) no sirve: ${es.errors.cause.folder.not_absolute}; se usa la carpeta de fábrica.`,
    )
    act(() => setLanguageForTests('en'))
    expect(folderNoticeText({ code: 'invalid', path: 'Profiles', reason: { code: 'not_absolute' }, default_used: true })).toBe(
      en.profilesFolder.notice.invalid('Profiles', en.errors.cause.folder.not_absolute, true),
    )
    expect(folderNoticeText({ code: 'not_used', path: 'D:\\Mine' })).toBe(en.profilesFolder.notice.not_used('D:\\Mine'))
  })
})

describe('R6.6: the controller values that would be overwritten on saving', () => {
  it('they are written from the data, with the label of each preference in the active language', () => {
    const conflicts = [
      { name: 'sip_puff_threshold', controller: 50, app: 45 },
      { name: 'sip_puff_maximum', controller: 80, app: 70 },
    ]
    expect(prefsConflictsText(texts(), conflicts)).toBe(
      '«Umbral fuerte (sorbo y soplo)»: 50 en el mando, 45 aquí; «Máximo (sorbo y soplo)»: 80 en el mando, 70 aquí',
    )
    act(() => setLanguageForTests('en'))
    expect(prefsConflictsText(texts(), conflicts)).toBe(
      `“${en.sensitivity.prefs.sip_puff_threshold.name}”: 50 on the controller, 45 here; “${en.sensitivity.prefs.sip_puff_maximum.name}”: 80 on the controller, 70 here`,
    )
  })
})

describe('R6.7: the outdated PC copy', () => {
  it('saving another profile with the outdated copy gives its cause, with its sentence in each language', () => {
    const outdated = error('io', { kind: 'pc_copy_outdated', file: 'new.csv', detail: 'Access is denied. (os error 5)' })
    expect(errorText(outdated)).toBe(es.errors.cause.pc_copy_outdated('new.csv'))
    expect(errorText(outdated)).toContain('Reintentar la copia')
    expect(errorText(outdated)).not.toContain('os error')
    act(() => setLanguageForTests('en'))
    expect(errorText(outdated)).toBe(en.errors.cause.pc_copy_outdated('new.csv'))
  })
})

describe('R6.9: the profile errors, the order notices and the unnamed modes', () => {
  const command = error('profile', {
    kind: 'order',
    reason: { code: 'advanced_not_below', sensor: 1, direction: 'puff', lower: 'soft', lower_value: '40', upper: 'hard', upper_value: '40' },
  })

  it('with «es», they say the same as the core used to say', () => {
    expect(errorText(command)).toBe(
      'El umbral suave del soplo del tubo izquierdo (40 %) tiene que quedar al menos 1 punto por debajo del umbral fuerte (40 %)',
    )
    expect(errorText(error('profile', { kind: 'invalid_input', input: 'mp_x' }))).toBe('«mp_x» no es una entrada de este mando')
    expect(errorText(error('profile', { kind: 'unsupported_format', extension: '' }))).toBe('el fichero no tiene extensión; hace falta .csv o .xlsx')
    expect(
      errorText(error('profile', { kind: 'setting_out_of_range', key: 'ps1.puff.soft', value: '120', min: '0', max: '100' })),
    ).toBe('120 % no vale para «Umbral suave del soplo del tubo izquierdo»: tiene que estar entre 0 % y 100 %')
    expect(
      errorText(error('profile', { kind: 'order', reason: { code: 'not_below', chain: 'sip', lower: 'soft', lower_value: 39, upper: 'hard', upper_value: 40, gap: 2 } })),
    ).toBe('El umbral suave del sorbo (39) tiene que quedar al menos 2 puntos por debajo del fuerte (40)')
    expect(errorText(error('profile', { kind: 'not_a_profile', reason: { code: 'no_preferences_sheet' } }))).toBe('falta la hoja «Preferences»')
  })

  it('in English, each cause gives its English sentence', () => {
    act(() => setLanguageForTests('en'))
    expect(errorText(command)).toBe(en.errors.cause.order.advanced_not_below('soft', 'puff', 1, '40', 'hard', '40'))
    expect(errorText(command)).toContain('left tube')
    expect(errorText(error('profile', { kind: 'action', reason: { code: 'name_taken', name: 'Jump' } }))).toBe(
      en.errors.cause.action.name_taken('Jump'),
    )
    expect(errorText(error('profile', { kind: 'setting', reason: { code: 'reset_all_needs_true' } }))).toBe(
      en.errors.cause.setting.reset_all_needs_true,
    )
  })
})

describe('R7: the window title is set by the interface, in the active language', () => {
  it('says whether the controller is simulated and changes when the language changes', async () => {
    const demo = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
    const setTitle = vi.fn(() => Promise.resolve())
    vi.spyOn(demo.api, 'controllerMode').mockResolvedValue('simulated')
    render(<App platform={{ ...demo, setTitle }} />)
    await waitFor(() => expect(setTitle).toHaveBeenLastCalledWith(es.app.windowTitle('simulated')))
    act(() => setLanguageForTests('en'))
    await waitFor(() => expect(setTitle).toHaveBeenLastCalledWith(en.app.windowTitle('simulated')))
  })
})
