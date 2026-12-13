// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createDemo } from '@/api/demo'
import { composeNotice, createAppStore, type Notice } from '@/state'
import { texts } from '@/i18n/state'
import { createTelemetrySource } from '@/logic/telemetry'
import { es } from '@/i18n/catalogs/es'

/** The words of a notice as the screen paints them (in the tests' language): the store keeps a function of the catalog. */
const words = (a: Notice | null | undefined) => (a ? composeNotice(a.text, texts()) : undefined)

const turn = () => new Promise((r) => setTimeout(r, 0))

function prepare() {
  const p = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  const store = createAppStore(p, source)
  return { ...p, store, source, s: () => store.getState() }
}

describe('exporting the profile', () => {
  it('with no profile open it says so instead of doing nothing, and does not open the save dialog', async () => {
    const { dialogs, store, end } = await (async () => {
      const p = prepare()
      const f = await p.store.getState().start()
      return { ...p, end: f }
    })()
    const target = vi.spyOn(dialogs, 'chooseTarget')
    await store.getState().exportProfile('csv')
    expect(target).not.toHaveBeenCalled()
    expect(store.getState().notice).toMatchObject({ kind: 'error' })
    expect(words(store.getState().notice)).toBe(es.importExport.exportNoProfile)
    end()
  })
})

describe('on start-up', () => {
  it('listens to the five usual events (telemetry, only if somebody is watching it) and requests the state, the view, the profile and the log', async () => {
    const { api, store } = prepare()
    const listen = vi.spyOn(api, 'listen')
    const requested = ['controllerState', 'view', 'openProfile', 'recentLog'] as const
    const spies = requested.map((m) => vi.spyOn(api, m))
    const end = await store.getState().start()
    expect(listen.mock.calls.map((c) => c[0]).sort()).toEqual(
      ['controller', 'close_requested', 'log', 'after_reconnect', 'view'].sort(),
    )
    for (const e of spies) expect(e).toHaveBeenCalledTimes(1)
    expect(store.getState().controller?.kind).toBe('connected')
    expect(store.getState().log.map((r) => r.text)).toContain('controller connected: board rev04b, firmware 0.5.0')
    end()
  })

  it('does not repeat a log entry that arrives both ways', async () => {
    const { api, store } = prepare()
    const original = api.recentLog.bind(api)
    vi.spyOn(api, 'recentLog').mockImplementation(async (max) => {
      // While the log is requested, the core notes something and also emits it as an event.
      await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
      await turn()
      return original(max)
    })
    const end = await store.getState().start()
    await turn()
    const texts = store.getState().log.map((r) => r.text)
    expect(texts.filter((t) => t === 'created profile without a game Perfil_1.csv')).toHaveLength(1)
    end()
  })
})

describe('closing the window', () => {
  it('with no changes, it closes without asking', async () => {
    const { api, demo, store } = prepare()
    const close = vi.spyOn(api, 'closeAndExit')
    const end = await store.getState().start()
    demo.simulateClose()
    await turn()
    await turn()
    expect(close).toHaveBeenCalledTimes(1)
    expect(store.getState().dialog).toBeNull()
    end()
  })

  it('with changes, it asks; «Discard and close» closes', async () => {
    const { api, demo, store } = prepare()
    const close = vi.spyOn(api, 'closeAndExit')
    const end = await store.getState().start()
    await store.getState().newStandaloneProfile()
    await store.getState().assign(1, 'mp_center_puff', 'Y')
    expect(store.getState().hasChanges).toBe(true)
    demo.simulateClose()
    await turn()
    await turn()
    expect(store.getState().dialog).toEqual({ kind: 'close' })
    expect(close).not.toHaveBeenCalled()
    await store.getState().closeAndExit()
    expect(close).toHaveBeenCalledTimes(1)
    end()
  })
})

describe('saving', () => {
  it('asks for confirmation if the controller holds another profile, and on confirming saves with permission', async () => {
    const { api, store } = prepare()
    const save = vi.spyOn(api, 'save')
    const end = await store.getState().start()
    await store.getState().newStandaloneProfile()
    await store.getState().assign(1, 'mp_center_puff', 'Y')
    await store.getState().save()
    expect(store.getState().dialog).toEqual({ kind: 'replace', replaces: 'El_Faro_del_Norte.csv', reason: { code: 'other_profile', name: 'El Faro del Norte' } })
    expect(store.getState().hasChanges).toBe(true)
    await store.getState().confirmReplace()
    expect(save.mock.calls).toEqual([[false], [true]])
    expect(store.getState().hasChanges).toBe(false)
    expect(store.getState().notice?.kind).toBe('success')
    end()
  })

  it('with no controller it says so and offers to export', async () => {
    const { demo, store } = prepare()
    const end = await store.getState().start()
    await store.getState().newStandaloneProfile()
    await store.getState().assign(1, 'mp_center_puff', 'Y')
    demo.setState('searching')
    await turn()
    await store.getState().save()
    expect(store.getState().dialog).toEqual({ kind: 'noController' })
    end()
  })
})

// Regression: `saving` was switched off as soon as the command returned, BEFORE reviewing what was saved (`handleSaved` requests the view,
// whether there are changes and the advanced settings). In that interval a second click on «Save» sent another command and left another identical notice. What
// «a double click with the first command in flight» (advanced-15b.test.tsx) covered was the other stretch, with the command not yet returned.
describe('saving with a double click', () => {
  /** «El Faro del Norte» (the profile the controller already holds: saving it does not ask) with an unsaved change. */
  async function faroWithChange() {
    const p = prepare()
    const end = await p.store.getState().start()
    await p.s().loadGames()
    await p.s().openGame(p.s().games!.find((j) => j.name === 'El Faro del Norte')!)
    await p.s().assign(1, 'mp_center_puff', 'Y')
    expect(p.s().hasChanges).toBe(true)
    const successes: number[] = []
    p.store.subscribe((e, before) => {
      if (e.notice && e.notice !== before.notice && e.notice.kind === 'success') successes.push(e.notice.id)
    })
    return { ...p, end, successes }
  }

  it('the second click arrives while what was saved is being reviewed: ONE command and ONE notice', async () => {
    const p = await faroWithChange()
    const commands = vi.spyOn(p.api, 'save')
    const real = p.api.view.bind(p.api)
    let release!: () => void
    const view = vi.spyOn(p.api, 'view').mockImplementationOnce(async () => {
      await new Promise<void>((r) => (release = r))
      return real()
    })
    const first = p.s().save()
    // The command has returned and the view of what was saved is being requested: that is where the second click lands.
    await vi.waitFor(() => expect(view).toHaveBeenCalledTimes(1))
    expect(commands).toHaveBeenCalledTimes(1)
    const second = p.s().save()
    release()
    await Promise.all([first, second])
    expect(commands).toHaveBeenCalledTimes(1)
    expect(p.successes).toHaveLength(1)
    expect(p.s().hasChanges).toBe(false)
    expect(p.s().saving).toBe(false)
    p.end()
  })

  it('if the command fails, «Save» does not stay busy: the next click sends it again', async () => {
    const p = await faroWithChange()
    const commands = vi.spyOn(p.api, 'save').mockRejectedValueOnce({ kind: 'link', text: 'the controller does not answer', cause: { kind: 'link', reason: { code: 'no_reply_in_time' } } })
    await p.s().save()
    expect(p.s().saving).toBe(false)
    expect(p.s().notice?.kind).toBe('error')
    await p.s().save()
    expect(commands).toHaveBeenCalledTimes(2)
    expect(p.s().saving).toBe(false)
    expect(p.s().hasChanges).toBe(false)
    p.end()
  })
})

describe('errors', () => {
  // Translations plan, D-10: before, the string was shown as it came; now it goes to the log and the alert says the
  // generic message.
  it('an error that arrives as a string is not shown: generic message, and the text goes to the log', async () => {
    const { api, store } = prepare()
    const end = await store.getState().start()
    vi.spyOn(api, 'zero').mockRejectedValue('invalid args for command `zero`')
    await store.getState().zero()
    expect(store.getState().notice).toMatchObject({ kind: 'error' })
    expect(words(store.getState().notice)).toBe(es.errors.unknown)
    expect(store.getState().log.some((l) => l.text === 'invalid args for command `zero`')).toBe(true)
    end()
  })

  it('an error from the core shows its text', async () => {
    const { demo, store } = prepare()
    const end = await store.getState().start()
    demo.setState('searching')
    await turn()
    await store.getState().zero()
    expect(store.getState().notice).toMatchObject({ kind: 'error' })
    expect(words(store.getState().notice)).toBe('no hay ningún mando conectado que se pueda configurar')
    end()
  })
})

describe('changing profile with unsaved changes', () => {
  it('it asks, and «Discard and continue» discards and opens the other one', async () => {
    const { api, store } = prepare()
    const end = await store.getState().start()
    await store.getState().loadGames()
    await store.getState().newStandaloneProfile()
    await store.getState().assign(1, 'mp_center_puff', 'Y')
    const tree = store.getState().games!.find((j) => j.name === 'Árbol de Cristal')!
    const discard = vi.spyOn(api, 'discard')
    await store.getState().openGame(tree)
    expect(store.getState().dialog).toEqual({ kind: 'change' })
    expect(store.getState().openProfile).toBe('Perfil_1.csv')
    await store.getState().discardAndContinue()
    expect(discard).toHaveBeenCalledTimes(1)
    expect(store.getState().openProfile).toBe('Arbol_de_Cristal.csv')
    expect(store.getState().profileName).toBe('Árbol de Cristal')
    expect(store.getState().screen).toBe('editor')
    end()
  })
})

// Regression: the «unknown whether there are changes» branch (the `hasChanges` query fails, or a response older than another
// already requested arrives) has to ask, just as if there were changes: opening another profile or closing the window without asking would lose the edits.
// No test covered it and the mutations `has === true` (in `guarded`) and `!has` (in `onCloseRequested`) survived.
describe('when it is not known whether there are changes, it asks', () => {
  /** A profile with an unsaved change and the games list loaded. */
  async function withChange() {
    const p = prepare()
    const end = await p.store.getState().start()
    await p.store.getState().loadGames()
    await p.store.getState().newStandaloneProfile()
    await p.store.getState().assign(1, 'mp_center_puff', 'Y')
    expect(p.store.getState().hasChanges).toBe(true)
    return { ...p, end }
  }

  /**
   * `hasChanges` that answers late: the first query waits for `release(value)`; meanwhile, `otherQuery()` makes another that answers
   * at once. This way the first arrives expired (there is a newer one), and does not count as a response even if it says there are no changes.
   */
  function expiredReply(p: Awaited<ReturnType<typeof withChange>>) {
    let release!: (has: boolean) => void
    const spy = vi
      .spyOn(p.api, 'hasChanges')
      .mockImplementationOnce(() => new Promise<boolean>((r) => (release = r)))
      .mockResolvedValueOnce(true)
    return {
      spy,
      release: (has: boolean) => release(has),
      // The controller that leaves notifies and the interface asks again whether there are changes: it is the newest query.
      otherQuery: async () => {
        p.demo.setState('searching')
        // (It notifies more than once: each notice asks again; all are newer than the first.)
        await vi.waitFor(() => expect(spy.mock.calls.length).toBeGreaterThanOrEqual(2))
        await turn()
      },
    }
  }

  it('opening another profile with `hasChanges` failing: it asks and does not open it', async () => {
    const p = await withChange()
    vi.spyOn(p.api, 'hasChanges').mockRejectedValue({ kind: 'link', text: 'the controller does not answer', cause: { kind: 'link', reason: { code: 'no_reply_in_time' } } })
    const open = vi.spyOn(p.api, 'openGame')
    const tree = p.s().games!.find((j) => j.name === 'Árbol de Cristal')!
    await p.s().openGame(tree)
    expect(p.s().dialog).toEqual({ kind: 'change' })
    expect(open).not.toHaveBeenCalled()
    expect(p.s().openProfile).toBe('Perfil_1.csv')
    p.end()
  })

  it('opening another profile with an expired `hasChanges` reply (even if it says «no»): it asks and does not open it', async () => {
    const p = await withChange()
    const r = expiredReply(p)
    const open = vi.spyOn(p.api, 'openGame')
    const tree = p.s().games!.find((j) => j.name === 'Árbol de Cristal')!
    const requested = p.s().openGame(tree)
    await vi.waitFor(() => expect(r.spy).toHaveBeenCalledTimes(1))
    await r.otherQuery()
    r.release(false)
    await requested
    expect(p.s().dialog).toEqual({ kind: 'change' })
    expect(open).not.toHaveBeenCalled()
    p.end()
  })

  it('closing the window with `hasChanges` failing: it asks and does not close', async () => {
    const p = await withChange()
    vi.spyOn(p.api, 'hasChanges').mockRejectedValue({ kind: 'link', text: 'the controller does not answer', cause: { kind: 'link', reason: { code: 'no_reply_in_time' } } })
    const close = vi.spyOn(p.api, 'closeAndExit')
    await p.s().onCloseRequested()
    expect(p.s().dialog).toEqual({ kind: 'close' })
    expect(close).not.toHaveBeenCalled()
    p.end()
  })

  it('closing the window with an expired `hasChanges` reply (even if it says «no»): it asks and does not close', async () => {
    const p = await withChange()
    const r = expiredReply(p)
    const close = vi.spyOn(p.api, 'closeAndExit')
    const requested = p.s().onCloseRequested()
    await vi.waitFor(() => expect(r.spy).toHaveBeenCalledTimes(1))
    await r.otherQuery()
    r.release(false)
    await requested
    expect(p.s().dialog).toEqual({ kind: 'close' })
    expect(close).not.toHaveBeenCalled()
    p.end()
  })
})

describe('standalone profile', () => {
  it('proposes «Perfil 1», «Perfil 2»… with nothing to type', async () => {
    const { store } = prepare()
    const end = await store.getState().start()
    await store.getState().loadGames()
    expect(store.getState().nextFreeName()).toBe(es.games.noGameName(1))
    await store.getState().newStandaloneProfile()
    expect(store.getState().profileName).toBe('Perfil 1')
    expect(store.getState().nextFreeName()).toBe(es.games.noGameName(2))
    end()
  })
})

describe('assigning', () => {
  it('keeps the action name that output already has in the profile', async () => {
    const { api, store } = prepare()
    const end = await store.getState().start()
    await store.getState().loadGames()
    const tree = store.getState().games!.find((j) => j.name === 'Árbol de Cristal')!
    await store.getState().openGame(tree)
    const assign = vi.spyOn(api, 'assign')
    // The central hard sip becomes «A», which in this game is «jump».
    await store.getState().assign(1, 'mp_center_sip', 'A')
    expect(assign).toHaveBeenCalledWith(expect.any(Number), 1, 'mp_center_sip', 'A', 'jump')
    // An output with no action name in the profile goes without a name.
    await store.getState().assign(1, 'mp_center_sip', 'dpad_E')
    expect(assign).toHaveBeenLastCalledWith(expect.any(Number), 1, 'mp_center_sip', 'dpad_E', null)
    end()
  })
})

describe('on returning to the window', () => {
  it('asks to reload if the CSV changed outside', async () => {
    const { api, demo, store } = prepare()
    const end = await store.getState().start()
    await store.getState().newStandaloneProfile()
    const reload = vi.spyOn(api, 'reloadIfChanged')
    demo.simulateExcel()
    window.dispatchEvent(new Event('focus'))
    await turn()
    await turn()
    expect(reload).toHaveBeenCalled()
    const row = store.getState().view!.modes[0].rows.find((f) => f.inputs[0] === 'mp_center_sip_soft')!
    expect(row.output).toBe('dpad_N')
    end()
  })
})

describe('telemetry', () => {
  it('goes to the pressure source, not to the store', async () => {
    const { api, store, source } = prepare()
    let listener: ((t: unknown) => void) | null = null
    const real = api.listen.bind(api)
    vi.spyOn(api, 'listen').mockImplementation(async (ev, fn) => {
      if (ev === 'telemetry') listener = fn as (t: unknown) => void
      return real(ev, fn)
    })
    const end = await store.getState().start()
    // The telemetry listener is registered with the first screen that draws it.
    const remove = source.subscribe(() => {})
    await turn()
    const before = store.getState()
    listener!({ t: 5, kpa: [0, 0, 0, 0], pct: [1, 0, 0, 0], lvl: [0, 0, 0, 0], joy: [0, 0], lip: 0, pad: {}, mode: 1 })
    expect(source.last()?.t).toBe(5)
    expect(store.getState()).toBe(before)
    remove()
    end()
  })
})

describe('trying the profile on the controller (task 11e)', () => {
  /** Opens the profile of «Árbol de Cristal», which the demo controller does not have (it holds another game's). */
  async function withTreeOpen() {
    const p = prepare()
    const end = await p.store.getState().start()
    await p.store.getState().loadGames()
    const tree = p.store.getState().games!.find((j) => j.name === 'Árbol de Cristal')!
    await p.store.getState().openGame(tree)
    return { ...p, end }
  }

  it('`tryOnController` sends the profile to the controller: it is left being tried, with unsaved changes, and what was saved does not change', async () => {
    const { api, store, end } = await withTreeOpen()
    expect(store.getState().view?.on_controller).toMatchObject({ kind: 'other', file: 'El_Faro_del_Norte.csv' })
    expect(store.getState().hasChanges).toBe(false)
    const base = store.getState().base
    const tryOut = vi.spyOn(api, 'tryOnController')
    await store.getState().tryOnController()
    expect(tryOut).toHaveBeenCalledTimes(1)
    expect(store.getState().view?.on_controller).toEqual({ kind: 'trying' })
    expect(store.getState().hasChanges).toBe(true)
    expect(store.getState().trying).toBe(false)
    // «Changed» keeps comparing with what was saved: testing changes no row.
    expect(store.getState().base).toBe(base)
    end()
  })

  it('«Discard» returns the earlier state, and «Save» leaves it saved', async () => {
    const { store, end } = await withTreeOpen()
    await store.getState().tryOnController()
    await store.getState().discard()
    expect(store.getState().view?.on_controller).toMatchObject({ kind: 'other' })
    expect(store.getState().hasChanges).toBe(false)
    await store.getState().tryOnController()
    await store.getState().save()
    expect(store.getState().dialog).toEqual({ kind: 'replace', replaces: 'El_Faro_del_Norte.csv', reason: { code: 'other_profile', name: 'El Faro del Norte' } })
    // Without confirming, nothing changes.
    expect(store.getState().view?.on_controller).toEqual({ kind: 'trying' })
    await store.getState().confirmReplace()
    // After saving, the view is requested again: the controller already holds this profile.
    expect(store.getState().view?.on_controller).toEqual({ kind: 'saved' })
    expect(store.getState().hasChanges).toBe(false)
    end()
  })

  it('a save with no PC copy counts as saved: no pending changes, and the persistent notice title is not repeated', async () => {
    const { api, store, end } = await withTreeOpen()
    await store.getState().assign(1, 'mp_center_puff', 'Y')
    expect(store.getState().hasChanges).toBe(true)
    vi.spyOn(api, 'save').mockResolvedValue({ kind: 'saved_without_pc_copy', cause: { kind: 'io', reason: 'other', detail: 'disk Arbol_de_Cristal.csv' } })
    vi.spyOn(api, 'hasChanges').mockResolvedValue(false)
    await store.getState().save()
    // The first time the persistent notice appears by itself (with its title and reason): no other one at the top repeats it.
    expect(store.getState().notice).toBeNull()
    expect(store.getState().hasChanges).toBe(false)
    expect(store.getState().saving).toBe(false)
    end()
  })

  it('if the persistent notice was already there and the copy fails again, a short notice says it still cannot be done (without the reason or the path)', async () => {
    const { api, store, end } = await withTreeOpen()
    await store.getState().assign(1, 'mp_center_puff', 'Y')
    vi.spyOn(api, 'save').mockResolvedValue({ kind: 'saved_without_pc_copy', cause: { kind: 'io', reason: 'other', detail: 'disk Arbol_de_Cristal.csv' } })
    vi.spyOn(api, 'hasChanges').mockResolvedValue(false)
    store.setState({ pcCopyStale: true, copyCause: { kind: 'io', reason: 'other', detail: 'disk' } })
    await store.getState().save()
    expect(store.getState().notice).toMatchObject({ kind: 'error' })
    expect(words(store.getState().notice)).toBe(es.pcCopy.stillOutOfDate)
    expect(words(store.getState().notice)).not.toMatch(/disk|Arbol_de_Cristal/)
    end()
  })

  it('«Discard» with no profile open (the core answers null) neither fails nor clears the view, and gives notice', async () => {
    const { api, store, end } = await withTreeOpen()
    const view = store.getState().view
    vi.spyOn(api, 'discard').mockResolvedValue(null)
    await store.getState().discard()
    expect(store.getState().view).toBe(view)
    expect(store.getState().discarding).toBe(false)
    expect(words(store.getState().notice)).toBe(es.notices.discarded)
    end()
  })

  it('a «Discard» that fails does not say it has been discarded', async () => {
    const { api, store, end } = await withTreeOpen()
    vi.spyOn(api, 'discard').mockRejectedValue({ kind: 'link', text: 'the controller does not answer', cause: { kind: 'link', reason: { code: 'no_reply_in_time' } } })
    await store.getState().discard()
    expect(store.getState().discarding).toBe(false)
    expect(words(store.getState().notice)).not.toBe(es.notices.discarded)
    end()
  })

  it('saving after an edit also leaves the view at «saved» (it does not stay at «trying»)', async () => {
    const { store, end } = await withTreeOpen()
    await store.getState().assign(1, 'mp_center_sip', 'dpad_E')
    expect(store.getState().view?.on_controller).toEqual({ kind: 'trying' })
    await store.getState().save()
    await store.getState().confirmReplace()
    expect(store.getState().view?.on_controller).toEqual({ kind: 'saved' })
    end()
  })

  it('with no controller it shows the core error and changes nothing', async () => {
    const { demo, store, end } = await withTreeOpen()
    demo.setState('searching')
    await turn()
    await turn()
    await store.getState().tryOnController()
    expect(store.getState().notice).toMatchObject({ kind: 'error' })
    expect(words(store.getState().notice)).toBe('no hay ningún mando conectado que se pueda configurar')
    expect(store.getState().hasChanges).toBe(false)
    expect(store.getState().trying).toBe(false)
    end()
  })

  it('while it is being tried it is not sent again, and «trying» switches off even if it fails', async () => {
    const { api, store, end } = await withTreeOpen()
    let release!: () => void
    const original = api.tryOnController.bind(api)
    const tryOut = vi.spyOn(api, 'tryOnController').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => void original().then(resolve)
        }),
    )
    const first = store.getState().tryOnController()
    await turn()
    expect(store.getState().trying).toBe(true)
    await store.getState().tryOnController()
    expect(tryOut).toHaveBeenCalledTimes(1)
    release()
    await first
    expect(store.getState().trying).toBe(false)
    expect(store.getState().view?.on_controller).toEqual({ kind: 'trying' })

    tryOut.mockRejectedValueOnce({ kind: 'link', text: 'the controller does not answer', cause: { kind: 'link', reason: { code: 'no_reply_in_time' } } })
    await store.getState().discard()
    await store.getState().tryOnController()
    expect(store.getState().trying).toBe(false)
    expect(store.getState().notice).toMatchObject({ kind: 'error' })
    expect(words(store.getState().notice)).toBe(es.errors.cause.link.no_reply_in_time)
    end()
  })

  it('what was waiting its turn (a setting) is sent before trying', async () => {
    const { api, store, end } = await withTreeOpen()
    const order: string[] = []
    const set = api.setPref.bind(api)
    vi.spyOn(api, 'setPref').mockImplementation((n, v) => {
      order.push('setPref')
      return set(n, v)
    })
    const tryOut = api.tryOnController.bind(api)
    vi.spyOn(api, 'tryOnController').mockImplementation(() => {
      order.push('tryOnController')
      return tryOut()
    })
    void store.getState().schedulePref('sip_puff_threshold', 45)
    await store.getState().tryOnController()
    expect(order).toEqual(['setPref', 'tryOnController'])
    end()
  })

  it('with the profile being tried, opening another asks: save, discard or go back', async () => {
    const { store, end } = await withTreeOpen()
    await store.getState().tryOnController()
    const faro = store.getState().games!.find((j) => j.name === 'El Faro del Norte')!
    await store.getState().openGame(faro)
    expect(store.getState().dialog).toEqual({ kind: 'change' })
    expect(store.getState().openProfile).toBe('Arbol_de_Cristal.csv')
    end()
  })

  it('the `view` event brings the new state (the controller leaves, or what it holds changes)', async () => {
    const { demo, store, end } = await withTreeOpen()
    demo.setState('searching')
    await turn()
    await turn()
    expect(store.getState().view?.on_controller).toEqual({ kind: 'no_controller' })
    demo.setState('connected')
    await turn()
    await turn()
    demo.setSaved('none')
    await turn()
    await turn()
    expect(store.getState().view?.on_controller).toEqual({ kind: 'no_profile' })
    end()
  })
})

describe('editing modes', () => {
  it('assign_in_mode_2_takes_the_action_of_another_mode', async () => {
    const { api, store } = prepare()
    const end = await store.getState().start()
    await store.getState().loadGames()
    // The game's profile has «jump» as the action of A in mode 1; mode 2 is added empty.
    await store.getState().openGame(store.getState().games!.find((j) => j.name === 'Árbol de Cristal')!)
    expect(await store.getState().addMode('Second')).not.toBeNull()
    const assign = vi.spyOn(api, 'assign')
    await store.getState().assign(2, 'mp_left_puff', 'A')
    expect(assign).toHaveBeenCalledWith(expect.any(Number), 2, 'mp_left_puff', 'A', 'jump')
    const row = store.getState().view!.modes[1].rows.find((f) => f.inputs[0] === 'mp_left_puff')!
    expect(row).toMatchObject({ output: 'A', action: 'jump' })
    // An output nobody names goes without a name.
    await store.getState().assign(2, 'mp_right_puff', 'dpad_E')
    expect(assign).toHaveBeenLastCalledWith(expect.any(Number), 2, 'mp_right_puff', 'dpad_E', null)
    end()
  })

  it('the mode operations give the new view, or null if the core refused', async () => {
    const { store } = prepare()
    const end = await store.getState().start()
    await store.getState().newStandaloneProfile()
    const added = await store.getState().addMode('Menus')
    expect(added?.modes).toHaveLength(2)
    expect(store.getState().view).toBe(added)
    expect(await store.getState().renameMode(9, 'x')).toBeNull()
    expect(store.getState().notice).toMatchObject({ kind: 'error' })
    expect((await store.getState().duplicateMode(2, 'Copy'))?.modes).toHaveLength(3)
    expect((await store.getState().removeMode(3))?.modes).toHaveLength(2)
    end()
  })
})
