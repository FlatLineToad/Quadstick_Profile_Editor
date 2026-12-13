import '@testing-library/jest-dom/vitest'
// With no controller, the Controller screen said the same thing five times and in two tones at once («Buscando el
// mando…» and «No hay ningún mando conectado»). In what can be fixed with the texts: the sidebar says two words («Sin
// mando») in the same tone as the notice, and the explanation («Enchúfalo por USB…») no longer drags a second sentence that also repeated the
// notice from other screens.
import { act, cleanup, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { goTo, mountApp } from './helpers'

afterEach(cleanup)

describe('with no controller, the news is said once and in a single tone (G-17)', () => {
  it('in es.ts the sidebar says «Sin mando» and the notice a single sentence about what to do', () => {
    expect(es.shortStatus.searching).toBe('Sin mando')
    expect(es.controllerNotice.searching.title).toBe('No hay ningún mando conectado')
    expect(es.controllerNotice.searching.text).toBe('Enchúfalo por USB y la app lo encontrará sola.')
  })

  it('on the Controller screen «Buscando» appears nowhere: it is a final state with the same tone everywhere', async () => {
    const { user, demo } = await mountApp()
    await act(async () => demo.setState('searching'))
    await goTo(user, es.nav.controller)
    const lateral = screen.getByRole('complementary', { hidden: true }) ?? document.body
    expect(within(lateral).getAllByText(es.shortStatus.searching).length).toBeGreaterThanOrEqual(1)
    expect(document.body.textContent).not.toMatch(/Buscando el mando/)
    expect(screen.getAllByText(es.controllerNotice.searching.title).length).toBeGreaterThanOrEqual(1)
  })

  it('«Mientras tanto se pueden editar perfiles…» is no longer repeated with the sentence about plugging in the controller', async () => {
    const { user, demo } = await mountApp()
    await act(async () => demo.setState('searching'))
    await goTo(user, es.nav.controller)
    expect(document.body.textContent).not.toMatch(/Mientras tanto se pueden editar perfiles/)
  })
})
