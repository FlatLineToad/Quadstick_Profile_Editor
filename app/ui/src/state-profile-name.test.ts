// @vitest-environment jsdom
//
// Smoke-test finding on the merge branch: after reloading the interface with a profile open, the Editor's title said «Bad.csv» instead of «Bad».
// Cause: a local function `fileName` (the file without its folder, for error messages) was added inside `createAppStore`
// with the same name as the exported one («Okami_HD.csv» → «Okami HD»), which it shadowed: the profile name derived from a file
// (on start-up, on changing folder) became the whole file name.
import { describe, expect, it } from 'vitest'
import { createDemo } from '@/api/demo'
import { createAppStore, fileName } from '@/state'
import { createTelemetrySource } from '@/logic/telemetry'

function newStore(p: ReturnType<typeof createDemo>) {
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  return createAppStore(p, source)
}

describe('the profile name derived from its file', () => {
  it('`fileName` drops the extension and turns underscores into spaces', () => {
    expect(fileName('Okami_HD.csv')).toBe('Okami HD')
    expect(fileName('Bad.csv')).toBe('Bad')
  })

  it('on reloading the interface with a profile open, the title is the name, not the file', async () => {
    const p = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
    // The first interface opens a game's profile; the reload starts with a new store over the same core.
    const before = newStore(p)
    const endBefore = await before.getState().start()
    await before.getState().loadGames()
    await before.getState().openGame(before.getState().games!.find((j) => j.name === 'Árbol de Cristal')!)
    expect(before.getState().openProfile).toBe('Arbol_de_Cristal.csv')
    endBefore()

    const after = newStore(p)
    const end = await after.getState().start()
    expect(after.getState().openProfile).toBe('Arbol_de_Cristal.csv')
    expect(after.getState().profileName).toBe('Arbol de Cristal')
    end()
  })
})
