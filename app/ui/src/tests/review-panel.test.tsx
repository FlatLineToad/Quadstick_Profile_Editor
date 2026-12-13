// The review of the open profile: a counter next to its name opens a panel with what the controller will not do as the
// profile says, the most serious first, with «Ir» to the row or mode and «Quitar esta fila» where the fix is plain.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Finding } from '@/api/generated/Finding'
import { es } from '@/i18n/catalogs/es'
import { ReviewPanel } from '@/components/ReviewPanel'
import { findingText } from '@/logic/findings'
import { modeTabId } from '@/logic/view'
import { goTo, mountApp, openTree, startOnXbox } from './helpers'

afterEach(() => cleanup())

const counter = (name: string) => screen.getByRole('button', { name })
const panel = () => screen.getByRole('region', { name: es.review.title })
const items = () => within(panel()).getAllByRole('listitem')
/** The item of the panel that says `what`. */
const itemSaying = (what: string) => {
  const found = items().filter((li) => li.textContent?.includes(what))
  if (found.length !== 1) throw new Error(`there are ${found.length} findings saying «${what}»`)
  return found[0]
}

describe('the review of the profile', () => {
  it('the counter says 2 with the demo profile, and the panel shows the serious one first', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const button = counter(es.review.count(2))
    expect(button).toHaveAttribute('aria-expanded', 'false')
    await user.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    const [first, second] = items()
    expect(items()).toHaveLength(2)
    expect(first).toHaveTextContent(es.review.serious)
    expect(second).toHaveTextContent(es.review.warning)
    // The severity is said in words, not only by the color: each item carries its word.
    expect(first).not.toHaveTextContent(es.review.warning)
  })

  it('the number is in a polite live region that only changes when the number does', async () => {
    const app = await mountApp()
    const { user } = app
    await openTree(user)
    const live = document.querySelector('[data-review-live]')!
    expect(live).toHaveAttribute('aria-live', 'polite')
    expect(live).toHaveTextContent(es.review.count(2))
    const before = live.firstChild
    // A change that does not touch the findings leaves the text node as it was: nothing is announced.
    await app.store.getState().assign(1, 'mp_center_puff', 'Y')
    await waitFor(() => expect(app.store.getState().view?.modes[0].rows.find((r) => r.inputs[0] === 'mp_center_puff')?.output).toBe('Y'))
    expect(live.firstChild).toBe(before)
    expect(live).toHaveTextContent(es.review.count(2))
    await app.store.getState().addMode('')
    await waitFor(() => expect(live).toHaveTextContent(es.review.count(4)))
  })

  it('«Ir» on a finding of mode 2 switches to mode 2', async () => {
    const app = await mountApp()
    const { user } = app
    await openTree(user)
    // A second mode with no way to it: mode 1 has no exit and mode 2 cannot be reached.
    await app.store.getState().addMode('')
    await user.click(await screen.findByRole('button', { name: es.review.count(4) }))
    expect(document.getElementById(modeTabId(1))).toHaveAttribute('aria-selected', 'true')
    const unreachable = itemSaying(es.findings.mode_unreachable.what)
    expect(unreachable).toHaveTextContent(es.editor.mode(2))
    await user.click(within(unreachable).getByRole('button', { name: es.review.goTo }))
    expect(document.getElementById(modeTabId(2))).toHaveAttribute('aria-selected', 'true')
    // With no gesture to open, the focus goes to the title of the drawing of that mode.
    expect(document.activeElement).toBe(document.getElementById('controller-title'))
  })

  it('an «Ir» whose target is not on screen does not take the focus later', async () => {
    const app = await mountApp()
    const { user } = app
    await openTree(user)
    await app.store.getState().addMode('')
    await user.click(await screen.findByRole('button', { name: es.review.count(4) }))
    // The title of the drawing is not found right after «Ir» (as if it had not painted yet).
    const find = document.getElementById.bind(document)
    const missing = vi.spyOn(document, 'getElementById').mockImplementation((id) => (id === 'controller-title' ? null : find(id)))
    const goToButton = within(itemSaying(es.findings.mode_unreachable.what)).getByRole('button', { name: es.review.goTo })
    await user.click(goToButton)
    missing.mockRestore()
    expect(document.activeElement).not.toBe(document.getElementById('controller-title'))
    // A later render (an edit) leaves the focus where it is.
    const before = document.activeElement
    await app.store.getState().assign(2, 'mp_center_puff', 'Y')
    await waitFor(() => expect(app.store.getState().view?.modes[1].rows.find((r) => r.inputs[0] === 'mp_center_puff')?.output).toBe('Y'))
    expect(document.activeElement).toBe(before)
    expect(document.activeElement).not.toBe(document.getElementById('controller-title'))
  })

  it('«Ir» on a finding of a gesture opens the panel of its part in the mouthpiece drawing', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await user.click(counter(es.review.count(2)))
    const forceOff = items()[1]
    await user.click(within(forceOff).getByRole('button', { name: es.review.goTo }))
    // The finding is on the right tube's soft puff.
    const detail = screen.getByRole('region', { name: es.editor.groups.right })
    expect(detail.querySelector('[data-input-name="Soplo suave · tubo derecho"]')).not.toBeNull()
    expect(within(detail).getByRole('heading', { name: es.editor.groups.right })).toHaveFocus()
  })

  it('«Ir» on a finding of a gesture opens the panel of its button when the Xbox drawing is chosen', async () => {
    startOnXbox()
    const { user } = await mountApp()
    await openTree(user)
    await user.click(counter(es.review.count(2)))
    const forceOff = items()[1]
    await user.click(within(forceOff).getByRole('button', { name: es.review.goTo }))
    const detail = screen.getByRole('region', { name: es.outputs.dpad_W })
    expect(within(detail).getByRole('heading')).toHaveFocus()
  })

  it('«Quitar esta fila» calls the same removal as the button panel, with that row of that gesture', async () => {
    const app = await mountApp()
    const { user } = app
    const remove = vi.spyOn(app.api, 'removeRow')
    await openTree(user)
    await user.click(counter(es.review.count(2)))
    // Only the force_off that does nothing carries the fix.
    expect(within(items()[0]).queryByRole('button', { name: es.review.remove })).toBeNull()
    const forceOff = app.store.getState().view!.findings.find((f) => f.code === 'force_off_nothing_latched')!
    await user.click(within(items()[1]).getByRole('button', { name: es.review.remove }))
    expect(remove).toHaveBeenCalledWith(expect.any(Number), 1, forceOff.cell_row, 'mp_right_puff_soft')
    await screen.findByRole('button', { name: es.review.count(1) })
  })

  it('Escape closes the panel and the focus goes back to the counter', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const button = counter(es.review.count(2))
    await user.click(button)
    within(items()[0]).getByRole('button', { name: es.review.goTo }).focus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('region', { name: es.review.title })).toBeNull()
    expect(button).toHaveFocus()
    expect(button).toHaveAttribute('aria-expanded', 'false')
  })

  it('with no findings the counter and the panel say there are none', async () => {
    const app = await mountApp()
    const { user } = app
    await goTo(user, es.nav.games)
    await user.click(await screen.findByRole('button', { name: /^El Faro del Norte/ }))
    await screen.findByRole('heading', { level: 1, name: 'El Faro del Norte' })
    // A game's profile made from the template: it has no row the controller does not run, nothing to review.
    expect(app.store.getState().view!.findings).toEqual([])
    await user.click(await screen.findByRole('button', { name: es.review.none }))
    expect(panel()).toHaveTextContent(es.review.none)
    expect(within(panel()).queryAllByRole('listitem')).toHaveLength(0)
  })

  it('axe finds nothing with the panel open', { timeout: 30_000 }, async () => {
    const { user } = await mountApp()
    await openTree(user)
    await user.click(counter(es.review.count(2)))
    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })
    expect(r.violations.map((v) => `${v.id} ${v.nodes.map((n) => n.html.slice(0, 120)).join(' | ')}`)).toEqual([])
  })

  it('saving with a serious finding saves, and the notice says how many are left', async () => {
    const app = await mountApp()
    const { user } = app
    await openTree(user)
    await app.store.getState().assign(1, 'mp_center_puff', 'Y')
    await user.click(await screen.findByRole('button', { name: es.changesBar.save }))
    // This controller keeps one profile: «Árbol de Cristal» replaces the one it had.
    const replace = await screen.findByRole('alertdialog', { name: es.dialogs.replace.title })
    await user.click(within(replace).getByRole('button', { name: es.dialogs.replace.replace }))
    const notice = await screen.findByText(es.review.savedWithSerious(1), { exact: false })
    expect(notice).toHaveTextContent(es.notices.saved('Árbol de Cristal'))
    expect(app.store.getState().view?.profile_dirty).toBe(false)
  })
})

describe('the summary of the profile', () => {
  it('«Copy the summary» writes the summary to the clipboard and says it copied', async () => {
    const app = await mountApp()
    const { user } = app
    await openTree(user)
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    await user.click(counter(es.review.count(2)))
    await user.click(within(panel()).getByRole('button', { name: es.review.copySummary }))
    expect(write).toHaveBeenCalledTimes(1)
    const text = write.mock.calls[0][0]
    expect(text).toContain('Árbol de Cristal')
    expect(text).toContain(es.review.inMode(1))
    expect(text).toContain(es.review.title)
    const live = within(panel()).getByText(es.review.copied)
    expect(live.closest('[aria-live]')).toHaveAttribute('aria-live', 'polite')
  })

  it('says it could not copy when the clipboard refuses, and not that it copied', async () => {
    const { user } = await mountApp()
    await openTree(user)
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'))
    await user.click(counter(es.review.count(2)))
    await user.click(within(panel()).getByRole('button', { name: es.review.copySummary }))
    expect(await within(panel()).findByText(es.review.copyFailed)).toBeInTheDocument()
    expect(within(panel()).queryByText(es.review.copied)).toBeNull()
  })
})

describe('the review panel with many findings', () => {
  const many: Finding[] = Array.from({ length: 60 }, (_, i) => ({
    severity: 'warning',
    mode: 1,
    input: null,
    cell_row: i + 4,
    code: 'validator',
    problem: { cell_row: i + 4, cell: `A${i + 4}`, is_error: false, code: 'row_without_output' },
  }))

  it('shows the first 50 and «y 10 más», which shows the rest', async () => {
    const user = userEvent.setup()
    render(<ReviewPanel findings={many} onGoTo={() => {}} onRemove={() => {}} onClose={() => {}} />)
    expect(items()).toHaveLength(50)
    await user.click(within(panel()).getByRole('button', { name: es.review.more(10) }))
    expect(items()).toHaveLength(60)
    expect(within(panel()).queryByRole('button', { name: es.review.more(10) })).toBeNull()
  })

  it('each finding says what and why, and «Ir» only where it has a mode', () => {
    const f: Finding = { ...many[0], mode: null }
    render(<ReviewPanel findings={[f, many[1]]} onGoTo={() => {}} onRemove={() => {}} onClose={() => {}} />)
    const { what, why } = findingText(es, f)
    expect(items()[0]).toHaveTextContent(what)
    expect(items()[0]).toHaveTextContent(why)
    expect(within(items()[0]).queryByRole('button', { name: es.review.goTo })).toBeNull()
    expect(within(items()[1]).getByRole('button', { name: es.review.goTo })).toBeInTheDocument()
  })
})

describe('the review panel after «Quitar esta fila»', () => {
  const forceOff = (input: string, row: number, output: string): Finding => ({
    severity: 'warning',
    mode: 1,
    input,
    cell_row: row,
    code: 'force_off_nothing_latched',
    output,
  })

  /** The panel with a list that loses the finding removed, as the editor's does. */
  function Removing({ initial }: { initial: Finding[] }) {
    const [findings, setFindings] = useState(initial)
    return (
      <ReviewPanel
        findings={findings}
        onGoTo={() => {}}
        onRemove={(f) => setFindings((all) => all.filter((x) => x !== f))}
        onClose={() => {}}
      />
    )
  }

  it('the focus goes to the title, not to the button of the next finding', async () => {
    const user = userEvent.setup()
    render(<Removing initial={[forceOff('mp_left_sip', 5, 'A'), forceOff('mp_right_sip', 7, 'B')]} />)
    within(items()[0]).getByRole('button', { name: es.review.remove }).focus()
    await user.keyboard('{Enter}')
    expect(items()).toHaveLength(1)
    expect(within(panel()).getByRole('heading', { name: es.review.title })).toHaveFocus()
    // A second Enter removes nothing else.
    await user.keyboard('{Enter}')
    expect(items()).toHaveLength(1)
  })
})

describe('the order of the panel', () => {
  it('«y N más» comes right under the list, before the button that copies the summary', () => {
    const many: Finding[] = Array.from({ length: 60 }, (_, i) => ({
      severity: 'warning',
      mode: 1,
      input: null,
      cell_row: i + 4,
      code: 'mode_unreachable',
    }))
    render(<ReviewPanel findings={many} onGoTo={() => {}} onRemove={() => {}} onClose={() => {}} summary={() => ''} />)
    const more = within(panel()).getByRole('button', { name: es.review.more(10) })
    const copy = within(panel()).getByRole('button', { name: es.review.copySummary })
    expect(more.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(panel()).getByRole('list').nextElementSibling).toBe(more)
  })
})
