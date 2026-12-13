// Saving with what the core gained in the previous review round:
// - `save` refuses (an «order» error, writing nothing) if the controller cannot meet the effective thresholds: the error
//   stays at the top until closed, with the core's text, and the rows involved say so next to the value;
// - the controller may have other default sensitivity values than the ones changed here: `needs_confirmation` with `replaces` =
//   `prefs.csv` (and what changes in `name`) is not «replace the controller's profile»: it has its own dialog, in neutral address,
//   and «Use the values from here» saves what is here (`save(true)`); «Go back» saves nothing.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '@/App'
import { createDemo } from '@/api/demo'
import { es } from '@/i18n/catalogs/es'
import { openTree, makeAChange, mountApp } from './helpers'
import { SIP_CLASH } from './pref-problems'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const d = es.dialogs.controllerPrefs
const CHANGES = [
  { name: 'sip_puff_threshold', controller: 50, app: 45 },
  { name: 'sip_puff_maximum', controller: 80, app: 70 },
]
const CHANGES_TEXT = '«Umbral fuerte (sorbo y soplo)»: 50 en el mando, 45 aquí; «Máximo (sorbo y soplo)»: 80 en el mando, 70 aquí'
const CLASH = SIP_CLASH
const save = () => screen.getByRole('button', { name: es.changesBar.save })

describe('saving is refused with thresholds the controller cannot meet', () => {
  it('the error with the text of the core stays at the top until it is closed, nothing is saved and the rows say so', async () => {
    const { user, api, demo } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    demo.setPrefProblem('sip_threshold_soft', CLASH)
    demo.setPrefProblem('sip_threshold', CLASH)
    const saved = vi.spyOn(api, 'save')
    await user.click(save())
    const errors = document.querySelector<HTMLElement>('[data-region="errors"]')!
    await waitFor(() => expect(errors).toHaveTextContent(/Umbral suave del sorbo» \(20 %, del mando\) tiene que quedar por debajo/))
    expect(saved).toHaveBeenCalledTimes(1)
    // Nothing was saved: there are still changes and no dialog.
    expect(screen.getByText(es.changesBar.pending)).toBeVisible()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    // And the preferences involved say so next to their value.
    const row = document.querySelector<HTMLElement>('[data-sensitivity="sip_threshold"]')!
    expect(within(row).getByText(es.sensitivity.block.cannotBeUsed)).toBeVisible()
    // The error does not go away by itself: it is closed with its button.
    await user.click(within(errors).getByRole('button', { name: es.notices.close }))
    expect(errors).toBeEmptyDOMElement()
  })

  it('says before anything else that it has NOT been saved, and after what the core says, what to do', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    demo.setPrefProblem('sip_threshold', CLASH)
    await user.click(save())
    const errors = document.querySelector<HTMLElement>('[data-region="errors"]')!
    await waitFor(() => expect(errors).toHaveTextContent(/^\s*No se ha guardado nada\. «Umbral suave del sorbo»/))
    expect(errors).toHaveTextContent(/Cambia alguno de los valores que chocan y vuelve a guardar\.\s*(Cerrar)?$/)
    // The core's text goes whole, with its capital and its full stop, with no other full stop after it.
    expect(errors).not.toHaveTextContent(/\.\./)
  })

  it('also with the thresholds of the advanced settings in the wrong order: the same refusal, with the same thing in front', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    vi.spyOn(api, 'save').mockRejectedValue({
      kind: 'profile',
      text: ' the soft threshold of the left tube (20) must stay below the hard one (10). ',
      cause: {
        kind: 'order',
        reason: { code: 'advanced_not_below', sensor: 1, direction: 'puff', lower: 'soft', lower_value: '20', upper: 'hard', upper_value: '10' },
      },
    })
    await user.click(save())
    const errors = document.querySelector<HTMLElement>('[data-region="errors"]')!
    await waitFor(() => expect(errors).toHaveTextContent(/^\s*No se ha guardado nada\. El umbral suave del soplo del tubo izquierdo/))
    // The sentence is the catalog's (phase 5 R6.9), with a single full stop after it.
    expect(errors).toHaveTextContent('del umbral fuerte (10 %). Cambia alguno de los valores')
    expect(errors).not.toHaveTextContent(/\.\./)
  })

  it('other failures on saving (a full disk, the controller busy) are shown as the core says them, without asserting anything else', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    // A disk failure comes with its cause, and the screen writes it (D-10); before, the core's raw text.
    vi.spyOn(api, 'save').mockRejectedValue({ kind: 'io', text: 'the disk is full', cause: { kind: 'io', reason: 'other', detail: 'the disk is full' } })
    await user.click(save())
    const errors = document.querySelector<HTMLElement>('[data-region="errors"]')!
    await waitFor(() => expect(errors).toHaveTextContent(es.errors.cause.ioOther(null)))
    expect(errors).not.toHaveTextContent(/No se ha guardado/)
  })
})

describe('the mock-up panel', () => {
  it('«Thresholds that don’t fit together» and «Other values on the controller» set each case, and are removed', async () => {
    const platform = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
    const user = userEvent.setup()
    render(<App platform={platform} demoPanel />)
    await screen.findAllByText(es.shortStatus.connected)
    await openTree(user)
    await makeAChange(user)
    // The controller does not store another profile: «Other values on the controller» is the only question.
    platform.demo.setSaved('none')
    await user.click(screen.getByRole('button', { name: es.demo.show }))
    const panel = await screen.findByRole('complementary', { name: es.demo.title })
    const clash = within(panel).getByRole('button', { name: es.demo.thresholdsDontFit })
    const conflict = within(panel).getByRole('button', { name: es.demo.otherControllerValues })
    // Impossible thresholds: the two preferences say so and saving is refused.
    await user.click(clash)
    const row = document.querySelector<HTMLElement>('[data-sensitivity="sip_threshold"]')!
    await within(row).findByText(es.sensitivity.block.cannotBeUsed)
    expect(clash).toHaveAttribute('aria-pressed', 'true')
    await user.click(save())
    await waitFor(() => expect(document.querySelector('[data-region="errors"]')).toHaveTextContent(/tiene que quedar por debajo/))
    await user.click(clash)
    await waitFor(() => expect(within(row).queryByText(es.sensitivity.block.cannotBeUsed)).toBeNull())
    // Other values on the controller: saving asks.
    await user.click(conflict)
    await user.click(save())
    await screen.findByRole('alertdialog', { name: d.title })
    await user.click(screen.getByRole('button', { name: d.goBack }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await user.click(conflict)
    expect(conflict).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('the controller has other default values than the ones changed here', () => {
  async function withConflict() {
    const m = await mountApp()
    await openTree(m.user)
    await makeAChange(m.user)
    // The controller does not store another profile: the only question is that of its default values (with another profile there are two, further down).
    m.demo.setSaved('none')
    m.demo.setPrefsConflict(CHANGES)
    return m
  }

  it('«Save» opens its own dialog: what changes, in neutral address, and not the «Replace the controller’s profile» one', async () => {
    const { user } = await withConflict()
    await user.click(save())
    const dialog = await screen.findByRole('alertdialog', { name: d.title })
    expect(within(dialog).getByText(d.text(CHANGES_TEXT))).toBeVisible()
    expect(within(dialog).getByText(d.note)).toBeVisible()
    // It says what each output does; keeping the controller's ones is no longer going back and typing them by hand: there is a button.
    expect(d.note).toContain('Al usar los de aquí')
    expect(d.note).toContain('Al mantener los del mando')
    expect(d.note).toContain('Si se vuelve')
    expect(screen.queryByText(es.dialogs.replace.title)).toBeNull()
    expect(dialog).not.toHaveTextContent(/prefs\.csv/)
    expect(within(dialog).getByRole('button', { name: d.useHere })).toBeVisible()
    expect(within(dialog).getByRole('button', { name: d.goBack })).toBeVisible()
    expect(within(dialog).getByRole('button', { name: d.keepController })).toBeVisible()
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual([d.goBack, d.keepController, d.useHere])
  })

  it('focus starts on «Go back», the way out that changes nothing, and the keyboard walks the three ways out', async () => {
    const { user } = await withConflict()
    await user.click(save())
    const dialog = await screen.findByRole('alertdialog', { name: d.title })
    const goBack = within(dialog).getByRole('button', { name: d.goBack })
    const keep = within(dialog).getByRole('button', { name: d.keepController })
    const use = within(dialog).getByRole('button', { name: d.useHere })
    await waitFor(() => expect(goBack).toHaveFocus())
    await user.tab()
    expect(keep).toHaveFocus()
    await user.tab()
    expect(use).toHaveFocus()
    // Focus does not escape the dialog and returns to the start.
    await user.tab()
    expect(goBack).toHaveFocus()
    await user.tab({ shift: true })
    expect(use).toHaveFocus()
  })

  it('«Keep the controller’s values» with the keyboard (Enter): it leaves the controller’s ones, saves the rest without confirming anything else and does not ask again', async () => {
    const { user, api, demo } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    demo.setSaved('none')
    // The controller's hard threshold was changed here (45) and the controller stores 40: the core reports the conflict, the demo stores it per preference.
    await api.setPref('sip_puff_threshold', 45, 'controller')
    demo.setPrefsConflict(CHANGES, ['sip_puff_threshold'])
    const saved = vi.spyOn(api, 'save')
    const command = vi.spyOn(api, 'keepControllerValues')
    await user.click(save())
    const dialog = await screen.findByRole('alertdialog', { name: d.title })
    within(dialog).getByRole('button', { name: d.keepController }).focus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByText(es.changesBar.saved)).toBeVisible())
    expect(command).toHaveBeenCalledTimes(1)
    // Without confirming the profile replacement, which had not been asked: they are two saves without confirmation.
    expect(saved.mock.calls.map((c) => c[0])).toEqual([false, false])
    expect(screen.queryByRole('alertdialog')).toBeNull()
    const view = (await api.view())!
    expect(view.prefs.find((p) => p.name === 'sip_puff_threshold')!.controller_value).toBe(40)
    expect(view.controller_dirty).toBe(false)
  })

  it('if the core cannot keep them, it says so, saves nothing and focus returns to «Save»', async () => {
    const { user, api } = await withConflict()
    const saved = vi.spyOn(api, 'save')
    vi.spyOn(api, 'keepControllerValues').mockRejectedValue({
      kind: 'profile',
      text: 'could not keep the controller values',
      cause: { kind: 'unknown_setting', name: 'sip_puff_threshold' },
    })
    await user.click(save())
    const dialog = await screen.findByRole('alertdialog', { name: d.title })
    await user.click(within(dialog).getByRole('button', { name: d.keepController }))
    await waitFor(() => expect(document.querySelector('[data-region="errors"]')).toHaveTextContent(es.errors.cause.unknownSetting('sip_puff_threshold')))
    expect(saved).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByText(es.changesBar.pending)).toBeVisible()
    await waitFor(() => expect(save()).toHaveFocus())
  })

  it('«Use the values from here» saves what is here (confirmed save) and next time it does not ask', async () => {
    const { user, api } = await withConflict()
    const saved = vi.spyOn(api, 'save')
    await user.click(save())
    const dialog = await screen.findByRole('alertdialog', { name: d.title })
    await user.click(within(dialog).getByRole('button', { name: d.useHere }))
    await waitFor(() => expect(screen.getByText(es.changesBar.saved)).toBeVisible())
    expect(saved.mock.calls.map((c) => c[0])).toEqual([false, true])
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('«Go back» does not call «Keep the controller’s values»', async () => {
    const { user, api } = await withConflict()
    const command = vi.spyOn(api, 'keepControllerValues')
    await user.click(save())
    const dialog = await screen.findByRole('alertdialog', { name: d.title })
    await user.click(within(dialog).getByRole('button', { name: d.goBack }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(command).not.toHaveBeenCalled()
  })

  it('«Go back» saves nothing: the changes are still unsaved and focus returns to «Save»', async () => {
    const { user, api } = await withConflict()
    const saved = vi.spyOn(api, 'save')
    await user.click(save())
    const dialog = await screen.findByRole('alertdialog', { name: d.title })
    await user.click(within(dialog).getByRole('button', { name: d.goBack }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(saved).toHaveBeenCalledTimes(1)
    expect(screen.getByText(es.changesBar.pending)).toBeVisible()
    expect(save()).toHaveFocus()
  })

  it('Escape also goes back without saving', async () => {
    const { user, api } = await withConflict()
    const saved = vi.spyOn(api, 'save')
    await user.click(save())
    await screen.findByRole('alertdialog', { name: d.title })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(saved).toHaveBeenCalledTimes(1)
  })

  it('the dialog for replacing the controller’s profile is still the usual one when `replaces` is a profile', async () => {
    // (With both things at once both come out, one after the other: see «two dialogs in a row».)
    const { user, demo } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    demo.setSaved('other')
    await user.click(save())
    await screen.findByRole('alertdialog', { name: es.dialogs.replace.title })
    expect(screen.queryByText(d.title)).toBeNull()
  })

  it('axe finds nothing in the dialog', async () => {
    const { user } = await withConflict()
    await user.click(save())
    const dialog = await screen.findByRole('alertdialog', { name: d.title })
    const r = await axe.run(dialog, { rules: { 'color-contrast': { enabled: false } } })
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(' | ')}`)).toEqual([])
  })
})

// The default values the controller stores (`prefs.csv`) cannot be used as they are (the controller does not read them,
// or not as the app does). The core starts from the factory ones and, when saving, asks before replacing that foreign file: `needs_confirmation`
// with `replaces` = `prefs.csv` and no changes to name. There are no controller values to keep.
describe('the default values of the controller cannot be used as they are', () => {
  const pi = es.dialogs.unreadablePrefs

  async function withUnreadable() {
    const m = await mountApp()
    await openTree(m.user)
    await makeAChange(m.user)
    const g = vi.spyOn(m.api, 'save').mockResolvedValueOnce({ kind: 'needs_confirmation', replaces: 'prefs.csv', reason: { code: 'unusable_controller_prefs' } })
    return { ...m, g }
  }

  it('«Save» asks whether they are replaced, without «Keep the controller’s values» and without an empty list of changes', async () => {
    const { user } = await withUnreadable()
    await user.click(save())
    const dialog = await screen.findByRole('alertdialog', { name: pi.title })
    expect(within(dialog).getByText(pi.text)).toBeVisible()
    expect(within(dialog).getByText(pi.note)).toBeVisible()
    expect(dialog).not.toHaveTextContent(/prefs\.csv/)
    expect(screen.queryByText(d.title)).toBeNull()
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual([pi.goBack, pi.replace])
    const r = await axe.run(dialog, { rules: { 'color-contrast': { enabled: false } } })
    expect(r.violations.map((v) => v.id)).toEqual([])
  })

  it('«Replace them» saves with the confirmation set; «Go back» saves nothing', async () => {
    const { user, g } = await withUnreadable()
    await user.click(save())
    let dialog = await screen.findByRole('alertdialog', { name: pi.title })
    await user.click(within(dialog).getByRole('button', { name: pi.goBack }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(g.mock.calls.map((c) => c[0])).toEqual([false])
    expect(screen.getByText(es.changesBar.pending)).toBeVisible()

    g.mockResolvedValueOnce({ kind: 'needs_confirmation', replaces: 'prefs.csv', reason: { code: 'unusable_controller_prefs' } })
    await user.click(save())
    dialog = await screen.findByRole('alertdialog', { name: pi.title })
    await user.click(within(dialog).getByRole('button', { name: pi.replace }))
    await waitFor(() => expect(g.mock.calls.map((c) => c[0])).toEqual([false, false, true]))
  })
})

describe('replacing the controller’s profile and overwriting its default values are two dialogs in a row', () => {
  const replace = es.dialogs.replace
  async function withBoth() {
    const m = await mountApp()
    await openTree(m.user)
    await makeAChange(m.user)
    // The controller stores another game's profile AND has other default values than the ones changed here.
    m.demo.setSaved('other')
    m.demo.setPrefsConflict(CHANGES)
    return m
  }

  it('first the replace one; once confirmed, the one for the controller’s values opens; only by confirming this one is it saved', async () => {
    const { user, api } = await withBoth()
    const saved = vi.spyOn(api, 'save')
    await user.click(save())
    const first = await screen.findByRole('alertdialog', { name: replace.title })
    expect(screen.queryByRole('alertdialog', { name: d.title })).toBeNull()
    await user.click(within(first).getByRole('button', { name: replace.replace }))
    // It has not been saved yet: the second dialog appears, with what gets overwritten.
    const second = await screen.findByRole('alertdialog', { name: d.title })
    expect(within(second).getByText(d.text(CHANGES_TEXT))).toBeVisible()
    expect(screen.queryByRole('alertdialog', { name: replace.title })).toBeNull()
    expect(screen.getByText(es.changesBar.pending)).toBeVisible()
    await user.click(within(second).getByRole('button', { name: d.useHere }))
    await waitFor(() => expect(screen.getByText(es.changesBar.saved)).toBeVisible())
    expect(saved.mock.calls.map((c) => c[0])).toEqual([false, true, true])
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('choosing «Keep the controller’s values» in the second saves with the profile replacement already confirmed and no more questions', async () => {
    const { user, api } = await withBoth()
    const saved = vi.spyOn(api, 'save')
    await user.click(save())
    await user.click(within(await screen.findByRole('alertdialog', { name: replace.title })).getByRole('button', { name: replace.replace }))
    const second = await screen.findByRole('alertdialog', { name: d.title })
    await user.click(within(second).getByRole('button', { name: d.keepController }))
    await waitFor(() => expect(screen.getByText(es.changesBar.saved)).toBeVisible())
    expect(saved.mock.calls.map((c) => c[0])).toEqual([false, true, true])
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('«Go back» in the second saves nothing, and the next «Save» starts again with the first', async () => {
    const { user, api } = await withBoth()
    const saved = vi.spyOn(api, 'save')
    await user.click(save())
    await user.click(within(await screen.findByRole('alertdialog', { name: replace.title })).getByRole('button', { name: replace.replace }))
    const second = await screen.findByRole('alertdialog', { name: d.title })
    await user.click(within(second).getByRole('button', { name: d.goBack }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    // Nothing was saved: the changes are still there, focus returns to «Save» and the calls were the two questions.
    expect(screen.getByText(es.changesBar.pending)).toBeVisible()
    expect(saved.mock.calls.map((c) => c[0])).toEqual([false, true])
    await waitFor(() => expect(save()).toHaveFocus())
    // «Save» again: it starts over with the replace one (not with the controller-values one).
    await user.click(save())
    await screen.findByRole('alertdialog', { name: replace.title })
    expect(screen.queryByRole('alertdialog', { name: d.title })).toBeNull()
    expect(saved.mock.calls.map((c) => c[0])).toEqual([false, true, false])
  })

  it('«Cancel» in the first does not ask the second question and saves nothing', async () => {
    const { user, api } = await withBoth()
    const saved = vi.spyOn(api, 'save')
    await user.click(save())
    const first = await screen.findByRole('alertdialog', { name: replace.title })
    await user.click(within(first).getByRole('button', { name: replace.cancel }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(saved).toHaveBeenCalledTimes(1)
    expect(screen.getByText(es.changesBar.pending)).toBeVisible()
  })

  it('Escape in the second also goes back without saving', async () => {
    const { user, api } = await withBoth()
    const saved = vi.spyOn(api, 'save')
    await user.click(save())
    await user.click(within(await screen.findByRole('alertdialog', { name: replace.title })).getByRole('button', { name: replace.replace }))
    await screen.findByRole('alertdialog', { name: d.title })
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(saved.mock.calls.map((c) => c[0])).toEqual([false, true])
    expect(screen.getByText(es.changesBar.pending)).toBeVisible()
  })
})
