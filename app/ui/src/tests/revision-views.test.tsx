// Each view of the open profile carries its revision (`ProfileView.revision`), which never goes back. The store keeps the
// newest one on screen: a view that comes late (the answer to «Probar en el mando», a `view` event) and is older than the
// one there is dropped. And an edit that names a mode or a row by its number sends the revision of the view it came from:
// if an edit ahead of it moved modes or rows, the core refuses it (`stale`) and the screen says so, instead of applying it
// to another mode or row. Over the demo, with the command on its way held back until the test lets it through.
import { cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '@/api/api'
import type { ProfileView } from '@/api/generated/ProfileView'
import { es } from '@/i18n/catalogs/es'
import { mountApp, openTree } from './helpers'

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
})

type App = Awaited<ReturnType<typeof mountApp>>

async function editor(): Promise<App> {
  const app = await mountApp()
  await openTree(app.user)
  return app
}

/** Holds back `command` of the demo until the function it gives is called; then it answers `answer()`, or as always. */
function hold(app: App, command: keyof Api, answer?: () => unknown) {
  const api = app.api as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
  const original = api[command].bind(app.api)
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  const sent = vi.spyOn(api, command).mockImplementation(async (...args: unknown[]) => {
    await held
    return answer ? answer() : original(...args)
  })
  return { release, sent }
}

/** What mode 1 sends with the centre-left hard puff, on screen. */
const leftCentrePuff = (view: ProfileView | null) =>
  view?.modes[0].rows.find((r) => r.inputs.length === 1 && r.inputs[0] === 'mp_left_center_puff')?.output ?? null

describe('the newest view stays on screen', () => {
  it('a view older than the one on screen, coming late, is dropped', async () => {
    const app = await editor()
    const s = () => app.store.getState()
    const older = s().view!
    // «Probar en el mando» answers with the view as it was before the edit below.
    const held = hold(app, 'tryOnController', () => older)
    const trying = s().tryOnController()
    await waitFor(() => expect(held.sent).toHaveBeenCalled())
    await s().assign(1, 'mp_left_center_puff', 'right_trigger')
    const edited = s().view!
    expect(edited.revision).toBeGreaterThan(older.revision)
    expect(leftCentrePuff(edited)).toBe('right_trigger')
    held.release()
    await trying
    expect(s().view).toBe(edited)
    expect(leftCentrePuff(s().view)).toBe('right_trigger')
  })

  it('a view of the same revision replaces the one on screen (what the controller runs can change with no edit)', async () => {
    const app = await editor()
    const s = () => app.store.getState()
    const now = s().view!
    const same = { ...now, on_controller: { kind: 'trying' as const } }
    const held = hold(app, 'tryOnController', () => same)
    const trying = s().tryOnController()
    held.release()
    await trying
    expect(s().view).toBe(same)
  })
})

describe('an edit that names a mode, sent after one that moved the modes, is refused', () => {
  it('a second «remove mode 2» asked for while the first is on its way removes nothing more and says why', async () => {
    const app = await editor()
    const s = () => app.store.getState()
    const one = s().view!.modes[0].name
    await s().addMode('Segundo')
    await s().addMode('Tercero')
    expect(s().view!.modes.map((m) => m.name)).toEqual([one, 'Segundo', 'Tercero'])
    const held = hold(app, 'removeMode')
    const first = s().removeMode(2)
    await waitFor(() => expect(held.sent).toHaveBeenCalledTimes(1))
    // A double activation: the same mode number, from the same view on screen.
    const second = s().removeMode(2)
    held.release()
    await first
    expect(await second).toBeNull()
    // Only «Segundo» went: «Tercero», which became mode 2, is still there.
    expect(s().view!.modes.map((m) => m.name)).toEqual([one, 'Tercero'])
    expect(await screen.findByText(es.errors.cause.grid.stale)).toBeTruthy()
  })
})
