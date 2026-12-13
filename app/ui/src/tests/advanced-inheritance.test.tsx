// «Avanzado» and sensitivity inheritance. The core gives the origin «General» to everything that comes
// from the sensitivity: the profile's row or, if there is none, `prefs.csv` (the controller's default value). The screen's
// legend has to say so in those words, and the «General» value in «Avanzado» has to follow whatever is changed in the
// Editor, whether in the game or in the controller's default value.
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { openTree, openAdvancedGroup, goTo, mountApp } from './helpers'

afterEach(() => cleanup())

const editorField = (pref: string) => document.querySelector<HTMLInputElement>(`[data-sensitivity="${pref}"] input[type="text"]`)!
const advancedField = (name: string) => screen.getByRole('textbox', { name: `${name}: valor` })

async function writeInEditor(user: Awaited<ReturnType<typeof mountApp>>['user'], pref: string, text: string) {
  await user.clear(editorField(pref))
  await user.type(editorField(pref), `${text}{Enter}`)
}

describe('«From the sensitivity» in «Advanced»', () => {
  it('the reset of «Advanced» says what the values go back to: the sensitivity (of this game or of the controller) or factory', () => {
    for (const t of [es.dialogs.reset.allText(0), es.dialogs.reset.allText(2), es.dialogs.reset.groupText(1)]) {
      expect(t, t).toMatch(/sensibilidad \(la de este juego o, si no la define, la del mando\)/)
      expect(t, t).not.toMatch(/preferencias/)
    }
  })

  it('a «From the sensitivity» value follows the sensitivity of this game and, with no own row, that of the controller', async () => {
    const { user, store } = await mountApp()
    await openTree(user)
    // The advanced joystick's dead zone comes from the sensitivity's dead zone / travel (8 / 25 = 0.32).
    await goTo(user, es.nav.advanced)
    await openAdvancedGroup(user, 'Joystick')
    const zone = () => advancedField('Zona muerta')
    expect(zone()).toHaveValue('0,32')
    expect(within(zone().closest('li')!).getByText(es.advanced.origin.general)).toBeVisible()

    // The game defines its own: 12 / 25 = 0.48, and it is still «General» (it is not an own «Avanzado» setting).
    // The dead-zone row of the sensitivity now lives in this same «Joystick» group.
    await writeInEditor(user, 'joystick_deflection_minimum', '12')
    await waitFor(() => expect(document.querySelector('[data-sensitivity="joystick_deflection_minimum"] [data-origin]')).toHaveTextContent(es.sensitivity.block.origin.game))
    await goTo(user, es.nav.editor)
    await goTo(user, es.nav.advanced)
    await openAdvancedGroup(user, 'Joystick')
    await waitFor(() => expect(zone()).toHaveValue('0,48'))
    expect(within(zone().closest('li')!).getByText(es.advanced.origin.general)).toBeVisible()
    expect(within(zone().closest('li')!).queryByText(es.advanced.origin.own)).toBeNull()

    // With no own row in the game, the change of the controller's default value shows all the same: 4 / 25 = 0.16.
    await user.click(screen.getByRole('button', { name: /Restablecer recorrido mínimo del joystick/i }))
    await waitFor(() => expect(document.querySelector('[data-sensitivity="joystick_deflection_minimum"] [data-origin]')).toHaveTextContent(es.sensitivity.block.origin.controller))
    await act(async () => {
      await store.getState().schedulePref('joystick_deflection_minimum', 4, 'controller')
    })
    await goTo(user, es.nav.editor)
    await goTo(user, es.nav.advanced)
    await openAdvancedGroup(user, 'Joystick')
    await waitFor(() => expect(zone()).toHaveValue('0,16'))
    expect(within(zone().closest('li')!).getByText(es.advanced.origin.general)).toBeVisible()
  })
})
