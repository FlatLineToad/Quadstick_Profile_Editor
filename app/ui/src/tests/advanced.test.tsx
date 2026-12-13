// The «Avanzado» screen: collapsible groups, a keyboard-operable field per parameter, where each value comes from,
// the kPa of the thresholds, reset (with confirmation), the PS1 preset, and that
// it works with no open profile and no controller. (What concerns focus, rows that are not valid, load error and saving with a
// typed number is in `advanced-15b.test.tsx`.)
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { openTree, discardConfirming, goTo, mountApp } from './helpers'

afterEach(() => cleanup())

type Fitted = Awaited<ReturnType<typeof mountApp>>

/** The advanced settings belong to the open profile: the «Árbol de Cristal» one is opened before going to the screen. */
async function advancedOpen(m?: Fitted) {
  const fitted = m ?? (await mountApp())
  await openTree(fitted.user)
  await goTo(fitted.user, es.nav.advanced)
  await screen.findByRole('heading', { level: 1, name: es.advanced.titleFor('Árbol de Cristal') })
  // The groups arrive when the core answers.
  await screen.findByRole('heading', { level: 2, name: 'Tubo izquierdo' })
  return fitted
}

/** The group with that title, open. */
async function openGroup(user: Fitted['user'], title: string): Promise<HTMLElement> {
  const details = screen.getByRole('heading', { level: 2, name: title }).closest('details')!
  if (!details.open) await user.click(within(details).getByText(title))
  expect(details.open).toBe(true)
  return details
}

const field = (name: string) => screen.getByRole('textbox', { name: `${name}: valor` })

describe('the «Advanced» screen', () => {
  it('is in the sidebar, opens with the title and the seven groups collapsed, and warns that these are fine settings', async () => {
    const { user } = await advancedOpen()
    const nav = screen.getByRole('navigation', { name: es.nav.title })
    expect(within(nav).getByRole('button', { name: es.nav.advanced })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('heading', { level: 1, name: es.advanced.titleFor('Árbol de Cristal') })).toHaveFocus()
    const titles = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(titles).toEqual(['Tubo izquierdo', 'Tubo central', 'Tubo derecho', 'Tubo lateral', 'Joystick', 'Autocero', 'Minijack'])
    for (const d of document.querySelectorAll('main details')) expect((d as HTMLDetailsElement).open).toBe(false)
    // With no own value: the groups count it.
    expect(screen.getAllByText(es.advanced.group.fromThisGame(0))).toHaveLength(6)
    // Expand and collapse. (The keyboard — Enter or space on the summary — is the browser's; jsdom does not do it.)
    const summary = screen.getByRole('heading', { level: 2, name: 'Joystick' }).closest('summary')!
    await user.click(summary)
    expect((summary.closest('details') as HTMLDetailsElement).open).toBe(true)
    await user.click(summary)
    expect((summary.closest('details') as HTMLDetailsElement).open).toBe(false)
  })

  it('with no open profile there are no settings to see: it says so and leads to Games', async () => {
    const { user } = await mountApp()
    await goTo(user, es.nav.advanced)
    // The advice is the same one the header gives, so it shows up in both.
    for (const tip of await screen.findAllByText(es.advanced.noProfile)) expect(tip).toBeVisible()
    expect(screen.queryByRole('heading', { level: 2, name: 'Tubo izquierdo' })).toBeNull()
    await user.click(screen.getByRole('button', { name: es.advanced.goToGames }))
    expect(await screen.findByRole('heading', { level: 1, name: es.games.title })).toBeVisible()
  })

  it('with an open profile a value is typed, and it stays own and unsaved', async () => {
    const { user, api } = await advancedOpen()
    await openGroup(user, 'Joystick')
    const set = vi.spyOn(api, 'setAdvanced')
    const dz = field('Zona muerta')
    expect(dz).toHaveValue('0,32')
    await user.clear(dz)
    await user.type(dz, '0,4{Enter}')
    await waitFor(() => expect(set).toHaveBeenCalledWith('joy.dz', 0.4))
    await waitFor(() => expect(dz).toHaveValue('0,4'))
    // Own and unsaved, in the field and in the group.
    const row = dz.closest('li')!
    expect(within(row).getByText(es.advanced.origin.own)).toBeVisible()
    expect(within(row).getByText(es.advanced.unsavedField)).toBeVisible()
    const summary = screen.getByRole('heading', { level: 2, name: 'Joystick' }).closest('summary')!
    expect(within(summary).getByText(es.advanced.group.fromThisGame(1))).toBeVisible()
    expect(within(summary).getByText(es.advanced.group.unsaved)).toBeVisible()
    // It is a profile change: Save works (saving it with the profile is tested further down).
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).toBeEnabled())
  })

  it('«Discard» throws away the typed value', async () => {
    const { user } = await advancedOpen()
    await openGroup(user, 'Joystick')
    await user.clear(field('Zona muerta'))
    await user.type(field('Zona muerta'), '0,5{Enter}')
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.discard })).toBeEnabled())
    await discardConfirming(user)
    await waitFor(() => expect(field('Zona muerta')).toHaveValue('0,32'))
    // The controller saves a profile (and its prefs.csv): what is not own comes from the preferences, «general».
    expect(within(field('Zona muerta').closest('li')!).getByText(es.advanced.origin.general)).toBeVisible()
  })

  it('the thresholds show their equivalent in kPa, read-only, and change with the maximum pressure of the tube', async () => {
    const { user } = await advancedOpen()
    await openGroup(user, 'Tubo izquierdo')
    const soft = field('Umbral suave del soplo del tubo izquierdo')
    // 8 % of 2 kPa.
    expect(within(soft.closest('li')!).getByText('≈ 0,16 kPa')).toBeVisible()
    expect(soft.getAttribute('aria-describedby')).toContain(within(soft.closest('li')!).getByText('≈ 0,16 kPa').id)
    await user.clear(soft)
    await user.type(soft, '10{Enter}')
    await waitFor(() => expect(within(soft.closest('li')!).getByText('≈ 0,2 kPa')).toBeVisible())
    // A smaller full scale changes it in all the sensor's thresholds.
    const fs = field('Presión máxima del tubo izquierdo')
    await user.clear(fs)
    await user.type(fs, '1{Enter}')
    await waitFor(() => expect(within(soft.closest('li')!).getByText('≈ 0,1 kPa')).toBeVisible())
    // There is no field for the kPa: they are only read.
    expect(screen.queryByRole('textbox', { name: /kPa/ })).toBeNull()
  })

  it('an order that is not valid (the soft one above the hard one) shows the core message next to the field and changes nothing', async () => {
    const { user } = await advancedOpen()
    await openGroup(user, 'Tubo izquierdo')
    const soft = field('Umbral suave del soplo del tubo izquierdo')
    await user.clear(soft)
    await user.type(soft, '40{Enter}')
    const alert = await screen.findByText(/El umbral suave del soplo del tubo izquierdo \(40 %\) tiene que quedar al menos 1 punto por debajo del umbral fuerte \(40 %\)/)
    expect(alert).toHaveAttribute('role', 'alert')
    expect(soft).toBeInvalid()
    expect(soft.getAttribute('aria-describedby')).toContain(alert.id)
    expect(screen.getByRole('button', { name: es.changesBar.save })).toBeDisabled()
    // Escape leaves it as it was.
    await user.click(soft)
    await user.keyboard('{Escape}')
    expect(soft).toHaveValue('8')
    expect(screen.queryByText(/El umbral suave del soplo del tubo izquierdo \(40 %\)/)).toBeNull()
  })

  it('an out-of-range value is reported by the core, and an integer takes no decimals', async () => {
    const { user } = await advancedOpen()
    await openGroup(user, 'Autocero')
    const n = field('Muestras de arranque')
    await user.clear(n)
    await user.type(n, '2,5{Enter}')
    expect(await screen.findByText(/no es un número entero/)).toBeVisible()
    await user.clear(n)
    await user.type(n, '70000{Enter}')
    expect(await screen.findByText(/70000 muestras no vale para «Muestras de arranque»: tiene que estar entre 1 muestras y 65535 muestras/)).toBeVisible()
  })

  it('the three ADC counts of the auto-zero are integers too: they take no decimals', async () => {
    const { user } = await advancedOpen()
    await openGroup(user, 'Autocero')
    for (const name of ['Distancia máxima al cero guardado', 'Banda de lectura plana', 'Salto máximo de re-cero']) {
      const n = field(name)
      await user.clear(n)
      await user.type(n, '2,5{Enter}')
      expect(await screen.findByText(/no es un número entero/)).toBeVisible()
      await user.keyboard('{Escape}')
    }
  })

  it('«Reset» of a value: it only shows if the value is own; pressing it goes back to the factory one and the button goes away', async () => {
    const { user } = await advancedOpen()
    await openGroup(user, 'Joystick')
    const buttonName = es.advanced.resetAria('Curva')
    expect(screen.queryByRole('button', { name: buttonName })).toBeNull()
    const curve = field('Curva')
    await user.clear(curve)
    await user.type(curve, '1,5{Enter}')
    const button = await screen.findByRole('button', { name: buttonName })
    await user.click(button)
    await waitFor(() => expect(curve).toHaveValue('1'))
    expect(screen.queryByRole('button', { name: buttonName })).toBeNull()
  })

  it('inverting an axis is a switch, not a field, and it is applied at once', async () => {
    const { user, api } = await advancedOpen()
    await openGroup(user, 'Joystick')
    const set = vi.spyOn(api, 'setAdvanced')
    const axis = screen.getByRole('switch', { name: 'Invertir el eje X' })
    expect(axis).not.toBeChecked()
    expect(screen.queryByRole('textbox', { name: /Invertir/ })).toBeNull()
    await user.click(axis)
    await waitFor(() => expect(set).toHaveBeenCalledWith('joy.invx', 1))
    await waitFor(() => expect(axis).toBeChecked())
    // The state is told in text as well as by the switch.
    expect(within(axis.closest('li')!).getByText(es.advanced.yes)).toBeVisible()
  })
})

describe('resetting a group and everything', () => {
  it('a group with no values from this game has the button disabled; with them it asks, and on cancel nothing happens', async () => {
    const { user } = await advancedOpen()
    const details = await openGroup(user, 'Joystick')
    const button = within(details).getByRole('button', { name: es.advanced.group.resetAria('Joystick') })
    expect(button).toBeDisabled()
    await user.clear(field('Zona muerta'))
    await user.type(field('Zona muerta'), '0,4{Enter}')
    await user.clear(field('Curva'))
    await user.type(field('Curva'), '1,5{Enter}')
    await waitFor(() => expect(button).toBeEnabled())
    await user.click(button)
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(es.dialogs.reset.groupTitle('Joystick'))).toBeVisible()
    expect(within(dialog).getByText(/Se pierden 2 valores de este juego/)).toBeVisible()
    await user.click(within(dialog).getByRole('button', { name: es.dialogs.reset.cancel }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(field('Zona muerta')).toHaveValue('0,4')
    // Confirming removes them.
    await user.click(button)
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: es.dialogs.reset.reset }))
    await waitFor(() => expect(field('Zona muerta')).toHaveValue('0,32'))
    expect(field('Curva')).toHaveValue('1')
  })

  it('«Reset all» asks about all the values from this game and leaves the file not existing', async () => {
    const { user } = await advancedOpen()
    const all = screen.getByRole('button', { name: es.advanced.resetAll })
    expect(all).toBeDisabled()
    await openGroup(user, 'Joystick')
    await openGroup(user, 'Autocero')
    await user.clear(field('Zona muerta'))
    await user.type(field('Zona muerta'), '0,4{Enter}')
    await user.clear(field('Muestras de arranque'))
    await user.type(field('Muestras de arranque'), '100{Enter}')
    await waitFor(() => expect(all).toBeEnabled())
    await user.click(all)
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(es.dialogs.reset.allTitle)).toBeVisible()
    expect(within(dialog).getByText(/Se pierden 2 valores de este juego/)).toBeVisible()
    await user.click(within(dialog).getByRole('button', { name: es.dialogs.reset.reset }))
    await waitFor(() => expect(field('Zona muerta')).toHaveValue('0,32'))
    expect(field('Muestras de arranque')).toHaveValue('500')
    expect(screen.getAllByText(es.advanced.group.fromThisGame(0))).toHaveLength(6)
    await waitFor(() => expect(all).toBeDisabled())
  })
})

describe('the PS1 trigger preset', () => {
  it('the PS1 trigger preset (3/6/12/60) sets those values on puff and sip, and the sentence says it is a preset', async () => {
    const { user, api } = await advancedOpen()
    expect(screen.getByText(/Es un preajuste/)).toBeVisible()
    expect(screen.getByText(/De fábrica el mando usa 8\/40\/70/)).toBeVisible()
    const preset = vi.spyOn(api, 'ps1TriggerPreset')
    await user.click(screen.getByRole('button', { name: es.advanced.preset.button }))
    await waitFor(() => expect(preset).toHaveBeenCalledTimes(1))
    await openGroup(user, 'Tubo izquierdo')
    for (const direction of ['soplo', 'sorbo']) {
      await waitFor(() => expect(field(`Umbral suave del ${direction} del tubo izquierdo`)).toHaveValue('6'))
      expect(field(`Umbral fuerte del ${direction} del tubo izquierdo`)).toHaveValue('12')
      expect(field(`Máximo del ${direction} del tubo izquierdo`)).toHaveValue('60')
      expect(field(`Umbral de suelta del ${direction} del tubo izquierdo`)).toHaveValue('3')
    }
    // The centre tube is still at factory default.
    await openGroup(user, 'Tubo central')
    expect(field('Umbral suave del soplo del tubo central')).toHaveValue('8')
  })
})

describe('the PS1 trigger preset over already edited values', () => {
  const button = () => screen.getByRole('button', { name: es.advanced.preset.button })
  const t = es.dialogs.triggerPreset
  const soft = 'Umbral suave del soplo del tubo izquierdo'

  /** Edits the soft puff threshold of the left tube (10) and presses the preset: the question appears. */
  async function requestWithEditedValue(m: Fitted) {
    await openGroup(m.user, 'Tubo izquierdo')
    await m.user.clear(field(soft))
    await m.user.type(field(soft), '10{Enter}')
    await waitFor(() => expect(field(soft)).toHaveValue('10'))
    await waitFor(() => expect(button()).toBeEnabled())
    await m.user.click(button())
    return screen.findByRole('alertdialog', { name: t.title })
  }

  it('asks before overwriting an already edited threshold: it says what it does, nothing goes out to the API and focus starts on «Cancel»', async () => {
    const m = await advancedOpen()
    const preset = vi.spyOn(m.api, 'ps1TriggerPreset')
    const dialog = await requestWithEditedValue(m)
    expect(within(dialog).getByText(t.text)).toBeVisible()
    expect(within(dialog).getByText(t.note)).toBeVisible()
    expect(within(dialog).getByRole('button', { name: t.cancel })).toHaveFocus()
    expect(preset).not.toHaveBeenCalled()
  })

  it('Escape or «Cancel» close without applying anything and focus returns to the preset button', async () => {
    const m = await advancedOpen()
    const preset = vi.spyOn(m.api, 'ps1TriggerPreset')
    await requestWithEditedValue(m)
    await m.user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(button()).toHaveFocus())
    expect(field(soft)).toHaveValue('10')
    // The same with the button.
    await m.user.click(button())
    await m.user.click(within(await screen.findByRole('alertdialog', { name: t.title })).getByRole('button', { name: t.cancel }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(button()).toHaveFocus())
    expect(preset).not.toHaveBeenCalled()
    expect(field(soft)).toHaveValue('10')
  })

  it('the keyboard is enough: focus cycles between the two buttons and Enter on the second applies the preset', async () => {
    const m = await advancedOpen()
    const preset = vi.spyOn(m.api, 'ps1TriggerPreset')
    const dialog = await requestWithEditedValue(m)
    const cancel = within(dialog).getByRole('button', { name: t.cancel })
    const apply = within(dialog).getByRole('button', { name: t.apply })
    expect(cancel).toHaveFocus()
    await m.user.tab()
    expect(apply).toHaveFocus()
    await m.user.tab()
    expect(cancel).toHaveFocus()
    await m.user.tab({ shift: true })
    expect(apply).toHaveFocus()
    await m.user.keyboard('{Enter}')
    await waitFor(() => expect(preset).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(field(soft)).toHaveValue('6'))
    expect(field('Máximo del sorbo del tubo izquierdo')).toHaveValue('60')
  })

  it('«Discard» brings back the edited value the preset overwrote', async () => {
    const m = await advancedOpen()
    const dialog = await requestWithEditedValue(m)
    await m.user.click(within(dialog).getByRole('button', { name: t.apply }))
    await waitFor(() => expect(field(soft)).toHaveValue('6'))
    await discardConfirming(m.user)
    await waitFor(() => expect(field(soft)).toHaveValue('8'))
  })

  it('a value typed with no Enter: the click on the preset takes focus away from the field, and it still asks (the field command goes out at the same time)', async () => {
    const m = await advancedOpen()
    await openGroup(m.user, 'Tubo izquierdo')
    // The field's command takes one turn, like the core's: the click arrives with it still in flight.
    const original = m.api.setAdvanced.bind(m.api)
    vi.spyOn(m.api, 'setAdvanced').mockImplementation(async (...a: Parameters<typeof original>) => {
      await new Promise((r) => setTimeout(r, 0))
      return original(...a)
    })
    const preset = vi.spyOn(m.api, 'ps1TriggerPreset')
    await m.user.clear(field(soft))
    await m.user.type(field(soft), '10')
    await m.user.click(button())
    const dialog = await screen.findByRole('alertdialog', { name: t.title })
    expect(preset).not.toHaveBeenCalled()
    // «Cancelar» leaves the typed value where it was.
    await m.user.click(within(dialog).getByRole('button', { name: t.cancel }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(preset).not.toHaveBeenCalled()
    await waitFor(() => expect(field(soft)).toHaveValue('10'))
  })

  it('with nothing edited in the left tube thresholds it does not ask, and neither does pressing it with the preset values already set', async () => {
    const m = await advancedOpen()
    const preset = vi.spyOn(m.api, 'ps1TriggerPreset')
    await m.user.click(button())
    await waitFor(() => expect(preset).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await m.user.click(button())
    await waitFor(() => expect(preset).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})

describe('no controller and the notices', () => {
  it('with no controller connected the PC copy is seen and edited, with the honest text', async () => {
    const { user, demo } = await advancedOpen()
    await act(async () => demo.setState('searching'))
    expect(await screen.findByText(es.advanced.noController)).toBeVisible()
    // It says that without the controller «Save» keeps them on the PC, in the profile.
    expect(es.advanced.noController).toMatch(/«Guardar» ofrece dejarlos en el PC/)
    await openGroup(user, 'Joystick')
    await user.clear(field('Zona muerta'))
    await user.type(field('Zona muerta'), '0,4{Enter}')
    await waitFor(() => expect(field('Zona muerta')).toHaveValue('0,4'))
    // Without the controller it cannot be saved on it: the usual dialog says so (going back keeps the changes).
    await user.click(screen.getByRole('button', { name: es.changesBar.save }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(es.dialogs.noController.title)).toBeVisible()
    await user.click(within(dialog).getByRole('button', { name: es.dialogs.noController.goBack }))
    // On connecting, the changes are still there, unsaved.
    await act(async () => demo.setState('connected'))
    await waitFor(() => expect(screen.queryByText(es.advanced.noController)).toBeNull())
    expect(field('Zona muerta')).toHaveValue('0,4')
  })

  it('a preferences change that would leave the own thresholds wrong is rejected: no notice ever appears', async () => {
    const m = await advancedOpen()
    await m.api.setAdvanced('ps1.puff.soft', 20)
    // Like the core: lowering the general hard threshold below the own soft one is not allowed.
    await expect(m.api.setPref('sip_puff_threshold', 15)).rejects.toMatchObject({ kind: 'profile' })
    expect(screen.queryByRole('alert', { name: es.advanced.warningsTitle })).toBeNull()
  })
})

describe('«Save» with an open profile and the advanced settings', () => {
  it('the bar says it includes advanced settings, and the sidebar dot shows on «Advanced»', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await goTo(user, es.nav.advanced)
    await screen.findByRole('heading', { level: 2, name: 'Tubo izquierdo' })
    await openGroup(user, 'Joystick')
    await user.clear(field('Zona muerta'))
    await user.type(field('Zona muerta'), '0,4{Enter}')
    await waitFor(() => expect(screen.getByText(new RegExp(es.changesBar.includesAdvanced))).toBeVisible())
    const nav = screen.getByRole('navigation', { name: es.nav.title })
    const button = within(nav).getByRole('button', { name: es.nav.advanced })
    expect(button.querySelector('.pending-stripe')).not.toBeNull()
  })
})
