// «Avanzado» and today's controller: firmware v1 reads none of the 58 settings,
// so the screen cannot take an own value as effective. A fixed notice says so while any setting is not applied
// (`ParamView.controller_applies`) and each setting with an own value shows the value the controller stays with (`on_controller`).
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { openTree, goTo, mountApp } from './helpers'

afterEach(() => cleanup())

type Fitted = Awaited<ReturnType<typeof mountApp>>

async function advancedOpen() {
  const fitted = await mountApp()
  await openTree(fitted.user)
  await goTo(fitted.user, es.nav.advanced)
  await screen.findByRole('heading', { level: 1, name: es.advanced.titleFor('Árbol de Cristal') })
  await screen.findByRole('heading', { level: 2, name: 'Joystick' })
  return fitted
}

async function openGroup(user: Fitted['user'], title: string): Promise<HTMLElement> {
  const details = screen.getByRole('heading', { level: 2, name: title }).closest('details')!
  if (!details.open) await user.click(within(details).getByText(title))
  return details
}

const field = (name: string) => screen.getByRole('textbox', { name: `${name}: valor` })

describe('«Advanced» and what the controller applies', () => {
  it('says, with nothing to touch, that the connected controller does not apply these settings yet', async () => {
    await advancedOpen()
    const notice = screen.getByRole('note', { name: es.advanced.notAppliedTitle })
    expect(within(notice).getByText(es.advanced.notApplied)).toBeVisible()
    // It adds no `h2` (those on this screen are the groups).
    expect(within(notice).queryByRole('heading')).toBeNull()
  })

  it('a setting with an own value says which value the controller stays with; those with no own value say nothing', async () => {
    const { user } = await advancedOpen()
    const group = await openGroup(user, 'Joystick')
    // With no own value: the controller and the profile match, so there is nothing to say in the row.
    expect(group.querySelectorAll('[data-not-applied]')).toHaveLength(0)
    const dz = field('Zona muerta')
    await user.clear(dz)
    await user.type(dz, '0,4{Enter}')
    await waitFor(() => expect(dz).toHaveValue('0,4'))
    // The profile says 0.4; the controller will keep 0.32, which comes from the sensitivity (the dead zone is the minimum divided by the maximum).
    const note = await waitFor(() => {
      const n = group.querySelector('[data-not-applied]')
      expect(n).not.toBeNull()
      return n as HTMLElement
    })
    expect(note).toHaveTextContent(es.advanced.notAppliedRow('0,32', es.advanced.origin.general))
    expect(group.querySelectorAll('[data-not-applied]')).toHaveLength(1)
  })

  it('a yes/no setting with an own value says so too, with «Yes» or «No»', async () => {
    const { user } = await advancedOpen()
    const group = await openGroup(user, 'Joystick')
    await user.click(within(group).getByRole('switch', { name: /Invertir el eje X/ }))
    const note = await waitFor(() => {
      const n = group.querySelector('[data-not-applied]')
      expect(n).not.toBeNull()
      return n as HTMLElement
    })
    // By factory default it is not inverted: the controller stays with «No».
    expect(note).toHaveTextContent(es.advanced.notAppliedRow(es.advanced.no, es.advanced.origin.factory))
  })

  it('resetting the setting removes the note', async () => {
    const { user } = await advancedOpen()
    const group = await openGroup(user, 'Joystick')
    const dz = field('Zona muerta')
    await user.clear(dz)
    await user.type(dz, '0,4{Enter}')
    await waitFor(() => expect(group.querySelector('[data-not-applied]')).not.toBeNull())
    await user.click(within(group).getByRole('button', { name: es.advanced.resetAria('Zona muerta') }))
    await waitFor(() => expect(group.querySelector('[data-not-applied]')).toBeNull())
  })
})
