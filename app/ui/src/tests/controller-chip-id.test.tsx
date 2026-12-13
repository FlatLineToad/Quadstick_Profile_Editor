// @vitest-environment jsdom
//
// «Mando» → «Estado» → «Id del chip»: the chip's unique id (the USB serial number of its port), which tells one unit of a
// board from another (owner, 2026-11-30). It is the first row, right before «Placa», with the firmware B in use and in the
// rescue mode of the loader A, which gives the same id; it is not there when the system does not say it. The demo plays the
// core (`demo.ts`): its id is `E6614103E7452D2F`.
import { act, cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import type { ControllerState } from '@/api/generated/ControllerState'
import { goTo, mountApp } from './helpers'

afterEach(cleanup)

const c = es.controller
const LABEL = 'Id del chip'
const DEMO_ID = 'E6614103E7452D2F'

async function onController(before?: Parameters<typeof mountApp>[1]) {
  const app = await mountApp({}, before)
  await goTo(app.user, es.nav.controller)
  await screen.findByRole('heading', { level: 1, name: c.title })
  return app
}

const labels = () => [...document.querySelectorAll('section[aria-labelledby="controller-status"] dt')].map((dt) => dt.textContent)
const field = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling

describe('Mando: the chip id', () => {
  it('chip_id_is_shown_before_the_board', async () => {
    await onController()
    expect(c.chipId).toBe(LABEL)
    expect(labels().indexOf(LABEL)).toBe(labels().indexOf(c.board) - 1)
    expect(field(LABEL)).toHaveTextContent(DEMO_ID)
  })

  it('chip_id_is_shown_in_rescue_too', async () => {
    const { demo } = await onController()
    act(() => demo.setState('rescue'))
    await screen.findByText(c.inUseRescue('0.1.0'))
    expect(labels().indexOf(LABEL)).toBe(labels().indexOf(c.board) - 1)
    expect(field(LABEL)).toHaveTextContent(DEMO_ID)
  })

  it('no_chip_id_no_row', async () => {
    await onController((p) => {
      const real = p.api.controllerState.bind(p.api)
      vi.spyOn(p.api, 'controllerState').mockImplementation(async () => {
        const s = await real()
        return (s.kind === 'connected' ? { ...s, chip_id: null } : s) as ControllerState
      })
    })
    expect(labels()).toContain(c.board)
    expect(labels()).not.toContain(LABEL)
  })
})
