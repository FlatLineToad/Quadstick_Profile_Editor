// The sensitivity block with what the core's review changed:
// - `PrefView.problems` is also the clash of thresholds that do not fit together. The interface shows it, composed from
//   the core's data, with a short mark («Can’t be used»), and does not promise that «Reset» fixes it (text is not compared to know
//   which of the two cases it is);
// - «Use factory value» removes the prefs.csv row: the value becomes «Factory» and the button disappears.
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import axe from 'axe-core'
import { afterEach, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { openTree, mountApp } from './helpers'
import { SIP_CLASH } from './pref-problems'

afterEach(() => cleanup())

const t = es.sensitivity.block
const row = (name: string) => document.querySelector<HTMLElement>(`[data-sensitivity="${name}"]`)!
const field = (name: string) => within(row(name)).getByRole('textbox')
const origin = (name: string) => row(name).querySelector('[data-origin]')?.textContent
const block = () => screen.getByRole('region', { name: /^(Sensibilidad|Sensibilidad del mando)$/ })

const CLASH = SIP_CLASH

describe('what the controller cannot meet: the text of the core, be it a bad row or thresholds that clash', () => {
  it('comes out in each preference involved with the «Can’t be used» mark and the text as is, without promising «Reset»', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setPrefProblem('sip_threshold_soft', CLASH)
    demo.setPrefProblem('sip_threshold', CLASH)
    for (const pref of ['sip_threshold_soft', 'sip_threshold']) {
      const f = row(pref)
      await within(f).findByText(t.cannotBeUsed)
      expect(within(f).getByText(/^«Umbral suave del sorbo» \(20 %, del mando\) tiene que quedar por debajo/)).toBeVisible()
      expect(f.textContent).not.toMatch(/la quita del perfil/)
    }
    // The description starts with where the value comes from and continues with the whole notice.
    expect(within(row('sip_threshold_soft')).getByRole('slider')).toHaveAccessibleDescription(
      new RegExp(`^${t.origin.controller} .*«Umbral suave del sorbo»`),
    )
    // The ones not involved say nothing.
    expect(within(row('puff_threshold_soft')).queryByText(t.cannotBeUsed)).toBeNull()
  })

  it('the bad row is told with the mark and the text of the core (what 16b already showed)', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setBadPrefRow('sip_threshold', 'abc')
    const f = row('sip_threshold')
    await within(f).findByText(t.cannotBeUsed)
    expect(within(f).getByText(/^La fila de este perfil dice «abc», que no vale \(tiene que ser un número entero de 0 a 100\): el mando la ignora\.$/)).toBeVisible()
  })

  it('the shared ones (with no row of their own on the screen) come out together with their new title', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setPrefProblem('sip_puff_threshold', CLASH)
    const list = await screen.findByRole('group', { name: t.problemsWithoutRowTitle })
    expect(within(list).getByText(/^Umbral fuerte \(sorbo y soplo\): «Umbral suave del sorbo» \(20 %/)).toBeVisible()
  })

  it('axe finds nothing with a clash in view', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setPrefProblem('sip_threshold_soft', CLASH)
    demo.setPrefProblem('sip_puff_threshold', CLASH)
    await within(row('sip_threshold_soft')).findByText(t.cannotBeUsed)
    const r = await axe.run(block(), { rules: { 'color-contrast': { enabled: false } } })
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(' | ')}`)).toEqual([])
  })
})

describe('«Use factory value» removes the prefs.csv row', () => {
  it('the value becomes «Factory», the button disappears and focus stays in the field; the others are still «From the controller»', async () => {
    const { user, store } = await mountApp()
    await openTree(user)
    await act(() => store.getState().chooseSensitivityScope('controller'))
    await user.clear(field('lip_position_minimum'))
    await user.type(field('lip_position_minimum'), '20{Enter}')
    const button = await within(row('lip_position_minimum')).findByRole('button', { name: /^Volver a fábrica/ })
    expect(origin('lip_position_minimum')).toBe(t.origin.controller)
    await user.click(button)
        await waitFor(() => expect(origin('lip_position_minimum')).toBe(t.origin.factory))
    expect(field('lip_position_minimum')).toHaveValue('8')
    expect(within(row('lip_position_minimum')).queryByRole('button', { name: /^Volver a fábrica/ })).toBeNull()
    expect(field('lip_position_minimum')).toHaveFocus()
    expect(origin('puff_threshold')).toBe(t.origin.controller)
  })
})
