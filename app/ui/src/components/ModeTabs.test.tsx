// The mode tabs of the Editor: names, the roving tabindex with arrows, the marks («En el mando», the warning).
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModeView } from '@/api/generated/ModeView'
import { es } from '@/i18n/catalogs/es'
import type { ModeFlaw } from '@/logic/findings'
import { modeTabId } from '@/logic/view'
import { ModeTabs } from './ModeTabs'

afterEach(() => cleanup())

const modes: ModeView[] = [
  { n: 1, name: 'A pie', state: { code: 'runs' }, rows: [], settings: [] },
  { n: 2, name: null, state: { code: 'runs' }, rows: [], settings: [] },
  { n: 3, name: 'Menus', state: { code: 'not_usb', channel: 'bluetooth' }, rows: [], settings: [] },
]

const NO_FLAWS: ReadonlyMap<number, ModeFlaw> = new Map()

function Harness({
  onSelect,
  controllerMode = null,
  flaws = NO_FLAWS,
}: {
  onSelect?(n: number): void
  controllerMode?: number | null
  flaws?: ReadonlyMap<number, ModeFlaw>
}) {
  const [selected, setSelected] = useState(1)
  return (
    <>
      <ModeTabs
        modes={modes}
        selected={selected}
        controllerMode={controllerMode}
        flaws={flaws}
        panelId="panel"
        onSelect={(n) => {
          setSelected(n)
          onSelect?.(n)
        }}
      />
      <div id="panel" role="tabpanel" aria-labelledby={modeTabId(selected)} />
    </>
  )
}

describe('the mode tabs', () => {
  it('renders_one_tab_per_mode_with_its_name', () => {
    render(<Harness />)
    const list = screen.getByRole('tablist', { name: es.editor.modes.tabsLabel })
    const tabs = within(list).getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Modo 1 · A pie', 'Modo 2', expect.stringContaining('Modo 3 · Menus')])
    expect(screen.getByRole('tab', { name: new RegExp(`Modo 3 · Menus.*${es.editor.modes.warning}`) })).toBeVisible()
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false'])
    for (const tab of tabs) expect(tab).toHaveAttribute('aria-controls', 'panel')
  })

  it('a_mode_nothing_leads_to_or_with_no_way_out_is_marked', () => {
    // Mode 3 is not run: that is what its mark says, whatever else is wrong with it.
    render(<Harness flaws={new Map<number, ModeFlaw>([[1, 'mode_no_exit'], [2, 'mode_unreachable'], [3, 'mode_unreachable']])} />)
    const { flaws, warning } = es.editor.modes
    const names = screen.getAllByRole('tab').map((tab) => tab.textContent)
    expect(names[0]).toContain(flaws.mode_no_exit)
    expect(names[1]).toContain(flaws.mode_unreachable)
    expect(names[2]).toContain(warning)
    expect(names[2]).not.toContain(flaws.mode_unreachable)
  })

  it('the_selected_tab_is_filled_and_the_others_are_not', () => {
    render(<Harness />)
    const [one, two, three] = screen.getAllByRole('tab')
    expect(one).toHaveClass('bg-primary', 'text-primary-foreground')
    for (const other of [two, three]) {
      expect(other).not.toHaveClass('bg-primary')
      expect(other).not.toHaveClass('border')
    }
  })

  it('arrow_keys_move_and_select_home_and_end_jump', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    render(<Harness onSelect={onSelect} />)
    const tab = (n: number) => document.getElementById(modeTabId(n))!
    tab(1).focus()
    expect(tab(1)).toHaveAttribute('tabindex', '0')
    expect(tab(2)).toHaveAttribute('tabindex', '-1')
    await user.keyboard('{ArrowRight}')
    expect(onSelect).toHaveBeenLastCalledWith(2)
    expect(tab(2)).toHaveFocus()
    expect(tab(2)).toHaveAttribute('tabindex', '0')
    expect(tab(1)).toHaveAttribute('tabindex', '-1')
    await user.keyboard('{End}')
    expect(onSelect).toHaveBeenLastCalledWith(3)
    expect(tab(3)).toHaveFocus()
    await user.keyboard('{Home}')
    expect(onSelect).toHaveBeenLastCalledWith(1)
    expect(tab(1)).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(onSelect).toHaveBeenLastCalledWith(3)
    expect(tab(3)).toHaveFocus()
  })

  it('the_controller_mode_is_marked', () => {
    const { rerender } = render(<Harness controllerMode={2} />)
    expect(screen.getByRole('tab', { name: new RegExp(es.editor.modes.onController) })).toHaveTextContent('Modo 2')
    expect(screen.getAllByText(es.editor.modes.onController)).toHaveLength(1)
    rerender(<Harness controllerMode={null} />)
    expect(screen.queryByText(es.editor.modes.onController)).toBeNull()
  })

  it('a_controller_mode_beyond_the_modes_marks_no_tab', () => {
    render(<Harness controllerMode={5} />)
    expect(screen.queryByText(es.editor.modes.onController)).toBeNull()
  })

  it('has_no_axe_violations', async () => {
    render(<Harness controllerMode={1} />)
    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } })
    expect(r.violations.map((v) => v.id)).toEqual([])
  })
})
