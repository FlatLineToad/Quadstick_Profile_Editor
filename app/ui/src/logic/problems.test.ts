// Phase 5 R2: the core sends each profile problem as a code with its parameters, and `problemText` writes the sentence.
// With `es` it has to say word for word what the core used to write (the texts below are the core's of before, copied from
// `profiles/src/problems.rs`, `format.rs`, `importer.rs` and `text.rs` at `fc7b7de9`); with `en`, the English one.
import { describe, expect, it } from 'vitest'
import type { Problem } from '@/api/generated/Problem'
import { en } from '@/i18n/catalogs/en'
import { es } from '@/i18n/catalogs/es'
import { problemText } from './problems'

/** A problem's code and parameters, without the cell (distributes over the union of codes). */
type OnlyCode = Problem extends infer U ? (U extends unknown ? Omit<U, 'cell_row' | 'cell' | 'is_error'> : never) : never
const p = (rest: OnlyCode & { is_error?: boolean }): Problem =>
  ({ cell_row: null, cell: '', is_error: false, ...rest }) as Problem

describe('the text of a profile problem comes from the catalog, by its code', () => {
  it('in Spanish, the same the core used to write', () => {
    const cases: [Problem, string][] = [
      [p({ code: 'filename_missing' }), 'Falta el nombre del fichero en la celda A2 de la primera hoja.'],
      [p({ code: 'unknown_output' }), 'Esta salida (columna A) no es ninguna de las que conoce el QuadStick.'],
      [p({ code: 'unknown', message: 'Something new.', is_error: true }), 'Error en el perfil (Something new.)'],
      [p({ code: 'unknown', message: 'Also new.' }), 'Aviso sobre el perfil (Also new.)'],
      [
        p({ code: 'mode1_channel', row: 4, channel: 'bluetooth' }),
        'El canal del modo 1 (celda C4) es «bluetooth», y el mando solo ejecuta el modo 1 por usb o both: con otro canal no usa este perfil y pone el de fábrica. Pon «usb» en esa celda del fichero del perfil.',
      ],
      [
        p({ code: 'mode1_channel', row: 4, channel: '' }),
        'El canal del modo 1 (celda C4) está vacío, y el mando solo ejecuta el modo 1 por usb o both: con otro canal no usa este perfil y pone el de fábrica. Pon «usb» en esa celda del fichero del perfil.',
      ],
      [
        p({ code: 'mode1_ends_early', row: 6, cell_text: 'Preferences2', opens: 'preferences' }),
        'El mando acaba el modo 1 en la fila 6: lee la celda A6 («Preferences2») como el principio de una hoja de preferencias, así que esa fila y las de debajo no las ejecuta, aunque aquí se vean en el modo 1. Cambia lo que dice la celda A6 en el fichero del perfil.',
      ],
      [
        p({ code: 'mode1_unrecognized', row: 1, cell_text: 'profile name', other_row: null }),
        'El mando no reconoce la hoja del modo 1: la celda A1 dice «profile name» y tiene que empezar exactamente por «Profile», con esa mayúscula (por ejemplo, «Profile Name»). Así, el mando no usa este perfil y pone el de fábrica: corrígelo en el fichero del perfil.',
      ],
      [
        p({ code: 'prefs_sheet_ends_early', start: 3, row: 5, cell_text: '', opens: null }),
        'El mando acaba la hoja de preferencias de la fila 3 en la fila 5, que lee como una línea en blanco: los valores de debajo no los aplica como se ven en la sensibilidad de este juego. Cambia lo que dice la celda A5 en el fichero del perfil.',
      ],
      [
        p({ code: 'prefs_csv_unusable', reason: { kind: 'no_recognised_sheet' } }),
        'El mando no usaría el prefs.csv que se mandaría como se ve aquí: no tiene ninguna hoja que el mando reconozca, que empiece por «Preferences» con esa mayúscula, y con él el mando pone el perfil de fábrica.',
      ],
      [p({ code: 'advanced_row', key: 'ps1.puff.soft', reasons: [{ code: 'repeated_rows', count: 2 }] }), 'ps1.puff.soft: la clave aparecía 2 veces: se queda solo la última fila'],
      [p({ code: 'own_sensitivity', count: 1 }), 'Este perfil trae su propia sensibilidad (1 preferencia): se usa para este juego en lugar de la del mando.'],
      [p({ code: 'own_sensitivity', count: 2 }), 'Este perfil trae su propia sensibilidad (2 preferencias): se usa para este juego en lugar de la del mando.'],
      [
        p({ code: 'tab_too_many_rows', tab: 'Mode 2', max: 500 }),
        'La pestaña «Mode 2» tiene más de 500 filas: solo se han leído las primeras. Se puede dividir el libro en perfiles más pequeños.',
      ],
      [
        p({ code: 'excel_columns_rejoined' }),
        'Excel había metido cada fila en una sola columna al abrir el fichero con doble clic: se han vuelto a separar las filas que llevaban comillas y no falta nada.',
      ],
    ]
    for (const [problem, text] of cases) expect(problemText(es, problem)).toBe(text)
  })

  it('in English, the English text: with no Spanish and different from that of `es`, with the data inside', () => {
    const cases: Problem[] = [
      p({ code: 'filename_missing' }),
      p({ code: 'unknown', message: 'Something new.', is_error: true }),
      p({ code: 'mode1_channel', row: 4, channel: 'bluetooth' }),
      p({ code: 'mode1_read_as_other_sheet', row: 2, cell_text: 'Preferences Profile', opens: 'preferences', other_row: 9 }),
      p({ code: 'device_prefs_sheet_only', row: 7, cell_text: 'Preferences2', seen_as: 'mode' }),
      p({ code: 'prefs_csv_unusable', reason: { kind: 'device_ends_sheet', row: 1, end: 4, cell_text: 'x' } }),
      p({ code: 'own_sensitivity', count: 2 }),
      p({ code: 'book_too_many_rows', max: 5000 }),
    ]
    for (const problem of cases) {
      const text = problemText(en, problem)
      expect(text).not.toMatch(/[áéíóúñ¿¡«»]/i)
      expect(text).not.toBe(problemText(es, problem))
      expect(text).not.toMatch(/undefined|null/)
    }
    expect(problemText(en, cases[2])).toBe(
      'The channel of mode 1 (cell C4) is “bluetooth”, and the controller only runs mode 1 on usb or both: with another channel it doesn’t use this profile and runs the factory one. Put “usb” in that cell of the profile file.',
    )
    expect(problemText(en, cases[3])).toContain('the controller runs the sheet on row 9')
    expect(problemText(en, cases[6])).toContain('(2 preferences)')
    // The validator's original message, in English, goes in parentheses.
    expect(problemText(en, cases[1])).toBe('Error in the profile (Something new.)')
  })

  it('the mode numbering error names the row, the mode and the cell to check, on each side', () => {
    const numbering = (app_mode: number | null, controller_mode: number | null) =>
      p({ code: 'mode_numbering', row: 12, app_mode, controller_mode, is_error: true })
    for (const t of [en, es]) {
      const appOnly = problemText(t, numbering(3, null))
      const controllerOnly = problemText(t, numbering(null, 4))
      for (const text of [appOnly, controllerOnly]) {
        expect(text).toContain('12')
        expect(text).toContain('A12')
        expect(text).not.toMatch(/undefined|null/)
      }
      expect(appOnly).toMatch(/\b3\b/)
      expect(controllerOnly).toMatch(/\b4\b/)
      expect(appOnly).not.toBe(controllerOnly)
      // The core only sets one side (the one whose row is `row`): with both, the text is the app side's, and it says
      // nothing about a mode the controller would read there.
      expect(problemText(t, numbering(3, 4))).toBe(appOnly)
    }
    expect(problemText(en, numbering(3, null))).toContain('doesn’t read row 12 as the start of mode 3')
    expect(problemText(en, numbering(3, null))).toContain('cell A12 has to start exactly with “Profile”, capitalized that way')
    expect(problemText(en, numbering(null, 4))).toContain('here it isn’t a mode')
    expect(problemText(es, numbering(3, null))).toContain('no lee la fila 12 como el principio del modo 3')
    expect(problemText(es, numbering(3, null))).toContain('la celda A12 tiene que empezar exactamente por «Profile», con esa mayúscula')
  })

  it('each code of the catalog has its text in both languages', () => {
    expect(Object.keys(en.problems).sort()).toEqual(Object.keys(es.problems).sort())
    // 50 of the validator, `unknown`, 12 of the controller format (`mode_numbering` the last) and 8 of the import.
    expect(Object.keys(en.problems)).toHaveLength(50 + 1 + 12 + 8)
  })
})
