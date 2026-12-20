// @vitest-environment jsdom
//
// The store side of the «Profile details» dialog (name, platform and own cover): creating, importing with nothing open and
// editing, over the demo backend; and the covers loader keyed by profile, which forgets a card's cover when it changes.
import { describe, expect, it, vi } from 'vitest'
import { createDemo } from '@/api/demo'
import { DEMO_COVER_IMAGE, DEMO_COVER_NOT_IMAGE } from '@/api/demo-data'
import type { CoreError } from '@/api/generated/CoreError'
import { es } from '@/i18n/catalogs/es'
import { coverKey } from '@/logic/covers'
import { createTelemetrySource } from '@/logic/telemetry'
import { composeNotice, createAppContext, type DetailsDraft } from '@/state'

const RACING = 'C:\\Users\\demo\\Downloads\\Racing_PS4.csv'

async function prepare() {
  const platform = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  const context = createAppContext(platform, source)
  const s = () => context.store.getState()
  const end = await s().start()
  await s().loadGames()
  return { ...platform, ...context, s, end }
}

/** The dialog's draft: what it starts with, changed as the person would. */
const draft = (s: () => { profileDetails: { initial: DetailsDraft } | null }, changes: Partial<DetailsDraft> = {}): DetailsDraft => ({
  ...s().profileDetails!.initial,
  ...changes,
})

describe('creating a profile', () => {
  it('asks for the details with the last platform chosen, and on submit creates it and opens it in the Editor', async () => {
    const { api, s, end } = await prepare()
    await api.setProfileDetails('Puff_tests.csv', { name: 'Puff tests', platform: 'switch', cover: { kind: 'keep' } })
    const create = vi.spyOn(api, 'newStandaloneProfile')
    await s().openNewProfile()
    expect(s().profileDetails).toEqual({
      mode: 'create',
      file: null,
      importPath: null,
      initial: { name: '', platform: 'switch', coverPath: null, removeCover: false },
    })
    expect(create).not.toHaveBeenCalled()

    const error = await s().submitProfileDetails(draft(s, { name: '  Mario Kart 8 Deluxe ', coverPath: DEMO_COVER_IMAGE }))
    expect(error).toBeNull()
    expect(create).toHaveBeenCalledWith({ name: '  Mario Kart 8 Deluxe ', platform: 'switch', cover: DEMO_COVER_IMAGE })
    expect(s().profileDetails).toBeNull()
    expect(s().screen).toBe('editor')
    expect(s().openProfile).toBe('Mario_Kart_8_Deluxe.csv')
    expect(s().profileName).toBe('Mario Kart 8 Deluxe')
    expect(s().standaloneProfiles.find((p) => p.file === 'Mario_Kart_8_Deluxe.csv')).toMatchObject({ platform: 'switch', own_cover: true })
    end()
  })

  it('with no platform chosen ever, PC; a refused name returns the error and keeps the dialog; cancelling creates nothing', async () => {
    const { api, s, end } = await prepare()
    await s().openNewProfile()
    expect(s().profileDetails?.initial.platform).toBe('pc')
    const before = s().standaloneProfiles

    const error = await s().submitProfileDetails(draft(s, { name: '   ' }))
    expect(error).toMatchObject({ kind: 'profile', cause: { kind: 'profile_data', reason: { code: 'empty_name' } } })
    expect(s().profileDetails?.mode).toBe('create')
    // The dialog shows it: no notice at the top, and nothing opened.
    expect(s().notice).toBeNull()
    expect(s().openProfile).toBeNull()

    s().closeProfileDetails()
    expect(s().profileDetails).toBeNull()
    expect(await api.standaloneProfiles()).toEqual(before)
    expect(s().screen).toBe('games')
    end()
  })
})

describe('importing a profile', () => {
  it('import with nothing open asks for details first and imports on submit', async () => {
    const { api, s, end } = await prepare()
    const runImport = vi.spyOn(api, 'importProfile')
    await s().importProfile()
    expect(s().profileDetails).toEqual({
      mode: 'import',
      file: null,
      importPath: RACING,
      initial: { name: 'Racing_PS4', platform: 'pc', coverPath: null, removeCover: false },
    })
    expect(runImport).not.toHaveBeenCalled()
    expect(s().report).toBeNull()

    const error = await s().submitProfileDetails(draft(s, { name: 'Racing', platform: 'ps5' }))
    expect(error).toBeNull()
    expect(runImport).toHaveBeenCalledWith(RACING, { name: 'Racing', platform: 'ps5', cover: null })
    expect(s().profileDetails).toBeNull()
    expect(s().importing).toBe(false)
    expect(s().report).not.toBeNull()
    expect(s().screen).toBe('games')
    expect(s().openProfile).toBe('Racing.csv')
    expect(s().profileName).toBe('Racing')
    expect(s().standaloneProfiles.find((p) => p.file === 'Racing.csv')).toMatchObject({ name: 'Racing', platform: 'ps5' })
    end()
  })

  it('cancelling the details imports nothing', async () => {
    const { api, s, end } = await prepare()
    const runImport = vi.spyOn(api, 'importProfile')
    await s().importProfile()
    s().closeProfileDetails()
    expect(s().profileDetails).toBeNull()
    expect(runImport).not.toHaveBeenCalled()
    expect(s().openProfile).toBeNull()
    end()
  })

  it('import with a profile open does not ask for details', async () => {
    const { api, s, end } = await prepare()
    await s().newStandaloneProfile()
    const file = s().openProfile
    const runImport = vi.spyOn(api, 'importProfile')
    await s().importProfile()
    expect(s().profileDetails).toBeNull()
    expect(runImport).toHaveBeenCalledWith(RACING, null)
    expect(s().report).not.toBeNull()
    // It replaces the open profile's contents: same file, same name.
    expect(s().openProfile).toBe(file)
    expect(s().profileName).toBe('Perfil 1')
    end()
  })
})

describe('editing the details', () => {
  it('editing the open profile renames the Editor title at once', async () => {
    const { api, s, end } = await prepare()
    await s().newStandaloneProfile()
    await s().assign(1, 'mp_center_puff', 'Y')
    const view = s().view
    const file = s().openProfile!
    await s().editProfileDetails(file)
    expect(s().profileDetails).toEqual({
      mode: 'edit',
      file,
      importPath: null,
      initial: { name: 'Perfil 1', platform: 'pc', coverPath: null, removeCover: false },
    })

    const error = await s().submitProfileDetails(draft(s, { name: 'Mario Kart 8 Deluxe', platform: 'switch' }))
    expect(error).toBeNull()
    expect(s().profileDetails).toBeNull()
    expect(s().profileName).toBe('Mario Kart 8 Deluxe')
    expect(s().standaloneProfiles.find((p) => p.file === file)).toMatchObject({ name: 'Mario Kart 8 Deluxe', platform: 'switch' })
    // The profile's own changes are untouched: still unsaved, the same view.
    expect(s().hasChanges).toBe(true)
    expect(s().view).toBe(view)
    expect(await api.hasChanges()).toBe(true)
    end()
  })

  it('a game card: its name and platform from the list, and the open profile keeps its title', async () => {
    const { s, end } = await prepare()
    await s().newStandaloneProfile()
    await s().editProfileDetails('El_Faro_del_Norte.csv')
    expect(s().profileDetails).toMatchObject({ mode: 'edit', file: 'El_Faro_del_Norte.csv', initial: { name: 'El Faro del Norte', platform: 'pc' } })
    expect(await s().submitProfileDetails(draft(s, { name: 'Faro', platform: 'xbox' }))).toBeNull()
    expect(s().games?.find((g) => g.file === 'El_Faro_del_Norte.csv')).toMatchObject({ name: 'Faro', platform: 'xbox' })
    expect(s().profileName).toBe('Perfil 1')
    end()
  })

  it('a profile without a platform starts with none', async () => {
    const { s, end } = await prepare()
    await s().editProfileDetails('Puff_tests.csv')
    expect(s().profileDetails?.initial).toEqual({ name: 'Puff tests', platform: null, coverPath: null, removeCover: false })
    end()
  })

  it('a cover change forgets the cached cover of that card', async () => {
    const { api, covers, s, end } = await prepare()
    const key = coverKey({ file: 'Puff_tests.csv', appid: null })
    expect(await covers.load(key)).toBeNull()
    expect(covers.inCache(key)).toEqual({ value: null })

    await s().editProfileDetails('Puff_tests.csv')
    expect(await s().submitProfileDetails(draft(s, { coverPath: DEMO_COVER_IMAGE }))).toBeNull()
    expect(covers.inCache(key)).toBeUndefined()
    const own = await api.coverPreview(DEMO_COVER_IMAGE)
    expect(await covers.load(key)).toBe(own)

    // Removing it forgets it again.
    await s().editProfileDetails('Puff_tests.csv')
    expect(s().standaloneProfiles.find((p) => p.file === 'Puff_tests.csv')?.own_cover).toBe(true)
    expect(await s().submitProfileDetails(draft(s, { removeCover: true }))).toBeNull()
    expect(covers.inCache(key)).toBeUndefined()
    expect(await covers.load(key)).toBeNull()
    end()
  })

  it('a rejected cover returns the error and keeps the dialog open', async () => {
    const { s, end } = await prepare()
    await s().editProfileDetails('Puff_tests.csv')
    const open = s().profileDetails
    const error = await s().submitProfileDetails(draft(s, { name: 'Puffs', coverPath: DEMO_COVER_NOT_IMAGE }))
    expect(error).toMatchObject({ kind: 'profile', cause: { kind: 'profile_data', reason: { code: 'cover_not_image' } } })
    expect(s().profileDetails).toBe(open)
    expect(s().notice).toBeNull()
    // Noted in the log, as every error.
    expect(s().log.at(-1)).toMatchObject({ level: 'error', text: expect.stringContaining(error!.text) })
    // Refused before writing anything: the name stays.
    expect(s().standaloneProfiles.find((p) => p.file === 'Puff_tests.csv')?.name).toBe('Puff tests')
    end()
  })

  it('a save that fails after writing the name still shows the new name everywhere', async () => {
    const { api, s, end } = await prepare()
    await s().newStandaloneProfile()
    const file = s().openProfile!
    // The core writes the name and the platform, then the copy of the cover fails on the disk.
    const diskFull: CoreError = { kind: 'io', text: 'covers/Perfil_1.png: os error 112', cause: { kind: 'io', reason: 'other', detail: 'os error 112' } }
    const original = api.setProfileDetails.bind(api)
    vi.spyOn(api, 'setProfileDetails').mockImplementationOnce(async (f, d) => {
      await original(f, { ...d, cover: { kind: 'keep' } })
      throw diskFull
    })
    const games = vi.spyOn(api, 'games')
    const controller = vi.spyOn(api, 'controllerState')
    await s().editProfileDetails(file)
    const error = await s().submitProfileDetails(draft(s, { name: 'Mario Kart 8 Deluxe', coverPath: DEMO_COVER_IMAGE }))
    expect(error).toEqual(diskFull)
    expect(s().profileDetails?.mode).toBe('edit')
    expect(s().profileName).toBe('Mario Kart 8 Deluxe')
    expect(s().standaloneProfiles.find((p) => p.file === file)?.name).toBe('Mario Kart 8 Deluxe')
    expect(games).toHaveBeenCalled()
    expect(controller).toHaveBeenCalled()
    end()
  })
})

describe('a submit that ends after its dialog was closed', () => {
  it('does not close the dialog opened since', async () => {
    const { api, s, end } = await prepare()
    let release!: () => void
    const create = api.newStandaloneProfile.bind(api)
    vi.spyOn(api, 'newStandaloneProfile').mockImplementationOnce(async (details) => {
      await new Promise<void>((r) => (release = r))
      return create(details)
    })
    await s().openNewProfile()
    const pending = s().submitProfileDetails(draft(s, { name: 'Celeste' }))
    // Esc while it is being created, and the pencil of another profile right after.
    s().closeProfileDetails()
    await s().editProfileDetails('Puff_tests.csv')
    const later = s().profileDetails
    release()
    expect(await pending).toBeNull()
    expect(s().profileDetails).toBe(later)
    end()
  })

  it('the same for an edit', async () => {
    const { api, s, end } = await prepare()
    let release!: () => void
    const save = api.setProfileDetails.bind(api)
    vi.spyOn(api, 'setProfileDetails').mockImplementationOnce(async (file, details) => {
      await new Promise<void>((r) => (release = r))
      return save(file, details)
    })
    await s().editProfileDetails('Puff_tests.csv')
    const pending = s().submitProfileDetails(draft(s, { name: 'Puffs' }))
    s().closeProfileDetails()
    await s().editProfileDetails('El_Faro_del_Norte.csv')
    const later = s().profileDetails
    release()
    expect(await pending).toBeNull()
    expect(s().profileDetails).toBe(later)
    end()
  })
})

describe('choosing a cover image', () => {
  it('chooseCoverImage gives the preview URL, or the error for a file that is not an image', async () => {
    const { api, dialogs, s, end } = await prepare()
    expect(await s().chooseCoverImage()).toEqual({ path: DEMO_COVER_IMAGE, url: await api.coverPreview(DEMO_COVER_IMAGE) })

    const choose = vi.spyOn(dialogs, 'chooseImage').mockResolvedValueOnce(DEMO_COVER_NOT_IMAGE)
    const refused = await s().chooseCoverImage()
    expect(refused).toMatchObject({ error: { kind: 'profile', cause: { kind: 'profile_data', reason: { code: 'cover_not_image' } } } })
    expect(s().notice).toBeNull()

    // Cancelled: nothing.
    choose.mockResolvedValueOnce(null)
    const preview = vi.spyOn(api, 'coverPreview')
    expect(await s().chooseCoverImage()).toBeNull()
    expect(preview).not.toHaveBeenCalled()
    end()
  })
})

describe('changing the profiles folder', () => {
  it('forgets the own covers of the profiles of the old folder, not the games’ Steam covers', async () => {
    const { covers, s, end } = await prepare()
    const standalone = coverKey({ file: 'Puff_tests.csv', appid: null })
    const ofGame = coverKey({ file: 'El_Faro_del_Norte.csv', appid: 2100160 })
    const steam = coverKey({ file: null, appid: 2100160 })
    await Promise.all([covers.load(standalone), covers.load(ofGame), covers.load(steam)])
    await s().changeFolder()
    expect(s().folder?.path).toBe('C:\\Users\\demo\\Documents\\Claude\\Quad\\Profiles')
    expect(covers.inCache(standalone)).toBeUndefined()
    expect(covers.inCache(ofGame)).toBeUndefined()
    expect(covers.inCache(steam)).not.toBeUndefined()
    end()
  })
})

describe('the Editor title of a profile that was already open', () => {
  /** Starts the store over a demo where `before` has already opened a profile, as after reloading the interface. */
  async function startWith(before: (api: ReturnType<typeof createDemo>['api']) => Promise<unknown>) {
    const platform = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
    await before(platform.api)
    const context = createAppContext(
      platform,
      createTelemetrySource((f) => {
        f(0)
        return 1
      }),
    )
    const s = () => context.store.getState()
    const end = await s().start()
    return { ...platform, s, end }
  }

  it('at start-up is the name in the index of a profile without a game, not the one from its file', async () => {
    const { s, end } = await startWith(async (api) => {
      await api.setProfileDetails('Puff_tests.csv', { name: 'Soplidos', platform: 'pc', cover: { kind: 'keep' } })
      await api.openStandaloneProfile('Puff_tests.csv')
    })
    expect(s().openProfile).toBe('Puff_tests.csv')
    await vi.waitFor(() => expect(s().profileName).toBe('Soplidos'))
    end()
  })

  it('at start-up is the name of a game’s profile, though the Games list was not loaded', async () => {
    const { s, end } = await startWith((api) => api.openGame(2100120))
    expect(s().openProfile).toBe('Arbol_de_Cristal.csv')
    await vi.waitFor(() => expect(s().profileName).toBe('Árbol de Cristal'))
    end()
  })

  it('after choosing a folder that leaves another profile open, is that profile’s name in the index', async () => {
    const { api, dialogs, s, end } = await prepare()
    await api.setProfileDetails('Puff_tests.csv', { name: 'Soplidos', platform: 'pc', cover: { kind: 'keep' } })
    expect(s().openProfile).toBeNull()
    // The same folder, and the core is the one that says what stays open: here, a profile that was not open before.
    vi.spyOn(dialogs, 'chooseFolder').mockResolvedValueOnce(s().folder!.path)
    vi.spyOn(api, 'openProfile').mockResolvedValueOnce('Puff_tests.csv')
    await s().changeFolder()
    expect(s().openProfile).toBe('Puff_tests.csv')
    expect(s().profileName).toBe('Soplidos')
    end()
  })
})

describe('deleting a profile', () => {
  it('that is open closes it, forgets its cover and says where the copy is', async () => {
    const { api, s, covers, end } = await prepare()
    await s().openNewProfile()
    await s().submitProfileDetails(draft(s, { name: 'Mario', coverPath: DEMO_COVER_IMAGE }))
    await s().assign(1, 'mp_left_puff', 'dpad_N')
    expect(s().hasChanges).toBe(true)
    const key = coverKey({ file: 'Mario.csv', appid: null })
    await covers.load(key)
    expect(covers.inCache(key)).not.toBeUndefined()
    const drop = vi.spyOn(api, 'deleteProfile')

    await s().editProfileDetails('Mario.csv')
    expect(await s().deleteProfile('Mario.csv', true)).toBeNull()

    expect(drop).toHaveBeenCalledExactlyOnceWith('Mario.csv', true)
    expect(s().profileDetails).toBeNull()
    expect(s().openProfile).toBeNull()
    expect(s().profileName).toBeNull()
    expect(s().view).toBeNull()
    expect(s().base).toBeNull()
    expect(s().hasChanges).toBe(false)
    // The Editor has nothing to show: Games.
    expect(s().screen).toBe('games')
    expect(s().standaloneProfiles.map((p) => p.file)).toEqual(['Puff_tests.csv'])
    expect(covers.inCache(key)).toBeUndefined()
    expect(s().notice).toMatchObject({ kind: 'success' })
    expect(composeNotice(s().notice!.text, es)).toMatch(/«Mario».*Mario\.deleted\./)
    end()
  })

  it('of a game leaves the game without a profile, and the open one as it was', async () => {
    const { s, end } = await prepare()
    await s().openStandalone(s().standaloneProfiles.find((p) => p.file === 'Puff_tests.csv')!)
    const view = s().view
    s().goTo('games')
    await s().editProfileDetails('Arbol_de_Cristal.csv')
    expect(await s().deleteProfile('Arbol_de_Cristal.csv', false)).toBeNull()
    expect(s().games!.find((g) => g.appid === 2100120)).toMatchObject({ has_profile: false, file: null })
    expect(s().openProfile).toBe('Puff_tests.csv')
    expect(s().view).toBe(view)
    end()
  })

  it('refused: gives the error, keeps the dialog and everything else', async () => {
    const { api, s, end } = await prepare()
    await s().editProfileDetails('Puff_tests.csv')
    const refusal: CoreError = { kind: 'io', text: 'could not read or write a file: access denied' }
    vi.spyOn(api, 'deleteProfile').mockRejectedValueOnce(refusal)
    expect(await s().deleteProfile('Puff_tests.csv', false)).toEqual(refusal)
    expect(s().profileDetails?.mode).toBe('edit')
    expect(s().notice).toBeNull()
    expect(s().standaloneProfiles.map((p) => p.file)).toEqual(['Puff_tests.csv'])
    end()
  })
})

describe('on returning to the window', () => {
  it('a profile added or removed from outside shows, without a notice if the folder cannot be read', async () => {
    const { api, s, end } = await prepare()
    const before = s().standaloneProfiles
    const list = vi.spyOn(api, 'standaloneProfiles')
    // The same folder: the list is the very same object, so the cards are not drawn again.
    window.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(1))
    await list.mock.results[0].value
    expect(s().standaloneProfiles).toBe(before)

    const copied = { file: 'Copied.csv', name: 'Copied', platform: null, own_cover: false }
    list.mockResolvedValueOnce([copied, ...before])
    window.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(s().standaloneProfiles.map((p) => p.file)).toEqual(['Copied.csv', 'Puff_tests.csv']))

    list.mockRejectedValueOnce({ kind: 'io', text: 'gone' } satisfies CoreError)
    window.dispatchEvent(new Event('focus'))
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(3))
    await Promise.resolve()
    expect(s().notice).toBeNull()
    expect(s().standaloneProfiles).toHaveLength(2)
    end()
  })
})
