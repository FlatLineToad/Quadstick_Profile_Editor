// The editor shows the controller of the open profile's platform: the DualSense in a PS5 profile, the Switch 2 Pro in a
// Switch one, and the Xbox one otherwise; with its photo, the names of its buttons and, for screen readers, its title and
// its help (on screen the card only says «Asignación de botones»: the owner, 2026-12-11).
import { act, cleanup, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { GamePlatform } from '@/api/generated/GamePlatform'
import { es } from '@/i18n/catalogs/es'
import { mountApp, openTree, startOnXbox } from './helpers'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

/** Gives the open profile's game card the platform `platform`, as if it had been set in «Datos del perfil». */
function setPlatform(app: Awaited<ReturnType<typeof mountApp>>, platform: GamePlatform) {
  act(() =>
    app.store.setState((s) => ({
      games: s.games?.map((g) => (g.file !== null && g.file.toLowerCase() === s.openProfile?.toLowerCase() ? { ...g, platform } : g)) ?? null,
    })),
  )
}

const buttonNames = (group: HTMLElement) => within(group).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? '')
/** Some button of the map is named `name`, with or without its action («L2 - aim: …», «L1: …»). */
const named = (names: readonly string[], name: string) => names.some((n) => n.startsWith(`${name}:`) || n.startsWith(`${name} - `))

describe('the controller the game sees, by the profile’s platform', () => {
  it('a PC game shows the Xbox controller', async () => {
    startOnXbox()
    const app = await mountApp()
    await openTree(app.user)
    setPlatform(app, 'pc')
    const map = screen.getByRole('group', { name: es.xboxController.title })
    expect(map.getAttribute('data-controller')).toBe('xbox')
    expect(within(screen.getByRole('group', { name: es.deviceView.drawing })).getByRole('button', { name: es.deviceView.xbox })).toBeTruthy()
    // The card keeps one title on both drawings, and the map's help is its description, not a paragraph on screen.
    expect(screen.getByRole('heading', { level: 2, name: es.deviceView.title })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: es.xboxController.title })).toBeNull()
    expect(map).toHaveAccessibleDescription(es.xboxController.help)
    const card = map.closest('section')!
    expect([...card.querySelectorAll('p:not(.sr-only)')].some((p) => p.textContent?.includes(es.xboxController.help))).toBe(false)
  })

  it('a PS5 game shows the DualSense, with ✕ ○ □ △ and L1/L2', async () => {
    startOnXbox()
    const app = await mountApp()
    await openTree(app.user)
    setPlatform(app, 'ps5')
    const c = es.gameControllers.dualsense
    const map = screen.getByRole('group', { name: c.title })
    expect(map.getAttribute('data-controller')).toBe('dualsense')
    expect(within(screen.getByRole('group', { name: es.deviceView.drawing })).getByRole('button', { name: c.name })).toBeTruthy()
    const names = buttonNames(map)
    for (const s of ['A', 'B', 'X', 'Y', 'left_bumper', 'right_trigger'] as const) {
      expect(named(names, c.outputs[s]!), s).toBe(true)
    }
    expect(map.textContent).toContain('✕')
    expect(map.textContent).toContain('L1')
  })

  it('a Switch game shows the Switch 2 Pro, with its buttons by position and, for screen readers, the note that says so', async () => {
    startOnXbox()
    const app = await mountApp()
    await openTree(app.user)
    setPlatform(app, 'switch')
    const c = es.gameControllers.switch
    const map = screen.getByRole('group', { name: c.title })
    expect(map.getAttribute('data-controller')).toBe('switch')
    expect(map).toHaveAccessibleDescription(`${c.note} ${es.xboxController.help}`)
    const names = buttonNames(map)
    expect(named(names, 'ZL')).toBe(true)
    expect(named(names, c.outputs.guide!)).toBe(true)
    expect(named(names, 'B')).toBe(true)
  })
})
