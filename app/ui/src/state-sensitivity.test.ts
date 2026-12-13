// @vitest-environment jsdom
//
// Per-game sensitivity in the store: each change carries its scope («game» or the controller's default value,
// «controller»), changes to the same setting in two scopes do not get mixed, «Reset» throws away what was waiting its turn and
// the scope being edited belongs to the open profile.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDemo } from '@/api/demo'
import { composeNotice, createAppStore } from '@/state'
import { texts } from '@/i18n/state'
import { createTelemetrySource } from '@/logic/telemetry'
import { CONTROLLER_HARD_CLASH } from '@/tests/pref-problems'

function prepare() {
  const p = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  const store = createAppStore(p, source)
  return { ...p, store, s: () => store.getState() }
}

async function withProfile() {
  vi.useFakeTimers()
  const p = prepare()
  const start = p.s().start()
  await vi.runAllTimersAsync()
  const end = await start
  await p.s().newStandaloneProfile()
  await vi.runAllTimersAsync()
  return { ...p, end, set: vi.spyOn(p.api, 'setPref'), reset: vi.spyOn(p.api, 'resetPref') }
}

const pref = (s: () => ReturnType<ReturnType<typeof prepare>['s']>, name: string) =>
  s().view!.prefs.find((p) => p.name === name)!

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('`schedulePref` carries the scope', () => {
  it('with no scope it writes to the game, and tells the core so', async () => {
    const { s, set, end } = await withProfile()
    void s().schedulePref('puff_threshold', 42)
    await vi.advanceTimersByTimeAsync(150)
    expect(set).toHaveBeenCalledWith('puff_threshold', 42, 'game')
    end()
  })

  it('with the «controller» scope it edits the controller default value', async () => {
    const { s, set, end } = await withProfile()
    void s().schedulePref('puff_threshold', 42, 'controller')
    await vi.advanceTimersByTimeAsync(150)
    expect(set).toHaveBeenCalledWith('puff_threshold', 42, 'controller')
    expect(pref(s, 'puff_threshold').controller_value).toBe(42)
    end()
  })

  it('the same setting in both scopes is two distinct changes: neither overwrites the other', async () => {
    const { s, set, end } = await withProfile()
    void s().schedulePref('puff_threshold', 42, 'game')
    void s().schedulePref('puff_threshold', 44, 'controller')
    await vi.advanceTimersByTimeAsync(150)
    expect(set).toHaveBeenCalledTimes(2)
    expect(set).toHaveBeenCalledWith('puff_threshold', 42, 'game')
    expect(set).toHaveBeenCalledWith('puff_threshold', 44, 'controller')
    end()
  })

  it('flushing sends at once only what belongs to that scope', async () => {
    const { s, set, end } = await withProfile()
    void s().schedulePref('sip_threshold', 45, 'game')
    void s().schedulePref('sip_threshold', 47, 'controller')
    await s().flushPref('sip_threshold', 'controller')
    expect(set).toHaveBeenCalledTimes(1)
    expect(set).toHaveBeenCalledWith('sip_threshold', 47, 'controller')
    await vi.advanceTimersByTimeAsync(150)
    expect(set).toHaveBeenCalledWith('sip_threshold', 45, 'game')
    end()
  })

  it('«Save» sends what is pending in both scopes first', async () => {
    const { s, set, api, end } = await withProfile()
    const save = vi.spyOn(api, 'save')
    void s().schedulePref('sip_threshold', 45, 'game')
    void s().schedulePref('sip_threshold', 47, 'controller')
    const g = s().save()
    await vi.runAllTimersAsync()
    await g
    expect(set).toHaveBeenCalledWith('sip_threshold', 45, 'game')
    expect(set).toHaveBeenCalledWith('sip_threshold', 47, 'controller')
    for (const order of set.mock.invocationCallOrder) expect(order).toBeLessThan(save.mock.invocationCallOrder[0])
    end()
  })
})

describe('`resetPref`', () => {
  it('removes the game row: the value is inherited again and the profile is left with changes', async () => {
    const { s, reset, end } = await withProfile()
    void s().schedulePref('puff_threshold', 42)
    await vi.advanceTimersByTimeAsync(150)
    expect(pref(s, 'puff_threshold').origin).toBe('game')
    expect(s().hasChanges).toBe(true)
    expect(await s().resetPref('puff_threshold')).toEqual({ kind: 'done' })
    expect(reset).toHaveBeenCalledWith('puff_threshold', 'game')
    expect(pref(s, 'puff_threshold').origin).not.toBe('game')
    expect(pref(s, 'puff_threshold').value).toBe(0)
    // Without the row the profile is back to the saved one: there are no changes any more.
    expect(s().hasChanges).toBe(false)
    end()
  })

  it('on the controller it writes the factory value', async () => {
    const { s, reset, end } = await withProfile()
    void s().schedulePref('sip_puff_delay_soft', 900, 'controller')
    await vi.advanceTimersByTimeAsync(150)
    expect(pref(s, 'sip_puff_delay_soft').controller_value).toBe(900)
    expect(await s().resetPref('sip_puff_delay_soft', 'controller')).toEqual({ kind: 'done' })
    expect(reset).toHaveBeenCalledWith('sip_puff_delay_soft', 'controller')
    expect(pref(s, 'sip_puff_delay_soft').controller_value).toBe(1300)
    end()
  })

  it('what was waiting its turn for that setting and scope is thrown away: what was going to be removed is not sent', async () => {
    const { s, set, end } = await withProfile()
    const pending = s().schedulePref('puff_threshold', 42)
    await s().resetPref('puff_threshold')
    await vi.advanceTimersByTimeAsync(500)
    expect(set).not.toHaveBeenCalled()
    expect(await pending).toEqual({ kind: 'canceled' })
    end()
  })

  it('on the controller it throws away what is pending for the controller, not for the game', async () => {
    const { s, set, end } = await withProfile()
    const fromController = s().schedulePref('sip_puff_delay_soft', 900, 'controller')
    void s().schedulePref('sip_puff_delay_soft', 1000, 'game')
    await s().resetPref('sip_puff_delay_soft', 'controller')
    await vi.advanceTimersByTimeAsync(500)
    expect(await fromController).toEqual({ kind: 'canceled' })
    expect(set).toHaveBeenCalledTimes(1)
    expect(set).toHaveBeenCalledWith('sip_puff_delay_soft', 1000, 'game')
    end()
  })

  it('what is pending for another scope or another setting stays as it was', async () => {
    const { s, set, end } = await withProfile()
    void s().schedulePref('puff_threshold', 42, 'controller')
    void s().schedulePref('puff_maximum', 80, 'game')
    await s().resetPref('puff_threshold', 'game')
    await vi.advanceTimersByTimeAsync(150)
    expect(set).toHaveBeenCalledWith('puff_threshold', 42, 'controller')
    expect(set).toHaveBeenCalledWith('puff_maximum', 80, 'game')
    end()
  })

  it('if the core does not accept it, it gives its text and does not touch the view', async () => {
    const { s, api, end } = await withProfile()
    const before = s().view
    vi.spyOn(api, 'resetPref').mockRejectedValue({ kind: 'profile', text: 'cannot be reset', cause: { kind: 'unknown_setting', name: 'puff_threshold' } })
    const r = await s().resetPref('puff_threshold')
    expect(r).toMatchObject({ kind: 'error' })
    // Composed when painted (it follows the language): here, in the active one.
    expect(r.kind === 'error' && composeNotice(r.text, texts())).toBe(texts().errors.cause.unknownSetting('puff_threshold'))
    expect(s().view).toBe(before)
    end()
  })

  it('if there was nothing of its own to remove (the clash comes from the controller values) nothing changes and it says so: no_changes', async () => {
    const { s, demo, end } = await withProfile()
    demo.setPrefProblem('sip_threshold', CONTROLLER_HARD_CLASH)
    await vi.runAllTimersAsync()
    expect(pref(s, 'sip_threshold').problems).not.toEqual([])
    expect(pref(s, 'sip_threshold').origin).not.toBe('game')
    expect(await s().resetPref('sip_threshold')).toEqual({ kind: 'no_changes' })
    expect(pref(s, 'sip_threshold').problems).not.toEqual([])
    end()
  })

  it('if there was a bad row to remove, it was removed: done, not no_changes', async () => {
    const { s, demo, end } = await withProfile()
    demo.setBadPrefRow('sip_threshold', 'abc')
    await vi.runAllTimersAsync()
    expect(pref(s, 'sip_threshold').problems).not.toEqual([])
    expect(await s().resetPref('sip_threshold')).toEqual({ kind: 'done' })
    expect(pref(s, 'sip_threshold').problems).toEqual([])
    end()
  })

  it('removing a row worth the same as the controller is still done: where the value comes from changes', async () => {
    const { s, end } = await withProfile()
    const fromController = pref(s, 'puff_maximum').controller_value
    void s().schedulePref('puff_maximum', fromController)
    await vi.advanceTimersByTimeAsync(150)
    expect(pref(s, 'puff_maximum')).toMatchObject({ origin: 'game', value: fromController })
    expect(await s().resetPref('puff_maximum')).toEqual({ kind: 'done' })
    expect(pref(s, 'puff_maximum')).toMatchObject({ origin: 'controller', value: fromController })
    end()
  })

  it('resetting the controller to factory when this game has its own value is done: the controller one changes, not the game one', async () => {
    const { s, end } = await withProfile()
    void s().schedulePref('sip_puff_delay_soft', 900, 'controller')
    void s().schedulePref('sip_puff_delay_soft', 1000, 'game')
    await vi.advanceTimersByTimeAsync(150)
    expect(await s().resetPref('sip_puff_delay_soft', 'controller')).toEqual({ kind: 'done' })
    expect(pref(s, 'sip_puff_delay_soft')).toMatchObject({ value: 1000, controller_value: 1300 })
    end()
  })

  it('the preferences of the open profile: with no profile open the core says so', async () => {
    vi.useFakeTimers()
    const { s } = prepare()
    const start = s().start()
    await vi.runAllTimersAsync()
    const end = await start
    expect(s().view).toBeNull()
    const r = await s().resetPref('puff_threshold')
    expect(r.kind).toBe('error')
    end()
  })
})

describe('the scope being edited', () => {
  it('starts on the game, changes with `chooseSensitivityScope` and sends what is pending first', async () => {
    const { s, set, end } = await withProfile()
    expect(s().sensitivityScope).toBe('game')
    void s().schedulePref('sip_threshold', 45, 'game')
    await s().chooseSensitivityScope('controller')
    expect(set).toHaveBeenCalledWith('sip_threshold', 45, 'game')
    expect(s().sensitivityScope).toBe('controller')
    end()
  })

  it('on opening another profile it goes back to «game»: the controller default value is edited on purpose', async () => {
    const { s, end } = await withProfile()
    await s().chooseSensitivityScope('controller')
    await s().save()
    await s().newStandaloneProfile()
    await vi.runAllTimersAsync()
    expect(s().sensitivityScope).toBe('game')
    end()
  })
})
