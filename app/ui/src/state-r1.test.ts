// @vitest-environment jsdom
//
// Store review 1: the base of «Changed» after the events, start-up (order, held-back
// events, a listen that fails, cancelled start-up), preferences with a delay and the log.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDemo } from '@/api/demo'
import type { EventName } from '@/api/api'
import { type Notice, composeNotice, createAppStore } from '@/state'
import { texts } from '@/i18n/state'
import { createTelemetrySource } from '@/logic/telemetry'
import { changedRows } from '@/logic/view'
import { es } from '@/i18n/catalogs/es'

/** The words of a notice as the screen paints them (in the tests' language): the store keeps a function of the catalog. */
const words = (a: Notice | null | undefined) => (a ? composeNotice(a.text, texts()) : undefined)

const turn = () => new Promise((r) => setTimeout(r, 0))
const turns = async (n = 4) => {
  for (let i = 0; i < n; i++) await turn()
}

function prepare() {
  const p = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  const store = createAppStore(p, source)
  return { ...p, store, source, s: () => store.getState() }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('A. the base of «Changed» follows what was saved with the events too', () => {
  it('a cut save that did reach the controller: on reconnecting, no row is still «changed»', async () => {
    const { demo, s } = prepare()
    const end = await s().start()
    await s().newStandaloneProfile()
    await s().assign(1, 'mp_center_puff', 'Y')
    expect(changedRows(s().view!.modes[0], s().base?.modes[0] ?? null).size).toBe(1)

    demo.cutSave(true)
    await turns()
    demo.setState('connected')
    await turns(6)

    expect(s().hasChanges).toBe(false)
    expect(s().view!.modes[0].rows.find((f) => f.inputs[0] === 'mp_center_puff')!.output).toBe('Y')
    expect(changedRows(s().view!.modes[0], s().base?.modes[0] ?? null).size).toBe(0)
    expect(s().notice).toMatchObject({ kind: 'success' })
    expect(words(s().notice)).toBe(es.notices.didSave)
    end()
  })

  it('if it did not arrive, the changes stay marked', async () => {
    const { demo, s } = prepare()
    const end = await s().start()
    await s().newStandaloneProfile()
    await s().assign(1, 'mp_center_puff', 'Y')
    demo.cutSave(false)
    await turns()
    demo.setState('connected')
    await turns(6)
    expect(s().hasChanges).toBe(true)
    expect(changedRows(s().view!.modes[0], s().base?.modes[0] ?? null).size).toBe(1)
    end()
  })
})

describe('I. start-up', () => {
  it('listens to the five usual events BEFORE asking for anything', async () => {
    const { api, s } = prepare()
    const order: string[] = []
    const real = api.listen.bind(api)
    vi.spyOn(api, 'listen').mockImplementation(async (ev, fn) => {
      order.push(`listen:${ev}`)
      return real(ev, fn)
    })
    for (const m of ['controllerState', 'view', 'openProfile', 'recentLog'] as const) {
      const original = (api[m] as (...a: unknown[]) => Promise<unknown>).bind(api)
      vi.spyOn(api, m).mockImplementation((async (...a: unknown[]) => {
        order.push(m)
        return original(...a)
      }) as never)
    }
    const end = await s().start()
    const firstQuestion = order.findIndex((x) => !x.startsWith('listen:'))
    expect(order.slice(0, firstQuestion)).toHaveLength(5)
    expect(order.slice(firstQuestion).some((x) => x.startsWith('listen:'))).toBe(false)
    end()
  })

  it('an event that arrives while asking is applied afterwards: the newest wins', async () => {
    const { api, demo, s } = prepare()
    const original = api.controllerState.bind(api)
    vi.spyOn(api, 'controllerState').mockImplementation(async () => {
      const before = await original() // Connected
      demo.setState('bench_firmware')
      await turn() // the `controller` event arrives before the response
      return before
    })
    const end = await s().start()
    expect(s().controller?.kind).toBe('bench_firmware')
    end()
  })

  it('if an event cannot be listened to, it says so in Spanish, the screen fills and no listeners are left', async () => {
    const { api, s } = prepare()
    const removed: EventName[] = []
    const real = api.listen.bind(api)
    vi.spyOn(api, 'listen').mockImplementation(async (ev, fn) => {
      if (ev === 'view') throw 'listen failed'
      const remove = await real(ev, fn)
      return () => {
        removed.push(ev)
        remove()
      }
    })
    const end = await s().start()
    expect(s().notice).toMatchObject({ kind: 'error' })
    expect(words(s().notice)).toBe(es.errors.listenFailed)
    expect(s().controller?.kind).toBe('connected')
    end()
    expect(removed.sort()).toEqual(['after_reconnect', 'close_requested', 'controller', 'log'])
  })

  it('a cancelled start-up (React StrictMode) logs nothing twice', async () => {
    const { api, s } = prepare()
    const original = api.recentLog.bind(api)
    let first = true
    vi.spyOn(api, 'recentLog').mockImplementation(async (max) => {
      if (first) {
        first = false
        // While it starts for the first time, the core notes something (it also arrives as an event).
        await api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })
        await turn()
      }
      return original(max)
    })
    const signal = { canceled: false }
    const firstStart = s().start(signal)
    signal.canceled = true
    const secondStart = s().start()
    const [end1, end2] = await Promise.all([firstStart, secondStart])
    // React calls the first one's cleanup when it can: whatever arrives in the meantime, once.
    await api.zero()
    await turns()
    end1()
    const texts = s().log.map((r) => r.text)
    expect(texts.filter((t) => t === 'created profile without a game Perfil_1.csv')).toHaveLength(1)
    expect(texts.filter((t) => t === 'controller connected: board rev04b, firmware 0.5.0')).toHaveLength(1)
    expect(texts.filter((t) => t === 'tube zero requested')).toHaveLength(1)
    end2()
  })
})

describe('C. preferences are tried 150 ms after the last change', () => {
  async function withProfile() {
    vi.useFakeTimers()
    const p = prepare()
    const start = p.s().start()
    await vi.runAllTimersAsync()
    const end = await start
    await p.s().newStandaloneProfile()
    await vi.runAllTimersAsync()
    return { ...p, end, set: vi.spyOn(p.api, 'setPref') }
  }

  it('groups consecutive changes and sends only the last one, at 150 ms', async () => {
    const { s, set, end } = await withProfile()
    void s().schedulePref('puff_threshold', 41)
    await vi.advanceTimersByTimeAsync(100)
    void s().schedulePref('puff_threshold', 42)
    await vi.advanceTimersByTimeAsync(149)
    expect(set).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(set).toHaveBeenCalledTimes(1)
    expect(set).toHaveBeenCalledWith('puff_threshold', 42, 'game')
    end()
  })

  it('«Discard» cancels what is pending: a late timer does not dirty it again', async () => {
    const { s, set, end } = await withProfile()
    const result = s().schedulePref('puff_threshold', 45)
    await s().discard()
    await vi.advanceTimersByTimeAsync(500)
    expect(set).not.toHaveBeenCalled()
    expect(await result).toEqual({ kind: 'canceled' })
    expect(s().hasChanges).toBe(false)
    end()
  })

  it('«Save» sends what is pending first', async () => {
    const { api, s, set, end } = await withProfile()
    const save = vi.spyOn(api, 'save')
    void s().schedulePref('puff_threshold', 45)
    const g = s().save()
    await vi.runAllTimersAsync()
    await g
    expect(set).toHaveBeenCalledWith('puff_threshold', 45, 'game')
    expect(set.mock.invocationCallOrder[0]).toBeLessThan(save.mock.invocationCallOrder[0])
    end()
  })

  it('flushing sends at once (when the control unmounts)', async () => {
    const { s, set, end } = await withProfile()
    void s().schedulePref('sip_threshold', 45)
    void s().flushPref('sip_threshold')
    expect(set).toHaveBeenCalledWith('sip_threshold', 45, 'game')
    await vi.advanceTimersByTimeAsync(500)
    expect(set).toHaveBeenCalledTimes(1)
    end()
  })

  it('if the core does not accept it, it returns its text', async () => {
    const { s, end } = await withProfile()
    const r = s().schedulePref('sip_threshold_soft', 39)
    await vi.advanceTimersByTimeAsync(150)
    // The message is composed when painted (it follows the language): composed here in the active one, `es`.
    const result = await r
    expect(result).toMatchObject({ kind: 'error' })
    expect(result.kind === 'error' && composeNotice(result.text, texts())).toBe(
      'El umbral suave del sorbo (39) tiene que quedar al menos 2 puntos por debajo del fuerte (40)',
    )
    end()
  })
})

describe('opening another profile while saving', () => {
  it('waits for the save: it neither asks nor leaves a dialog hanging', async () => {
    const p = createDemo({ delay: 5, coverDelay: 0, telemetry: false })
    const source = createTelemetrySource((f) => {
      f(0)
      return 1
    })
    const store = createAppStore(p, source)
    const s = () => store.getState()
    const end = await s().start()
    await s().newStandaloneProfile()
    await s().assign(1, 'mp_center_puff', 'Y')
    await s().save()
    expect(s().dialog).toEqual({ kind: 'replace', replaces: 'El_Faro_del_Norte.csv', reason: { code: 'other_profile', name: 'El Faro del Norte' } })
    const saving = s().confirmReplace() // takes ~700 ms in the demo
    const opening = s().newStandaloneProfile()
    await Promise.all([saving, opening])
    expect(s().dialog).toBeNull()
    expect(s().openProfile).toBe('Perfil_2.csv')
    expect(s().hasChanges).toBe(false)
    end()
  })
})

describe('«Save and continue»', () => {
  it('saves (confirming the replacement) and then opens what was asked for', async () => {
    const { s } = prepare()
    const end = await s().start()
    await s().loadGames()
    await s().newStandaloneProfile()
    await s().assign(1, 'mp_center_puff', 'Y')
    const tree = s().games!.find((j) => j.name === 'Árbol de Cristal')!
    await s().openGame(tree)
    expect(s().dialog).toEqual({ kind: 'change' })
    await s().saveAndContinue()
    expect(s().dialog).toEqual({ kind: 'replace', replaces: 'El_Faro_del_Norte.csv', reason: { code: 'other_profile', name: 'El Faro del Norte' } })
    expect(s().openProfile).toBe('Perfil_1.csv')
    await s().confirmReplace()
    expect(s().openProfile).toBe('Arbol_de_Cristal.csv')
    expect(s().hasChanges).toBe(false)
    end()
  })
})

describe('H. the log', () => {
  it('each entry carries a stable identifier that keeps growing past the cap of 500', async () => {
    const { api, s } = prepare()
    const end = await s().start()
    for (let i = 0; i < 510; i++) await api.zero()
    await turns()
    const r = s().log
    expect(r).toHaveLength(500)
    const ids = r.map((x) => x.id)
    expect(new Set(ids).size).toBe(500)
    expect(ids.every((id, i) => i === 0 || id > ids[i - 1])).toBe(true)
    end()
  })
})
