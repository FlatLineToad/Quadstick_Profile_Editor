// Translations plan, phase 5 (R1 to R5): what the core used to send as Spanish sentences now arrives as codes, and the screen
// writes the sentence from the active catalog. So a change of language, with the screen already painted, also changes those
// texts: the Advanced group titles and setting names (R1) and the import report's problems (R2). The other tests run in
// Spanish (`tests/setup.ts`); these change to English inside the test (and `setup.ts` sets Spanish again before the next one).
import { act, cleanup, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { setLanguageForTests } from '@/i18n/state'
import { en } from '@/i18n/catalogs/en'
import { es } from '@/i18n/catalogs/es'
import { openTree, openAdvanced, openAdvancedGroup, gesture, goTo, mountApp, clickImport } from './helpers'
import { SIP_CLASH, SIP_CLASH_TEXT } from './pref-problems'
import { inputsLabel, rowReasonText } from '@/logic/labels'

afterEach(cleanup)

describe('R1: the Advanced names come from the catalog', () => {
  it('the group titles, the name of a setting, its help and its unit change language once painted', async () => {
    const { user } = await mountApp()
    await openAdvanced(user)
    const titles = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(titles().slice(0, 6)).toEqual(['Tubo izquierdo', 'Tubo central', 'Tubo derecho', 'Tubo lateral', 'Joystick', 'Autocero'])
    const group = await openAdvancedGroup(user, 'Autocero')
    const field = within(group).getByRole('textbox', { name: `${es.params.max_zero_distance.label}: valor` })
    expect(within(group).getByText(es.params.max_zero_distance.description, { exact: false })).toBeVisible()
    expect(within(group).getAllByText(es.paramUnits.counts).length).toBeGreaterThan(0)

    act(() => setLanguageForTests('en'))
    expect(titles().slice(0, 6)).toEqual(['Left tube', 'Center tube', 'Right tube', 'Side tube', 'Joystick', 'Auto-zero'])
    // The same field, renamed: it was not remounted.
    expect(within(group).getByRole('textbox', { name: `${en.params.max_zero_distance.label}: value` })).toBe(field)
    expect(within(group).getByText(en.params.max_zero_distance.description, { exact: false })).toBeVisible()
    expect(within(group).getAllByText(en.paramUnits.counts).length).toBeGreaterThan(0)
    expect(within(group).queryByText(es.paramUnits.counts)).toBeNull()
  })
})

describe('R2: the problems of the import report come from the catalog', () => {
  it('the lines of the report already painted change language', async () => {
    const { user, store } = await mountApp()
    await goTo(user, es.nav.games)
    await clickImport({ user, store })
    await screen.findByRole('heading', { level: 2, name: es.importExport.reportTitle })
    const notices = screen.getByRole('region', { name: es.importExport.problemsTitle })
    const line = within(notices).getByText(es.problems.own_sensitivity(1), { exact: false }).closest('li')!
    expect(within(notices).getByText(es.problems.helper_tab_skipped('Outputs'), { exact: false })).toBeVisible()

    act(() => setLanguageForTests('en'))
    expect(line).toHaveTextContent(en.problems.own_sensitivity(1))
    expect(line).not.toHaveTextContent(es.problems.own_sensitivity(1))
    const noticesEn = screen.getByRole('region', { name: en.importExport.problemsTitle })
    expect(within(noticesEn).getByText(en.problems.helper_tab_skipped('Outputs'), { exact: false })).toBeVisible()
  })
})

describe('R3: what the controller cannot honor of the sensitivity comes from the catalog', () => {
  it('the notice of a row already painted and the name of a shared one in the list change language', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setPrefProblem('sip_threshold', SIP_CLASH)
    demo.setPrefProblem('sip_puff_threshold', SIP_CLASH)
    const row = document.querySelector<HTMLElement>('[data-sensitivity="sip_threshold"]')!
    const notice = await within(row).findByText(es.sensitivity.block.problem(SIP_CLASH_TEXT))
    const list = screen.getByRole('group', { name: es.sensitivity.block.problemsWithoutRowTitle })
    expect(list).toHaveTextContent(`${es.sensitivity.prefs.sip_puff_threshold.name}: «Umbral suave del sorbo»`)

    act(() => setLanguageForTests('en'))
    expect(notice).toHaveTextContent(/^“Soft sip threshold” \(20\s%, from the controller\) must be below “Hard sip threshold”/)
    expect(notice).not.toHaveTextContent('del mando')
    expect(list).toHaveTextContent(`${en.sensitivity.prefs.sip_puff_threshold.name}: “Soft sip threshold”`)
  })
})

describe('R4: the row reasons come from the catalog', () => {
  it('the reason of an editor row already painted changes language, and the PlayStation one is recognized by its code', async () => {
    const { user } = await mountApp()
    await openTree(user)
    // The right tube's panel: sensor 3 is not fitted in the demo.
    const reason = within(await gesture(user, 'Sorbo fuerte · tubo derecho')).getByText(es.rowReasons.sensor_not_fitted(3))
    expect(reason).toBeVisible()

    act(() => setLanguageForTests('en'))
    expect(reason).toHaveTextContent(en.rowReasons.sensor_not_fitted(3))
    expect(screen.queryByText(es.rowReasons.sensor_not_fitted(3))).toBeNull()
  })

  it('a PlayStation output says its Xbox equivalent with the name of the Xbox output, in both languages', async () => {
    const { user, api, demo } = await mountApp()
    await goTo(user, es.nav.games)
    await api.importProfile('C:\\Users\\demo\\Downloads\\Racing_PS4.csv', null)
    // The import converts them: these are the names of a profile that arrives without being imported.
    demo.setPlayStationNames()
    const ps = (await api.view())!.modes[0].rows.find((f) => f.reason?.code === 'playstation_output')!
    expect(ps.reason).toMatchObject({ code: 'playstation_output' })
    expect(rowReasonText(es, ps.reason!)).toMatch(/^salida de PlayStation; en este mando equivale a «/)
    expect(rowReasonText(en, ps.reason!)).toMatch(/^PlayStation output; on this controller it’s the same as “/)
  })

  it('the import report says how many PlayStation names it converted, in both languages', async () => {
    const { user, store } = await mountApp()
    await goTo(user, es.nav.games)
    await clickImport({ user, store })
    await screen.findByRole('heading', { level: 2, name: es.importExport.reportTitle })
    const note = screen.getByText(es.importExport.convertedOnImport(9))
    expect(note).toBeVisible()
    expect(es.importExport.convertedOnImport(1)).toMatch(/^1 salida venía con nombre de PlayStation y ya lleva el de Xbox/)

    act(() => setLanguageForTests('en'))
    expect(note).toHaveTextContent(en.importExport.convertedOnImport(9))
    expect(en.importExport.convertedOnImport(1)).toMatch(/^1 output came with a PlayStation name and now has the Xbox one/)
  })
})

describe('R5: a sequence arrives as a list and is joined in the active language', () => {
  it('the name of a sequence uses the catalog separator, without «luego» as data', () => {
    expect(inputsLabel(['mp_left_sip', 'lip']).text).toBe(`${es.inputs.mp_left_sip}${es.thenSeparator}${es.inputs.lip}`)
    act(() => setLanguageForTests('en'))
    expect(inputsLabel(['mp_left_sip', 'lip']).text).toBe(`${en.inputs.mp_left_sip}${en.thenSeparator}${en.inputs.lip}`)
    expect(inputsLabel(['mp_left_sip', 'lip']).text).not.toContain('luego')
  })
})
