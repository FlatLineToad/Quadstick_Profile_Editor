// Each game's sensitivity in the Editor: each value says where it comes from (this game, the controller or the
// factory) in text, «Reset» removes what belongs to the game and leaves focus where the work continues, and the
// «From this game / From the controller» selector changes what the same controls edit.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '@/App'
import { createDemo } from '@/api/demo'
import { es } from '@/i18n/catalogs/es'
import { openTree, openAdvancedGroup, goTo, mountApp, clickImport } from './helpers'
import { CONTROLLER_HARD_CLASH, MAXIMUM_ABOVE } from './pref-problems'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const t = es.sensitivity.block

/** The row of a preference in the block (its container carries `data-sensitivity`). */
const row = (name: string) => {
  const f = document.querySelector<HTMLElement>(`[data-sensitivity="${name}"]`)
  if (!f) throw new Error(`there is no row for «${name}»`)
  return f
}
const field = (name: string) => within(row(name)).getByRole('textbox')
const origin = (name: string) => row(name).querySelector('[data-origin]')?.textContent
const reset = (name: string) => within(row(name)).queryByRole('button', { name: /^(Restablecer|Volver a fábrica)/ })
const block = () => screen.getByRole('region', { name: /^(Sensibilidad|Sensibilidad del mando)$/ })
/** The joystick, mouse and soft-gesture rows live in the «Joystick» group of «Advanced» (game scope only). */
const openJoystickAdvanced = async (user: Awaited<ReturnType<typeof mountApp>>['user']) => {
  await goTo(user, es.nav.advanced)
  await screen.findByRole('heading', { level: 2, name: 'Tubo izquierdo' })
  await openAdvancedGroup(user, 'Joystick')
}
const WRITE = async (user: Awaited<ReturnType<typeof mountApp>>['user'], name: string, text: string) => {
  await user.clear(field(name))
  await user.type(field(name), `${text}{Enter}`)
}

describe('the sensitivity block', () => {
  it('is called «Sensitivity», with no text under its title (the owner, 2026-12-11), and the drawing carries no thresholds', async () => {
    const { user } = await mountApp()
    await openTree(user)
    expect(screen.getByRole('heading', { level: 2, name: t.title })).toBeInTheDocument()
    expect(within(block()).queryByText(t.sharedHelp)).toBeNull()
    const map = screen.getByRole('heading', { level: 2, name: es.deviceView.title }).closest('section')!
    expect(within(map).queryAllByRole('slider')).toHaveLength(0)
    // The block's groups: sip, puff and lip (the joystick rows are in «Advanced»).
    for (const n of [es.sensitivity.sip, es.sensitivity.puff, t.lip]) {
      expect(within(block()).getByRole('heading', { level: 3, name: n })).toBeInTheDocument()
    }
    expect(within(block()).getAllByRole('slider')).toHaveLength(10)
  })

  it('each value says in text where it comes from: with the controller connected and no own values, «From the controller» in all eleven', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const marks = [...block().querySelectorAll('[data-origin]')]
    expect(marks).toHaveLength(11)
    expect(new Set(marks.map((m) => m.textContent))).toEqual(new Set([t.origin.controller]))
    // And there is nothing to reset yet.
    expect(within(block()).queryAllByRole('button', { name: /^Restablecer/ })).toHaveLength(0)
  })

  it('changing a threshold writes it in the game: it becomes «From this game» and «Reset» appears', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    const set = vi.spyOn(api, 'setPref')
    await WRITE(user, 'sip_threshold_soft', '12')
    await waitFor(() => expect(set).toHaveBeenCalledWith('sip_threshold_soft', 12, 'game'))
    await waitFor(() => expect(origin('sip_threshold_soft')).toBe(t.origin.game))
    // The other rows do not change origin.
    expect(origin('sip_threshold')).toBe(t.origin.controller)
    const button = reset('sip_threshold_soft')!
    expect(button).toHaveAccessibleName('Restablecer umbral del sorbo suave')
    expect(button).toHaveTextContent(t.reset)
  })

  it('what is the game’s own is also told apart by the color of its mark, not only by the text', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await WRITE(user, 'sip_threshold_soft', '12')
    await waitFor(() => expect(origin('sip_threshold_soft')).toBe(t.origin.game))
    const mark = (n: string) => row(n).querySelector('[data-origin]')!
    expect(mark('sip_threshold_soft').className).toContain('bg-selection')
    expect(mark('sip_threshold').className).toContain('bg-muted')
    expect(mark('sip_threshold').className).not.toContain('bg-selection')
  })

  it('if the core cannot reset, it says so in the row in its words and the button stays', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    await WRITE(user, 'sip_threshold_soft', '12')
    await waitFor(() => expect(reset('sip_threshold_soft')).not.toBeNull())
    vi.spyOn(api, 'resetPref').mockRejectedValue({ kind: 'profile', text: 'the row cannot be removed', cause: { kind: 'unknown_setting', name: 'x' } })
    await user.click(reset('sip_threshold_soft')!)
    expect(await within(row('sip_threshold_soft')).findByRole('alert')).toHaveTextContent(es.errors.cause.unknownSetting('x'))
    // An error is not «there was nothing to remove»: the other notice does not appear.
    expect(within(row('sip_threshold_soft')).queryByRole('status')).toBeNull()
    expect(origin('sip_threshold_soft')).toBe(t.origin.game)
    expect(reset('sip_threshold_soft')).not.toBeNull()
  })

  it('«Reset» removes the row: it inherits again and focus stays in the field of the row', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    const remove = vi.spyOn(api, 'resetPref')
    await WRITE(user, 'sip_threshold_soft', '12')
    await waitFor(() => expect(reset('sip_threshold_soft')).not.toBeNull())
    await user.click(reset('sip_threshold_soft')!)
    await waitFor(() => expect(remove).toHaveBeenCalledWith('sip_threshold_soft', 'game'))
    await waitFor(() => expect(origin('sip_threshold_soft')).toBe(t.origin.controller))
    expect(field('sip_threshold_soft')).toHaveValue('8')
    expect(reset('sip_threshold_soft')).toBeNull()
    expect(field('sip_threshold_soft')).toHaveFocus()
    // And the profile again has no unsaved changes.
    expect(screen.queryByText(es.changesBar.pending)).toBeNull()
  })

  it('with the keyboard: «Reset» is activated with Enter and focus is not lost', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await WRITE(user, 'puff_threshold', '55')
    await waitFor(() => expect(reset('puff_threshold')).not.toBeNull())
    reset('puff_threshold')!.focus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(origin('puff_threshold')).toBe(t.origin.controller))
    expect(field('puff_threshold')).toHaveFocus()
  })

  it('an own 0 is shown as «Shared by sip and puff», not as 0 %; on moving it, it stops being so', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const use = within(block()).getAllByText(t.shared)
    expect(use).toHaveLength(6)
    expect(field('sip_threshold_soft')).toHaveValue('8')
    await WRITE(user, 'sip_threshold_soft', '12')
    await waitFor(() => expect(within(row('sip_threshold_soft')).queryByText(t.shared)).toBeNull())
    // The puff one, which was not touched, still uses the sip-and-puff common one.
    expect(within(row('puff_threshold_soft')).getByText(t.shared)).toBeInTheDocument()
  })

  it('the delay and the joystick are edited the same way, with their unit', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    await openJoystickAdvanced(user)
    const set = vi.spyOn(api, 'setPref')
    expect(field('sip_puff_delay_soft')).toHaveValue('1300')
    await WRITE(user, 'sip_puff_delay_soft', '1500')
    await waitFor(() => expect(set).toHaveBeenCalledWith('sip_puff_delay_soft', 1500, 'game'))
    await waitFor(() => expect(origin('sip_puff_delay_soft')).toBe(t.origin.game))
    expect(within(row('sip_puff_delay_soft')).getByText('ms')).toBeVisible()
  })

  it('a value the core rejects stays next to the field in its words and the origin does not change', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await WRITE(user, 'sip_threshold_soft', '39')
    const alert = await within(row('sip_threshold_soft')).findByRole('alert')
    expect(alert).toHaveTextContent(/El umbral suave del sorbo \(39\) tiene que quedar/)
    expect(origin('sip_threshold_soft')).toBe(t.origin.controller)
    expect(reset('sip_threshold_soft')).toBeNull()
    expect(field('sip_threshold_soft')).toBeInvalid()
  })

  it('a slider value the core rejects is announced on the slider and it returns to the previous value', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const slider = within(row('sip_threshold_soft')).getByRole('slider')
    fireEvent.change(slider, { target: { value: '39' } })
    const alert = await within(row('sip_threshold_soft')).findByRole('alert')
    expect(alert).toHaveTextContent(/El umbral suave del sorbo \(39\) tiene que quedar/)
    expect(slider.getAttribute('aria-describedby')).toContain(alert.id)
    expect(slider).toHaveValue('8')
    expect(origin('sip_threshold_soft')).toBe(t.origin.controller)
  })

  it('leaving the field with Tab applies it, the same as Enter, and the row becomes «From this game»', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    const set = vi.spyOn(api, 'setPref')
    await user.clear(field('puff_maximum'))
    await user.type(field('puff_maximum'), '80')
    expect(set).not.toHaveBeenCalled()
    await user.tab()
    await waitFor(() => expect(set).toHaveBeenCalledWith('puff_maximum', 80, 'game'))
    await waitFor(() => expect(origin('puff_maximum')).toBe(t.origin.game))
    expect(set).toHaveBeenCalledTimes(1)
  })

  it('the ↑ and ↓ arrows of the field change one step and write it in the game', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    await openJoystickAdvanced(user)
    const set = vi.spyOn(api, 'setPref')
    await user.click(field('sip_puff_delay_soft'))
    await user.keyboard('{ArrowUp}')
    await waitFor(() => expect(set).toHaveBeenLastCalledWith('sip_puff_delay_soft', 1310, 'game'))
    await waitFor(() => expect(origin('sip_puff_delay_soft')).toBe(t.origin.game))
  })

  it('Escape leaves the field as it was and sends nothing', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    const set = vi.spyOn(api, 'setPref')
    await user.clear(field('sip_threshold'))
    await user.type(field('sip_threshold'), '55')
    await user.keyboard('{Escape}')
    expect(field('sip_threshold')).toHaveValue('40')
    expect(set).not.toHaveBeenCalled()
  })

  it('the slider and the «−» and «+» buttons also write in the game', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    const set = vi.spyOn(api, 'setPref')
    fireEvent.change(within(row('puff_maximum')).getByRole('slider'), { target: { value: '75' } })
    await waitFor(() => expect(set).toHaveBeenCalledWith('puff_maximum', 75, 'game'))
    await user.click(within(row('puff_maximum')).getByRole('button', { name: /^Subir/ }))
    await waitFor(() => expect(set).toHaveBeenLastCalledWith('puff_maximum', 76, 'game'))
  })
})

describe('the scope of the sensitivity (with no selector on screen)', () => {
  it('there is no selector any more: inside a game only the game is edited, with the title «Sensitivity»', async () => {
    const { user } = await mountApp()
    await openTree(user)
    expect(screen.queryByRole('radiogroup')).toBeNull()
    expect(screen.getByRole('heading', { level: 2, name: 'Sensibilidad' })).toBeInTheDocument()
  })

  it('with «From the controller» the controls show the value of the controller and write to the controller', async () => {
    const { user, api, store } = await mountApp()
    await openTree(user)
    // This game has its own hard sip threshold: 50. The controller's is still 40.
    await WRITE(user, 'sip_threshold', '50')
    await waitFor(() => expect(origin('sip_threshold')).toBe(t.origin.game))
    await act(() => store.getState().chooseSensitivityScope('controller'))
    expect(field('sip_threshold')).toHaveValue('40')
    expect(origin('sip_threshold')).toBe(t.origin.controller)
    // It says this game does not use the controller's.
    expect(within(row('sip_threshold')).getByText(t.overridden('50 %'))).toBeInTheDocument()
    const set = vi.spyOn(api, 'setPref')
    await WRITE(user, 'sip_threshold', '45')
    await waitFor(() => expect(set).toHaveBeenCalledWith('sip_threshold', 45, 'controller'))
    await waitFor(() => expect(field('sip_threshold')).toHaveValue('45'))
    // Back to the game: it keeps its own, and the rest of the games inherit the 1500.
    await act(() => store.getState().chooseSensitivityScope('game'))
    expect(field('sip_threshold')).toHaveValue('50')
    expect(origin('sip_threshold')).toBe(t.origin.game)
  })

  it('a game with no own value inherits the change of the controller', async () => {
    const { user, store } = await mountApp()
    await openTree(user)
    await act(() => store.getState().chooseSensitivityScope('controller'))
    await WRITE(user, 'sip_threshold', '45')
    await waitFor(() => expect(field('sip_threshold')).toHaveValue('45'))
    await act(() => store.getState().chooseSensitivityScope('game'))
    expect(field('sip_threshold')).toHaveValue('45')
    expect(origin('sip_threshold')).toBe(t.origin.controller)
    expect(reset('sip_threshold')).toBeNull()
  })

  it('«Use factory value» leaves the value of the controller as the factory one', async () => {
    const { user, api, store } = await mountApp()
    await openTree(user)
    await act(() => store.getState().chooseSensitivityScope('controller'))
    expect(reset('sip_threshold')).toBeNull()
    await WRITE(user, 'sip_threshold', '45')
    await waitFor(() => expect(reset('sip_threshold')).not.toBeNull())
    const button = reset('sip_threshold')!
    expect(button).toHaveTextContent(t.useFactory)
    expect(button).toHaveAccessibleName('Volver a fábrica umbral del sorbo fuerte')
    const remove = vi.spyOn(api, 'resetPref')
    await user.click(button)
    await waitFor(() => expect(remove).toHaveBeenCalledWith('sip_threshold', 'controller'))
    await waitFor(() => expect(field('sip_threshold')).toHaveValue('40'))
    expect(reset('sip_threshold')).toBeNull()
    expect(field('sip_threshold')).toHaveFocus()
  })

  it('the order of the thresholds is also checked on the value of the controller, in the words of the core', async () => {
    const { user, store } = await mountApp()
    await openTree(user)
    await act(() => store.getState().chooseSensitivityScope('controller'))
    // 39 leaves the soft one one point from the hard one (40): the core asks for two.
    await WRITE(user, 'sip_threshold_soft', '39')
    const alert = await within(row('sip_threshold_soft')).findByRole('alert')
    expect(alert).toHaveTextContent(/tiene que quedar al menos 2 puntos por debajo/)
    expect(field('sip_threshold_soft')).toHaveValue('39')
  })

  it('with no controller connected the factory ones are shown and the truth is told: the controller’s ones are not known', async () => {
    const { user, demo, store } = await mountApp()
    await openTree(user)
    demo.setState('searching')
    await waitFor(() => expect(origin('sip_threshold')).toBe(t.origin.factory))
    // In the game's scope there is no note; in the controller's there is, and it does not say «the controller has no own values yet».
    expect(screen.queryByText(t.controllerNotConnected)).toBeNull()
    await act(() => store.getState().chooseSensitivityScope('controller'))
    expect(screen.getByText(t.controllerNotConnected)).toBeInTheDocument()
    expect(screen.queryByText(t.controllerAtFactory)).toBeNull()
    expect(t.controllerNotConnected).toMatch(/no se conocen sus valores/)
    expect(t.controllerNotConnected).toMatch(/solo se guarda en el mando al guardar con el mando conectado/)
    expect([...block().querySelectorAll('[data-origin]')].every((m) => m.textContent === t.origin.factory)).toBe(true)
    // Changing one creates the controller's value: that one is already «From the controller», and the note stays (it is saved when there is a controller).
    await WRITE(user, 'sip_threshold', '45')
    await waitFor(() => expect(origin('sip_threshold')).toBe(t.origin.controller))
    expect(screen.getByText(t.controllerNotConnected)).toBeInTheDocument()
  })

  it('with the controller connected but no own values, the note is the usual one: the factory ones are shown until one is changed', async () => {
    const { user, demo, store } = await mountApp()
    await openTree(user)
    demo.setSaved('none')
    await act(() => store.getState().chooseSensitivityScope('controller'))
    await waitFor(() => expect(origin('sip_threshold')).toBe(t.origin.factory))
    expect(screen.getByText(t.controllerAtFactory)).toBeInTheDocument()
    expect(screen.queryByText(t.controllerNotConnected)).toBeNull()
  })

  it('says where what is edited lives: on the controller, not in the profile, so it does not travel with the exported profile', async () => {
    const { user, store } = await mountApp()
    await openTree(user)
    await act(() => store.getState().chooseSensitivityScope('controller'))
    expect(screen.getByText(t.controllerHelp)).toBeInTheDocument()
    expect(t.controllerHelp).toMatch(/Se guarda en el mando, no en el perfil/)
    expect(t.controllerHelp).toMatch(/el perfil exportado no lo lleva/)
    // In the game's scope it is not needed: what is edited goes in the profile.
    await act(() => store.getState().chooseSensitivityScope('game'))
    expect(screen.queryByText(t.controllerHelp)).toBeNull()
  })

  it('the error of one scope does not carry over to the other: each starts clean', async () => {
    const { user, store } = await mountApp()
    await openTree(user)
    await WRITE(user, 'sip_threshold_soft', '39')
    await within(row('sip_threshold_soft')).findByRole('alert')
    await act(() => store.getState().chooseSensitivityScope('controller'))
    expect(within(row('sip_threshold_soft')).queryByRole('alert')).toBeNull()
    expect(field('sip_threshold_soft')).toHaveValue('8')
    expect(field('sip_threshold_soft')).not.toBeInvalid()
    await act(() => store.getState().chooseSensitivityScope('game'))
    expect(within(row('sip_threshold_soft')).queryByRole('alert')).toBeNull()
    expect(field('sip_threshold_soft')).toHaveValue('8')
  })

  it('leaving the editor with a controller change waiting sends it at once, and to the controller', async () => {
    const { user, api, store } = await mountApp()
    await openTree(user)
    await act(() => store.getState().chooseSensitivityScope('controller'))
    const set = vi.spyOn(api, 'setPref')
    fireEvent.change(within(row('puff_maximum')).getByRole('slider'), { target: { value: '75' } })
    expect(set).not.toHaveBeenCalled()
    await goTo(user, es.nav.controller)
    expect(set).toHaveBeenCalledWith('puff_maximum', 75, 'controller')
  })

  it('opening another profile goes back to «This game»', async () => {
    const { user, store } = await mountApp()
    await openTree(user)
    await act(() => store.getState().chooseSensitivityScope('controller'))
    await goTo(user, es.nav.games)
    await user.click(await screen.findByRole('button', { name: /^El Faro del Norte/ }))
    await screen.findByRole('heading', { level: 1, name: 'El Faro del Norte' })
    expect(store.getState().sensitivityScope).toBe('game')
  })
})

describe('a row of the profile that is not valid', () => {
  it('is seen in its row in the words of the core, and «Reset» is the way out', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setBadPrefRow('sip_threshold', 'abc')
    const notice = await within(row('sip_threshold')).findByText(/La fila de este perfil dice «abc», que no vale/)
    expect(notice).toHaveTextContent(/el mando la ignora\.$/)
    expect(within(row('sip_threshold')).getByText(t.cannotBeUsed)).toBeInTheDocument()
    expect(field('sip_threshold')).toHaveValue('40')
    // The value comes from the controller, but «Reset» appears anyway: there is a row to remove.
    expect(origin('sip_threshold')).toBe(t.origin.controller)
    await user.click(reset('sip_threshold')!)
    await waitFor(() => expect(within(row('sip_threshold')).queryByText(t.cannotBeUsed)).toBeNull())
    expect(within(row('sip_threshold')).queryByText(/La fila de este perfil dice/)).toBeNull()
    expect(field('sip_threshold')).toHaveFocus()
  })

  it('the slider announces it: its description is the notice of the row', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setBadPrefRow('sip_threshold', 'abc')
    const notice = await within(row('sip_threshold')).findByText(/La fila de este perfil dice «abc»/)
    // Its description carries, besides where the value comes from, the whole notice.
    expect(within(row('sip_threshold')).getByRole('slider')).toHaveAccessibleDescription(expect.stringContaining(notice.textContent!))
    expect(within(row('sip_threshold')).getByRole('textbox')).toHaveAccessibleDescription(expect.stringContaining(notice.textContent!))
  })

  it('the bad row of a shared one, which has no row of its own, comes out apart with its name and its «Reset»', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setBadPrefRow('sip_puff_maximum', '500')
    const list = await screen.findByRole('group', { name: t.problemsWithoutRowTitle })
    expect(within(list).getByText(/Máximo \(sorbo y soplo\)/)).toBeInTheDocument()
    expect(within(list).getByText(/La fila de este perfil dice «500»/)).toBeInTheDocument()
    await user.click(within(list).getByRole('button', { name: 'Restablecer máximo (sorbo y soplo)' }))
    await waitFor(() => expect(screen.queryByRole('group', { name: t.problemsWithoutRowTitle })).toBeNull())
    // Focus is not lost: it moves to the block title.
    expect(screen.getByRole('heading', { level: 2, name: t.title })).toHaveFocus()
  })

  it('typing a new value in the bad row fixes it too', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setBadPrefRow('puff_maximum', 'x')
    await within(row('puff_maximum')).findByText(t.cannotBeUsed)
    await WRITE(user, 'puff_maximum', '80')
    await waitFor(() => expect(within(row('puff_maximum')).queryByText(t.cannotBeUsed)).toBeNull())
    expect(origin('puff_maximum')).toBe(t.origin.game)
  })

  it('in the scope of the controller it is not shown: it is a row of the profile', async () => {
    const { user, demo, store } = await mountApp()
    await openTree(user)
    demo.setBadPrefRow('sip_threshold', 'abc')
    await within(row('sip_threshold')).findByText(t.cannotBeUsed)
    await act(() => store.getState().chooseSensitivityScope('controller'))
    expect(within(row('sip_threshold')).queryByText(t.cannotBeUsed)).toBeNull()
  })
})

describe('where the value comes from is also read by the screen reader', () => {
  const slider = (name: string) => within(row(name)).getByRole('slider')
  const description = (el: HTMLElement) => el.getAttribute('aria-describedby')?.split(' ').map((id) => document.getElementById(id)?.textContent ?? '').join(' | ')

  it('the slider and the field carry it in their description: «From the controller», «Factory» and «From this game»', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    for (const el of [slider('sip_threshold'), field('sip_threshold')]) {
      expect(el).toHaveAccessibleDescription(expect.stringContaining(t.origin.controller))
    }
    await WRITE(user, 'sip_threshold', '45')
    await waitFor(() => expect(origin('sip_threshold')).toBe(t.origin.game))
    for (const el of [slider('sip_threshold'), field('sip_threshold')]) {
      expect(el).toHaveAccessibleDescription(expect.stringContaining(t.origin.game))
      expect(el).not.toHaveAccessibleDescription(expect.stringContaining(t.origin.controller))
    }
    demo.setState('searching')
    await waitFor(() => expect(origin('sip_threshold_soft')).toBe(t.origin.factory))
    expect(slider('sip_threshold_soft')).toHaveAccessibleDescription(expect.stringContaining(t.origin.factory))
    expect(field('sip_threshold_soft')).toHaveAccessibleDescription(expect.stringContaining(t.origin.factory))
  })

  it('the origin goes before the notice, and «Shared by sip and puff» is read too', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setBadPrefRow('sip_threshold', 'abc')
    await within(row('sip_threshold')).findByText(t.cannotBeUsed)
    const command = description(slider('sip_threshold'))!
    expect(command.indexOf(t.origin.controller)).toBeGreaterThanOrEqual(0)
    expect(command.indexOf(t.shared)).toBeGreaterThan(command.indexOf(t.origin.controller))
    expect(command.indexOf('La fila de este perfil dice')).toBeGreaterThan(command.indexOf(t.shared))
  })

  it('on the default value of the controller, it also says that this game has its own', async () => {
    const { user, store } = await mountApp()
    await openTree(user)
    await WRITE(user, 'sip_threshold', '50')
    await waitFor(() => expect(origin('sip_threshold')).toBe(t.origin.game))
    await act(() => store.getState().chooseSensitivityScope('controller'))
    for (const el of [slider('sip_threshold'), field('sip_threshold')]) {
      expect(el).toHaveAccessibleDescription(expect.stringContaining(t.origin.controller))
      expect(el).toHaveAccessibleDescription(expect.stringContaining(t.overridden('50 %')))
    }
  })

  it('axe finds nothing (every id that is cited exists)', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setBadPrefRow('sip_threshold', 'abc')
    await within(row('sip_threshold')).findByText(t.cannotBeUsed)
    const r = await axe.run(block(), { rules: { 'color-contrast': { enabled: false } } })
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(' | ')}`)).toEqual([])
    for (const el of [...block().querySelectorAll('[aria-describedby]')]) {
      for (const id of el.getAttribute('aria-describedby')!.split(' ')) expect(document.getElementById(id), `${id} cited by ${el.tagName}`).not.toBeNull()
    }
  })
})

describe('a problem that is not of a row of this game (thresholds that do not fit)', () => {
  const clash = CONTROLLER_HARD_CLASH

  it('does not offer «Reset» (there is nothing own to remove), says what to do and the problem stays in view', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setPrefProblem('sip_threshold', clash)
    await within(row('sip_threshold')).findByText(t.cannotBeUsed)
    expect(origin('sip_threshold')).toBe(t.origin.controller)
    // The core says `problem_is_row_level: false`: the interface does not deduce it from there being a problem.
    expect(reset('sip_threshold')).toBeNull()
    const notice = within(row('sip_threshold')).getByText(t.noGameRow('umbral del sorbo fuerte'))
    // It says where it is fixed: by typing another value here or in the controller's default value.
    expect(notice).toHaveTextContent(t.origin.controller)
    expect(within(row('sip_threshold')).getByText(t.cannotBeUsed)).toBeInTheDocument()
  })

  it('with the value already from this game there is a row to remove, and the notice is not needed', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setPrefProblem('sip_threshold', clash)
    await within(row('sip_threshold')).findByText(t.cannotBeUsed)
    await WRITE(user, 'sip_threshold', '60')
    await waitFor(() => expect(origin('sip_threshold')).toBe(t.origin.game))
    expect(reset('sip_threshold')).not.toBeNull()
    expect(within(row('sip_threshold')).queryByText(t.noGameRow('umbral del sorbo fuerte'))).toBeNull()
  })

  it('a bad row of the game can be removed, even if the value comes from the controller', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setBadPrefRow('sip_threshold', 'abc')
    await within(row('sip_threshold')).findByText(t.cannotBeUsed)
    expect(reset('sip_threshold')).not.toBeNull()
    expect(within(row('sip_threshold')).queryByText(t.noGameRow('umbral del sorbo fuerte'))).toBeNull()
    await user.click(reset('sip_threshold')!)
    await waitFor(() => expect(within(row('sip_threshold')).queryByText(t.cannotBeUsed)).toBeNull())
    expect(within(row('sip_threshold')).queryByRole('status')).toBeNull()
  })

  it('in the list of the shared ones the controller cannot meet, there is no button either and it says what to do', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setPrefProblem('sip_puff_maximum', clash)
    const list = await screen.findByRole('group', { name: t.problemsWithoutRowTitle })
    expect(within(list).queryByRole('button', { name: 'Restablecer máximo (sorbo y soplo)' })).toBeNull()
    expect(within(list).getByText(t.noGameRow('máximo (sorbo y soplo)'))).toBeInTheDocument()
  })

  it('in the list, the button appears as soon as the problem becomes one of a row', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setPrefProblem('sip_puff_maximum', clash)
    const list = await screen.findByRole('group', { name: t.problemsWithoutRowTitle })
    demo.setBadPrefRow('sip_puff_maximum', '500')
    await within(list).findByRole('button', { name: 'Restablecer máximo (sorbo y soplo)' })
    expect(within(list).queryByText(t.noGameRow('máximo (sorbo y soplo)'))).toBeNull()
  })
})

describe('«Reset» that finds nothing to remove (the view offered it and the core had nothing)', () => {
  // With the `problem_is_row_level` data this no longer comes from a string problem; it stays for a view that arrives late.
  const nothingToReset = (api: Awaited<ReturnType<typeof mountApp>>['api']) =>
    vi.spyOn(api, 'resetPref').mockImplementation(async () => (await api.view())!)

  it('it is not left inert: it says there is nothing own to remove and what to do, and the problem stays in view', async () => {
    const { user, demo, api } = await mountApp()
    await openTree(user)
    demo.setBadPrefRow('sip_threshold', 'abc')
    await within(row('sip_threshold')).findByText(t.cannotBeUsed)
    const remove = nothingToReset(api)
    await user.click(reset('sip_threshold')!)
    await waitFor(() => expect(remove).toHaveBeenCalledWith('sip_threshold', 'game'))
    const notice = await within(row('sip_threshold')).findByRole('status')
    expect(notice).toHaveTextContent(t.noRowToRemove('umbral del sorbo fuerte'))
    expect(notice).toHaveTextContent(t.origin.controller)
    expect(within(row('sip_threshold')).getByText(t.cannotBeUsed)).toBeInTheDocument()
    expect(field('sip_threshold')).toHaveFocus()
  })

  it('the notice is removed on changing the value of the row', async () => {
    const { user, demo, api } = await mountApp()
    await openTree(user)
    demo.setBadPrefRow('sip_threshold', 'abc')
    await within(row('sip_threshold')).findByText(t.cannotBeUsed)
    const remove = nothingToReset(api)
    await user.click(reset('sip_threshold')!)
    await within(row('sip_threshold')).findByRole('status')
    remove.mockRestore()
    await WRITE(user, 'sip_threshold', '60')
    await waitFor(() => expect(within(row('sip_threshold')).queryByRole('status')).toBeNull())
  })

  it('an earlier notice is removed on pressing again: if the core now refuses, only the error is left', async () => {
    const { user, demo, api } = await mountApp()
    await openTree(user)
    demo.setBadPrefRow('sip_threshold', 'abc')
    await within(row('sip_threshold')).findByText(t.cannotBeUsed)
    const remove = nothingToReset(api)
    await user.click(reset('sip_threshold')!)
    await within(row('sip_threshold')).findByRole('status')
    remove.mockRejectedValue({ kind: 'profile', text: 'the row cannot be removed', cause: { kind: 'unknown_setting', name: 'x' } })
    await user.click(reset('sip_threshold')!)
    expect(await within(row('sip_threshold')).findByRole('alert')).toHaveTextContent(es.errors.cause.unknownSetting('x'))
    expect(within(row('sip_threshold')).queryByRole('status')).toBeNull()
  })

  it('in the list of the shared ones it says so too, and the notice is not needed if the problem changes', async () => {
    const { user, demo, api } = await mountApp()
    await openTree(user)
    demo.setBadPrefRow('sip_puff_maximum', '500')
    const list = await screen.findByRole('group', { name: t.problemsWithoutRowTitle })
    nothingToReset(api)
    await user.click(within(list).getByRole('button', { name: 'Restablecer máximo (sorbo y soplo)' }))
    expect(await within(list).findByRole('status')).toHaveTextContent(t.noRowToRemove('máximo (sorbo y soplo)'))
    // The problem remains: the list does not disappear, and focus stays on the button (it does not jump to the title as when it ends).
    expect(screen.getByRole('group', { name: t.problemsWithoutRowTitle })).toBeInTheDocument()
    expect(within(list).getByRole('button', { name: 'Restablecer máximo (sorbo y soplo)' })).toHaveFocus()
    demo.setBadPrefRow('sip_puff_maximum', '600')
    await waitFor(() => expect(within(list).queryByRole('status')).toBeNull())
  })
})

describe('an imported profile brings its own sensitivity', () => {
  it('shows it as «From this game» and «Reset» removes what it brings', async () => {
    const { user, store } = await mountApp()
    // The demo's imported profile brings `sip_puff_threshold_soft = 15`: the sip-and-puff common one.
    await goTo(user, es.nav.games)
    await clickImport({ user, store })
    await screen.findByRole('heading', { level: 2, name: es.importExport.reportTitle })
    await goTo(user, es.nav.editor)
    expect(origin('sip_threshold_soft')).toBe(t.origin.game)
    expect(field('sip_threshold_soft')).toHaveValue('15')
    expect(origin('puff_threshold_soft')).toBe(t.origin.game)
    const button = reset('sip_threshold_soft')!
    expect(button).toHaveAccessibleName('Restablecer umbral suave (sorbo y soplo)')
    await user.click(button)
    await waitFor(() => expect(field('sip_threshold_soft')).toHaveValue('8'))
    expect(origin('sip_threshold_soft')).toBe(t.origin.controller)
  })
})

describe('the mock-up panel', () => {
  it('«Bad row in the hard sip threshold» sets and removes the notice, and it is only possible with an open profile', async () => {
    const platform = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
    const user = userEvent.setup()
    render(<App platform={platform} demoPanel />)
    await screen.findAllByText(es.shortStatus.connected)
    await user.click(screen.getByRole('button', { name: es.demo.show }))
    const panel = await screen.findByRole('complementary', { name: es.demo.title })
    const button = within(panel).getByRole('button', { name: es.demo.badRow })
    expect(button).toBeDisabled()
    await user.click(screen.getByRole('button', { name: es.demo.hide }))
    await openTree(user)
    await user.click(screen.getByRole('button', { name: es.demo.show }))
    const open = within(await screen.findByRole('complementary', { name: es.demo.title })).getByRole('button', {
      name: es.demo.badRow,
    })
    expect(open).toBeEnabled()
    await user.click(open)
    await within(row('sip_threshold')).findByText(t.cannotBeUsed)
    expect(open).toHaveAttribute('aria-pressed', 'true')
    await user.click(open)
    await waitFor(() => expect(within(row('sip_threshold')).queryByText(t.cannotBeUsed)).toBeNull())
  })
})

describe('accessibility of the block', () => {
  const withoutContrast = { rules: { 'color-contrast': { enabled: false } } }

  it('axe finds nothing in the scope of the game', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await WRITE(user, 'sip_threshold_soft', '12')
    await waitFor(() => expect(reset('sip_threshold_soft')).not.toBeNull())
    const r = await axe.run(block(), withoutContrast)
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(' | ')}`)).toEqual([])
  })

  it('axe finds nothing in the scope of the controller', async () => {
    const { user, store } = await mountApp()
    await openTree(user)
    await act(() => store.getState().chooseSensitivityScope('controller'))
    await WRITE(user, 'sip_threshold', '45')
    await waitFor(() => expect(reset('sip_threshold')).not.toBeNull())
    const r = await axe.run(block(), withoutContrast)
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(' | ')}`)).toEqual([])
  })

  it('axe finds nothing with the «there is no own row to remove» notice in view, in the row and in the list', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setPrefProblem('sip_threshold', CONTROLLER_HARD_CLASH)
    demo.setPrefProblem('sip_puff_maximum', MAXIMUM_ABOVE)
    await within(row('sip_threshold')).findByText(t.cannotBeUsed)
    const list = await screen.findByRole('group', { name: t.problemsWithoutRowTitle })
    expect(within(row('sip_threshold')).getByText(t.noGameRow('umbral del sorbo fuerte'))).toBeInTheDocument()
    expect(within(list).getByText(t.noGameRow('máximo (sorbo y soplo)'))).toBeInTheDocument()
    const r = await axe.run(block(), withoutContrast)
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(' | ')}`)).toEqual([])
  })

  it('axe finds nothing with a bad row in view', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setBadPrefRow('sip_threshold', 'abc')
    demo.setBadPrefRow('sip_puff_maximum', '500')
    await within(row('sip_threshold')).findByText(t.cannotBeUsed)
    const r = await axe.run(block(), withoutContrast)
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(' | ')}`)).toEqual([])
  })
})

describe('travel per direction and options of the block', () => {
  it('the mouse curve and the dead-zone shape (in «Advanced») are drop-downs, not sliders', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await openJoystickAdvanced(user)
    const curve = within(row('mouse_response_curve')).getByRole('combobox')
    expect([...curve.querySelectorAll('option')].map((o) => o.textContent)).toEqual(t.options.mouse_response_curve)
    const shape = within(row('joystick_dead_zone_shape')).getByRole('combobox')
    expect(shape).toHaveValue('1')
    expect(within(row('mouse_response_curve')).queryByRole('slider')).toBeNull()
  })

  it('lights, sound and outputs: the brightness is adjusted, the outputs are drop-downs and the volume is adjusted too', async () => {
    const { user } = await mountApp()
    await openTree(user)
    expect(within(row('brightness')).getByRole('slider')).toBeEnabled()
    // The outputs live in the «Output jack» group of «Advanced».
    await goTo(user, es.nav.advanced)
    await screen.findByRole('heading', { level: 2, name: 'Tubo izquierdo' })
    await openAdvancedGroup(user, es.advanced.outputJack)
    for (const n of ['digital_out_1', 'digital_out_2'] as const) {
      const sel = within(row(n)).getByRole('combobox')
      expect([...sel.querySelectorAll('option')].map((o) => o.textContent)).toEqual(t.options[n])
    }
    await goTo(user, es.nav.editor)
    expect(within(row('volume')).getByRole('slider')).toBeEnabled()
  })

  it('with the «Up and down» link, changing a gain copies the value to the other and does not touch the side ones', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await openJoystickAdvanced(user)
    await user.selectOptions(screen.getByRole('combobox', { name: t.link }), 'vertical')
    const left = field('deflection_multiplier_left')
    const before = (left as HTMLInputElement).value
    await WRITE(user, 'deflection_multiplier_up', '210')
    await waitFor(() => expect(field('deflection_multiplier_down')).toHaveValue('210'))
    expect(field('deflection_multiplier_left')).toHaveValue(before)
  })

  it('with no link, each gain goes its own way', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await openJoystickAdvanced(user)
    const down = (field('deflection_multiplier_down') as HTMLInputElement).value
    await WRITE(user, 'deflection_multiplier_up', '220')
    await waitFor(() => expect(field('deflection_multiplier_up')).toHaveValue('220'))
    expect(field('deflection_multiplier_down')).toHaveValue(down)
  })
})
