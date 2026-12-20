// The Tauri adapter, with the fake IPC of `@tauri-apps/api/mocks`: checks which command and which
// arguments (in camelCase) go out to the Rust layer, that events arrive without a wrapper, that
// the two error kinds (`{kind, text}` and string) come out the same and that cancelling a dialog does nothing.
import { emit } from '@tauri-apps/api/event'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EVENTS, COMMANDS, type Api } from './api'
import { errorText } from './errors'
import { es } from '@/i18n/catalogs/es'
import type { ControllerState } from './generated/ControllerState'
import { createTauri } from './tauri'

afterEach(() => clearMocks())

type Call = { cmd: string; args: Record<string, unknown> | undefined }

/** Installs the fake IPC; returns the calls that go out. `reply` gives what Rust answers. */
function simulate(reply: (cmd: string, args: Record<string, unknown>) => unknown = () => null): Call[] {
  const calls: Call[] = []
  mockIPC(
    (cmd, args) => {
      const a = (args ?? {}) as Record<string, unknown>
      if (!cmd.startsWith('plugin:event|')) calls.push({ cmd, args: args as Record<string, unknown> | undefined })
      return reply(cmd, a)
    },
    { shouldMockEvents: true },
  )
  return calls
}

describe('tauri.ts translates', () => {
  it('assign calls the command with the arguments in camelCase', async () => {
    const calls = simulate(() => ({ modes: [], prefs: [] }))
    const { api } = createTauri()
    await api.assign(7, 1, 'mp_center_puff', 'A', 'jump')
    expect(calls).toEqual([{ cmd: 'assign', args: { revision: 7, mode: 1, input: 'mp_center_puff', output: 'A', action: 'jump' } }])
  })

  it('assign in mode 2 sends the mode number', async () => {
    const calls = simulate()
    const { api } = createTauri()
    await api.assign(0, 2, 'mp_center_puff', 'A', 'jump')
    expect(calls).toEqual([{ cmd: 'assign', args: { revision: 0, mode: 2, input: 'mp_center_puff', output: 'A', action: 'jump' } }])
  })

  it('an optional argument that is missing does not travel (not even as undefined)', async () => {
    const calls = simulate()
    const { api } = createTauri()
    await api.assign(3, 1, 'mp_center_puff', 'A')
    await api.recentLog()
    await api.assign(3, 1, 'mp_center_puff', 'A', null)
    expect(calls[0].args).toStrictEqual({ revision: 3, mode: 1, input: 'mp_center_puff', output: 'A' })
    expect(calls[1].args).toStrictEqual({})
    // `null` does travel: it is «no action name» (None in Rust).
    expect(calls[2].args).toStrictEqual({ revision: 3, mode: 1, input: 'mp_center_puff', output: 'A', action: null })
  })

  it('save sends confirmReplace and returns what the core answers', async () => {
    const calls = simulate(() => ({ kind: 'saved' }))
    const { api } = createTauri()
    await expect(api.save(true)).resolves.toEqual({ kind: 'saved' })
    expect(calls).toEqual([{ cmd: 'save', args: { confirmReplace: true } }])
  })

  it('each method of the Api calls its command with the arguments of COMMANDS', async () => {
    const calls = simulate()
    const { api } = createTauri()
    const examples: Record<string, unknown[]> = {
      cover: [440],
      recentLog: [50],
      openGame: [440],
      openStandaloneProfile: ['Perfil_1.csv'],
      newStandaloneProfile: [{ name: 'Perfil 1', platform: 'switch', cover: 'C:\\Pictures\\mario.png' }],
      setProfileDetails: ['Perfil_1.csv', { name: 'Mario Kart', platform: 'switch', cover: { kind: 'set', path: 'C:\\Pictures\\mario.png' } }],
      deleteProfile: ['Perfil_1.csv', true],
      profileCover: ['Perfil_1.csv'],
      coverPreview: ['C:\\Pictures\\mario.png'],
      assign: [5, 1, 'mp_center_puff', 'A', 'jump'],
      setAction: [5, 2, 'B', 'Attack'],
      setOutputAt: [5, 2, 7, 'mp_center_puff', 'right_trigger', 'Attack'],
      setFunctionAt: [5, 2, 7, 'mp_center_puff', 'pulse 100'],
      setNoteAt: [5, 2, 7, 'mp_center_puff', 'jump, fast'],
      removeRow: [5, 2, 7, 'mp_center_puff'],
      addOutput: [5, 2, 'mp_center_puff', 'left_bumper', null],
      moveRow: [5, 2, 7, 'mp_center_puff', 'lip'],
      setModeSetting: [5, 2, 'mouse_speed', 200],
      removeModeSetting: [5, 2, 'mouse_speed'],
      editSheet: [5, { type: 'set_cell', row: 7, col: 0, value: 'A' }],
      addMode: ['Menus'],
      duplicateMode: [5, 2, 'Copy'],
      renameMode: [5, 3, 'Renamed'],
      removeMode: [5, 3],
      setPref: ['sip_soft', 12, 'controller'],
      resetPref: ['sip_soft', 'game'],
      setAdvanced: ['ps1.puff.soft', 12],
      resetAdvanced: [{ group: { kind: 'sensor', n: 2 } }],
      retryPcCopy: [],
      save: [false],
      saveOnPc: [true],
      importProfile: ['C:\\Downloads\\x.csv', { name: 'Racing', platform: 'ps5', cover: null }],
      exportProfile: ['C:\\Documents\\x.xlsx', 'xlsx'],
      changeProfilesFolder: ['C:\\Quad\\Profiles'],
      diagnostics: ['C:\\Documents\\diagnostics.txt'],
      assignSlot: ['Okami_HD.csv', 3, true],
      setGesture: [3000, 'sip'],
      saveSlots: [false],
      activateSlot: [4],
      setLedBrightness: [30, true],
      setLanguage: ['es'],
      updateFirmware: ['rev04b', 'C:\\Downloads\\quad_b_rev04b.uf2'],
      restoreProfiles: ['before-firmware-update.20261128T100000Z'],
      saveControllerLog: ['C:\\Documents\\controller-log.txt'],
    }
    for (const [method, { command, args }] of Object.entries(COMMANDS)) {
      const values = examples[method] ?? []
      expect(values, `example for ${method}`).toHaveLength(args.length)
      calls.length = 0
      await (api[method as keyof Api] as (...p: unknown[]) => Promise<unknown>)(...values)
      expect(calls, method).toEqual([{ cmd: command, args: Object.fromEntries(args.map((a, i) => [a, values[i]])) }])
    }
  })

  it('the row, mode-setting and sheet commands take their arguments in this order, the revision of their view first', () => {
    expect(COMMANDS.setOutputAt).toEqual({ command: 'set_output_at', args: ['revision', 'mode', 'row', 'input', 'output', 'action'] })
    expect(COMMANDS.setFunctionAt).toEqual({ command: 'set_function_at', args: ['revision', 'mode', 'row', 'input', 'function'] })
    expect(COMMANDS.setNoteAt).toEqual({ command: 'set_note_at', args: ['revision', 'mode', 'row', 'input', 'note'] })
    expect(COMMANDS.removeRow).toEqual({ command: 'remove_row', args: ['revision', 'mode', 'row', 'input'] })
    expect(COMMANDS.addOutput).toEqual({ command: 'add_output', args: ['revision', 'mode', 'input', 'output', 'action'] })
    expect(COMMANDS.moveRow).toEqual({ command: 'move_row', args: ['revision', 'mode', 'row', 'input', 'to'] })
    expect(COMMANDS.setModeSetting).toEqual({ command: 'set_mode_setting', args: ['revision', 'mode', 'name', 'value'] })
    expect(COMMANDS.removeModeSetting).toEqual({ command: 'remove_mode_setting', args: ['revision', 'mode', 'name'] })
    expect(COMMANDS.editSheet).toEqual({ command: 'edit_sheet', args: ['revision', 'op'] })
    expect(COMMANDS.sheetVocabulary).toEqual({ command: 'sheet_vocabulary', args: [] })
  })

  it('the old per-input edit commands are gone: the rows of a gesture are edited by their number', () => {
    const commands = Object.values(COMMANDS).map((c) => c.command)
    for (const old of ['set_function', 'set_note', 'remove', 'move_gesture']) expect(commands).not.toContain(old)
    for (const old of ['setFunction', 'setNote', 'remove', 'moveGesture']) expect(Object.keys(COMMANDS)).not.toContain(old)
  })

  it('a sheet edit travels whole, as the tagged object Rust reads', async () => {
    const calls = simulate(() => ({ modes: [] }))
    const { api } = createTauri()
    await api.editSheet(4, { type: 'paste', row: 5, col: 0, cells: [['A', 'normal', 'lip'], ['B']] })
    expect(calls).toEqual([
      { cmd: 'edit_sheet', args: { revision: 4, op: { type: 'paste', row: 5, col: 0, cells: [['A', 'normal', 'lip'], ['B']] } } },
    ])
  })

  it('importProfile without details sends them as null, which Rust reads as none', async () => {
    const calls = simulate(() => ({ modes: [] }))
    await createTauri().api.importProfile('C:\\Downloads\\x.csv', null)
    expect(calls).toEqual([{ cmd: 'import_profile', args: { path: 'C:\\Downloads\\x.csv', details: null } }])
  })

  it('profileCover, lastPlatform and coverPreview return what the core answers', async () => {
    const answers: Record<string, unknown> = {
      profile_cover: 'data:image/png;base64,iVBORw0KGgo=',
      last_platform: 'xbox',
      cover_preview: 'data:image/jpeg;base64,/9j/4A==',
    }
    simulate((cmd) => answers[cmd])
    const { api } = createTauri()
    await expect(api.profileCover('Perfil_1.csv')).resolves.toBe('data:image/png;base64,iVBORw0KGgo=')
    await expect(api.lastPlatform()).resolves.toBe('xbox')
    await expect(api.coverPreview('C:\\Pictures\\mario.jpg')).resolves.toBe('data:image/jpeg;base64,/9j/4A==')
  })

  it('a refused cover keeps the profile_data error as the core sends it', async () => {
    const error = {
      kind: 'profile',
      text: 'the cover is larger than 8 MiB',
      cause: { kind: 'profile_data', reason: { code: 'cover_too_large', max: 8388608 } },
    }
    simulate(() => {
      throw error
    })
    expect(await createTauri().api.coverPreview('C:\\Pictures\\huge.png').catch((x: unknown) => x)).toEqual(error)
  })
})

describe('tauri.ts: advanced settings (round 1 of task 14a)', () => {
  it('setAdvanced sends a number and rejects a NaN or an infinity without calling the core', async () => {
    const calls = simulate()
    const { api } = createTauri()
    await api.setAdvanced('joy.dz', 0.3)
    expect(calls).toEqual([{ cmd: 'set_advanced', args: { key: 'joy.dz', value: 0.3 } }])
    calls.length = 0
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      await expect(api.setAdvanced('joy.dz', bad)).rejects.toEqual({
        kind: 'profile',
        text: '"joy.dz" must be a number',
        cause: { kind: 'setting', reason: { code: 'value', key: 'joy.dz', reason: { code: 'not_finite' } } },
      })
    }
    expect(calls).toEqual([])
  })

  it('resetAdvanced sends the scope as is: a group, a key or everything', async () => {
    const calls = simulate()
    const { api } = createTauri()
    await api.resetAdvanced({ group: { kind: 'joystick' } })
    await api.resetAdvanced({ key: 'ps1.puff.soft' })
    await api.resetAdvanced({ all: true })
    expect(calls.map((l) => l.args)).toEqual([
      { scope: { group: { kind: 'joystick' } } },
      { scope: { key: 'ps1.puff.soft' } },
      { scope: { all: true } },
    ])
  })

  it('ps1TriggerPreset calls its command with no arguments', async () => {
    const calls = simulate()
    await createTauri().api.ps1TriggerPreset()
    expect(calls).toEqual([{ cmd: 'ps1_trigger_preset', args: {} }])
  })

  it('save lets through the save without a PC copy with its cause', async () => {
    const r = { kind: 'saved_without_pc_copy', cause: { kind: 'io', reason: 'other', detail: 'disk' } }
    simulate(() => r)
    await expect(createTauri().api.save(false)).resolves.toEqual(r)
  })

  it('discard lets through the null of «no open profile»', async () => {
    simulate(() => null)
    await expect(createTauri().api.discard()).resolves.toBeNull()
  })
})

describe('tauri.ts: the profiles folder', () => {
  it('profilesFolder requests the command with no arguments and returns what the core answers', async () => {
    const view = { path: 'C:\\Docs\\configurator\\Profiles', origin: 'default', can_change: true, notice: null }
    const calls = simulate(() => view)
    await expect(createTauri().api.profilesFolder()).resolves.toEqual(view)
    expect(calls).toEqual([{ cmd: 'profiles_folder', args: {} }])
  })

  it('changeProfilesFolder sends the path of the dialog and returns the new view', async () => {
    const view = { path: 'C:\\Quad\\Profiles', origin: 'setting', can_change: true, notice: null }
    const calls = simulate(() => view)
    await expect(createTauri().api.changeProfilesFolder('C:\\Quad\\Profiles')).resolves.toEqual(view)
    expect(calls).toEqual([{ cmd: 'change_profiles_folder', args: { path: 'C:\\Quad\\Profiles' } }])
  })

  it('the «folder» error of the core keeps its kind and its text (it is not mistaken for a Tauri failure)', async () => {
    simulate(() => {
      throw { kind: 'folder', text: 'network folders are not supported yet' }
    })
    const e = await createTauri()
      .api.changeProfilesFolder('\\\\server\\folder')
      .catch((x: unknown) => x)
    expect(e).toEqual({ kind: 'folder', text: 'network folders are not supported yet' })
  })

  it('all the error kinds of the core pass as they are, and one that does not exist comes out as internal', async () => {
    const kinds = [
      'pending_changes',
      'no_open_profile',
      'no_controller',
      'game_not_found',
      'not_confirmed',
      'profile',
      'link',
      'folder',
      'io',
      'internal',
    ]
    for (const kind of kinds) {
      simulate(() => {
        throw { kind, text: `text of ${kind}` }
      })
      expect(await createTauri().api.hasChanges().catch((x: unknown) => x)).toEqual({ kind, text: `text of ${kind}` })
    }
    simulate(() => {
      throw { kind: 'made_up', text: 'does not exist' }
    })
    expect(await createTauri().api.hasChanges().catch((x: unknown) => x)).toMatchObject({ kind: 'internal' })
  })
})

describe('tauri.ts: events', () => {
  it('listen delivers only the payload of the event and stops delivering on unsubscribing', async () => {
    simulate()
    const { api } = createTauri()
    const fn = vi.fn()
    const low = await api.listen('controller', fn)
    const state: ControllerState = { kind: 'searching' }
    await emit('controller', state)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledWith(state)
    low()
    await emit('controller', state)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('each event is listened to by its name, and close_requested arrives with no data', async () => {
    simulate()
    const { api } = createTauri()
    const fns = new Map(EVENTS.map((e) => [e, vi.fn()]))
    for (const e of EVENTS) await api.listen(e, fns.get(e)!)
    for (const [i, e] of EVENTS.entries()) {
      // Rust emits `close_requested` with `()`, which in JSON is `null`.
      await emit(e, e === 'close_requested' ? null : { from: e })
      // Only its own has sounded: those already emitted, once; those missing, none.
      EVENTS.forEach((other, j) => expect(fns.get(other), `${other} after ${e}`).toHaveBeenCalledTimes(j <= i ? 1 : 0))
    }
    expect(fns.get('close_requested')).toHaveBeenCalledWith(null)
    expect(fns.get('view')).toHaveBeenCalledWith({ from: 'view' })
  })
})

describe('tauri.ts: errors', () => {
  it('a CoreError passes as it is', async () => {
    simulate(() => {
      throw { kind: 'no_controller', text: 'The controller is not connected.' }
    })
    const { api } = createTauri()
    const e = await api.zero().catch((x: unknown) => x)
    expect(e).toEqual({ kind: 'no_controller', text: 'The controller is not connected.' })
    // The screen does not show the core's text (D-10): the message of its kind.
    expect(errorText(e)).toBe(es.errors.kind.no_controller)
  })

  it('a string (a Tauri error when reading the arguments) comes out with the same shape', async () => {
    simulate(() => {
      throw 'invalid args `confirmReplace` for command `save`: missing required key'
    })
    const { api } = createTauri()
    const e = await api.save(false).catch((x: unknown) => x)
    expect(e).toEqual({
      kind: 'internal',
      text: 'invalid args `confirmReplace` for command `save`: missing required key',
    })
    // The string goes to the log as `text`; the screen says the message of `internal` (D-10). Before, the string itself.
    expect(errorText(e)).toBe(es.errors.kind.internal)
  })

  it('an odd rejection (Error, empty) is not lost: text of the interface, internal kind', async () => {
    simulate(() => {
      throw new Error('IPC down')
    })
    const { api } = createTauri()
    expect(await api.hasChanges().catch((x: unknown) => x)).toEqual({ kind: 'internal', text: 'IPC down' })
    simulate(() => {
      throw undefined
    })
    const empty = (await createTauri().api.hasChanges().catch((x: unknown) => x)) as { kind: string; text: string }
    expect(empty.kind).toBe('internal')
    expect(errorText(empty).length).toBeGreaterThan(10)
  })
})

describe('tauri.ts: dialogs', () => {
  it('chooseProfile asks for a single .csv or .xlsx file and returns the path', async () => {
    const calls = simulate(() => 'C:\\Downloads\\Racing.csv')
    const { dialogs } = createTauri()
    await expect(dialogs.chooseProfile()).resolves.toBe('C:\\Downloads\\Racing.csv')
    expect(calls).toHaveLength(1)
    expect(calls[0].cmd).toBe('plugin:dialog|open')
    const options = calls[0].args?.options as Record<string, unknown>
    expect(options.multiple).toBeFalsy()
    expect(options.directory).toBeFalsy()
    expect(options.filters).toEqual([{ name: expect.any(String), extensions: ['csv', 'xlsx'] }])
    expect(typeof options.title).toBe('string')
  })

  it('chooseImage asks for a single .png or .jpg file and returns the path (the same permission: dialog:allow-open)', async () => {
    const calls = simulate(() => 'C:\\Pictures\\mario.png')
    const { dialogs } = createTauri()
    await expect(dialogs.chooseImage()).resolves.toBe('C:\\Pictures\\mario.png')
    expect(calls).toHaveLength(1)
    expect(calls[0].cmd).toBe('plugin:dialog|open')
    const options = calls[0].args?.options as Record<string, unknown>
    expect(options.multiple).toBeFalsy()
    expect(options.directory).toBeFalsy()
    expect(options.filters).toEqual([{ name: expect.any(String), extensions: ['png', 'jpg', 'jpeg'] }])
    expect(typeof options.title).toBe('string')
  })

  it('cancelling the image dialog does nothing: null', async () => {
    const calls = simulate(() => null)
    await expect(createTauri().dialogs.chooseImage()).resolves.toBeNull()
    expect(calls.map((l) => l.cmd)).toEqual(['plugin:dialog|open'])
  })

  it('chooseFolder opens the open dialog in folder mode (a single permission: dialog:allow-open)', async () => {
    const calls = simulate(() => 'C:\\Quad\\Profiles')
    const { dialogs } = createTauri()
    await expect(dialogs.chooseFolder()).resolves.toBe('C:\\Quad\\Profiles')
    expect(calls).toHaveLength(1)
    expect(calls[0].cmd).toBe('plugin:dialog|open')
    const options = calls[0].args?.options as Record<string, unknown>
    expect(options.directory).toBe(true)
    expect(options.multiple).toBeFalsy()
    expect(options.filters).toBeUndefined()
    expect(typeof options.title).toBe('string')
  })

  it('cancelling the folder dialog does nothing: null, and no command to the core', async () => {
    const calls = simulate(() => null)
    await expect(createTauri().dialogs.chooseFolder()).resolves.toBeNull()
    expect(calls.map((l) => l.cmd)).toEqual(['plugin:dialog|open'])
  })

  it('a folder dialog with no permission comes out with the same error shape', async () => {
    simulate(() => {
      throw 'dialog.open not allowed'
    })
    expect(await createTauri().dialogs.chooseFolder().catch((x: unknown) => x)).toEqual({
      kind: 'internal',
      text: 'dialog.open not allowed',
    })
  })

  it('cancelling the open dialog does nothing: null, and no command to the core', async () => {
    const calls = simulate(() => null)
    const { dialogs } = createTauri()
    await expect(dialogs.chooseProfile()).resolves.toBeNull()
    expect(calls.map((l) => l.cmd)).toEqual(['plugin:dialog|open'])
  })

  it.each([
    ['csv', 'Okami_HD.csv'],
    ['xlsx', 'Okami_HD.xlsx'],
    ['txt', 'diagnostics.txt'],
  ] as const)('chooseTarget(%s) proposes the name with its extension and filters by it', async (kind, proposed) => {
    const calls = simulate(() => `C:\\Documents\\${proposed}`)
    const { dialogs } = createTauri()
    await expect(dialogs.chooseTarget(kind, proposed.replace(/\.\w+$/, ''))).resolves.toBe(`C:\\Documents\\${proposed}`)
    expect(calls[0].cmd).toBe('plugin:dialog|save')
    const options = calls[0].args?.options as Record<string, unknown>
    expect(options.defaultPath).toBe(proposed)
    expect(options.filters).toEqual([{ name: expect.any(String), extensions: [kind] }])
    expect(typeof options.title).toBe('string')
  })

  it('cancelling the save dialog does nothing: null', async () => {
    simulate(() => null)
    await expect(createTauri().dialogs.chooseTarget('csv', 'x')).resolves.toBeNull()
  })

  it('a failure of the dialog comes out with the same error shape', async () => {
    simulate(() => {
      throw 'dialog.open not allowed'
    })
    const e = await createTauri()
      .dialogs.chooseProfile()
      .catch((x: unknown) => x)
    expect(e).toEqual({ kind: 'internal', text: 'dialog.open not allowed' })
  })
})

describe('tauri.ts: try the profile on the controller (task 11e)', () => {
  it('tryOnController requests the command with no arguments and returns the view with where the profile stands', async () => {
    const view = { modes: [], prefs: [], on_controller: { kind: 'trying' } }
    const calls = simulate(() => view)
    await expect(createTauri().api.tryOnController()).resolves.toEqual(view)
    expect(calls).toEqual([{ cmd: 'try_on_controller', args: {} }])
    expect(COMMANDS.tryOnController).toEqual({ command: 'try_on_controller', args: [] })
  })

  it('«no_controller» arrives with its kind and its text', async () => {
    simulate(() => {
      throw { kind: 'no_controller', text: 'no controller that can be configured is connected' }
    })
    const e = await createTauri().api.tryOnController().catch((x: unknown) => x)
    expect(e).toEqual({ kind: 'no_controller', text: 'no controller that can be configured is connected' })
  })
})
