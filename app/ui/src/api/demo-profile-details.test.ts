// @vitest-environment node
//
// The profile's details in the mock-up (name, platform and own cover), with the same rules and the same errors as the
// core (`Core::new_standalone_profile`, `import_profile`, `set_profile_details`, `cover_preview`, `profile_cover`,
// `last_platform`).
import { describe, expect, it } from 'vitest'
import { createDemo } from './demo'
import { DEMO_COVER_IMAGE, DEMO_COVER_NOT_IMAGE, DEMO_COVER_TOO_LARGE } from './demo-data'
import type { CoreError } from './generated/CoreError'
import type { GamePlatform } from './generated/GamePlatform'
import type { ProfileDataReason } from './generated/ProfileDataReason'
import { rev } from '@/tests/revision'

const newDemo = (options: { slots?: boolean } = {}) => createDemo({ delay: 0, coverDelay: 0, telemetry: false, ...options })

/** The error the core gives for refused details: `profile`, its text for the log, and the reason as data. */
const refused = (reason: ProfileDataReason, text: string): CoreError => ({ kind: 'profile', text, cause: { kind: 'profile_data', reason } })

const EMPTY_NAME = refused({ code: 'empty_name' }, 'the profile name is empty')
const NAME_TOO_LONG = refused({ code: 'name_too_long', max: 100 }, 'the profile name is longer than 100 characters')
const PLATFORM_REMOVED = refused({ code: 'platform_removed' }, 'a profile with a platform cannot be left without one')
const NOT_IMAGE = refused({ code: 'cover_not_image' }, 'the cover is neither a JPEG nor a PNG image')
const TOO_LARGE = refused({ code: 'cover_too_large', max: 8 * 1024 * 1024 }, 'the cover is larger than 8 MiB')

const details = (name: string, platform: GamePlatform = 'pc', cover: string | null = null) => ({ name, platform, cover })

describe('the profile details in the mock-up', () => {
  it('creates, renames and refuses an empty name like the core', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile(details('Mario', 'switch'))
    expect(await api.openProfile()).toBe('Mario.csv')
    const mario = async () => (await api.standaloneProfiles()).find((p) => p.file === 'Mario.csv')
    expect(await mario()).toEqual({ file: 'Mario.csv', name: 'Mario', platform: 'switch', own_cover: false })

    // Renamed with the profile open and unsaved changes: the file keeps its name.
    await api.assign(await rev(api), 1, 'mp_left_puff', 'dpad_N')
    await api.setProfileDetails('mario.CSV', { name: '  Mario Kart 8 Deluxe ', platform: 'switch', cover: { kind: 'keep' } })
    expect(await mario()).toEqual({ file: 'Mario.csv', name: 'Mario Kart 8 Deluxe', platform: 'switch', own_cover: false })
    expect(await api.hasChanges()).toBe(true)
    expect(await api.openProfile()).toBe('Mario.csv')

    // Refused: nothing changes.
    for (const name of ['', '   ']) {
      await expect(api.setProfileDetails('Mario.csv', { name, platform: 'switch', cover: { kind: 'keep' } })).rejects.toEqual(EMPTY_NAME)
    }
    await expect(api.setProfileDetails('Mario.csv', { name: 'x'.repeat(101), platform: 'switch', cover: { kind: 'keep' } })).rejects.toEqual(
      NAME_TOO_LONG,
    )
    expect((await mario())?.name).toBe('Mario Kart 8 Deluxe')
    // 100 characters (counted without the spaces around them, one per character even outside the BMP) are allowed.
    await api.setProfileDetails('Mario.csv', { name: ` ${'🎮'.repeat(100)} `, platform: 'switch', cover: { kind: 'keep' } })
    expect((await mario())?.name).toBe('🎮'.repeat(100))

    // Creating refuses the same, before anything is created (and before the pending changes, it says those first).
    await api.discard()
    const before = await api.standaloneProfiles()
    await expect(api.newStandaloneProfile(details(' '))).rejects.toEqual(EMPTY_NAME)
    await expect(api.newStandaloneProfile(details('y'.repeat(101)))).rejects.toEqual(NAME_TOO_LONG)
    expect(await api.standaloneProfiles()).toEqual(before)
    expect(await api.openProfile()).toBe('Mario.csv')

    // A valid name that is not a file of the folder (deleted by hand): not found, not an invalid name.
    await expect(api.setProfileDetails('Nope.csv', { name: 'x', platform: 'pc', cover: { kind: 'keep' } })).rejects.toMatchObject({
      kind: 'io',
      cause: { kind: 'io', reason: 'not_found' },
    })
    // A name the controller does not take.
    await expect(api.setProfileDetails('a b.csv', { name: 'x', platform: 'pc', cover: { kind: 'keep' } })).rejects.toMatchObject({
      kind: 'profile',
      cause: { kind: 'invalid_profile_name', name: 'a b.csv' },
    })
  })

  it('keeps the platform once set', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile(details('Mario', 'switch'))
    await expect(api.setProfileDetails('Mario.csv', { name: 'Mario', platform: null, cover: { kind: 'keep' } })).rejects.toEqual(PLATFORM_REMOVED)
    expect((await api.standaloneProfiles()).find((p) => p.file === 'Mario.csv')?.platform).toBe('switch')
    await api.setProfileDetails('Mario.csv', { name: 'Mario', platform: 'xbox', cover: { kind: 'keep' } })
    expect((await api.standaloneProfiles()).find((p) => p.file === 'Mario.csv')?.platform).toBe('xbox')

    // A profile that never had one may stay without it: changing only its name does not give it one.
    const puff = async () => (await api.standaloneProfiles()).find((p) => p.file === 'Puff_tests.csv')
    expect(await puff()).toEqual({ file: 'Puff_tests.csv', name: 'Puff tests', platform: null, own_cover: false })
    await api.setProfileDetails('Puff_tests.csv', { name: 'Puffs', platform: null, cover: { kind: 'keep' } })
    expect(await puff()).toEqual({ file: 'Puff_tests.csv', name: 'Puffs', platform: null, own_cover: false })

    // A game's profile is a PC one: it cannot be left without a platform either.
    await expect(api.setProfileDetails('El_Faro_del_Norte.csv', { name: 'Faro', platform: null, cover: { kind: 'keep' } })).rejects.toEqual(
      PLATFORM_REMOVED,
    )
  })

  it('remembers the last platform chosen', async () => {
    const { api } = newDemo()
    expect(await api.lastPlatform()).toBeNull()
    await api.newStandaloneProfile(details('Mario', 'switch'))
    expect(await api.lastPlatform()).toBe('switch')
    await api.setProfileDetails('Puff_tests.csv', { name: 'Puffs', platform: null, cover: { kind: 'keep' } })
    expect(await api.lastPlatform()).toBe('switch')
    await api.setProfileDetails('Puff_tests.csv', { name: 'Puffs', platform: 'ps5', cover: { kind: 'keep' } })
    expect(await api.lastPlatform()).toBe('ps5')
    // Editing only the name of a profile keeps the one chosen last: only a platform the edit changed is remembered.
    await api.setProfileDetails('Mario.csv', { name: 'Mario Kart', platform: 'switch', cover: { kind: 'keep' } })
    expect(await api.lastPlatform()).toBe('ps5')
    // A refused one is not remembered.
    await expect(api.newStandaloneProfile(details('', 'xbox'))).rejects.toEqual(EMPTY_NAME)
    expect(await api.lastPlatform()).toBe('ps5')
  })

  it('own covers: the dialog picks an image, its preview, and the cover set, read and removed', async () => {
    const { api, dialogs } = newDemo()
    const chosen = await dialogs.chooseImage()
    expect(chosen).toBe(DEMO_COVER_IMAGE)
    const path = chosen!
    const preview = await api.coverPreview(path)
    expect(preview).toMatch(/^data:image\/svg\+xml/)

    await api.newStandaloneProfile(details('Mario', 'switch', path))
    expect(await api.profileCover('Mario.csv')).toBe(preview)
    expect((await api.standaloneProfiles()).find((p) => p.file === 'Mario.csv')?.own_cover).toBe(true)

    // Another image gives another cover; removing it leaves none.
    const other = 'C:\\Users\\demo\\Pictures\\Mario_Kart_8.jpg'
    await api.setProfileDetails('Mario.csv', { name: 'Mario', platform: 'switch', cover: { kind: 'set', path: other } })
    expect(await api.profileCover('Mario.csv')).toBe(await api.coverPreview(other))
    expect(await api.profileCover('Mario.csv')).not.toBe(preview)
    await api.setProfileDetails('Mario.csv', { name: 'Mario', platform: 'switch', cover: { kind: 'remove' } })
    expect(await api.profileCover('Mario.csv')).toBeNull()
    expect((await api.standaloneProfiles()).find((p) => p.file === 'Mario.csv')?.own_cover).toBe(false)

    // A game's profile: its Steam cover until it has its own, and again after removing it.
    const steam = await api.cover(2100160)
    expect(steam).not.toBeNull()
    expect(await api.profileCover('El_Faro_del_Norte.csv')).toBe(steam)
    await api.setProfileDetails('El_Faro_del_Norte.csv', { name: 'El Faro del Norte', platform: 'pc', cover: { kind: 'set', path } })
    expect(await api.profileCover('El_Faro_del_Norte.csv')).toBe(preview)
    expect((await api.games()).find((g) => g.appid === 2100160)?.own_cover).toBe(true)
    await api.setProfileDetails('El_Faro_del_Norte.csv', { name: 'El Faro del Norte', platform: 'pc', cover: { kind: 'remove' } })
    expect(await api.profileCover('El_Faro_del_Norte.csv')).toBe(steam)
    // Neither a cover of its own nor a game, or no such profile.
    expect(await api.profileCover('Puff_tests.csv')).toBeNull()
    expect(await api.profileCover('Nope.csv')).toBeNull()
  })

  it('refuses the images the core refuses, by their file name, and changes nothing', async () => {
    const { api } = newDemo()
    await expect(api.coverPreview(DEMO_COVER_NOT_IMAGE)).rejects.toEqual(NOT_IMAGE)
    await expect(api.coverPreview(DEMO_COVER_TOO_LARGE)).rejects.toEqual(TOO_LARGE)
    await expect(api.coverPreview('D:\\Fotos\\NOT_AN_IMAGE (2).png')).rejects.toEqual(NOT_IMAGE)

    // Creating with one creates nothing; the image is checked before the name.
    const before = await api.standaloneProfiles()
    await expect(api.newStandaloneProfile(details('Mario', 'switch', DEMO_COVER_NOT_IMAGE))).rejects.toEqual(NOT_IMAGE)
    await expect(api.newStandaloneProfile(details('', 'switch', DEMO_COVER_TOO_LARGE))).rejects.toEqual(TOO_LARGE)
    expect(await api.standaloneProfiles()).toEqual(before)
    expect(await api.openProfile()).toBeNull()
    expect(await api.lastPlatform()).toBeNull()

    // Editing with one keeps the name, the platform and the cover it had.
    await api.newStandaloneProfile(details('Mario', 'switch', DEMO_COVER_IMAGE))
    const cover = await api.profileCover('Mario.csv')
    await expect(
      api.setProfileDetails('Mario.csv', { name: 'Renamed', platform: 'xbox', cover: { kind: 'set', path: DEMO_COVER_NOT_IMAGE } }),
    ).rejects.toEqual(NOT_IMAGE)
    expect((await api.standaloneProfiles()).find((p) => p.file === 'Mario.csv')).toEqual({
      file: 'Mario.csv',
      name: 'Mario',
      platform: 'switch',
      own_cover: true,
    })
    expect(await api.profileCover('Mario.csv')).toBe(cover)
  })

  it('import with nothing open creates the profile with the details; without them, as before; with one open, not used', async () => {
    const { api } = newDemo()
    const file = 'C:\\Users\\demo\\Downloads\\Racing_PS4.csv'
    await api.importProfile(file, details('Racing', 'ps5', DEMO_COVER_IMAGE))
    expect(await api.openProfile()).toBe('Racing.csv')
    expect((await api.standaloneProfiles()).find((p) => p.file === 'Racing.csv')).toEqual({
      file: 'Racing.csv',
      name: 'Racing',
      platform: 'ps5',
      own_cover: true,
    })
    expect(await api.lastPlatform()).toBe('ps5')

    // With the imported profile open, another import replaces its content and keeps its details.
    await api.discard()
    await api.importProfile(file, details('Other', 'xbox'))
    expect(await api.openProfile()).toBe('Racing.csv')
    expect((await api.standaloneProfiles()).map((p) => p.file)).not.toContain('Other.csv')
    expect(await api.lastPlatform()).toBe('ps5')

    // Refused details import nothing.
    const fresh = newDemo().api
    await expect(fresh.importProfile(file, details(' ', 'ps5'))).rejects.toEqual(EMPTY_NAME)
    expect(await fresh.openProfile()).toBeNull()
    // A file that cannot be imported says so first.
    await expect(fresh.importProfile('C:\\x\\profile.txt', details(' ', 'ps5'))).rejects.toMatchObject({ cause: { kind: 'unsupported_format' } })

    // Without details: the file's name, no platform.
    await fresh.importProfile(file, null)
    expect(await fresh.openProfile()).toBe('Racing_PS4.csv')
    expect((await fresh.standaloneProfiles()).find((p) => p.file === 'Racing_PS4.csv')).toEqual({
      file: 'Racing_PS4.csv',
      name: 'Racing PS4',
      platform: null,
      own_cover: false,
    })
  })

  it('a renamed profile shows its new name in the games, the controller state and its slot', async () => {
    const { api } = newDemo({ slots: true })
    await api.setProfileDetails('El_Faro_del_Norte.csv', { name: 'The Lighthouse', platform: 'pc', cover: { kind: 'keep' } })
    expect((await api.games()).find((g) => g.appid === 2100160)).toMatchObject({ name: 'The Lighthouse', platform: 'pc', file: 'El_Faro_del_Norte.csv' })
    const state = await api.controllerState()
    expect(state.kind === 'connected' && state.profile_name).toBe('The Lighthouse')
    expect(state.kind === 'connected' && state.active_slot).toBe(1)
    // The slots name the file: they do not change, and nothing is left unsaved.
    expect(await api.slots()).toMatchObject({ unsaved: false })
  })
})

describe('deleting a profile in the mock-up', () => {
  it('takes the file, its details and its game away, and asks about the open one’s changes like the core', async () => {
    const { api } = newDemo()
    await api.newStandaloneProfile(details('Mario', 'switch', DEMO_COVER_IMAGE))
    await api.assign(await rev(api), 1, 'mp_left_puff', 'dpad_N')
    await expect(api.deleteProfile('mario.csv', false)).rejects.toMatchObject({ kind: 'pending_changes' })
    expect(await api.openProfile()).toBe('Mario.csv')
    expect(await api.deleteProfile('mario.csv', true)).toMatch(/\\backups\\Mario\.deleted\..*\.csv$/)
    expect(await api.openProfile()).toBeNull()
    expect(await api.hasChanges()).toBe(false)
    expect((await api.standaloneProfiles()).map((p) => p.file)).toEqual(['Puff_tests.csv'])
    expect(await api.profileCover('Mario.csv')).toBeNull()

    await api.deleteProfile('Arbol_de_Cristal.csv', false)
    expect((await api.games()).find((g) => g.appid === 2100120)).toMatchObject({ has_profile: false, file: null })
    await expect(api.deleteProfile('Arbol_de_Cristal.csv', false)).rejects.toMatchObject({ kind: 'io' })
  })
})
