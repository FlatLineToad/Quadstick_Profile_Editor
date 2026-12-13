// @vitest-environment jsdom
//
// `needs_confirmation` has two uses: replacing the profile the controller holds (`replaces` is its file) and overwriting
// the sensitivity default values the controller has that differ (`replaces` is `prefs.csv`, and `reason` says what
// changes). The store separates them into two distinct dialogs; `save(true)` is the same in both (it saves what is here).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDemo } from '@/api/demo'
import { type Notice, composeNotice, createAppStore, PREFS_FILE } from '@/state'
import { texts } from '@/i18n/state'
import { createTelemetrySource } from '@/logic/telemetry'

/** The words of a notice as the screen paints them (in the tests' language): the store keeps a function of the catalog. */
const words = (a: Notice | null | undefined) => (a ? composeNotice(a.text, texts()) : undefined)

afterEach(() => vi.restoreAllMocks())

async function withProfile() {
  const p = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  const store = createAppStore(p, source)
  const end = await store.getState().start()
  await store.getState().newStandaloneProfile()
  return { ...p, store, s: () => store.getState(), end }
}

describe('saving asks for confirmation', () => {
  it('with `replaces` = prefs.csv the dialog is the one about the controller default values, with what changes as is', async () => {
    const { api, s, end } = await withProfile()
    const conflicts = [{ name: 'sip_puff_threshold', controller: 50, app: 45 }]
    vi.spyOn(api, 'save').mockResolvedValue({ kind: 'needs_confirmation', replaces: PREFS_FILE, reason: { code: 'controller_prefs', conflicts } })
    await s().save()
    expect(s().dialog).toEqual({ kind: 'controllerPrefs', conflicts, replaceConfirmed: false })
    end()
  })

  it('with the file of another profile it is still «replace»', async () => {
    const { api, s, end } = await withProfile()
    vi.spyOn(api, 'save').mockResolvedValue({ kind: 'needs_confirmation', replaces: 'Other_game.csv', reason: { code: 'other_profile', name: 'Other game' } })
    await s().save()
    expect(s().dialog).toEqual({ kind: 'replace', replaces: 'Other_game.csv', reason: { code: 'other_profile', name: 'Other game' } })
    end()
  })

  it('confirming saves again with the confirmation set and closes the dialog', async () => {
    const { api, s, end } = await withProfile()
    const save = vi
      .spyOn(api, 'save')
      .mockResolvedValueOnce({ kind: 'needs_confirmation', replaces: PREFS_FILE, reason: { code: 'controller_prefs', conflicts: [{ name: 'sip_puff_threshold', controller: 50, app: 45 }] } })
      .mockResolvedValueOnce({ kind: 'done' })
    await s().save()
    await s().confirmReplace()
    expect(save.mock.calls.map((c) => c[0])).toEqual([false, true])
    expect(s().dialog).toBeNull()
    end()
  })
})

describe('«Keep the controller’s values» (fix round 2 of 16b)', () => {
  const CHANGES = [{ name: 'sip_puff_threshold', controller: 50, app: 45 }]

  it('the question from `save(true)` says the profile replacement was already confirmed; the one from `save(false)`, that it was not', async () => {
    const { api, s, end } = await withProfile()
    vi.spyOn(api, 'save')
      .mockResolvedValueOnce({ kind: 'needs_confirmation', replaces: 'Other_game.csv', reason: { code: 'other_profile', name: 'Other game' } })
      .mockResolvedValueOnce({ kind: 'needs_confirmation', replaces: PREFS_FILE, reason: { code: 'controller_prefs', conflicts: CHANGES } })
    await s().save()
    expect(s().dialog?.kind).toBe('replace')
    await s().confirmReplace()
    expect(s().dialog).toEqual({ kind: 'controllerPrefs', conflicts: CHANGES, replaceConfirmed: true })
    end()
  })

  it('sends the command, takes its view and goes on saving WITHOUT confirming the profile replacement if it had not been asked', async () => {
    const { api, s, end } = await withProfile()
    const save = vi
      .spyOn(api, 'save')
      .mockResolvedValueOnce({ kind: 'needs_confirmation', replaces: PREFS_FILE, reason: { code: 'controller_prefs', conflicts: CHANGES } })
      .mockResolvedValueOnce({ kind: 'done' })
    const command = vi.spyOn(api, 'keepControllerValues')
    await s().save()
    await s().keepControllerValues()
    expect(command).toHaveBeenCalledTimes(1)
    expect(save.mock.calls.map((c) => c[0])).toEqual([false, false])
    expect(s().dialog).toBeNull()
    expect(s().view).toEqual(await api.view())
    end()
  })

  it('after the replace-the-profile question already confirmed, it goes on with `save(true)`: what was answered is not asked again', async () => {
    const { api, s, end } = await withProfile()
    const save = vi
      .spyOn(api, 'save')
      .mockResolvedValueOnce({ kind: 'needs_confirmation', replaces: 'Other_game.csv', reason: { code: 'other_profile', name: 'Other game' } })
      .mockResolvedValueOnce({ kind: 'needs_confirmation', replaces: PREFS_FILE, reason: { code: 'controller_prefs', conflicts: CHANGES } })
      .mockResolvedValueOnce({ kind: 'done' })
    await s().save()
    await s().confirmReplace()
    await s().keepControllerValues()
    expect(save.mock.calls.map((c) => c[0])).toEqual([false, true, true])
    expect(s().dialog).toBeNull()
    end()
  })

  it('the command goes BEFORE saving again', async () => {
    const { api, s, end } = await withProfile()
    const command: string[] = []
    vi.spyOn(api, 'save').mockImplementation(async (confirm) => {
      command.push(`save(${confirm})`)
      return command.length === 1 ? { kind: 'needs_confirmation', replaces: PREFS_FILE, reason: { code: 'controller_prefs', conflicts: CHANGES } } : { kind: 'done' }
    })
    const original = api.keepControllerValues.bind(api)
    vi.spyOn(api, 'keepControllerValues').mockImplementation(async () => {
      command.push('keepControllerValues')
      return original()
    })
    await s().save()
    await s().keepControllerValues()
    expect(command).toEqual(['save(false)', 'keepControllerValues', 'save(false)'])
    end()
  })

  it('the view the core returns is the one seen when saving again', async () => {
    const { api, store, s, end } = await withProfile()
    const view = (await api.view())!
    const other = { ...view, controller_dirty: !view.controller_dirty }
    const views: unknown[] = []
    vi.spyOn(api, 'save').mockImplementation(async () => {
      views.push(store.getState().view)
      return views.length === 1 ? { kind: 'needs_confirmation', replaces: PREFS_FILE, reason: { code: 'controller_prefs', conflicts: CHANGES } } : { kind: 'done' }
    })
    vi.spyOn(api, 'keepControllerValues').mockResolvedValue(other)
    await s().save()
    await s().keepControllerValues()
    expect(views[1]).toEqual(other)
    end()
  })

  it('after the command it asks again about the changes and the advanced settings, also if the save goes wrong', async () => {
    const { api, s, end } = await withProfile()
    vi.spyOn(api, 'save')
      .mockResolvedValueOnce({ kind: 'needs_confirmation', replaces: PREFS_FILE, reason: { code: 'controller_prefs', conflicts: CHANGES } })
      .mockRejectedValueOnce({ kind: 'profile', text: 'the controller does not answer' })
    await s().save()
    const has = vi.spyOn(api, 'hasChanges').mockResolvedValue(true)
    const advanced = vi.spyOn(api, 'advanced')
    await s().keepControllerValues()
    expect(has).toHaveBeenCalled()
    expect(advanced).toHaveBeenCalled()
    expect(s().hasChanges).toBe(true)
    end()
  })

  it('if the core refuses it, what had to be done after saving is not left half done: a later save does not repeat it', async () => {
    const { api, s, end } = await withProfile()
    await s().loadGames()
    await s().assign(1, 'mp_center_puff', 'Y')
    const tree = s().games!.find((j) => j.name === 'Árbol de Cristal')!
    const original = api.save.bind(api)
    let times = 0
    vi.spyOn(api, 'save').mockImplementation(async (confirm) => {
      times += 1
      return times === 1 ? { kind: 'needs_confirmation', replaces: PREFS_FILE, reason: { code: 'controller_prefs', conflicts: CHANGES } } : original(confirm)
    })
    vi.spyOn(api, 'keepControllerValues').mockRejectedValue({ kind: 'profile', text: 'not possible', cause: { kind: 'unknown_setting', name: 'x' } })
    const open = s().openProfile
    await s().openGame(tree)
    expect(s().dialog).toEqual({ kind: 'change' })
    await s().saveAndContinue()
    expect(s().dialog?.kind).toBe('controllerPrefs')
    await s().keepControllerValues()
    expect(s().openProfile).toBe(open)
    // It is saved by hand later (with the profile replacement confirmed, if it asks for one): the earlier game is not opened.
    await s().save()
    if (s().dialog?.kind === 'replace') await s().confirmReplace()
    expect(s().hasChanges).toBe(false)
    expect(s().openProfile).toBe(open)
    end()
  })

  it('if the core refuses it, it says so and nothing else is saved', async () => {
    const { api, s, end } = await withProfile()
    const save = vi.spyOn(api, 'save').mockResolvedValue({ kind: 'needs_confirmation', replaces: PREFS_FILE, reason: { code: 'controller_prefs', conflicts: CHANGES } })
    vi.spyOn(api, 'keepControllerValues').mockRejectedValue({ kind: 'profile', text: 'not possible', cause: { kind: 'unknown_setting', name: 'x' } })
    await s().save()
    await s().keepControllerValues()
    expect(save).toHaveBeenCalledTimes(1)
    expect(s().notice).toMatchObject({ kind: 'error' })
    expect(words(s().notice)).toBe(texts().errors.cause.unknownSetting('x'))
    expect(s().dialog).toBeNull()
    expect(s().saving).toBe(false)
    end()
  })

  it('while saving it does nothing', async () => {
    const { api, store, s, end } = await withProfile()
    vi.spyOn(api, 'save').mockResolvedValue({ kind: 'needs_confirmation', replaces: PREFS_FILE, reason: { code: 'controller_prefs', conflicts: CHANGES } })
    const command = vi.spyOn(api, 'keepControllerValues')
    await s().save()
    store.setState({ saving: true })
    await s().keepControllerValues()
    expect(command).not.toHaveBeenCalled()
    // And the dialog stays: the refusal comes before closing it.
    expect(s().dialog?.kind).toBe('controllerPrefs')
    end()
  })

  it('while discarding it does nothing (the same rule as `save`)', async () => {
    const { api, store, s, end } = await withProfile()
    vi.spyOn(api, 'save').mockResolvedValue({ kind: 'needs_confirmation', replaces: PREFS_FILE, reason: { code: 'controller_prefs', conflicts: CHANGES } })
    const command = vi.spyOn(api, 'keepControllerValues')
    await s().save()
    store.setState({ discarding: true })
    await s().keepControllerValues()
    expect(command).not.toHaveBeenCalled()
    expect(s().dialog?.kind).toBe('controllerPrefs')
    end()
  })

  it('with a real save in progress (the save command not yet answered) it neither sends the command nor closes the dialog', async () => {
    const { api, s, end } = await withProfile()
    let reply!: (r: { kind: 'done' }) => void
    const save = vi
      .spyOn(api, 'save')
      .mockResolvedValueOnce({ kind: 'needs_confirmation', replaces: PREFS_FILE, reason: { code: 'controller_prefs', conflicts: CHANGES } })
      .mockImplementationOnce(() => new Promise((resolve) => (reply = resolve)))
    const command = vi.spyOn(api, 'keepControllerValues')
    await s().save()
    expect(s().dialog?.kind).toBe('controllerPrefs')
    // Another save (the «Save» button of the neighbouring dialog, a shortcut) that is left waiting for the controller.
    const inProgress = s().save()
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(s().saving).toBe(true)
    await s().keepControllerValues()
    expect(command).not.toHaveBeenCalled()
    expect(s().dialog?.kind).toBe('controllerPrefs')
    reply({ kind: 'done' })
    await inProgress
    expect(save).toHaveBeenCalledTimes(2)
    end()
  })

  it('with a real discard in progress it does not send the command', async () => {
    const { api, s, end } = await withProfile()
    vi.spyOn(api, 'save').mockResolvedValue({ kind: 'needs_confirmation', replaces: PREFS_FILE, reason: { code: 'controller_prefs', conflicts: CHANGES } })
    let reply!: (v: null) => void
    vi.spyOn(api, 'discard').mockImplementation(() => new Promise((resolve) => (reply = resolve)))
    const command = vi.spyOn(api, 'keepControllerValues')
    await s().save()
    const inProgress = s().discard()
    expect(s().discarding).toBe(true)
    await s().keepControllerValues()
    expect(command).not.toHaveBeenCalled()
    reply(null)
    await inProgress
    end()
  })
})
