import '@testing-library/jest-dom/vitest'
// The guide to the behaviors: the «?» next to a gesture's «Behavior» selector opens a dialog on the row's behavior, with the
// twelve in a list (keyboard: the arrows move, Enter chooses), what the chosen one does, its settings with the value the
// controller uses when a box is left empty, and its drawing over time. It only explains: nothing in the profile changes.
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import axe from 'axe-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { outputLabel } from '@/logic/labels'
import { FUNCTIONS } from '@/logic/behaviors'
import { unitsOf } from '@/logic/behavior-guide'
import { es } from '@/i18n/catalogs/es'
import { openTree, makeAChange, mountApp, startOnXbox } from './helpers'

afterEach(() => cleanup())
beforeEach(startOnXbox)

const f = es.functions
const nameOf = (fn: string) => f.names[fn as keyof typeof f.names]
/** The behavior of the gesture the test moves to Y; Y also has a tube combination in this profile, with its own selector. */
const BEHAVIOR = f.labelAria('Soplo fuerte · tubo central')
/** The `Api` methods that edit the open profile: the guide must call none of them. */
const EDITS = ['assign', 'setAction', 'setOutputAt', 'setFunctionAt', 'setNoteAt', 'removeRow', 'addOutput', 'moveRow', 'editSheet'] as const

/** Y's panel, with the central hard puff moved to Y and its behavior set to `fn`; returns the selector and its «?». */
async function rowWith(fn: string) {
  const app = await mountApp()
  await openTree(app.user)
  await makeAChange(app.user)
  await app.user.click(screen.getByRole('group', { name: es.xboxController.title }).querySelector('[data-output="Y"]')!)
  const panel = screen.getByRole('region', { name: outputLabel('Y').text })
  await app.user.selectOptions(within(panel).getByRole('combobox', { name: BEHAVIOR }), fn)
  await waitFor(() => expect(within(panel).getByRole('combobox', { name: BEHAVIOR })).toHaveValue(fn))
  const selector = within(panel).getByRole('combobox', { name: BEHAVIOR })
  const help = within(selector.closest('label')!.parentElement!).getByRole('button', { name: f.guideOpen })
  return { ...app, panel, help }
}

/** The text of a setting's value when its box is left empty, with its unit as the Spanish catalog writes it. */
function emptyValue(fn: string, i: number): string {
  const def = FUNCTIONS.find((d) => d.name === fn)!
  const unit = unitsOf(fn)[i] ?? ''
  return f.guideDefault(String(def.defaults[i]), unit === '' ? '' : (es.sensitivity.units[unit] ?? ''))
}

describe('the behavior guide', () => {
  it('the «?» next to the selector opens it on the row’s behavior, with the twelve in a list and the focus on the chosen one', async () => {
    const { user, help } = await rowWith('tap')
    await user.click(help)
    const dialog = await screen.findByRole('dialog', { name: f.guideTitle })
    const list = within(dialog).getByRole('tablist', { name: f.guideList })
    const tabs = within(list).getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual(FUNCTIONS.map((d) => nameOf(d.name)))
    const chosen = within(list).getByRole('tab', { selected: true })
    expect(chosen).toHaveTextContent(nameOf('tap'))
    await waitFor(() => expect(chosen).toHaveFocus())
    const panel = within(dialog).getByRole('tabpanel', { name: nameOf('tap') })
    expect(panel).toHaveTextContent(f.guide.tap.what)
    expect(panel).toHaveTextContent(f.guide.tap.when)
    expect(panel).toHaveTextContent(f.guide.tap.example)
  })

  it('the arrows move the focus without changing the panel, and Enter or Space choose', async () => {
    const { user, help } = await rowWith('tap')
    await user.click(help)
    const dialog = await screen.findByRole('dialog', { name: f.guideTitle })
    const tab = (fn: string) => within(dialog).getByRole('tab', { name: nameOf(fn) })
    await waitFor(() => expect(tab('tap')).toHaveFocus())

    await user.keyboard('{ArrowDown}')
    expect(tab('delay_off')).toHaveFocus()
    expect(within(dialog).getByRole('tabpanel')).toHaveAccessibleName(nameOf('tap'))
    await user.keyboard('{Enter}')
    expect(tab('delay_off')).toHaveAttribute('aria-selected', 'true')
    expect(within(dialog).getByRole('tabpanel')).toHaveAccessibleName(nameOf('delay_off'))

    await user.keyboard('{End}')
    expect(tab('duty')).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(tab('normal')).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(tab('duty')).toHaveFocus()
    await user.keyboard('{Home}')
    expect(tab('normal')).toHaveFocus()
    await user.keyboard(' ')
    expect(within(dialog).getByRole('tabpanel')).toHaveAccessibleName(nameOf('normal'))
    // Only the chosen tab is in the tab order.
    expect(within(dialog).getAllByRole('tab').filter((t) => t.tabIndex === 0)).toEqual([tab('normal')])
  })

  it('each behavior shows every setting with the value the controller uses when its box is left empty, and its drawing named by its text alternative', async () => {
    const { user, help } = await rowWith('normal')
    await user.click(help)
    const dialog = await screen.findByRole('dialog', { name: f.guideTitle })
    for (const def of FUNCTIONS) {
      await user.click(within(dialog).getByRole('tab', { name: nameOf(def.name) }))
      const panel = within(dialog).getByRole('tabpanel', { name: nameOf(def.name) })
      const entry = f.guide[def.name]
      if (def.params === 0) {
        expect(panel).toHaveTextContent(f.guideNoSettings)
      } else {
        const terms = within(panel).getAllByRole('term')
        const values = within(panel).getAllByRole('definition')
        expect(terms.map((t) => t.textContent)).toEqual(f.params[def.name])
        values.forEach((value, i) => {
          expect(value, `${def.name} ${i}`).toHaveTextContent(entry.params[i])
          expect(value, `${def.name} ${i}`).toHaveTextContent(emptyValue(def.name, i))
        })
      }
      const drawing = within(panel).getByRole('img', { name: f.guideTimeline(nameOf(def.name), entry.drawing) })
      expect(drawing).toBeVisible()
    }
  })

  it('«Toggle» ends with the warning about toggling in two places, and «Force off» draws one more row that keeps the output on', async () => {
    const { user, help } = await rowWith('toggle')
    await user.click(help)
    const dialog = await screen.findByRole('dialog', { name: f.guideTitle })
    expect(within(dialog).getByRole('tabpanel')).toHaveTextContent(f.toggleTwice)

    await user.click(within(dialog).getByRole('tab', { name: nameOf('force_off') }))
    const drawing = within(dialog).getByRole('img', { name: f.guideTimeline(nameOf('force_off'), f.guide.force_off.drawing) })
    expect(drawing.getAttribute('aria-label')).toContain(f.guideOthers)
    // Three cases, each with the gesture, the other gestures and the output.
    expect(within(drawing).getAllByText(f.guideOthers)).toHaveLength(3)
    expect(within(drawing).getAllByText(f.guideOutput)).toHaveLength(3)
    // The time axis: 0 to 3 seconds.
    // (Testing Library reads the no-break space of the unit as a plain one.)
    for (const s of [0, 1, 2, 3]) expect(within(drawing).getByText(f.guideSeconds(s).replace(/\s/gu, ' '))).toBeInTheDocument()
  })

  it('closing gives the focus back to the «?», and nothing in the profile changes', async () => {
    const { user, help, api, store, panel } = await rowWith('pulse')
    const spies = EDITS.map((m) => vi.spyOn(api, m))
    const before = store.getState().view
    await user.click(help)
    const dialog = await screen.findByRole('dialog', { name: f.guideTitle })
    await user.click(within(dialog).getByRole('tab', { name: nameOf('duty') }))
    await user.keyboard('{ArrowUp}{Enter}')
    await user.click(within(dialog).getByRole('button', { name: f.guideClose }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: f.guideTitle })).toBeNull())
    await waitFor(() => expect(help).toHaveFocus())
    for (const spy of spies) expect(spy).not.toHaveBeenCalled()
    expect(store.getState().view).toBe(before)
    expect(within(panel).getByRole('combobox', { name: BEHAVIOR })).toHaveValue('pulse')

    // Escape closes it too, with the same return.
    await user.click(help)
    await screen.findByRole('dialog', { name: f.guideTitle })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: f.guideTitle })).toBeNull())
    await waitFor(() => expect(help).toHaveFocus())
  })

  it('axe finds nothing in the dialog', async () => {
    const { user, help } = await rowWith('force_off')
    await user.click(help)
    const dialog = await screen.findByRole('dialog', { name: f.guideTitle })
    const r = await axe.run(dialog, { rules: { 'color-contrast': { enabled: false } } })
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(' | ')}`)).toEqual([])
  })
})
