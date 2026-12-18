import '@testing-library/jest-dom/vitest'
// The behavior selector of a gesture in a button's panel: choose a function, type its parameters and see the
// profile with the `Function` cell the controller understands.
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { outputLabel } from '@/logic/labels'
import { es } from '@/i18n/catalogs/es'
import { openTree, makeAChange, mountApp, startOnXbox } from './helpers'

afterEach(() => cleanup())
// These tests work on the Xbox drawing; the editor opens on the mouthpiece unless the last choice was Xbox.
beforeEach(startOnXbox)

async function yPanel(user: Awaited<ReturnType<typeof mountApp>>['user']) {
  await openTree(user)
  await makeAChange(user)
  await user.click(screen.getByRole('group', { name: es.xboxController.title }).querySelector('[data-output="Y"]')!)
  return screen.getByRole('region', { name: outputLabel('Y').text })
}

/** The parameter boxes of the behavior: the panel also has the field with what the button does in the game and each gesture's note. */
const params = (panel: HTMLElement) => {
  const others = [
    within(panel).getByRole('textbox', { name: es.outputDetail.action }),
    ...within(panel).queryAllByRole('textbox', { name: (name) => name.startsWith(es.outputDetail.note) }),
  ]
  return within(panel).queryAllByRole('textbox').filter((b) => !others.includes(b))
}

/** The behavior of the gesture the test moves to Y; Y also has a tube combination in this profile, with its own. */
const BEHAVIOR = es.functions.labelAria('Soplo fuerte · tubo central')

describe('the behavior of a gesture', () => {
  it('it is chosen in the panel and the profile saves it with its parameters', async () => {
    const { user } = await mountApp()
    const panel = await yPanel(user)
    const selector = within(panel).getByRole('combobox', { name: BEHAVIOR })
    expect(selector).toHaveValue('normal')
    expect(params(panel)).toHaveLength(0)

    await user.selectOptions(selector, 'pulse')
    await waitFor(() => expect(within(panel).getByRole('combobox', { name: BEHAVIOR })).toHaveValue('pulse'))
    const [duration, howMany] = params(panel)
    expect(duration).toHaveAttribute('placeholder', '100')
    expect(howMany).toHaveAttribute('placeholder', '1')

    await user.type(duration, '300')
    await user.tab()
    await waitFor(() => expect(params(panel)[0]).toHaveValue('300'))
    expect(params(panel)[1]).toHaveValue('')
  })

  it('an out-of-range value is flagged and not sent', async () => {
    const { user } = await mountApp()
    const panel = await yPanel(user)
    await user.selectOptions(within(panel).getByRole('combobox', { name: BEHAVIOR }), 'less_than')
    await waitFor(() => expect(params(panel)).toHaveLength(1))
    const textbox = params(panel)[0]
    await user.type(textbox, '500')
    expect(textbox).toHaveAttribute('aria-invalid', 'true')
    expect(within(panel).getByText(es.functions.outOfRange(1, 100))).toBeInTheDocument()
    await user.tab()
    await waitFor(() => expect(params(panel)[0]).toHaveValue(''))
  })

  it('choosing «Toggle» explains it and then warns not to toggle in the game and in the profile at once', async () => {
    const { user } = await mountApp()
    const panel = await yPanel(user)
    expect(within(panel).queryByText(es.functions.toggleTwice)).toBeNull()
    await user.selectOptions(within(panel).getByRole('combobox', { name: BEHAVIOR }), 'toggle')
    const warning = await within(panel).findByText(es.functions.toggleTwice)
    // The explanation first, the warning right after it.
    expect(within(panel).getByText(es.functions.help.toggle).nextElementSibling).toBe(warning)
    // Another behaviour does not carry it.
    await user.selectOptions(within(panel).getByRole('combobox', { name: BEHAVIOR }), 'pulse')
    await waitFor(() => expect(within(panel).queryByText(es.functions.toggleTwice)).toBeNull())
  })

  it('going back to «Normal» removes the parameters', async () => {
    const { user } = await mountApp()
    const panel = await yPanel(user)
    await user.selectOptions(within(panel).getByRole('combobox', { name: BEHAVIOR }), 'repeat')
    await waitFor(() => expect(params(panel).length).toBeGreaterThan(0))
    await user.selectOptions(within(panel).getByRole('combobox', { name: BEHAVIOR }), 'normal')
    await waitFor(() => expect(params(panel)).toHaveLength(0))
  })
})
