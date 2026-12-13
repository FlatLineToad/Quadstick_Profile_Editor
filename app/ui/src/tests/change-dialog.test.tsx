// The dialogs that talk about what is not saved say WHAT is not: the profile, the controller's default
// values or both. Before, «Hay cambios sin guardar» always named the profile, even if only the controller's default value
// had been touched; and «No se puede guardar sin el mando» offered to export the profile without saying that that
// file does not carry the controller's values.
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import axe from 'axe-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { openTree, makeAChange, goTo, mountApp, clickStandalone } from './helpers'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const d = es.dialogs.switchProfile
const PROFILE = 'Árbol de Cristal'

type Fitted = Awaited<ReturnType<typeof mountApp>>

const field = (name: string) => document.querySelector<HTMLInputElement>(`[data-sensitivity="${name}"] input[type="text"]`)!
const write = async (user: Fitted['user'], name: string, text: string) => {
  await user.clear(field(name))
  await user.type(field(name), `${text}{Enter}`)
}
/** Changes the soft sip threshold of the controller's default value (does not touch the profile). */
async function changeController(user: Fitted['user'], store: Fitted['store']) {
  await act(() => store.getState().chooseSensitivityScope('controller'))
  await write(user, 'sip_threshold_soft', '12')
  await waitFor(() => expect(field('sip_threshold_soft')).toHaveValue('12'))
  await screen.findByText(es.changesBar.pending)
}
/** Goes to «Juegos» and asks to open another profile: with unsaved changes, it asks. */
async function requestOtherProfile(user: Fitted['user']) {
  await clickStandalone(user, 'Puff tests')
  return screen.findByRole('alertdialog', { name: d.title })
}

describe('«There are unsaved changes» says what is not saved', () => {
  it('only the profile: it names the profile, as always', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    const dialog = await requestOtherProfile(user)
    expect(within(dialog).getByText(d.text(PROFILE, true, false))).toBeVisible()
    expect(dialog).toHaveTextContent(`los cambios de «${PROFILE}».`)
    expect(dialog).not.toHaveTextContent(/valores del mando/)
  })

  it('only the controller values: it does not name the profile, which has not been touched', async () => {
    const { user, store } = await mountApp()
    await openTree(user)
    await changeController(user, store)
    const dialog = await requestOtherProfile(user)
    expect(within(dialog).getByText(d.text(PROFILE, false, true))).toBeVisible()
    expect(dialog).toHaveTextContent('los cambios de los valores del mando.')
    expect(dialog).not.toHaveTextContent(PROFILE)
  })

  it('both things: it names both', async () => {
    const { user, store } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    await changeController(user, store)
    const dialog = await requestOtherProfile(user)
    expect(dialog).toHaveTextContent(`los cambios de «${PROFILE}» y de los valores del mando.`)
  })

  it('an unsaved advanced setting and a controller value: it names both things', async () => {
    const { user, store } = await mountApp()
    await openTree(user)
    await changeController(user, store)
    await goTo(user, es.nav.advanced)
    await screen.findByRole('heading', { level: 2, name: 'Tubo izquierdo' })
    const joystick = screen.getByRole('heading', { level: 2, name: 'Joystick' }).closest('details')!
    if (!joystick.open) await user.click(within(joystick).getByText('Joystick'))
    const zone = screen.getByRole('textbox', { name: 'Zona muerta: valor' })
    await user.clear(zone)
    await user.type(zone, '0,4{Enter}')
    await waitFor(() => expect(within(zone.closest('li')!).getByText(es.advanced.origin.own)).toBeVisible())
    await clickStandalone(user, 'Puff tests')
    const dialog = await screen.findByRole('alertdialog', { name: d.title })
    expect(dialog).toHaveTextContent(`los cambios de «${PROFILE}» y de los valores del mando.`)
  })

  it('an own value of this game belongs to the profile, not to the controller', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await write(user, 'sip_threshold_soft', '12')
    await screen.findByText(es.changesBar.pending)
    const dialog = await requestOtherProfile(user)
    expect(dialog).toHaveTextContent(`los cambios de «${PROFILE}».`)
    expect(dialog).not.toHaveTextContent(/valores del mando/)
  })

  it('a controller that arrives later with its own values does not count as a change from here (16b M-1)', async () => {
    // The profile is edited with no controller and a controller arrives with a `prefs.csv` that is not the factory one: the only thing unsaved is the
    // profile. The interface compared with its copy of what was saved and read the controller's values as an own change.
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setState('searching')
    await screen.findAllByText(es.shortStatus.searching)
    await makeAChange(user)
    demo.setState('connected')
    await screen.findAllByText(es.shortStatus.connected)
    const dialog = await requestOtherProfile(user)
    expect(within(dialog).getByText(d.text(PROFILE, true, false))).toBeVisible()
    expect(dialog).toHaveTextContent(`los cambios de «${PROFILE}».`)
    expect(dialog).not.toHaveTextContent(/valores del mando/)
  })

  it('«Go back» leaves things as they were and axe finds nothing in the dialog', async () => {
    const { user, store } = await mountApp()
    await openTree(user)
    await changeController(user, store)
    const dialog = await requestOtherProfile(user)
    const r = await axe.run(dialog, { rules: { 'color-contrast': { enabled: false } } })
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80)).join(' | ')}`)).toEqual([])
    await user.click(within(dialog).getByRole('button', { name: d.goBack }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(screen.getByText(es.changesBar.pending)).toBeVisible()
  })
})

describe('«Save without the controller?» warns of what the PC and the exported file do not carry', () => {
  const save = () => screen.getByRole('button', { name: es.changesBar.save })

  it('with profile and controller values changed, it says the controller values go neither to the PC nor in the file', async () => {
    const { user, demo, store } = await mountApp()
    await openTree(user)
    demo.setState('searching')
    await makeAChange(user)
    await changeController(user, store)
    await user.click(save())
    const dialog = await screen.findByRole('alertdialog', { name: es.dialogs.noController.title })
    expect(within(dialog).getByText(es.dialogs.noController.controllerValues)).toBeVisible()
    expect(es.dialogs.noController.controllerValues).toMatch(/no van al PC ni al fichero/)
    expect(within(dialog).getByRole('button', { name: es.dialogs.noController.savePc })).toBeVisible()
  })

  it('with only controller values changed, there is nothing for the PC: it says they need the controller', async () => {
    const { user, demo, store } = await mountApp()
    await openTree(user)
    demo.setState('searching')
    await changeController(user, store)
    expect(screen.getByText(es.changesBar.pendingControllerValuesWithoutController)).toBeVisible()
    await user.click(save())
    const dialog = await screen.findByRole('alertdialog', { name: es.dialogs.noController.onlyControllerTitle })
    expect(within(dialog).getByText(es.dialogs.noController.onlyControllerText)).toBeVisible()
    expect(within(dialog).queryByRole('button', { name: es.dialogs.noController.savePc })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: es.dialogs.noController.export })).toBeNull()
  })

  it('with profile changes only it does not say so: the file carries everything', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    demo.setState('searching')
    await makeAChange(user)
    await user.click(save())
    const dialog = await screen.findByRole('alertdialog', { name: es.dialogs.noController.title })
    expect(within(dialog).queryByText(es.dialogs.noController.controllerValues)).toBeNull()
  })
})
