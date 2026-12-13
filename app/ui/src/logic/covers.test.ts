// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { coverKey, createCoverLoader } from './covers'

describe('cover keys', () => {
  it('a card with a profile is keyed by its file, one without by its game', () => {
    expect(coverKey({ file: 'Okami_HD.csv', appid: 587620 })).toBe('profile:Okami_HD.csv')
    expect(coverKey({ file: 'Puff_tests.csv', appid: null })).toBe('profile:Puff_tests.csv')
    expect(coverKey({ file: null, appid: 587620 })).toBe('game:587620')
  })

  it('the loader asks for the profile cover or the game cover by the key, and a failure is no cover', async () => {
    const api = {
      cover: vi.fn(async (appid: number) => `steam-${appid}`),
      profileCover: vi.fn(async (file: string) => (file === 'Broken.csv' ? Promise.reject(new Error('disk')) : `own-${file}`)),
    }
    const covers = createCoverLoader(api)
    expect(await covers.load(coverKey({ file: 'Okami_HD.csv', appid: 587620 }))).toBe('own-Okami_HD.csv')
    expect(await covers.load(coverKey({ file: null, appid: 587620 }))).toBe('steam-587620')
    expect(await covers.load(coverKey({ file: 'Broken.csv', appid: null }))).toBeNull()
    expect(api.profileCover.mock.calls).toEqual([['Okami_HD.csv'], ['Broken.csv']])
    expect(api.cover.mock.calls).toEqual([[587620]])
    // A key that names neither asks for nothing.
    expect(await covers.load(coverKey({ file: null, appid: null }))).toBeNull()
    expect(api.cover).toHaveBeenCalledTimes(1)
  })
})
