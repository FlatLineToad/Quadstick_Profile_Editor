// The field for typing a threshold's value: it lives next to the slider and the «−»/«+», the three
// are kept up to date with each other, and the core judges what is typed the same as what is moved.
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { openTree, openAdvancedGroup, goTo, mountApp } from './helpers'

afterEach(() => cleanup())

/** The soft-gesture wait is a row of the «Joystick» group of «Advanced». */
const goToDelay = async (user: Awaited<ReturnType<typeof mountApp>>['user']) => {
  await goTo(user, es.nav.advanced)
  await screen.findByRole('heading', { level: 2, name: 'Tubo izquierdo' })
  await openAdvancedGroup(user, 'Joystick')
}

const softSipField = () => screen.getByRole('textbox', { name: 'Umbral del sorbo suave: valor' })
const sliderSoftSip = () => screen.getByRole('slider', { name: /^Umbral del sorbo suave$/ })

describe('the numeric field of a threshold in the editor', () => {
  it('typing a value with the keyboard and pressing Enter tries it on the controller and moves the slider', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    const set = vi.spyOn(api, 'setPref')
    await user.clear(softSipField())
    await user.type(softSipField(), '12{Enter}')
    // Nothing is sent until confirmed, and then only once.
    await waitFor(() => expect(set).toHaveBeenCalledTimes(1))
    expect(set).toHaveBeenCalledWith('sip_threshold_soft', 12, 'game')
    await waitFor(() => expect(sliderSoftSip()).toHaveValue('12'))
    expect(softSipField()).toHaveValue('12')
    // And it is an unsaved change, like any other.
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).toBeEnabled())
  })

  it('the field moves when the slider is moved and when «+» is pressed', async () => {
    const { user } = await mountApp()
    await openTree(user)
    expect(softSipField()).toHaveValue('8')
    fireEvent.change(sliderSoftSip(), { target: { value: '15' } })
    expect(softSipField()).toHaveValue('15')
    const name = es.sensitivity.controlAria(es.sensitivity.sip, es.sensitivity.levels.soft)
    await user.click(screen.getByRole('button', { name: es.sensitivity.raise(name) }))
    expect(softSipField()).toHaveValue('16')
    expect(sliderSoftSip()).toHaveValue('16')
  })

  it('what was typed and the core rejects stays with its message; the slider does not move and Escape removes it', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await user.clear(softSipField())
    // 39 leaves the soft one one point from the hard one (40): the core asks for two.
    await user.type(softSipField(), '39{Enter}')
    // The same words also go to the log, which is on screen (D-10: every error is noted): the alert is the one with the role.
    const alert = await screen.findByText(/El umbral suave del sorbo \(39\) tiene que quedar/, { selector: '[role="alert"]' })
    expect(alert).toHaveAttribute('role', 'alert')
    expect(softSipField()).toBeInvalid()
    expect(softSipField()).toHaveValue('39')
    expect(softSipField().getAttribute('aria-describedby')).toContain(alert.id)
    expect(sliderSoftSip()).toHaveValue('8')
    // The rest of the screen keeps working: another slider can be moved.
    fireEvent.change(screen.getByRole('slider', { name: /^Umbral del soplo fuerte$/ }), { target: { value: '45' } })
    expect(screen.getByRole('textbox', { name: 'Umbral del soplo fuerte: valor' })).toHaveValue('45')
    await user.click(softSipField())
    await user.keyboard('{Escape}')
    expect(softSipField()).toHaveValue('8')
    expect(softSipField()).not.toBeInvalid()
  })

  it('a value out of range says so with the label of the row and the range that is seen, not with the internal name', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await user.clear(softSipField())
    await user.type(softSipField(), '500{Enter}')
    // The row says «From 5 to 100 %», and the message talks about «Soft sip threshold», not «sip_threshold_soft» nor «0».
    expect(await screen.findByText('500 no vale para «Umbral del sorbo suave»: tiene que estar entre 5 y 100 %.')).toBeInTheDocument()
    expect(sliderSoftSip()).toHaveValue('8')
  })

  it('the ↑ and ↓ arrows change one step and apply it', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    const set = vi.spyOn(api, 'setPref')
    await user.click(softSipField())
    await user.keyboard('{ArrowUp}')
    await waitFor(() => expect(set).toHaveBeenLastCalledWith('sip_threshold_soft', 9, 'game'))
    await waitFor(() => expect(sliderSoftSip()).toHaveValue('9'))
    await user.keyboard('{ArrowDown}{ArrowDown}')
    await waitFor(() => expect(set).toHaveBeenLastCalledWith('sip_threshold_soft', 7, 'game'))
  })

  it('if the slider moves before what was typed is applied, the field shows the value of the slider', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    const set = vi.spyOn(api, 'setPref')
    await user.clear(softSipField())
    await user.type(softSipField(), '12{Enter}')
    // What was typed waits its 150 ms; before it goes out, the slider jumps to another point and overrides it.
    fireEvent.change(sliderSoftSip(), { target: { value: '20' } })
    await waitFor(() => expect(set).toHaveBeenCalledTimes(1))
    expect(set).toHaveBeenCalledWith('sip_threshold_soft', 20, 'game')
    await waitFor(() => expect(sliderSoftSip()).toHaveValue('20'))
    expect(softSipField()).toHaveValue('20')
  })

  it('the milliseconds of the delay are typed as integers, with their unit and their range in view', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    await goToDelay(user)
    const set = vi.spyOn(api, 'setPref')
    const field = screen.getByRole('textbox', { name: 'Espera del gesto suave: valor' })
    expect(field).toHaveValue('1300')
    const cell = field.closest('div')!.parentElement!
    expect(within(cell).getByText('ms')).toBeVisible()
    expect(within(cell).getByText('De 100 a 3000 ms')).toBeVisible()
    await user.clear(field)
    await user.type(field, '1500{Enter}')
    await waitFor(() => expect(set).toHaveBeenCalledWith('sip_puff_delay_soft', 1500, 'game'))
    // A decimal is not valid in an integer.
    await user.clear(field)
    await user.type(field, '1500,5{Enter}')
    expect(await screen.findByText(/no es un número entero/)).toBeInTheDocument()
  })

  it('each threshold shows its unit and its range, not only in a title', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const field = softSipField()
    expect(field).toHaveAttribute('inputmode', 'numeric')
    const cell = field.closest('div')!.parentElement!
    expect(within(cell).getByText('%')).toBeVisible()
    expect(within(cell).getByText('De 5 a 100 %')).toBeVisible()
    expect(field).not.toHaveAttribute('title')
  })
})

// The milliseconds slider went 1 at a time with the arrows (1300 → 1303 with three presses; going through
// its range took 2900 presses), while «−» and «+» go 10 at a time. Now the slider carries the same step, and its value is on
// that step.
describe('the slider of «Soft gesture delay»', () => {
  const slider = () => document.querySelector<HTMLInputElement>('[data-sensitivity="sip_puff_delay_soft"] input[type="range"]')!

  it('goes 10 ms at a time, like «−» and «+»', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await goToDelay(user)
    expect(slider()).toHaveAttribute('step', '10')
    expect(slider()).toHaveAttribute('min', '100')
    expect(slider()).toHaveValue('1300')
  })

  it('with a typed value off the step (1303 ms), the slider goes to the nearest step and the field says what was typed', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    await goToDelay(user)
    const set = vi.spyOn(api, 'setPref')
    const field = screen.getByRole('textbox', { name: 'Espera del gesto suave: valor' })
    await user.clear(field)
    await user.type(field, '1303{Enter}')
    await waitFor(() => expect(set).toHaveBeenCalledWith('sip_puff_delay_soft', 1303, 'game'))
    await waitFor(() => expect(field).toHaveValue('1303'))
    expect(slider()).toHaveValue('1300')
    expect(slider()).toHaveAttribute('aria-valuetext', '1303 ms')
  })

  it('the thresholds in % still go 1 at a time', async () => {
    const { user } = await mountApp()
    await openTree(user)
    expect(sliderSoftSip()).toHaveAttribute('step', '1')
  })
})
