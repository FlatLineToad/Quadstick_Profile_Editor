// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { en } from '@/i18n/catalogs/en'
import { es } from '@/i18n/catalogs/es'
import { setLanguageForTests } from '@/i18n/state'
import { controllerBusy, errorText } from './errors'
import type { GridReason } from './generated/GridReason'

// Translations plan, D-10: the core's `text` goes to the log and is never shown. Without a cause the screen can
// explain, the message comes from the error's kind; without a kind, the generic one.
describe('error handler', () => {
  it('the fixed errors of the core are written by their kind, not by their text', () => {
    // The same words as the core (the screen did not change), but from the catalog.
    const e = { kind: 'no_controller', text: 'log text' }
    expect(errorText(e)).toBe('no hay ningún mando conectado que se pueda configurar')
    for (const kind of ['pending_changes', 'no_open_profile', 'no_controller', 'game_not_found', 'not_confirmed', 'no_slots', 'no_free_slot', 'io'] as const) {
      expect(errorText({ kind, text: 'raw' }), kind).toBe(es.errors.kind[kind])
    }
  })

  it('a game that is not found says which one, from its cause', () => {
    const e = { kind: 'game_not_found', text: 'raw', cause: { kind: 'game_not_found', appid: 7 } }
    expect(errorText(e)).toBe('no se encuentra el juego 7 entre los instalados en Steam')
  })

  it('a string (the Tauri argument errors arrive like this) is not shown: generic message', () => {
    // Before D-10 the raw string was shown («invalid args `appid`…»); it now goes only to the log.
    const e = 'invalid args `appid` for command `cover`: invalid type: string "x", expected u32'
    expect(errorText(e)).toBe(es.errors.unknown)
  })

  it('accepts a JavaScript Error and anything else', () => {
    expect(errorText(new Error('it crashed'))).toBe(es.errors.unknown)
    expect(errorText(undefined)).toBe(es.errors.unknown)
    expect(errorText(null)).toBe(es.errors.unknown)
    expect(errorText({ something: 1 })).toBe(es.errors.unknown)
    expect(errorText('')).toBe(es.errors.unknown)
    expect(errorText('   ')).toBe(es.errors.unknown)
    expect(errorText({ kind: 'io', text: '' })).toBe(es.errors.kind.io)
  })

  it('the controller not at rest (`busy`) is recognized by its code, and nothing else is', () => {
    const rejected = (err: string) => ({ kind: 'link', text: 'raw', cause: { kind: 'link', reason: { code: 'device_rejected', err, detail: err } } })
    expect(controllerBusy(rejected('busy'))).toBe(true)
    expect(controllerBusy(rejected('args'))).toBe(false)
    expect(controllerBusy({ kind: 'link', text: 'busy', cause: { kind: 'link', reason: { code: 'no_reply_in_time' } } })).toBe(false)
    expect(controllerBusy({ kind: 'link', text: 'busy' })).toBe(false)
    expect(controllerBusy({ kind: 'under_test', text: 'busy' })).toBe(false)
    expect(controllerBusy('busy')).toBe(false)
  })

  it('an object with a kind that does not exist does not show its text', () => {
    // Before D-10, «x».
    expect(errorText({ kind: 'other', text: 'x' })).toBe(es.errors.unknown)
  })
})

// The core's raw text (internal names, «os error N», «Profile sheet») does not appear in the alert; one message per
// cause comes out, with the file or control name and what to do. The raw text stays for the log.
describe('the core errors with a cause are explained with the words of the screen', () => {
  const diskRaw = 'a file could not be read or written: Cannot create a file when that file already exists. (os error 183)'
  const io = (reason: 'already_exists' | 'not_found' | 'permission_denied' | 'other') => ({ kind: 'io', text: diskRaw, cause: { kind: 'io', reason, detail: 'os error 183' } })

  it('a disk failure with no file talks about the profiles folder and says where to choose another', () => {
    for (const reason of ['already_exists', 'not_found', 'permission_denied', 'other'] as const) {
      const t = errorText(io(reason))
      expect(t, reason).toContain('la carpeta de perfiles')
      expect(t, reason).toContain('Importar y exportar')
    }
  })

  it('a disk failure with a file names it and does not talk about the folder', () => {
    for (const reason of ['already_exists', 'not_found', 'permission_denied', 'other'] as const) {
      const t = errorText(io(reason), { file: 'Empty.csv' })
      expect(t, reason).toContain('«Empty.csv»')
      expect(t, reason).not.toContain('la carpeta de perfiles')
    }
  })

  it('each disk reason says a different thing', () => {
    const texts = (['already_exists', 'not_found', 'permission_denied', 'other'] as const).map((m) => errorText(io(m)))
    expect(new Set(texts).size).toBe(4)
  })

  it('each reason a mode operation fails says its own thing', () => {
    const mode = (reason: object) => ({ kind: 'profile', text: 'raw: mode 3', cause: { kind: 'mode', reason } })
    expect(errorText(mode({ code: 'not_found', mode: 3 }))).toBe('El perfil no tiene modo 3.')
    expect(errorText(mode({ code: 'too_many', max: 16 }))).toBe('Un perfil admite como mucho 16 modos.')
    expect(errorText(mode({ code: 'only_one' }))).toBe('Un perfil necesita al menos un modo.')
    expect(errorText(mode({ code: 'invalid_name', name: 'a\nb' }))).toBe('El nombre de un modo admite hasta 40 caracteres, sin saltos de línea.')
    expect(errorText(mode({ code: 'could_not_change', mode: 2 }))).toBe('No se pudo cambiar el modo 2.')
  })

  it('a file that is not a profile names it and says what to do, without talking about sheets', () => {
    const e = { kind: 'profile', text: 'not a QuadStick profile: it has no «Profile» sheet', cause: { kind: 'not_a_profile' } }
    const t = errorText(e, { file: 'No version' })
    expect(t).toContain('«No version»')
    expect(t).not.toMatch(/Profile|hoja/)
  })

  // The core uses the same error (`UnreadableProfile`) for a file that is not a profile and for controller settings that cannot be
  // used or a sheet that is missing when editing: the cause does not distinguish them. On opening both possibilities are stated; when doing
  // anything else (no profile to name) the core's text is shown, which does say which one it is.
  it('the same unreadable-profile error, on opening, does not blame only the file: it may be the controller', () => {
    const e = { kind: 'profile', text: 'the preferences are not a QuadStick prefs.csv: the «Preferences» sheet is missing', cause: { kind: 'not_a_profile' } }
    const t = errorText(e, { profile: 'Árbol de Cristal' })
    expect(t).toContain('«Árbol de Cristal»')
    expect(t).toContain('los ajustes que guarda el mando')
    expect(t).toContain('el detalle queda en el registro')
  })

  it('with no profile to name, an unreadable profile is shown with its reason, which says what the problem is', () => {
    const e = { kind: 'profile', text: 'log text', cause: { kind: 'not_a_profile', reason: { code: 'no_preferences_sheet' } } }
    expect(errorText(e)).toBe('falta la hoja «Preferences»')
  })

  it('the other failures of a profile file name it too', () => {
    const notText = { kind: 'profile', text: 'the file is not profile text', cause: { kind: 'not_text' } }
    const large = { kind: 'profile', text: 'x', cause: { kind: 'too_large', max_kib: 2048 } }
    const xlsx = { kind: 'profile', text: 'the Excel workbook could not be used: invalid Zip archive', cause: { kind: 'xlsx' } }
    expect(errorText(notText, { file: 'Junk.csv' })).toContain('«Junk.csv»')
    expect(errorText(large, { file: 'Huge.csv' })).toContain('«Huge.csv»')
    expect(errorText(large, { file: 'Huge.csv' })).toContain('2048 KiB')
    expect(errorText(xlsx, { file: 'Workbook.xlsx' })).toContain('«Workbook.xlsx»')
    expect(errorText(xlsx, { file: 'Workbook.xlsx' })).not.toContain('Zip')
  })

  it('an out-of-range value uses the label of the control and the range that is seen, not the internal name nor the one of the core', () => {
    const e = {
      kind: 'profile',
      text: '999 is not valid for "sip_threshold_soft": it must be between 0 and 100',
      cause: { kind: 'out_of_range', name: 'sip_threshold_soft', value: 999, min: 0, max: 100 },
    }
    const t = errorText(e, { control: { label: 'Umbral del sorbo suave', min: 5, max: 100, unit: 'percent' } })
    expect(t).toBe('999 no vale para «Umbral del sorbo suave»: tiene que estar entre 5 y 100 %.')
    // With no control at hand, the name is not invented: it keeps the core's range and no internal name.
    const without = errorText(e)
    expect(without).toBe('999 no vale: tiene que estar entre 0 y 100.')
  })

  it('a profile error with no cause no longer shows the text of the core (phase 5 R6.9): it says the message of its kind', () => {
    expect(errorText({ kind: 'profile', text: '"Left tube" must be a number' })).toBe(es.errors.kind.profile)
  })

  it('NO message comes out with «os error», a name with an underscore or angle quotes around an English name', () => {
    const context = { file: 'My profile', control: { label: 'Umbral del sorbo suave', min: 5, max: 100, unit: 'percent' } }
    const causes = [
      io('already_exists'),
      io('not_found'),
      io('permission_denied'),
      io('other'),
      { kind: 'profile', text: 'raw (os error 5) sip_threshold_soft', cause: { kind: 'not_text' } },
      { kind: 'profile', text: 'raw (os error 5) sip_threshold_soft', cause: { kind: 'xlsx' } },
      { kind: 'profile', text: 'raw (os error 5) sip_threshold_soft', cause: { kind: 'too_large', max_kib: 256 } },
      { kind: 'profile', text: 'raw (os error 5) sip_threshold_soft', cause: { kind: 'out_of_range', name: 'sip_threshold_soft', value: 999, min: 0, max: 100 } },
    ]
    for (const e of [...causes, { kind: 'profile', text: 'raw (os error 5) sip_threshold_soft', cause: { kind: 'not_a_profile' } }]) {
      // `not_a_profile` with no profile to name keeps the core's text (see above): only tested with context.
      for (const ctx of e.cause.kind === 'not_a_profile' ? [context] : [context, {}]) {
        const t = errorText(e, ctx)
        expect(t).not.toMatch(/os error/)
        expect(t).not.toContain('_')
        expect(t).not.toMatch(/«[A-Za-z]+_[A-Za-z_]+»/)
        expect(t).not.toMatch(/Profile|Preferences/)
      }
    }
  })
})

// An edit of the sheet view, or of a mode's own setting, refused by the core: its cause says why, and it is explained in
// the language of the screen. Columns and cells are named as the sheet shows them (A is column 0).
describe('the refused sheet edits and mode settings are explained', () => {
  const grid = (reason: GridReason) => ({ kind: 'profile', text: 'raw', cause: { kind: 'grid', reason } })
  const reasons: GridReason[] = [
    { code: 'no_such_row', row: 40 },
    { code: 'row_moved', row: 7 },
    { code: 'no_such_column', col: 12 },
    { code: 'protected_cell', row: 3, col: 0 },
    { code: 'would_not_open' },
    { code: 'already_there', row: 5 },
  ]
  const modeOrder = {
    kind: 'profile',
    text: 'raw',
    cause: {
      kind: 'mode_order',
      mode: 2,
      reason: { code: 'chain', problem: { code: 'over_100', pref: { name: 'sip_puff_threshold', value: 120, origin: 'game' } } },
    },
  }

  for (const [language, catalog] of [['en', en], ['es', es]] as const) {
    it(`each reason has its own text (${language})`, () => {
      setLanguageForTests(language)
      const texts = reasons.map((r) => errorText(grid(r)))
      for (const t of texts) {
        expect(t).not.toBe(catalog.errors.kind.profile)
        expect(t).not.toBe(catalog.errors.unknown)
        expect(t).not.toContain('raw')
      }
      expect(new Set(texts).size).toBe(reasons.length)
      expect(texts[0]).toBe(catalog.errors.cause.grid.no_such_row(40))
      expect(texts[1]).toBe(catalog.errors.cause.grid.row_moved(7))
      expect(texts[2]).toBe(catalog.errors.cause.grid.no_such_column('M'))
      expect(texts[3]).toBe(catalog.errors.cause.grid.protected_cell('A3'))
      expect(texts[4]).toBe(catalog.errors.cause.grid.would_not_open)
      expect(texts[5]).toBe(catalog.errors.cause.grid.already_there(5))
    })

    it(`a mode whose thresholds would clash names the mode and the values (${language})`, () => {
      setLanguageForTests(language)
      const t = errorText(modeOrder)
      expect(t).not.toBe(catalog.errors.kind.profile)
      expect(t).toContain('2')
      expect(t).toContain('120')
      expect(t).not.toContain('sip_puff_threshold')
    })
  }
})
