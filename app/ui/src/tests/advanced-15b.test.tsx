// The «Avanzado» screen with the new model: the settings belong to the open profile. Empty state, header with the
// profile, «Restablecer» only where there is something to remove, keyboard focus, the profile rows that are not valid, the load
// error with «Reintentar», «Guardar» with a typed number that has not been applied, and the report of importing the profile.
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { openTree, openAdvanced, openAdvancedGroup, confirmDiscard, makeAChange, goTo, mountApp, clickImport } from './helpers'

afterEach(() => cleanup())

type User = ReturnType<typeof userEvent.setup>

const field = (name: string) => screen.getByRole('textbox', { name: `${name}: valor` })

/** Saves with the demo controller (which saves another game's profile: replacing it is confirmed). */
async function save(user: User) {
  await user.click(screen.getByRole('button', { name: es.changesBar.save }))
  const dialog = await screen.findByRole('alertdialog')
  await user.click(within(dialog).getByRole('button', { name: es.dialogs.replace.replace }))
  await screen.findByText(es.changesBar.saved)
}

/** Types a value into a field and applies it with Enter. */
async function write(user: User, name: string, value: string) {
  await user.clear(field(name))
  await user.type(field(name), `${value}{Enter}`)
}

describe('with no open profile', () => {
  it('is a clear empty state, not an error: it says what to do and leads to «Games»', async () => {
    const { user } = await mountApp()
    await goTo(user, es.nav.advanced)
    expect(await screen.findByRole('heading', { level: 2, name: es.advanced.noProfileTitle })).toBeVisible()
    // The advice is the same one the header gives, so it shows up in both.
    for (const tip of screen.getAllByText(es.advanced.noProfile)) expect(tip).toBeVisible()
    expect(screen.getByText(es.advanced.noProfileNote)).toBeVisible()
    // It is not an alert: there is no error notice, and the groups do not exist.
    expect(screen.queryByRole('alert', { name: /./ })).toBeNull()
    expect(screen.queryByRole('heading', { level: 2, name: 'Tubo izquierdo' })).toBeNull()
    await user.click(screen.getByRole('button', { name: es.advanced.goToGames }))
    expect(await screen.findByRole('heading', { level: 1, name: es.games.title })).toBeVisible()
  })
})

describe('with an open profile', () => {
  it('the header says which profile they belong to and that each game has its own', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await goTo(user, es.nav.advanced)
    expect(await screen.findByRole('heading', { level: 1, name: 'Ajustes avanzados de «Árbol de Cristal»' })).toBeVisible()
  })

  it('switching profile changes what is seen: each game has its own', async () => {
    const { user } = await mountApp()
    await openAdvanced(user)
    await openAdvancedGroup(user, 'Joystick')
    await write(user, 'Zona muerta', '0,4')
    await waitFor(() => expect(field('Zona muerta')).toHaveValue('0,4'))
    await save(user)
    // Another game: its settings are different.
    await goTo(user, es.nav.games)
    await user.click(await screen.findByRole('button', { name: /^Ōkami no Mori/ }))
    await screen.findByRole('heading', { level: 1, name: 'Ōkami no Mori' })
    await goTo(user, es.nav.advanced)
    expect(await screen.findByRole('heading', { level: 1, name: 'Ajustes avanzados de «Ōkami no Mori»' })).toBeVisible()
    await openAdvancedGroup(user, 'Joystick')
    expect(field('Zona muerta')).toHaveValue('0,32')
    // And the first keeps its own.
    await goTo(user, es.nav.games)
    await user.click(await screen.findByRole('button', { name: /^Árbol de Cristal/ }))
    await screen.findByRole('heading', { level: 1, name: 'Árbol de Cristal' })
    await goTo(user, es.nav.advanced)
    await openAdvancedGroup(user, 'Joystick')
    await waitFor(() => expect(field('Zona muerta')).toHaveValue('0,4'))
  })

  it('the pressure groups are titled with the tube and name their board sensor after it; the joystick has none', async () => {
    await openAdvancedSimple()
    const summary = screen.getByRole('heading', { level: 2, name: es.editor.groups.left }).closest('summary')!
    expect(within(summary).getByText(es.advanced.group.tube(1))).toBeVisible()
    const lateral = screen.getByRole('heading', { level: 2, name: es.editor.groups.side }).closest('summary')!
    expect(within(lateral).getByText(es.advanced.group.tube(4))).toBeVisible()
    expect(within(screen.getByRole('heading', { level: 2, name: 'Joystick' }).closest('summary')!).queryByText(/PS\d/)).toBeNull()
  })

  it('the texts speak of «el mando» and «tubo izquierdo», not of firmware or PS1', () => {
    for (const t of [es.advanced.noController, es.advanced.preset.text, es.factory.text]) {
      expect(t).not.toMatch(/firmware/i)
      expect(t).not.toMatch(/\bPS[1-4]\b/)
    }
    expect(es.advanced.preset.button).toBe('Tubo izquierdo como gatillo proporcional')
  })
})

async function openAdvancedSimple() {
  const m = await mountApp()
  await openAdvanced(m.user)
  return m
}

describe('«Reset» only where there is something to remove', () => {
  const valueButtons = () => screen.queryAllByRole('button', { name: /^Restablecer (?!este grupo|todo)/ })

  it('at first no setting shows it; a value from this game does, and on resetting it the button goes away and focus moves to its field', async () => {
    const { user } = await openAdvancedSimple()
    await openAdvancedGroup(user, 'Joystick')
    expect(valueButtons()).toHaveLength(0)
    await write(user, 'Curva', '1,5')
    const button = await screen.findByRole('button', { name: es.advanced.resetAria('Curva') })
    expect(valueButtons()).toHaveLength(1)
    // With the keyboard: the button disappears when pressed and focus stays on the field of its row.
    button.focus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(field('Curva')).toHaveValue('1'))
    expect(valueButtons()).toHaveLength(0)
    expect(field('Curva')).toHaveFocus()
  })

  it('a reset value that was saved still says «Not saved», and «Factory» or «From the sensitivity»', async () => {
    const { user } = await openAdvancedSimple()
    await openAdvancedGroup(user, 'Joystick')
    await write(user, 'Curva', '1,5')
    await waitFor(() => expect(field('Curva')).toHaveValue('1,5'))
    await save(user)
    const row = () => field('Curva').closest('li')!
    expect(within(row()).queryByText(es.advanced.unsavedField)).toBeNull()
    await user.click(screen.getByRole('button', { name: es.advanced.resetAria('Curva') }))
    await waitFor(() => expect(field('Curva')).toHaveValue('1'))
    // It is no longer its own, but what was saved was: it is pending to be saved.
    expect(within(row()).getByText(es.advanced.unsavedField)).toBeVisible()
    expect(within(row()).getByText(es.advanced.origin.factory)).toBeVisible()
    const summary = screen.getByRole('heading', { level: 2, name: 'Joystick' }).closest('summary')!
    expect(within(summary).getByText(es.advanced.group.unsaved)).toBeVisible()
  })

  it('«Reset this group» takes focus to the group summary and «Reset all» to the title', async () => {
    const { user } = await openAdvancedSimple()
    const details = await openAdvancedGroup(user, 'Joystick')
    await write(user, 'Zona muerta', '0,4')
    const group = await screen.findByRole('button', { name: es.advanced.group.resetAria('Joystick') })
    await waitFor(() => expect(group).toBeEnabled())
    group.focus()
    await user.keyboard('{Enter}')
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: es.dialogs.reset.reset }))
    await waitFor(() => expect(field('Zona muerta')).toHaveValue('0,32'))
    await waitFor(() => expect(details.querySelector('summary')).toHaveFocus())

    await write(user, 'Zona muerta', '0,45')
    const all = screen.getByRole('button', { name: es.advanced.resetAll })
    await waitFor(() => expect(all).toBeEnabled())
    all.focus()
    await user.keyboard('{Enter}')
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: es.dialogs.reset.reset }))
    await waitFor(() => expect(field('Zona muerta')).toHaveValue('0,32'))
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
  })

  it('on cancelling the dialog focus returns to the button that opened it', async () => {
    const { user } = await openAdvancedSimple()
    await openAdvancedGroup(user, 'Joystick')
    await write(user, 'Zona muerta', '0,4')
    const group = await screen.findByRole('button', { name: es.advanced.group.resetAria('Joystick') })
    await waitFor(() => expect(group).toBeEnabled())
    group.focus()
    await user.keyboard('{Enter}')
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: es.dialogs.reset.cancel }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(group).toHaveFocus())
  })
})

describe('if the first request for the settings fails', () => {
  it('says they could not be loaded, with «Retry», instead of staying on «Loading…»', async () => {
    const { user, api } = await mountApp({}, (p) => {
      vi.spyOn(p.api, 'advanced').mockRejectedValue({ kind: 'link', text: 'the controller does not reply', cause: { kind: 'link', reason: { code: 'no_reply_in_time' } } })
    })
    await openTree(user)
    await goTo(user, es.nav.advanced)
    expect(await screen.findByText(es.advanced.loadError)).toBeVisible()
    expect(screen.getByText('El mando no ha contestado a tiempo')).toBeVisible()
    expect(screen.queryByText(es.advanced.loading)).toBeNull()
    expect(screen.queryByRole('heading', { level: 2, name: 'Tubo izquierdo' })).toBeNull()
    // With the failure fixed, «Reintentar» brings the settings and the error goes away.
    vi.mocked(api.advanced).mockRestore()
    await user.click(screen.getByRole('button', { name: es.advanced.retry }))
    expect(await screen.findByRole('heading', { level: 2, name: 'Tubo izquierdo' })).toBeVisible()
    expect(screen.queryByText(es.advanced.loadError)).toBeNull()
  })

  it('a background failure with the settings already loaded does not cover the screen', async () => {
    const { user, api } = await mountApp()
    await openAdvanced(user)
    vi.spyOn(api, 'advanced').mockRejectedValue({ kind: 'link', text: 'the controller does not reply', cause: { kind: 'link', reason: { code: 'no_reply_in_time' } } })
    await goTo(user, es.nav.controller)
    await goTo(user, es.nav.advanced)
    await screen.findByRole('heading', { level: 2, name: 'Tubo izquierdo' })
    expect(screen.queryByText(es.advanced.loadError)).toBeNull()
  })
})

describe('«Save» with a number typed and not applied', () => {
  it('is not disabled: the click applies what was typed (the field loses focus) and then saves', async () => {
    const { user, api } = await openAdvancedSimple()
    await openAdvancedGroup(user, 'Joystick')
    const order: string[] = []
    const set = vi.spyOn(api, 'setAdvanced')
    // The command takes a while (as with the real controller): saving has to wait for it.
    set.mockImplementation(async (...args) => {
      order.push(`set ${String(args[0])}`)
      await new Promise((r) => setTimeout(r, 80))
      const view = await Object.getPrototypeOf(api).setAdvanced.apply(api, args)
      order.push(`set ${String(args[0])} done`)
      return view
    })
    const saveApi = vi.spyOn(api, 'save')
    saveApi.mockImplementation(async (...args) => {
      order.push('save')
      return Object.getPrototypeOf(api).save.apply(api, args)
    })
    await user.clear(field('Zona muerta'))
    await user.type(field('Zona muerta'), '0,4')
    // Nothing applied yet, and even so «Guardar» works.
    expect(set).not.toHaveBeenCalled()
    const saveButton = screen.getByRole('button', { name: es.changesBar.save })
    await waitFor(() => expect(saveButton).toBeEnabled())
    await user.click(saveButton)
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: es.dialogs.replace.replace }))
    await screen.findByText(es.changesBar.saved)
    expect(order).toEqual(['set joy.dz', 'set joy.dz done', 'save', 'save'])
    // It was saved with the typed value.
    expect(field('Zona muerta')).toHaveValue('0,4')
    const row = field('Zona muerta').closest('li')!
    expect(within(row).queryByText(es.advanced.unsavedField)).toBeNull()
    expect(within(row).getByText(es.advanced.origin.own)).toBeVisible()
  })

  it('if closing the app is requested with a number typed and not applied, it is applied and the app asks before closing', async () => {
    const onExit = vi.fn()
    const { user, demo } = await mountApp({ onExit })
    await openAdvanced(user)
    await openAdvancedGroup(user, 'Joystick')
    await user.clear(field('Zona muerta'))
    await user.type(field('Zona muerta'), '0,4')
    // Without Enter and without leaving the field: the value has not been applied, but closing without saving would lose it.
    await act(async () => demo.simulateClose())
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(es.dialogs.close.title)).toBeVisible()
    expect(onExit).not.toHaveBeenCalled()
  })

  it('«Discard» also works with something typed, and does not leave the value applied afterwards', async () => {
    const { user, api } = await openAdvancedSimple()
    await openAdvancedGroup(user, 'Joystick')
    // The command takes a while: if discarding did not wait for it, the value would arrive later and stay.
    const set = vi.spyOn(api, 'setAdvanced')
    set.mockImplementation(async (...args) => {
      await new Promise((r) => setTimeout(r, 80))
      return Object.getPrototypeOf(api).setAdvanced.apply(api, args)
    })
    await user.clear(field('Zona muerta'))
    await user.type(field('Zona muerta'), '0,4')
    const discard = screen.getByRole('button', { name: es.changesBar.discard })
    await waitFor(() => expect(discard).toBeEnabled())
    await user.click(discard)
    await confirmDiscard(user)
    await waitFor(() => expect(field('Zona muerta')).toHaveValue('0,32'))
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).toBeDisabled())
    // And it stays that way as time passes: the command did not arrive after discarding.
    await new Promise((r) => setTimeout(r, 200))
    expect(field('Zona muerta')).toHaveValue('0,32')
    expect(screen.getByRole('button', { name: es.changesBar.save })).toBeDisabled()
  })
})

describe('the «unsaved changes» dot of the sidebar', () => {
  const point = (name: string) =>
    within(screen.getByRole('navigation', { name: es.nav.title }))
      .getByRole('button', { name })
      .querySelector('.pending-stripe')

  it('with no changes it does not show; with a change of advanced settings only it shows on «Editor» (it belongs to the profile) and on «Advanced»', async () => {
    const { user } = await openAdvancedSimple()
    expect(point(es.nav.editor)).toBeNull()
    expect(point(es.nav.advanced)).toBeNull()
    await openAdvancedGroup(user, 'Joystick')
    await write(user, 'Zona muerta', '0,4')
    await waitFor(() => expect(point(es.nav.advanced)).not.toBeNull())
    expect(point(es.nav.editor)).not.toBeNull()
    expect(point(es.nav.controller)).toBeNull()
    expect(point(es.nav.games)).toBeNull()
  })

  it('an editor change shows on «Editor» and not on «Advanced»', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).toBeEnabled())
    expect(point(es.nav.editor)).not.toBeNull()
    expect(point(es.nav.advanced)).toBeNull()
  })
})

describe('the «Can’t save without the controller» dialog', () => {
  it('«Export CSV» exports the open profile, with its advanced settings, even if only they have changed', async () => {
    const { user, demo, api, dialogs } = await openAdvancedSimple()
    await openAdvancedGroup(user, 'Joystick')
    await act(async () => demo.setState('searching'))
    await write(user, 'Zona muerta', '0,4')
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).toBeEnabled())
    const target = vi.spyOn(dialogs, 'chooseTarget')
    const runExport = vi.spyOn(api, 'exportProfile')
    await user.click(screen.getByRole('button', { name: es.changesBar.save }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(es.dialogs.noController.title)).toBeVisible()
    expect(within(dialog).getByText(es.dialogs.noController.text)).toBeVisible()
    await user.click(within(dialog).getByRole('button', { name: es.dialogs.noController.export }))
    await waitFor(() => expect(runExport).toHaveBeenCalledTimes(1))
    expect(target).toHaveBeenCalledWith('csv', 'Arbol_de_Cristal')
    expect(runExport).toHaveBeenCalledWith('C:\\Users\\demo\\Documents\\Configurator\\Arbol_de_Cristal.csv', 'csv')
    expect(await screen.findByText(/^Perfil exportado en/)).toBeVisible()
  })

  it('if the export fails, it says so instead of staying silent', async () => {
    const { user, demo, api } = await openAdvancedSimple()
    await openAdvancedGroup(user, 'Joystick')
    await act(async () => demo.setState('searching'))
    await write(user, 'Zona muerta', '0,4')
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).toBeEnabled())
    // An `io` error without a cause (the core always sends one) is explained by its kind (D-10); before, its raw text.
    vi.spyOn(api, 'exportProfile').mockRejectedValue({ kind: 'io', text: 'could not write the file' })
    await user.click(screen.getByRole('button', { name: es.changesBar.save }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: es.dialogs.noController.export }))
    expect(await screen.findByText(es.errors.kind.io)).toBeVisible()
  })
})

describe('«Import and export» no longer has anything separate for advanced settings', () => {
  it('only imports and exports profiles (the advanced settings go inside), with no cards or buttons of their own', async () => {
    const { user } = await mountApp()
    await goTo(user, es.nav.games)
    await screen.findByRole('heading', { level: 2, name: es.importExport.title })
    const mainArea = within(screen.getByRole('main'))
    expect(mainArea.queryByRole('button', { name: /avanzad/i })).toBeNull()
    expect(mainArea.queryByRole('heading', { name: /avanzad/i })).toBeNull()
    expect(mainArea.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      es.slots.controller.title,
      es.importExport.title,
      es.importExport.importTitle,
      es.importExport.exportTitle,
      es.profilesFolder.title,
    ])
  })
})

describe('importing a profile with advanced settings', () => {
  async function runImport(app: Parameters<typeof clickImport>[0]) {
    await goTo(app.user, es.nav.games)
    await clickImport(app)
    await screen.findByRole('heading', { level: 2, name: es.importExport.reportTitle })
  }

  it('the report says how many it read, which are not valid, what is saved in another form and that the profile brings its own sensitivity', async () => {
    const { user, store } = await mountApp()
    await runImport({ user, store })
    const report = screen.getByRole('region', { name: es.importExport.reportTitle })
    const advanced = within(report).getByRole('region', { name: es.importExport.advancedTitle })
    expect(within(advanced).getByText(es.importExport.advancedRead(3))).toBeVisible()
    expect(within(advanced).getByText(es.importExport.advancedDiscarded(2))).toBeVisible()
    expect(within(advanced).getByText(/^ps2\.puff\.hard: /)).toBeVisible()
    expect(within(advanced).getByText(/^ps2\.puff\.delay: /)).toBeVisible()
    // The file's notices: what was put into its canonical form...
    const notices = within(report).getByRole('region', { name: es.importExport.problemsTitle })
    expect(within(notices).getByText(/joy\.dz: .*«0,35» se guarda como 0\.35/i)).toBeVisible()
    // ...and, in an informative line, that the profile brings its own sensitivity and it is used for this game.
    const own = within(notices).getByText(/Este perfil trae su propia sensibilidad \(1 preferencia\): se usa para este juego/)
    expect(own).toBeVisible()
    expect(own.closest('li')).toHaveTextContent(es.importExport.warning)
    expect(own.closest('li')).not.toHaveTextContent(es.importExport.error)
  })

  it('the imported settings show as «From this game» and unsaved in «Advanced», and those that are not valid, marked', async () => {
    const { user, store } = await mountApp()
    await runImport({ user, store })
    await goTo(user, es.nav.advanced)
    await screen.findByRole('heading', { level: 2, name: 'Tubo izquierdo' })
    // The clear notice at the top: how many, which ones, and what happens to them.
    const notice = screen.getByRole('region', { name: es.advanced.problemsTitle(2) })
    expect(within(notice).getByText(es.advanced.problemsText)).toBeVisible()
    expect(within(notice).getAllByRole('listitem')).toHaveLength(2)
    expect(within(notice).getByText(/^Umbral fuerte del soplo del tubo central \(ps2\.puff\.hard\): 120 % no vale/).textContent).not.toMatch(/undefined/)
    expect(within(notice).getByText(/^Retardo del suave del soplo del tubo central \(ps2\.puff\.delay\): «1,000» es ambiguo/)).toBeVisible()
    await openAdvancedGroup(user, 'Tubo izquierdo')
    const soft = field('Umbral suave del soplo del tubo izquierdo')
    expect(soft).toHaveValue('12')
    const row = soft.closest('li')!
    expect(within(row).getByText(es.advanced.origin.own)).toBeVisible()
    expect(within(row).getByText(es.advanced.unsavedField)).toBeVisible()
    // A row that is not valid: marked, with «Restablecer» even if it is not an own value, and removing it lowers the notice.
    await openAdvancedGroup(user, 'Tubo central')
    const bad = field('Umbral fuerte del soplo del tubo central').closest('li')!
    expect(within(bad).getByText(es.advanced.notValid)).toBeVisible()
    await user.click(within(bad).getByRole('button', { name: es.advanced.resetAria('Umbral fuerte del soplo del tubo central') }))
    await waitFor(() => expect(screen.getByRole('region', { name: es.advanced.problemsTitle(1) })).toBeVisible())
    expect(within(field('Umbral fuerte del soplo del tubo central').closest('li')!).queryByText(es.advanced.notValid)).toBeNull()
    // «Restablecer todo» removes what is left, with its confirmation.
    await user.click(screen.getByRole('button', { name: es.advanced.resetAll }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: es.dialogs.reset.reset }))
    await waitFor(() => expect(screen.queryByRole('region', { name: /no valen?$/ })).toBeNull())
    expect(screen.queryByText(es.advanced.notValid)).toBeNull()
  })

  it('«Reset this group» removes the rows that were not valid, without asking, when the group has no values from this game', async () => {
    const { user, api, store } = await mountApp()
    await runImport({ user, store })
    await goTo(user, es.nav.advanced)
    await screen.findByRole('heading', { level: 2, name: 'Tubo central' })
    const details = await openAdvancedGroup(user, 'Tubo central')
    // The only own value of the centre tube is the fraction one (ps2.puff.release): it is removed, and only the two bad rows remain.
    await user.click(within(details).getByRole('button', { name: es.advanced.resetAria('Umbral de suelta del soplo del tubo central') }))
    await waitFor(() => expect(within(details).getByText(es.advanced.group.fromThisGame(0))).toBeVisible())
    expect(screen.getByRole('region', { name: es.advanced.problemsTitle(2) })).toBeVisible()
    const reset = vi.spyOn(api, 'resetAdvanced')
    const group = within(details).getByRole('button', { name: es.advanced.group.resetAria('Tubo central') })
    expect(group).toBeEnabled()
    await user.click(group)
    // With no own values to lose there is no dialog: the rows that were not valid are removed and that is it.
    await waitFor(() => expect(reset).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await waitFor(() => expect(screen.queryByRole('region', { name: /no valen?$/ })).toBeNull())
    expect(within(details).getByRole('button', { name: es.advanced.group.resetAria('Tubo central') })).toBeDisabled()
  })
})

describe('«Reset this group» with a freshly typed value', () => {
  it('a value typed with no Enter in a group that only had bad rows: the click on «Reset» asks instead of removing it without warning', async () => {
    const { user, api, store } = await mountApp()
    await goTo(user, es.nav.games)
    await clickImport({ user, store })
    await screen.findByRole('heading', { level: 2, name: es.importExport.reportTitle })
    await goTo(user, es.nav.advanced)
    await screen.findByRole('heading', { level: 2, name: 'Tubo central' })
    const details = await openAdvancedGroup(user, 'Tubo central')
    // The only own value of the centre tube (the fraction) is removed: only the two bad rows remain.
    await user.click(within(details).getByRole('button', { name: es.advanced.resetAria('Umbral de suelta del soplo del tubo central') }))
    await waitFor(() => expect(within(details).getByText(es.advanced.group.fromThisGame(0))).toBeVisible())
    // The field's command takes one turn, like the core's: the click arrives with it still in flight.
    const original = api.setAdvanced.bind(api)
    vi.spyOn(api, 'setAdvanced').mockImplementation(async (...a: Parameters<typeof original>) => {
      await new Promise((r) => setTimeout(r, 0))
      return original(...a)
    })
    const reset = vi.spyOn(api, 'resetAdvanced')
    await user.clear(field('Umbral suave del soplo del tubo central'))
    await user.type(field('Umbral suave del soplo del tubo central'), '20')
    await user.click(within(details).getByRole('button', { name: es.advanced.group.resetAria('Tubo central') }))
    const dialog = await screen.findByRole('alertdialog', { name: es.dialogs.reset.groupTitle('Tubo central') })
    expect(reset).not.toHaveBeenCalled()
    // Cancel leaves the typed value.
    await user.click(within(dialog).getByRole('button', { name: es.dialogs.reset.cancel }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(reset).not.toHaveBeenCalled()
    await waitFor(() => expect(field('Umbral suave del soplo del tubo central')).toHaveValue('20'))
  })
})

describe('focus with «Save» and «Discard»', () => {
  // Before, it went to the screen title, which with the page scrolled down is outside the window (the keyboard
  // user did not see where focus was). Now it goes to the bar's status text («Todo guardado»), next to the buttons and
  // always in view: the bar is in the header, outside the scrolling area.
  const state = () => within(screen.getByRole('region', { name: es.changesBar.region })).getByRole('status')
  // `text`: after saving, «Todo guardado»; after discarding with the controller saving another profile, «Guardado en el PC».
  const focusedInBar = (text: string = es.changesBar.saved) => {
    expect(state()).toHaveFocus()
    expect(state()).toHaveTextContent(text)
    expect(state().closest('main')).toBeNull()
    expect(screen.getByRole('heading', { level: 1 })).not.toHaveFocus()
  }

  it('with the keyboard, when saving finishes the button is disabled and focus moves to the bar status, it is not lost', async () => {
    const { user } = await openAdvancedSimple()
    await openAdvancedGroup(user, 'Joystick')
    await write(user, 'Zona muerta', '0,4')
    const saveButton = screen.getByRole('button', { name: es.changesBar.save })
    await waitFor(() => expect(saveButton).toBeEnabled())
    saveButton.focus()
    await user.keyboard('{Enter}')
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: es.dialogs.replace.replace }))
    await screen.findByText(es.changesBar.saved)
    expect(screen.getByRole('button', { name: es.changesBar.save })).toBeDisabled()
    await waitFor(() => expect(state()).toHaveFocus())
    focusedInBar()
  })

  it('the same with «Discard»', async () => {
    const { user } = await openAdvancedSimple()
    await openAdvancedGroup(user, 'Joystick')
    await write(user, 'Zona muerta', '0,4')
    const discard = screen.getByRole('button', { name: es.changesBar.discard })
    await waitFor(() => expect(discard).toBeEnabled())
    discard.focus()
    await user.keyboard('{Enter}')
    // «Descartar» asks; the dialog's focus is on «Volver», so «Descartar los cambios» is reached with Tab.
    await screen.findByRole('alertdialog', { name: es.dialogs.discard.title })
    await user.tab()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(field('Zona muerta')).toHaveValue('0,32'))
    await waitFor(() => expect(state()).toHaveFocus())
    focusedInBar(es.changesBar.savedOnPc)
  })

  it('in the editor, «Save» with Enter and «Replace» leave focus on the bar status', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    const saveButton = screen.getByRole('button', { name: es.changesBar.save })
    saveButton.focus()
    await user.keyboard('{Enter}')
    const question = await screen.findByRole('alertdialog')
    await user.click(within(question).getByRole('button', { name: es.dialogs.replace.replace }))
    await waitFor(() => expect(state()).toHaveFocus())
    focusedInBar()
  })

  it('while saving it is not disabled (it has focus), and a second press does not save again', async () => {
    const { user, api } = await openAdvancedSimple()
    await openAdvancedGroup(user, 'Joystick')
    await write(user, 'Zona muerta', '0,4')
    let finish!: () => void
    const saveApi = vi.spyOn(api, 'save').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ kind: 'done' })
        }),
    )
    const saveButton = screen.getByRole('button', { name: es.changesBar.save })
    await waitFor(() => expect(saveButton).toBeEnabled())
    saveButton.focus()
    await user.click(saveButton)
    // Working: it stays active, with focus and announcing that it is busy.
    await waitFor(() => expect(saveButton).toHaveAttribute('aria-busy', 'true'))
    expect(saveButton).toBeEnabled()
    expect(saveButton).toHaveFocus()
    await user.click(saveButton)
    expect(saveApi).toHaveBeenCalledTimes(1)
    await act(async () => finish())
  })

  it('the save-without-controller dialog returns focus to «Save» on closing it', async () => {
    const { user, demo } = await openAdvancedSimple()
    await openAdvancedGroup(user, 'Joystick')
    await act(async () => demo.setState('searching'))
    await write(user, 'Zona muerta', '0,4')
    const saveButton = screen.getByRole('button', { name: es.changesBar.save })
    await waitFor(() => expect(saveButton).toBeEnabled())
    saveButton.focus()
    await user.keyboard('{Enter}')
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: es.dialogs.noController.goBack }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(saveButton).toHaveFocus())
  })
})

describe('«Save» and «Discard» do not run at the same time nor repeat (round 1)', () => {
  const saveButton = () => screen.getByRole('button', { name: es.changesBar.save })
  const discardButton = () => screen.getByRole('button', { name: es.changesBar.discard })

  /** An open profile with a typed and applied value (there is something to save or discard). */
  async function withChange() {
    const m = await openAdvancedSimple()
    await openAdvancedGroup(m.user, 'Joystick')
    await write(m.user, 'Zona muerta', '0,4')
    await waitFor(() => expect(saveButton()).toBeEnabled())
    return m
  }

  it('a double click on «Discard» with a field command still in flight discards ONCE', async () => {
    const { user, api } = await openAdvancedSimple()
    await openAdvancedGroup(user, 'Joystick')
    const set = vi.spyOn(api, 'setAdvanced')
    set.mockImplementation(async (...args) => {
      await new Promise((r) => setTimeout(r, 80))
      return Object.getPrototypeOf(api).setAdvanced.apply(api, args)
    })
    const discardApi = vi.spyOn(api, 'discard')
    await user.clear(field('Zona muerta'))
    await user.type(field('Zona muerta'), '0,4')
    await waitFor(() => expect(discardButton()).toBeEnabled())
    await user.dblClick(discardButton())
    // The double click opens only ONE question; nothing is discarded until it is confirmed.
    // (The question appears when the command of the in-flight field finishes: what is lost is what is really there.)
    await screen.findByRole('alertdialog', { name: es.dialogs.discard.title })
    expect(discardApi).not.toHaveBeenCalled()
    expect(screen.getAllByRole('alertdialog')).toHaveLength(1)
    await confirmDiscard(user)
    await waitFor(() => expect(field('Zona muerta')).toHaveValue('0,32'))
    expect(discardApi).toHaveBeenCalledTimes(1)
  })

  it('while saving, «Discard» does nothing and says so (aria-disabled); it is not disabled, so as not to lose focus', async () => {
    const { user, api } = await withChange()
    let finish!: () => void
    vi.spyOn(api, 'save').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ kind: 'done' })
        }),
    )
    const discardApi = vi.spyOn(api, 'discard')
    await user.click(saveButton())
    // Working, «Guardar» becomes «Guardando…» and stays active.
    const saving = await screen.findByRole('button', { name: es.changesBar.saving })
    expect(saving).toHaveAttribute('aria-busy', 'true')
    expect(discardButton()).toHaveAttribute('aria-disabled', 'true')
    expect(discardButton()).toBeEnabled()
    await user.click(discardButton())
    expect(discardApi).not.toHaveBeenCalled()
    await act(async () => finish())
    await waitFor(() => expect(discardButton()).not.toHaveAttribute('aria-disabled'))
  })

  it('while discarding, «Save» does nothing and says so (aria-disabled)', async () => {
    const { user, api } = await withChange()
    let finish!: () => void
    vi.spyOn(api, 'discard').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(null)
        }),
    )
    const saveApi = vi.spyOn(api, 'save')
    await user.click(discardButton())
    await confirmDiscard(user)
    const discarding = await screen.findByRole('button', { name: es.changesBar.discarding })
    expect(discarding).toHaveAttribute('aria-busy', 'true')
    expect(saveButton()).toHaveAttribute('aria-disabled', 'true')
    await user.click(saveButton())
    expect(saveApi).not.toHaveBeenCalled()
    await act(async () => finish())
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).not.toHaveAttribute('aria-disabled'))
  })

  it('a double click on «Save» with the first command in flight saves ONCE', async () => {
    const { user, api } = await withChange()
    let finish!: () => void
    const saveApi = vi.spyOn(api, 'save').mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ kind: 'done' })
        }),
    )
    await user.dblClick(saveButton())
    expect(saveApi).toHaveBeenCalledTimes(1)
    await act(async () => finish())
  })
})

describe('with the controller latency (mock-up with delay): what is typed while the previous command is in flight', () => {
  it('«0,5» + Enter, then «0,» and «6»: when the first command comes back the text is not overwritten and 0,6 is applied, not 0,56', async () => {
    const m = await mountApp({ delay: 150 })
    await openAdvanced(m.user)
    await openAdvancedGroup(m.user, 'Joystick')
    const set = vi.spyOn(m.api, 'setAdvanced')
    await m.user.clear(field('Zona muerta'))
    await m.user.type(field('Zona muerta'), '0,5{Enter}')
    await waitFor(() => expect(set).toHaveBeenCalledTimes(1))
    await m.user.clear(field('Zona muerta'))
    await m.user.type(field('Zona muerta'), '0,')
    // The first command comes back (150 ms) with the person half-way through.
    await new Promise((r) => setTimeout(r, 400))
    expect(field('Zona muerta')).toHaveValue('0,')
    await m.user.type(field('Zona muerta'), '6{Enter}')
    await waitFor(() => expect(set).toHaveBeenCalledTimes(2))
    expect(set).toHaveBeenLastCalledWith('joy.dz', 0.6)
    await waitFor(() => expect(field('Zona muerta')).toHaveValue('0,6'))
  }, 20_000)
})
