// @vitest-environment jsdom
//
// The store and the advanced settings: they are requested on start-up, on opening a profile and with the controller's
// events; they belong TO THE open profile (with no profile there is nothing to see or change); «Save» and «Discard» count them
// with the profile, the PC-copy notice is not lost, and resetting asks first if own values
// would be lost.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDemo } from '@/api/demo'
import { composeNotice, createAppStore, type Notice } from '@/state'
import { texts } from '@/i18n/state'
import { createTelemetrySource } from '@/logic/telemetry'
import { titleOf } from '@/logic/advanced'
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
  return { ...p, store, s: () => store.getState() }
}

/** Starts the store and opens a profile with no game: the advanced settings belong to an open profile. */
async function startWithProfile(s: () => ReturnType<ReturnType<typeof prepare>['store']['getState']>) {
  const end = await s().start()
  await s().newStandaloneProfile()
  return end
}

const own = (v: ReturnType<ReturnType<typeof prepare>['s']>['advanced'], key: string) =>
  v?.groups.flatMap((g) => g.params).find((p) => p.key === key)?.own ?? null

afterEach(() => {
  vi.restoreAllMocks()
})

describe('if the first request for the advanced settings fails', () => {
  it('it records it (so the screen can offer to retry), and the next attempt that succeeds clears it', async () => {
    const { api, s } = prepare()
    const request = vi.spyOn(api, 'advanced').mockRejectedValue({ kind: 'link', text: 'the controller does not answer', cause: { kind: 'link', reason: { code: 'no_reply_in_time' } } })
    const end = await s().start()
    await turn()
    expect(s().advanced).toBeNull()
    // Composed when painted (it follows the language): here, in the active one.
    expect(composeNotice(s().advancedError!, texts())).toBe(es.errors.cause.link.no_reply_in_time)
    // No notice appears at the top: it is a background update.
    expect(s().notice).toBeNull()
    request.mockRestore()
    await s().loadAdvanced()
    expect(s().advancedError).toBeNull()
    expect(s().advanced).not.toBeNull()
    end()
  })

  it('with the settings already loaded, a background failure stays silent and does not cover them', async () => {
    const { api, s } = prepare()
    const end = await s().start()
    await turn()
    expect(s().advanced).not.toBeNull()
    vi.spyOn(api, 'advanced').mockRejectedValue({ kind: 'link', text: 'the controller does not answer', cause: { kind: 'link', reason: { code: 'no_reply_in_time' } } })
    await s().loadAdvanced()
    expect(s().advancedError).toBeNull()
    expect(s().advanced).not.toBeNull()
    end()
  })
})

describe('requesting the advanced settings', () => {
  it('they are requested on start-up: with no profile open they come empty; on opening one, its six groups', async () => {
    const { api, s } = prepare()
    const request = vi.spyOn(api, 'advanced')
    const end = await s().start()
    await turn()
    expect(request).toHaveBeenCalled()
    expect(s().advanced).toMatchObject({ open_profile: false, groups: [] })
    expect(s().view).toBeNull()
    await s().newStandaloneProfile()
    await turn()
    expect(s().advanced?.open_profile).toBe(true)
    expect(s().advanced?.groups).toHaveLength(6)
    end()
  })

  it('when the controller connects (the `controller` event) and after reconnecting they are requested again', async () => {
    const { api, demo, s } = prepare()
    const end = await s().start()
    await turn()
    const request = vi.spyOn(api, 'advanced')
    demo.setState('searching')
    await turn()
    await turn()
    expect(request).toHaveBeenCalledTimes(1)
    demo.setState('connected')
    await turn()
    await turn()
    expect(request.mock.calls.length).toBeGreaterThanOrEqual(2)
    // A cut-off save that was resolved on reconnecting: also.
    await s().newStandaloneProfile()
    await s().assign(1, 'mp_center_puff', 'Y')
    request.mockClear()
    demo.cutSave(true)
    await turn()
    demo.setState('connected')
    await turn()
    await turn()
    expect(request).toHaveBeenCalled()
    end()
  })
})

describe('editing with a profile open', () => {
  it('setting a value returns null if it went well, leaves unsaved changes and marks the value as own', async () => {
    const { s } = prepare()
    const end = await startWithProfile(s)
    expect(await s().setAdvanced('joy.dz', 0.4)).toBeNull()
    expect(own(s().advanced, 'joy.dz')).toBe(0.4)
    expect(s().hasChanges).toBe(true)
    expect(s().advanced?.saved).toBe(false)
    end()
  })

  it('a value the core rejects gives its message (with no notice at the top) and changes nothing', async () => {
    const { s } = prepare()
    const end = await startWithProfile(s)
    const text = await s().setAdvanced('ps1.puff.soft', 120)
    expect(text).not.toBeNull()
    expect(composeNotice(text!, texts())).toBe('120 % no vale para «Umbral suave del soplo del tubo izquierdo»: tiene que estar entre 0 % y 100 %')
    expect(s().notice).toBeNull()
    expect(own(s().advanced, 'ps1.puff.soft')).toBeNull()
    expect(s().hasChanges).toBe(false)
    end()
  })

  it('resetting a single value does not ask; the PS1 preset sets 3/6/12/60', async () => {
    const { s } = prepare()
    const end = await startWithProfile(s)
    await s().setAdvanced('joy.dz', 0.4)
    expect(await s().resetKey('joy.dz')).toBeNull()
    expect(own(s().advanced, 'joy.dz')).toBeNull()
    await s().requestPs1TriggerPreset()
    expect(s().dialog).toBeNull()
    expect([own(s().advanced, 'ps1.puff.release'), own(s().advanced, 'ps1.sip.max')]).toEqual([3, 60])
    end()
  })

  it('the PS1 preset asks if it would overwrite a threshold already edited: nothing goes out until confirmed, and cancelling leaves it as it was', async () => {
    const { api, s } = prepare()
    const end = await startWithProfile(s)
    await s().setAdvanced('ps1.sip.soft', 10)
    expect(s().advanced?.trigger_preset_overwrites_values).toBe(true)
    const preset = vi.spyOn(api, 'ps1TriggerPreset')
    await s().requestPs1TriggerPreset()
    expect(s().dialog).toEqual({ kind: 'triggerPreset' })
    expect(preset).not.toHaveBeenCalled()
    s().goBack('triggerPreset')
    expect(s().dialog).toBeNull()
    expect(preset).not.toHaveBeenCalled()
    expect(own(s().advanced, 'ps1.sip.soft')).toBe(10)
    // Confirming applies it, closes the dialog and leaves the preset's values (which can be discarded).
    await s().requestPs1TriggerPreset()
    await s().confirmPs1TriggerPreset()
    expect(s().dialog).toBeNull()
    expect(preset).toHaveBeenCalledTimes(1)
    expect([own(s().advanced, 'ps1.sip.soft'), own(s().advanced, 'ps1.puff.max')]).toEqual([6, 60])
    // Once applied, it no longer overwrites anything: asking again does not ask.
    expect(s().advanced?.trigger_preset_overwrites_values).toBe(false)
    await s().requestPs1TriggerPreset()
    expect(s().dialog).toBeNull()
    end()
  })

  it('confirming the preset with no dialog open does nothing, and an error applying it shows in the notice at the top', async () => {
    const { api, s } = prepare()
    const end = await startWithProfile(s)
    const preset = vi.spyOn(api, 'ps1TriggerPreset')
    await s().confirmPs1TriggerPreset()
    expect(preset).not.toHaveBeenCalled()
    await s().setAdvanced('ps1.puff.hard', 20)
    await s().requestPs1TriggerPreset()
    expect(s().dialog).toEqual({ kind: 'triggerPreset' })
    preset.mockRejectedValue({ kind: 'profile', text: 'not possible', cause: { kind: 'unknown_setting', name: 'x' } })
    await s().confirmPs1TriggerPreset()
    expect(s().dialog).toBeNull()
    expect(s().notice).toMatchObject({ kind: 'error' })
    expect(words(s().notice)).toBe(es.errors.cause.unknownSetting('x'))
    expect(own(s().advanced, 'ps1.puff.hard')).toBe(20)
    end()
  })

  it('an error from the preset shows in the notice at the top', async () => {
    const { api, s } = prepare()
    const end = await startWithProfile(s)
    vi.spyOn(api, 'ps1TriggerPreset').mockRejectedValue({ kind: 'profile', text: 'not possible', cause: { kind: 'unknown_setting', name: 'x' } })
    await s().requestPs1TriggerPreset()
    expect(s().notice).toMatchObject({ kind: 'error' })
    expect(words(s().notice)).toBe(es.errors.cause.unknownSetting('x'))
    end()
  })
})

describe('saving and discarding the advanced settings', () => {
  it('saving with a profile open and changes in both says the profile and the advanced settings are saved', async () => {
    const { s } = prepare()
    const end = await startWithProfile(s)
    await s().assign(1, 'mp_center_puff', 'Y')
    await s().setAdvanced('joy.dz', 0.4)
    await s().save()
    // The controller held another game's profile: it asks for confirmation.
    expect(s().dialog?.kind).toBe('replace')
    await s().confirmReplace()
    // The new profile (the template, without its `touch` row) has nothing to review: no line under the notice.
    expect(words(s().notice)).toBe('«Perfil 1» y los ajustes avanzados están guardados en el mando.')
    expect(s().hasChanges).toBe(false)
    end()
  })

  it('discarding throws away the advanced settings with the profile and leaves it open', async () => {
    const { s } = prepare()
    const end = await startWithProfile(s)
    await s().setAdvanced('joy.dz', 0.4)
    await s().discard()
    expect(own(s().advanced, 'joy.dz')).toBeNull()
    expect(s().hasChanges).toBe(false)
    expect(s().notice?.kind).toBe('info')
    expect(s().openProfile).toBe('Perfil_1.csv')
    end()
  })

  it('with unsaved advanced settings, opening another profile asks, just as with any change to the profile', async () => {
    const { s } = prepare()
    const end = await startWithProfile(s)
    await s().setAdvanced('joy.dz', 0.4)
    await s().newStandaloneProfile()
    expect(s().dialog).toEqual({ kind: 'change' })
    expect(s().openProfile).toBe('Perfil_1.csv')
    end()
  })
})

describe('resetting asks if own values would be lost', () => {
  it('a group with no own values neither asks nor does anything; with them, it asks and on confirming removes them', async () => {
    const { api, s } = prepare()
    const end = await startWithProfile(s)
    const reset = vi.spyOn(api, 'resetAdvanced')
    await s().requestReset({ group: { kind: 'joystick' } })
    expect(s().dialog).toBeNull()
    expect(reset).not.toHaveBeenCalled()

    await s().setAdvanced('joy.dz', 0.4)
    await s().setAdvanced('joy.expo', 1.5)
    await s().requestReset({ group: { kind: 'joystick' } })
    // The dialog carries the group, and writes its title from the catalog (phase 5 R1): with `es`, «Joystick», as before.
    expect(s().dialog).toEqual({ kind: 'reset', scope: { group: { kind: 'joystick' } }, own: 2, group: { kind: 'joystick' } })
    const d = s().dialog
    expect(d?.kind === 'reset' && d.group && titleOf(texts(), d.group)).toBe('Joystick')
    // Cancelling touches nothing.
    s().goBack('reset')
    expect(s().dialog).toBeNull()
    expect(own(s().advanced, 'joy.dz')).toBe(0.4)

    await s().requestReset({ group: { kind: 'joystick' } })
    await s().confirmReset()
    expect(reset).toHaveBeenCalledWith({ group: { kind: 'joystick' } })
    expect(own(s().advanced, 'joy.dz')).toBeNull()
    expect(s().dialog).toBeNull()
    end()
  })

  it('reset everything: there is nothing to lose with no own values; with them, it asks', async () => {
    const { s } = prepare()
    const end = await startWithProfile(s)
    await s().requestReset({ all: true })
    expect(s().dialog).toBeNull()
    await s().setAdvanced('az.n', 100)
    await s().requestReset({ all: true })
    expect(s().dialog).toEqual({ kind: 'reset', scope: { all: true }, own: 1, group: null })
    await s().confirmReset()
    expect(s().advanced?.has_own_values).toBe(false)
    end()
  })

  it('resetting a single value through `requestReset` does not ask', async () => {
    const { s } = prepare()
    const end = await startWithProfile(s)
    await s().setAdvanced('az.n', 100)
    await s().requestReset({ key: 'az.n' })
    expect(s().dialog).toBeNull()
    expect(own(s().advanced, 'az.n')).toBeNull()
    end()
  })
})

describe('a click that takes the focus from a typed field: the field command goes out at the same time and the store waits for it before deciding', () => {
  /**
   * What a numeric field does on losing focus with a typed value: its command goes out (one turn late, like
   * the core's) and is noted in the store. The button's action runs while that command is still in flight.
   */
  function fieldCommand(s: ReturnType<typeof prepare>['s'], key: string, value: number) {
    const request = (async () => {
      await turn()
      return s().setAdvanced(key, value)
    })()
    s().trackApply(request)
    return request
  }

  it('the PS1 preset asks if the value it would overwrite has just been typed, and does not apply it until confirmed', async () => {
    const { api, s } = prepare()
    const end = await startWithProfile(s)
    const preset = vi.spyOn(api, 'ps1TriggerPreset')
    expect(s().advanced?.trigger_preset_overwrites_values).toBe(false)
    const request = fieldCommand(s, 'ps1.puff.soft', 10)
    await s().requestPs1TriggerPreset()
    await request
    expect(s().dialog).toEqual({ kind: 'triggerPreset' })
    expect(preset).not.toHaveBeenCalled()
    // Cancelling does not touch the typed value.
    s().goBack('triggerPreset')
    expect(own(s().advanced, 'ps1.puff.soft')).toBe(10)
    end()
  })

  it('what is typed and not applied (the field has not lost the focus yet) counts too: the store applies it before asking', async () => {
    const { api, s } = prepare()
    const end = await startWithProfile(s)
    const preset = vi.spyOn(api, 'ps1TriggerPreset')
    let applied = false
    s().registerField('field', async () => {
      applied = true
      await fieldCommand(s, 'ps1.sip.hard', 20)
    })
    await s().requestPs1TriggerPreset()
    expect(applied).toBe(true)
    expect(s().dialog).toEqual({ kind: 'triggerPreset' })
    expect(preset).not.toHaveBeenCalled()
    end()
  })

  it('with nothing typed the preset still does not ask', async () => {
    const { api, s } = prepare()
    const end = await startWithProfile(s)
    const preset = vi.spyOn(api, 'ps1TriggerPreset')
    await s().requestPs1TriggerPreset()
    expect(s().dialog).toBeNull()
    expect(preset).toHaveBeenCalledTimes(1)
    end()
  })

  it('resetting a group counts the value just typed: it asks, and says 1 is lost', async () => {
    const { api, s } = prepare()
    const end = await startWithProfile(s)
    const reset = vi.spyOn(api, 'resetAdvanced')
    const request = fieldCommand(s, 'ps1.puff.soft', 10)
    await s().requestReset({ group: { kind: 'sensor', n: 1 } })
    await request
    expect(s().dialog).toMatchObject({ kind: 'reset', scope: { group: { kind: 'sensor', n: 1 } }, own: 1 })
    expect(reset).not.toHaveBeenCalled()
    expect(own(s().advanced, 'ps1.puff.soft')).toBe(10)
    end()
  })

  it('reset everything counts the value just typed: it asks instead of assuming there is nothing to lose', async () => {
    const { api, s } = prepare()
    const end = await startWithProfile(s)
    const reset = vi.spyOn(api, 'resetAdvanced')
    const request = fieldCommand(s, 'joy.dz', 0.4)
    await s().requestReset({ all: true })
    await request
    expect(s().dialog).toEqual({ kind: 'reset', scope: { all: true }, own: 1, group: null })
    expect(reset).not.toHaveBeenCalled()
    end()
  })

  it('resetting a group that only had invalid rows: the value just typed in it makes it ask and is not lost', async () => {
    const { api, s } = prepare()
    const end = await startWithProfile(s)
    // A profile with two bad rows on the centre tube and an own value that is removed first (with no own values, «Reset» did not ask).
    await s().importProfile()
    expect(s().advanced?.problems).toHaveLength(2)
    await s().resetKey('ps2.puff.release')
    const reset = vi.spyOn(api, 'resetAdvanced')
    const request = fieldCommand(s, 'ps2.puff.soft', 20)
    await s().requestReset({ group: { kind: 'sensor', n: 2 } })
    await request
    expect(s().dialog).toMatchObject({ kind: 'reset', scope: { group: { kind: 'sensor', n: 2 } }, own: 1 })
    expect(reset).not.toHaveBeenCalled()
    expect(own(s().advanced, 'ps2.puff.soft')).toBe(20)
    end()
  })
})

describe('two advanced-settings commands at once', () => {
  it('if the first one answers last, its (earlier) reply does not overwrite what the second already showed', async () => {
    const { api, s } = prepare()
    const end = await startWithProfile(s)
    await turn()
    // The two commands run in the order they go out (the second already includes the first), but the first's
    // response arrives after the second's.
    const original = api.setAdvanced.bind(api)
    let outputs = 0
    vi.spyOn(api, 'setAdvanced').mockImplementation(async (...a: Parameters<typeof original>) => {
      const mine = ++outputs
      const view = await original(...a)
      if (mine === 1) for (let i = 0; i < 5; i++) await turn()
      return view
    })
    const first = s().setAdvanced('ps1.puff.soft', 10)
    const second = s().setAdvanced('ps1.puff.hard', 20)
    expect(await Promise.all([first, second])).toEqual([null, null])
    // The view that remains is the second's: it carries both values. With the old response on top, the second would be missing.
    expect(own(s().advanced, 'ps1.puff.soft')).toBe(10)
    expect(own(s().advanced, 'ps1.puff.hard')).toBe(20)
    end()
  })

  it('and the other way round (the second answers last) the view of the second stays, which is the newest', async () => {
    const { api, s } = prepare()
    const end = await startWithProfile(s)
    await turn()
    const original = api.setAdvanced.bind(api)
    let outputs = 0
    vi.spyOn(api, 'setAdvanced').mockImplementation(async (...a: Parameters<typeof original>) => {
      const mine = ++outputs
      const view = await original(...a)
      if (mine === 2) for (let i = 0; i < 5; i++) await turn()
      return view
    })
    await Promise.all([s().setAdvanced('ps1.puff.soft', 10), s().setAdvanced('ps1.puff.hard', 20)])
    expect(own(s().advanced, 'ps1.puff.soft')).toBe(10)
    expect(own(s().advanced, 'ps1.puff.hard')).toBe(20)
    end()
  })
})

describe('«Saved on the controller, PC copy missing»: a notice that stays', () => {
  it('saving with the PC copy stale leaves the mark and the reason, with no notice at the top repeating the title; the mark does not go away', async () => {
    const { demo, s } = prepare()
    const end = await s().start()
    await s().newStandaloneProfile()
    await s().assign(1, 'mp_center_puff', 'Y')
    demo.setPcCopyStale(true)
    await s().save()
    await s().confirmReplace()
    expect(s().pcCopyStale).toBe(true)
    expect(s().copyCause).toEqual({ kind: 'io', reason: 'other', detail: 'the profiles folder is not available' })
    // The first time the persistent notice appears by itself: no notice at the top repeats it.
    expect(s().notice).toBeNull()
    // The mark remains, also after repainting the view or requesting the advanced settings.
    await s().loadAdvanced()
    expect(s().pcCopyStale).toBe(true)
    end()
  })

  it('the mark comes from the views and from the advanced settings, and is removed when they say it no longer applies', async () => {
    const { demo, s } = prepare()
    const end = await s().start()
    demo.setPcCopyStale(true)
    await s().loadAdvanced()
    expect(s().pcCopyStale).toBe(true)
    // A new view says the same (here it comes from the core's `view` event).
    await s().newStandaloneProfile()
    expect(s().pcCopyStale).toBe(true)
    demo.setPcCopyStale(false)
    await turn()
    expect(s().pcCopyStale).toBe(false)
    expect(s().copyCause).toBeNull()
    end()
  })

  it('retrying: if it keeps failing the mark stays with its text; if it succeeds it is removed, with its notice', async () => {
    const { demo, s } = prepare()
    const end = await s().start()
    demo.setPcCopyStale(true)
    await s().loadAdvanced()
    expect(s().pcCopyStale).toBe(true)

    // The disk still cannot be written: the notice at the top is short (the reason is carried by the persistent one).
    await s().retryPcCopy()
    expect(s().pcCopyStale).toBe(true)
    expect(s().copyCause).toEqual({ kind: 'io', reason: 'other', detail: 'the profiles folder is not available' })
    expect(s().notice).toMatchObject({ kind: 'error' })
    expect(words(s().notice)).toBe(es.pcCopy.stillOutOfDate)
    expect(s().retryingCopy).toBe(false)

    // With the disk fixed, the retry brings it up to date and the mark disappears.
    demo.setPcDiskFails(false)
    await s().retryPcCopy()
    expect(s().pcCopyStale).toBe(false)
    expect(s().copyCause).toBeNull()
    expect(s().notice).toMatchObject({ kind: 'success' })
    expect(words(s().notice)).toBe(es.pcCopy.upToDate)
    expect(s().advanced?.pc_copy_stale).toBe(false)
    end()
  })

  it('a retry that fails outright (the core does not answer) also requests the view and the settings again', async () => {
    const { demo, api, s } = prepare()
    const end = await startWithProfile(s)
    demo.setPcCopyStale(true)
    await s().loadAdvanced()
    const view = vi.spyOn(api, 'view')
    const advanced = vi.spyOn(api, 'advanced')
    const changes = vi.spyOn(api, 'hasChanges')
    vi.spyOn(api, 'retryPcCopy').mockRejectedValue({ kind: 'link', text: 'the controller does not answer', cause: { kind: 'link', reason: { code: 'no_reply_in_time' } } })
    await s().retryPcCopy()
    // The error is shown...
    expect(s().notice).toMatchObject({ kind: 'error' })
    expect(words(s().notice)).toBe(es.errors.cause.link.no_reply_in_time)
    expect(s().retryingCopy).toBe(false)
    // ...and what is seen is what the core says now, not what it was before trying.
    expect(view).toHaveBeenCalled()
    expect(advanced).toHaveBeenCalled()
    expect(changes).toHaveBeenCalled()
    end()
  })

  it('a real save with the disk fixed removes it too', async () => {
    const { demo, s } = prepare()
    const end = await s().start()
    demo.setPcCopyStale(true)
    await s().loadAdvanced()
    demo.setPcDiskFails(false)
    await s().setAdvanced('joy.dz', 0.4)
    await s().save()
    expect(s().pcCopyStale).toBe(false)
    expect(s().notice).toMatchObject({ kind: 'success' })
    end()
  })
})
