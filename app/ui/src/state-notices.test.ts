// @vitest-environment jsdom
//
// The store's single notice: an information notice never takes the place of an error nobody has closed, it shows when the
// error is closed. And `rowsMoved`, which tells the sheet's open field whether row 6 of a new view is still the row 6 of
// the one before.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDemo } from '@/api/demo'
import { composeNotice, createAppStore, type Notice } from '@/state'
import { texts } from '@/i18n/state'
import { es } from '@/i18n/catalogs/es'
import { createTelemetrySource } from '@/logic/telemetry'

const words = (a: Notice | null | undefined) => (a ? composeNotice(a.text, texts()) : undefined)

/** The store on the mock-up, with a game's profile open and one change in it. */
async function prepare() {
  const p = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  const store = createAppStore(p, source)
  const s = () => store.getState()
  const end = await s().start()
  await s().loadGames()
  await s().openGame(s().games!.find((j) => j.name === 'El Faro del Norte')!)
  await s().assign(1, 'mp_center_puff', 'Y')
  s().closeNotice()
  /** An edit the core refuses: its error is on screen. */
  const fail = async () => {
    vi.spyOn(p.api, 'assign').mockRejectedValueOnce({ kind: 'link', text: 'the controller does not answer', cause: { kind: 'link', reason: { code: 'no_reply_in_time' } } })
    await s().assign(1, 'mp_center_puff', 'X')
    expect(s().notice?.kind).toBe('error')
    return words(s().notice)
  }
  return { ...p, store, s, end, fail }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('an error on screen', () => {
  it('stays when an information notice comes, and that one shows when it is closed, with its action', async () => {
    const { s, end, fail } = await prepare()
    const error = await fail()
    await s().undo()
    expect(words(s().notice)).toBe(error)
    s().closeNotice()
    expect(s().notice).toMatchObject({ kind: 'info' })
    expect(words(s().notice)).toBe(es.notices.undone)
    expect(s().notice?.action).toBeDefined()
    s().closeNotice()
    expect(s().notice).toBeNull()
    end()
  })

  it('what waited behind it is not shown if another edit came after the one it speaks of', async () => {
    const { s, end, fail } = await prepare()
    await fail()
    await s().undo()
    await s().assign(1, 'mp_center_puff', 'A')
    s().closeNotice()
    expect(s().notice).toBeNull()
    end()
  })

  it('gives way to a success, and what waited behind it goes too', async () => {
    const { s, end, fail } = await prepare()
    await fail()
    s().inform('kept for later', true)
    await s().save()
    expect(s().notice?.kind).toBe('success')
    s().closeNotice()
    expect(s().notice).toBeNull()
    end()
  })

  it('a screen’s «inform» about what it is doing now is not shown over it nor after it; one that waits is shown after', async () => {
    const { s, end, fail } = await prepare()
    const error = await fail()
    s().inform('in 3 seconds')
    expect(words(s().notice)).toBe(error)
    s().closeNotice()
    expect(s().notice).toBeNull()

    await fail()
    s().inform('your text was not written', true)
    expect(s().notice?.kind).toBe('error')
    s().closeNotice()
    expect(words(s().notice)).toBe('your text was not written')
    end()
  })
})

describe('rowsMoved', () => {
  it('does not count the view of an edit that moves no row, and counts that of one that can', async () => {
    const { s, end } = await prepare()
    const row = s().view!.modes[0].rows.find((r) => r.inputs[0] === 'mp_center_puff' && r.row !== null)!.row!
    const before = s().rowsMoved
    const view = s().view
    await s().setFunctionAt(1, row, 'mp_center_puff', 'toggle')
    expect(s().view).not.toBe(view)
    expect(s().rowsMoved).toBe(before)
    await s().addOutput(1, 'mp_center_puff', 'B')
    expect(s().rowsMoved).toBeGreaterThan(before)
    end()
  })
})
