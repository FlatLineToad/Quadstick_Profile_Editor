// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { PrefView } from '@/api/generated/PrefView'
import type { ProfileView } from '@/api/generated/ProfileView'
import { en } from '@/i18n/catalogs/en'
import { es } from '@/i18n/catalogs/es'
import { clamp, groupPrefs, unsavedChanges, prefLabel, controllerWithoutValues, step, prefProblemText, prefProblemsText } from './prefs'
import type { PrefProblem } from '@/api/generated/PrefProblem'
import { SIP_CLASH, MAXIMUM_ABOVE, SIP_CLASH_TEXT } from '@/tests/pref-problems'

/** Bad rows, as the core sends them. */
const ROW: PrefProblem = { code: 'invalid_row', text: 'abc', min: 0, max: 100 }
const ROW_500: PrefProblem = { code: 'invalid_row', text: '500', min: 10, max: 100 }

const p = (name: string, value: number, min = 0, max = 100, unit = 'percent'): PrefView => ({
  name,
  value,
  min,
  max,
  unit,
  // Sensitivity is per game: factory and with no row of its own.
  origin: 'factory',
  controller_value: value,
  controller_factory_value: true,
  default_value: value,
  problems: [],
  problem_is_row_level: false,
  modes: [],
})

/** The twelve v1 preferences with their factory values and some ranges, as test data (the app takes them from the
 *  catalogue, `sheetfile`'s `settings.json`). */
const FACTORY: PrefView[] = [
  p('sip_puff_threshold_soft', 8, 5),
  p('sip_puff_threshold', 40, 10),
  p('sip_puff_maximum', 70, 10),
  p('sip_puff_delay_soft', 1300, 100, 3000, 'milliseconds'),
  p('sip_threshold_soft', 0),
  p('sip_threshold', 0),
  p('sip_maximum', 0),
  p('puff_threshold_soft', 0),
  p('puff_threshold', 0),
  p('puff_maximum', 0),
  p('joystick_deflection_minimum', 8, 0, 20, ''),
  p('joystick_deflection_maximum', 25, 10, 50, ''),
]

describe('sensitivity: sip and puff separately', () => {
  it('each column edits its own preference and shows the value the controller uses', () => {
    const g = groupPrefs(FACTORY)
    expect(g.sip.map((c) => c.name)).toEqual(['sip_threshold_soft', 'sip_threshold', 'sip_maximum'])
    expect(g.puff.map((c) => c.name)).toEqual(['puff_threshold_soft', 'puff_threshold', 'puff_maximum'])
    // An own 0 means «the common one»: the controller uses 8 / 40 / 70.
    expect(g.sip.map((c) => c.value)).toEqual([8, 40, 70])
    expect(g.sip.map((c) => c.level)).toEqual(['soft', 'hard', 'maximum'])
    expect(g.sipThresholds).toEqual([8, 40, 70])
    expect(g.puffThresholds).toEqual([8, 40, 70])
  })

  it('the own value, if it is not 0, rules over the shared one', () => {
    const prefs = FACTORY.map((x) => (x.name === 'puff_threshold' ? { ...x, value: 55 } : x))
    const g = groupPrefs(prefs)
    expect(g.puff[1].value).toBe(55)
    expect(g.puffThresholds).toEqual([8, 55, 70])
    expect(g.sipThresholds).toEqual([8, 40, 70])
  })

  it('the slider does not go down to 0, which would mean «the shared one»: it uses the minimum of the shared one', () => {
    const g = groupPrefs(FACTORY)
    expect(g.sip[0].min).toBe(5)
    expect(g.sip[1].min).toBe(10)
    expect(g.sip[0].max).toBe(100)
  })

  it('even if the shared one says it goes down to 0, the control never goes down to 0', () => {
    const g = groupPrefs(FACTORY.map((x) => (x.name === 'sip_puff_threshold_soft' ? { ...x, min: 0 } : x)))
    expect(g.sip[0].min).toBe(1)
  })

  it('the rest of the settings go apart, without the three shared ones', () => {
    const g = groupPrefs(FACTORY)
    expect(g.other.map((c) => c.name)).toEqual([
      'sip_puff_delay_soft',
      'joystick_deflection_minimum',
      'joystick_deflection_maximum',
    ])
    expect(g.other[0].value).toBe(1300)
  })

  it('without the own preferences, the column uses the shared one', () => {
    const g = groupPrefs(
      FACTORY.filter((x) => !['sip_threshold_soft', 'sip_threshold', 'sip_maximum'].includes(x.name)),
    )
    expect(g.sip.map((c) => c.name)).toEqual([
      'sip_puff_threshold_soft',
      'sip_puff_threshold',
      'sip_puff_maximum',
    ])
    expect(g.other.map((c) => c.name)).not.toContain('sip_puff_threshold')
  })
})

/** A variant of the twelve factory preferences with changes in one of them. */
const withIt =
  (name: string, changes: Partial<PrefView>): ((x: PrefView[]) => PrefView[]) =>
  (x) =>
    x.map((y) => (y.name === name ? { ...y, ...changes } : y))
const apply = (...f: ((x: PrefView[]) => PrefView[])[]) => f.reduce((x, g) => g(x), FACTORY)

describe('per-game sensitivity: where each value comes from (scope «game»)', () => {
  it('each row says its origin: this game, the controller or the factory', () => {
    const g = groupPrefs(
      apply(
        withIt('sip_threshold_soft', { value: 12, origin: 'game' }),
        withIt('sip_threshold', { value: 45, origin: 'controller', controller_value: 45, controller_factory_value: false }),
      ),
    )
    expect(g.sip.map((c) => c.origin)).toEqual(['game', 'controller', 'factory'])
    expect(g.sip.map((c) => c.value)).toEqual([12, 45, 70])
  })

  it('«Reset» removes what belongs to the game and only where there is something of its own', () => {
    const g = groupPrefs(apply(withIt('puff_threshold', { value: 55, origin: 'game' })))
    expect(g.puff.map((c) => c.reset?.name ?? null)).toEqual([null, 'puff_threshold', null])
    expect(g.sip.every((c) => c.reset === null)).toBe(true)
    expect(g.other.every((c) => c.reset === null)).toBe(true)
  })

  it('an own 0 is shown as «uses the shared one»: the value and the origin are those of the shared one', () => {
    const g = groupPrefs(apply(withIt('sip_puff_threshold', { value: 30, origin: 'game' })))
    expect(g.sip[1]).toMatchObject({ name: 'sip_threshold', value: 30, origin: 'game', usesShared: true })
    expect(g.puff[1]).toMatchObject({ value: 30, origin: 'game', usesShared: true })
    // With an own value it no longer uses the common one.
    const h = groupPrefs(
      apply(withIt('sip_puff_threshold', { value: 30, origin: 'game' }), withIt('sip_threshold', { value: 35, origin: 'game' })),
    )
    expect(h.sip[1]).toMatchObject({ value: 35, usesShared: false })
    expect(h.puff[1]).toMatchObject({ value: 30, usesShared: true })
  })

  it('if the value comes from the shared one of the game and the own one is not of the game, «Reset» removes the shared one', () => {
    const g = groupPrefs(apply(withIt('sip_puff_threshold_soft', { value: 15, origin: 'game' })))
    expect(g.sip[0].reset).toEqual({ name: 'sip_puff_threshold_soft' })
    expect(g.puff[0].reset?.name).toBe('sip_puff_threshold_soft')
    // If the own one also belongs to the game (a 0 written), that one is removed first.
    const h = groupPrefs(
      apply(withIt('sip_puff_threshold_soft', { value: 15, origin: 'game' }), withIt('sip_threshold_soft', { value: 0, origin: 'game' })),
    )
    expect(h.sip[0].reset?.name).toBe('sip_threshold_soft')
    expect(h.puff[0].reset?.name).toBe('sip_puff_threshold_soft')
  })

  it('a bad row of the game is shown in its row and «Reset» appears even if the value comes from the controller', () => {
    const g = groupPrefs(
      apply(withIt('sip_threshold', { value: 45, origin: 'controller', problems: [ROW], problem_is_row_level: true })),
    )
    expect(g.sip[1]).toMatchObject({ value: 45, origin: 'controller', problems: [ROW] })
    expect(g.sip[1].reset?.name).toBe('sip_threshold')
    expect(g.withoutRow).toEqual([])
  })

  it('a problem that is not of a row (thresholds that do not fit) does not offer «Reset» if there is nothing of its own to remove', () => {
    // The value comes from the controller: there is no row for this game. It used to be deduced from there being a problem and the button did nothing.
    const g = groupPrefs(
      apply(withIt('sip_threshold', { value: 45, origin: 'controller', problems: [SIP_CLASH], problem_is_row_level: false })),
    )
    expect(g.sip[1]).toMatchObject({ problems: [SIP_CLASH], reset: null })
    // With the game's value there is a row to remove, whether or not there is a bad row.
    const own = groupPrefs(
      apply(withIt('sip_threshold', { value: 45, origin: 'game', problems: [SIP_CLASH], problem_is_row_level: false })),
    )
    expect(own.sip[1].reset?.name).toBe('sip_threshold')
  })

  it('the bad row of a shared one, which has no row of its own on the screen, goes apart with its name', () => {
    const g = groupPrefs(apply(withIt('sip_puff_maximum', { problems: [ROW_500], problem_is_row_level: true })))
    expect(g.withoutRow).toEqual([
      { name: 'sip_puff_maximum', problems: [ROW_500], resettable: true },
    ])
    expect(g.sip.every((c) => c.problems.length === 0)).toBe(true)
  })

  it('the problem of a shared one that is not of a row goes apart, but without «Reset»', () => {
    const g = groupPrefs(apply(withIt('sip_puff_maximum', { problems: [MAXIMUM_ABOVE], problem_is_row_level: false })))
    expect(g.withoutRow).toEqual([{ name: 'sip_puff_maximum', problems: [MAXIMUM_ABOVE], resettable: false }])
    // With a row of the game's own, that row can be removed even if the problem is the chain's.
    const own = groupPrefs(apply(withIt('sip_puff_maximum', { origin: 'game', problems: [MAXIMUM_ABOVE], problem_is_row_level: false })))
    expect(own.withoutRow[0].resettable).toBe(true)
  })

  it('if a shared one acts as a row (there are no own ones), its bad row goes in its row and is not repeated apart', () => {
    const withoutOwn = apply(withIt('sip_puff_maximum', { problems: [ROW_500], problem_is_row_level: true })).filter(
      (x) => !['sip_threshold_soft', 'sip_threshold', 'sip_maximum'].includes(x.name),
    )
    const g = groupPrefs(withoutOwn)
    expect(g.sip[2]).toMatchObject({ name: 'sip_puff_maximum', problems: [ROW_500] })
    expect(g.withoutRow).toEqual([])
  })

  it('the marks of the live pressure are always what the game uses, also when editing the controller', () => {
    const prefs = apply(withIt('sip_puff_threshold', { value: 30, origin: 'game', controller_value: 41 }))
    expect(groupPrefs(prefs, 'controller').sipThresholds).toEqual([8, 30, 70])
    expect(groupPrefs(prefs, 'game').sipThresholds).toEqual([8, 30, 70])
  })
})

describe('per-game sensitivity: the default value of the controller (scope «controller»)', () => {
  it('the controls show what the controller says, and their origin is «controller» or «factory» depending on whether it has a prefs.csv', () => {
    const prefs = apply(
      withIt('sip_puff_delay_soft', { value: 900, origin: 'game', controller_value: 1500, controller_factory_value: false }),
      withIt('joystick_deflection_minimum', { value: 8, controller_value: 8, controller_factory_value: true }),
    )
    const g = groupPrefs(prefs, 'controller')
    expect(g.other[0]).toMatchObject({ name: 'sip_puff_delay_soft', value: 1500, origin: 'controller' })
    expect(g.other[1]).toMatchObject({ name: 'joystick_deflection_minimum', value: 8, origin: 'factory' })
  })

  it('«Use factory value» appears only if the value of the controller is not the factory one', () => {
    const prefs = apply(
      withIt('sip_puff_delay_soft', { controller_value: 1500, controller_factory_value: false, default_value: 1300 }),
      withIt('joystick_deflection_maximum', { controller_value: 25, controller_factory_value: false, default_value: 25 }),
    )
    const g = groupPrefs(prefs, 'controller')
    expect(g.other.map((c) => c.reset?.name ?? null)).toEqual(['sip_puff_delay_soft', null, null])
  })

  it('says when the game has its own value and so does not use that of the controller', () => {
    const prefs = apply(
      withIt('sip_puff_delay_soft', { value: 900, origin: 'game', controller_value: 1500, controller_factory_value: false }),
      withIt('sip_puff_threshold', { value: 30, origin: 'game', controller_value: 40 }),
    )
    const g = groupPrefs(prefs, 'controller')
    expect(g.other[0].overridden).toBe(900)
    // Sip and puff use the game's common one, which also covers the controller's.
    expect(g.sip[1]).toMatchObject({ value: 40, overridden: 30 })
    expect(g.sip[0].overridden).toBeNull()
    // In the game scope nothing is covered.
    expect(groupPrefs(prefs, 'game').other[0].overridden).toBeNull()
  })

  it('a column with an own value of the game also overrides that of the controller', () => {
    const prefs = apply(withIt('puff_threshold', { value: 35, origin: 'game', controller_value: 0 }))
    const g = groupPrefs(prefs, 'controller')
    // What is shown is the controller's (the common one, because its own is 0), and the game uses 35.
    expect(g.puff[1]).toMatchObject({ value: 40, usesShared: true, overridden: 35 })
    expect(g.sip[1].overridden).toBeNull()
  })

  it('a 0 of the controller in sip or puff is also «uses the shared one»', () => {
    const prefs = apply(withIt('sip_puff_threshold_soft', { controller_value: 11, controller_factory_value: false, default_value: 8 }))
    const g = groupPrefs(prefs, 'controller')
    expect(g.sip[0]).toMatchObject({ value: 11, usesShared: true, origin: 'controller' })
    expect(g.sip[0].reset?.name).toBe('sip_puff_threshold_soft')
  })

  it('the bad rows belong to the profile: in the controller scope they are not shown', () => {
    const prefs = apply(withIt('sip_threshold', { problems: [ROW], problem_is_row_level: true }), withIt('sip_puff_maximum', { problems: [ROW] }))
    const g = groupPrefs(prefs, 'controller')
    expect(g.sip[1].problems).toEqual([])
    expect(g.withoutRow).toEqual([])
  })
})

describe('what a mode changes, under each preference (PrefView.modes)', () => {
  const withModes = (changes: Record<string, { mode: number; value: number }[]>, values: Record<string, number> = {}) =>
    FACTORY.map((x) => ({ ...x, value: values[x.name] ?? x.value, modes: changes[x.name] ?? [] }))

  it('a preference outside the sip and puff columns carries the modes the core gives it', () => {
    const g = groupPrefs(withModes({ joystick_deflection_minimum: [{ mode: 2, value: 12 }, { mode: 3, value: 4 }] }))
    expect(g.other.find((c) => c.name === 'joystick_deflection_minimum')!.modes).toEqual([
      { mode: 2, value: 12 },
      { mode: 3, value: 4 },
    ])
    expect(g.other.find((c) => c.name === 'joystick_deflection_maximum')!.modes).toEqual([])
  })

  it('a sip row whose own value is 0 changes with the shared one a mode sets; one with its own value does not', () => {
    const g = groupPrefs(withModes({ sip_puff_threshold: [{ mode: 2, value: 50 }] }, { puff_threshold: 45 }))
    // Sip uses the shared 40: in mode 2 it is 50.
    expect(g.sip[1].modes).toEqual([{ mode: 2, value: 50 }])
    // Puff has its own 45: the shared one of mode 2 does not reach it.
    expect(g.puff[1].modes).toEqual([])
  })

  it('a mode that sets the row’s own value shows it; a 0 there takes the shared one of that mode, or of the profile', () => {
    const g = groupPrefs(
      withModes(
        { puff_threshold: [{ mode: 2, value: 30 }, { mode: 3, value: 0 }], sip_puff_threshold: [{ mode: 4, value: 60 }] },
        { puff_threshold: 45 },
      ),
    )
    expect(g.puff[1].modes).toEqual([
      { mode: 2, value: 30 },
      // Mode 3 sets 0: the controller uses the shared value, the profile’s 40.
      { mode: 3, value: 40 },
    ])
  })

  it('in the controller scope no row says what a mode does: the modes are this profile’s, not every game’s', () => {
    const g = groupPrefs(withModes({ sip_puff_threshold: [{ mode: 2, value: 50 }], joystick_deflection_minimum: [{ mode: 2, value: 12 }] }), 'controller')
    expect([...g.sip, ...g.puff, ...g.other].flatMap((c) => c.modes)).toEqual([])
  })
})

describe('the controller without own values', () => {
  it('only when none of the preferences is in its prefs.csv', () => {
    expect(controllerWithoutValues(FACTORY)).toBe(true)
    // With a single row in prefs.csv the controller already has its own: the rest are shown as «De fábrica» one by one.
    const oneOwn = apply(withIt('sip_puff_delay_soft', { controller_factory_value: false }))
    expect(controllerWithoutValues(oneOwn)).toBe(false)
    expect(controllerWithoutValues([])).toBe(false)
  })
})

describe('what is unsaved: the core says it, the interface compares with nothing', () => {
  const view = (dirtyProfile: boolean, dirtyController: boolean, prefs: PrefView[] = FACTORY): ProfileView => ({
    modes: [],
    findings: [],
    uses_factory_profile: false,
    prefs,
    on_controller: { kind: 'no_profile' },
    controller_runs_factory_profile: false,
    pc_copy_stale: false,
    profile_dirty: dirtyProfile,
    controller_dirty: dirtyController,
    sheets: [],
    revision: 0,
  })

  it('what is of the profile is of the profile', () => {
    expect(unsavedChanges(view(true, false))).toEqual({ profile: true, controller: false })
  })

  it('what is of the default values of the controller is only of the controller: the profile is not touched', () => {
    expect(unsavedChanges(view(false, true))).toEqual({ profile: false, controller: true })
  })

  it('both things at once', () => {
    expect(unsavedChanges(view(true, true))).toEqual({ profile: true, controller: true })
  })

  it('does not look at the values of the preferences: a controller with values other than the factory ones dirties nothing (16b M-1)', () => {
    // The bug: the profile is edited with no controller and a controller arrives with a `prefs.csv` that is not the factory one. The controller's
    // values change with respect to the UI's base, but the only thing unsaved is the profile.
    const controllerWith1500 = apply(withIt('sip_puff_delay_soft', { value: 1500, controller_value: 1500, controller_factory_value: false, origin: 'controller' }))
    expect(unsavedChanges(view(true, false, controllerWith1500))).toEqual({ profile: true, controller: false })
  })

  it('if the core says neither (it should not happen with the dialog open), the profile is named, as always', () => {
    expect(unsavedChanges(view(false, false))).toEqual({ profile: true, controller: false })
  })

  it('with no view, the profile is named', () => {
    expect(unsavedChanges(null)).toEqual({ profile: true, controller: false })
  })
})

describe('steps and limits', () => {
  it('the buttons move in steps of 1, and the milliseconds in steps of 10', () => {
    expect(step('percent')).toBe(1)
    expect(step('')).toBe(1)
    expect(step('milliseconds')).toBe(10)
  })
  it('clamps to the range', () => {
    expect(clamp(3, 5, 100)).toBe(5)
    expect(clamp(101, 5, 100)).toBe(100)
    expect(clamp(50, 5, 100)).toBe(50)
  })
})

describe('what the core says about a preference, composed with the catalog (R3)', () => {
  // With `es`, the same sentences the core wrote before R3 (`profiles/src/prefs.rs` and `editing.rs` at `fc7b7de9`).
  const TAIL_TEXT = '; con eso el mando descarta los umbrales de esta sensibilidad y usa los de fábrica'

  it('each code says what it said before', () => {
    expect(prefProblemText(es, ROW)).toBe(
      'la fila de este perfil dice «abc», que no vale (tiene que ser un número entero de 0 a 100): el mando la ignora',
    )
    expect(prefProblemText(es, SIP_CLASH)).toBe(SIP_CLASH_TEXT)
    expect(
      prefProblemText(es, { code: 'soft_below_minimum', pref: { name: 'sip_threshold_soft', value: 1, origin: 'game' }, minimum: 2 }),
    ).toBe(`«Umbral suave del sorbo» (1 %, de este juego) tiene que valer 2 % o más (la suelta es la mitad del suave y necesita un punto de margen)${TAIL_TEXT}`)
    expect(prefProblemText(es, MAXIMUM_ABOVE)).toBe(`«Máximo (sorbo y soplo)» (120 %, del mando) no puede pasar de 100 %${TAIL_TEXT}`)
  })

  it('several go together with «. », the row first, and with none there is no text', () => {
    expect(prefProblemsText(es, [ROW, SIP_CLASH])).toBe(`${prefProblemText(es, ROW)}. ${SIP_CLASH_TEXT}`)
    expect(prefProblemsText(es, [])).toBeNull()
  })

  it('the name comes from the catalog by the QuadStick one, and one it does not know is shown as it is', () => {
    expect(prefLabel(es, 'sip_puff_delay_soft')).toBe('Espera del gesto suave')
    expect(prefLabel(en, 'sip_puff_delay_soft')).toBe('Soft gesture delay')
    expect(prefLabel(es, 'other_preference')).toBe('other_preference')
  })

  it('in English, with its glossary', () => {
    expect(prefProblemText(en, SIP_CLASH)).toBe(
      '“Soft sip threshold” (20 %, from the controller) must be below “Hard sip threshold” (12 %, from this game) (at least 1 point apart); because of that, the controller discards this sensitivity’s thresholds and uses the factory ones',
    )
  })
})
