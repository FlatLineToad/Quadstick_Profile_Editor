// The edits of the open profile take turns (`inTurn` in `state.ts`): each one starts when the one before has come back and
// its view is on screen. An edit that names rows by their number is not sent while one that can move the rows' numbers is
// on its way (undo, redo, adding a row or a mode, a sensitivity value that adds its row…): its number comes from a view
// that is about to change, and it could land on another row. The others wait their turn. Over the demo, with the command
// that is on its way held back until the test lets it through.
import { cleanup, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api } from '@/api/api'
import type { AppState } from '@/state'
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

/** Holds back `command` of the demo until the function it gives is called; it is then answered as always. */
function hold(app: App, command: keyof Api) {
  const api = app.api as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
  const original = api[command].bind(app.api)
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  const sent = vi.spyOn(api, command).mockImplementation(async (...args: unknown[]) => {
    await held
    return original(...args)
  })
  return { release, sent }
}

/** The row of the centre hard puff (A, «jump», in the demo) in mode 1. */
async function puffRow(app: App): Promise<number> {
  const view = await app.api.view()
  return view!.modes[0].rows.find((r) => r.row !== null && r.inputs.length === 1 && r.inputs[0] === 'mp_center_puff')!.row!
}

/** Each edit that can change the rows' numbers, with what it needs done first. */
const RENUMBERING: [string, keyof Api, (s: AppState) => Promise<unknown>, ((s: AppState) => Promise<unknown>)?][] = [
  ['undo', 'undo', (s) => s.undo(), (s) => s.assign(1, 'mp_left_center_puff', 'right_trigger')],
  ['redo', 'redo', (s) => s.redo(), async (s) => {
    await s.assign(1, 'mp_left_center_puff', 'right_trigger')
    await s.undo()
  }],
  ['assign', 'assign', (s) => s.assign(1, 'mp_left_center_puff', 'right_trigger')],
  ['addOutput', 'addOutput', (s) => s.addOutput(1, 'mp_center_puff', 'B')],
  ['addMode', 'addMode', (s) => s.addMode('Otro')],
  ['duplicateMode', 'duplicateMode', (s) => s.duplicateMode(1, 'Copia')],
  ['removeMode', 'removeMode', (s) => s.removeMode(2), (s) => s.addMode('Otro')],
  ['setModeSetting', 'setModeSetting', (s) => s.setModeSetting(1, 'mouse_speed', 200)],
  ['removeModeSetting', 'removeModeSetting', (s) => s.removeModeSetting(1, 'mouse_speed'), (s) => s.setModeSetting(1, 'mouse_speed', 200)],
  ['a game value of the sensitivity', 'setPref', (s) => {
    void s.schedulePref('mouse_speed', 300)
    return s.flushPref('mouse_speed')
  }],
  ['resetting a game value', 'resetPref', (s) => s.resetPref('mouse_speed')],
  ['an advanced setting', 'setAdvanced', (s) => s.setAdvanced('ps1.puff.soft', 20)],
  ['discarding', 'discard', (s) => s.discard()],
  ['reloading the file', 'reloadIfChanged', (s) => s.reloadIfChanged()],
]

describe('edits take turns, and a row edit never runs on rows about to move', () => {
  for (const [name, command, run, before] of RENUMBERING) {
    it(`${name}: a row edit asked for while it is on its way is not sent`, async () => {
      const app = await editor()
      const s = () => app.store.getState()
      await before?.(s())
      const row = await puffRow(app)
      const held = hold(app, command)
      const edit = run(s())
      await waitFor(() => expect(held.sent).toHaveBeenCalled())
      expect(s().rowsMoving).toBe(true)
      expect(s().rowsMayMove()).toBe(true)
      const byRow = vi.spyOn(app.api, 'setFunctionAt')
      // Its row number comes from the view on screen, which the edit on its way is about to change.
      expect(await s().setFunctionAt(1, row, 'mp_center_puff', 'toggle')).toBeUndefined()
      expect(byRow).not.toHaveBeenCalled()
      held.release()
      await edit
      expect(s().rowsMoving).toBe(false)
      // Once it is back, the same edit goes through, on the rows of the new view.
      await s().setFunctionAt(1, await puffRow(app), 'mp_center_puff', 'toggle')
      expect(byRow).toHaveBeenCalledTimes(1)
    })
  }

  it('an edit that moves no row lets a row edit wait its turn: it is sent once that one is back, on the view it left', async () => {
    const app = await editor()
    const s = () => app.store.getState()
    const row = await puffRow(app)
    const held = hold(app, 'setAction')
    const action = s().setAction(1, 'A', 'saltar')
    await waitFor(() => expect(held.sent).toHaveBeenCalled())
    expect(s().rowsMoving).toBe(false)
    // What the view on screen says of the row when the row edit goes out.
    const seen: (string | null)[] = []
    const original = app.api.setFunctionAt.bind(app.api)
    const byRow = vi.spyOn(app.api, 'setFunctionAt').mockImplementation(async (...args) => {
      seen.push(s().view!.modes[0].rows.find((r) => r.row === row)!.action)
      return original(...args)
    })
    const edit = s().setFunctionAt(1, row, 'mp_center_puff', 'toggle')
    await new Promise((r) => setTimeout(r, 20))
    expect(byRow).not.toHaveBeenCalled()
    held.release()
    await Promise.all([action, edit])
    expect(seen).toEqual(['saltar'])
    expect(s().view!.modes[0].rows.find((r) => r.row === row)!.function).toBe('toggle')
  })

  it('Ctrl+Z twice quickly undoes twice: the second waits for the first and its view', async () => {
    const app = await editor()
    const s = () => app.store.getState()
    await s().assign(1, 'mp_left_center_puff', 'right_trigger')
    await s().addOutput(1, 'mp_left_center_puff', 'left_bumper')
    const held = hold(app, 'undo')
    let running = 0
    let peak = 0
    const original = held.sent.getMockImplementation()!
    held.sent.mockImplementation((async () => {
      running++
      peak = Math.max(peak, running)
      try {
        return await original()
      } finally {
        running--
      }
    }) as never)
    const first = s().undo()
    const second = s().undo()
    await waitFor(() => expect(held.sent).toHaveBeenCalledTimes(1))
    held.release()
    await Promise.all([first, second])
    expect(held.sent).toHaveBeenCalledTimes(2)
    expect(peak).toBe(1)
    // Both steps undone: the combination has no output again.
    const rows = s().view!.modes[0].rows.filter((r) => r.row !== null && r.inputs[0] === 'mp_left_center_puff')
    expect(rows).toEqual([])
  })

  it('saving waits for the edits on their way: what is saved is what is on screen', async () => {
    const app = await editor()
    const s = () => app.store.getState()
    const held = hold(app, 'assign')
    const save = vi.spyOn(app.api, 'save')
    const edit = s().assign(1, 'mp_left_center_puff', 'right_trigger')
    await waitFor(() => expect(held.sent).toHaveBeenCalled())
    const saving = s().save()
    await new Promise((r) => setTimeout(r, 20))
    expect(save).not.toHaveBeenCalled()
    held.release()
    await Promise.all([edit, saving])
    expect(save).toHaveBeenCalledTimes(1)
  })
})
