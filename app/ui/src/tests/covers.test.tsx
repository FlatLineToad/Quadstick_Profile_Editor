// Covers are requested only when they are seen, and at most two at a time. A card with a profile shows its profile's cover
// (`profileCover`), one without its Steam cover (`cover`). A saved cover repaints the card on screen, without remounting it.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { coverSvg, DEMO_COVER_IMAGE, GAMES, ownCoverOf } from '@/api/demo-data'
import { es } from '@/i18n/catalogs/es'
import { mountApp } from './helpers'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** A fake IntersectionObserver that reports everything as visible (or nothing). */
function observerThatSees(all: boolean) {
  return class {
    private readonly fn: IntersectionObserverCallback
    constructor(fn: IntersectionObserverCallback) {
      this.fn = fn
    }
    observe(el: Element) {
      if (all) {
        this.fn([{ isIntersecting: true, target: el } as unknown as IntersectionObserverEntry], this as never)
      }
    }
    unobserve() {}
    disconnect() {}
  }
}

/** The cover images (decorative: `alt=""`, the name is already written next to it). */
const covers = () => document.querySelectorAll('img[data-cover]')

const grid = () => screen.getByRole('list', { name: es.games.gameList })

describe('lazy covers', () => {
  it('with everything in view, there are never more than 2 requests at once and all of them load', async () => {
    vi.stubGlobal('IntersectionObserver', observerThatSees(true))
    let active = 0
    let maximum = 0
    const calls = { cover: 0, profileCover: 0 }
    /** Counts a request of `name` while it is in flight. */
    const counted = async (name: keyof typeof calls, ask: () => Promise<string | null>) => {
      calls[name]++
      active++
      maximum = Math.max(maximum, active)
      try {
        return await ask()
      } finally {
        active--
      }
    }
    await mountApp({ coverDelay: 20 }, ({ api }) => {
      const cover = api.cover.bind(api)
      const profileCover = api.profileCover.bind(api)
      vi.spyOn(api, 'cover').mockImplementation((appid) => counted('cover', () => cover(appid)))
      vi.spyOn(api, 'profileCover').mockImplementation((file) => counted('profileCover', () => profileCover(file)))
    })
    // 8 games, 6 with a cover: the 2 with a profile ask for their profile's cover, the other 6 for Steam's, and 6 images
    // come out. The profile with no game and no cover of its own asks for nothing.
    await waitFor(() => expect(covers()).toHaveLength(6), { timeout: 4000 })
    expect(calls).toEqual({ cover: 6, profileCover: 2 })
    expect(maximum).toBe(2)
  })

  it('what is not seen is not requested', async () => {
    vi.stubGlobal('IntersectionObserver', observerThatSees(false))
    let calls = 0
    await mountApp({ coverDelay: 0 }, ({ api }) => {
      for (const name of ['cover', 'profileCover'] as const) {
        vi.spyOn(api, name).mockImplementation(async () => {
          calls++
          return null
        })
      }
    })
    await screen.findByRole('button', { name: /^Árbol de Cristal/ })
    await new Promise((r) => setTimeout(r, 50))
    expect(calls).toBe(0)
    expect(covers()).toHaveLength(0)
  })
})

describe('the cover of a card after its details are saved', () => {
  const FARO = 'El_Faro_del_Norte.csv'
  const steamFaro = coverSvg(GAMES.find((g) => g.profile === FARO)!.cover!)

  it('a new cover repaints the card on screen without remounting it, and removing it brings back the Steam one', async () => {
    const { store } = await mountApp()
    const faro = await within(grid()).findByRole('button', { name: /^El Faro del Norte/ })
    await waitFor(() => expect(faro.querySelector('img[data-cover]')).toHaveAttribute('src', steamFaro))

    const save = (coverPath: string | null, removeCover: boolean) =>
      act(async () => {
        await store.getState().editProfileDetails(FARO)
        await store.getState().submitProfileDetails({ name: 'El Faro del Norte', platform: 'pc', coverPath, removeCover })
      })

    await save(DEMO_COVER_IMAGE, false)
    await waitFor(() => expect(faro.querySelector('img[data-cover]')).toHaveAttribute('src', coverSvg(ownCoverOf(DEMO_COVER_IMAGE))))
    // The same card: only its cover changed.
    expect(faro.isConnected).toBe(true)
    expect(within(grid()).getByRole('button', { name: /^El Faro del Norte/ })).toBe(faro)

    await save(null, true)
    await waitFor(() => expect(faro.querySelector('img[data-cover]')).toHaveAttribute('src', steamFaro))
  })

  it('while the new cover is on its way the card keeps showing the one it had', async () => {
    const { store, api } = await mountApp()
    const faro = await within(grid()).findByRole('button', { name: /^El Faro del Norte/ })
    await waitFor(() => expect(faro.querySelector('img[data-cover]')).toHaveAttribute('src', steamFaro))
    let answer!: (url: string | null) => void
    vi.spyOn(api, 'profileCover').mockImplementation(() => new Promise((r) => (answer = r)))
    await act(async () => {
      await store.getState().editProfileDetails(FARO)
      await store.getState().submitProfileDetails({ name: 'El Faro del Norte', platform: 'pc', coverPath: DEMO_COVER_IMAGE, removeCover: false })
    })
    await waitFor(() => expect(answer).toBeTypeOf('function'))
    expect(faro.querySelector('img[data-cover]')).toHaveAttribute('src', steamFaro)
    act(() => answer('data:image/png;base64,AAAA'))
    await waitFor(() => expect(faro.querySelector('img[data-cover]')).toHaveAttribute('src', 'data:image/png;base64,AAAA'))
  })
})

describe('a card whose cover does not come', () => {
  it('a profile with no game whose own cover is gone (no cover) shows the file icon, not a broken image', async () => {
    const asked: string[] = []
    await mountApp({}, (p) => {
      void p.api.setProfileDetails('Puff_tests.csv', { name: 'Puff tests', platform: 'ps5', cover: { kind: 'set', path: DEMO_COVER_IMAGE } })
      // The index says it has one, but its copy is gone: the core answers with no cover.
      vi.spyOn(p.api, 'profileCover').mockImplementation(async (file) => {
        asked.push(file)
        return null
      })
    })
    const puff = await within(grid()).findByRole('button', { name: /^Puff tests/ })
    await waitFor(() => expect(asked).toContain('Puff_tests.csv'))
    await act(async () => {})
    expect(puff.querySelector('img')).toBeNull()
    // The file icon (a drawing with no letter), not the initial over the pattern of a game with no cover.
    expect(puff.querySelector('svg')).not.toBeNull()
    expect(puff.querySelector('svg text')).toBeNull()
  })

  it('an image that cannot be shown falls back to what the card shows without a cover', async () => {
    await mountApp()
    const faro = await within(grid()).findByRole('button', { name: /^El Faro del Norte/ })
    const img = await waitFor(() => {
      const found = faro.querySelector('img[data-cover]')
      expect(found).not.toBeNull()
      return found!
    })
    fireEvent.error(img)
    await waitFor(() => expect(faro.querySelector('img')).toBeNull())
    // The initial of the game over the pattern.
    expect(faro.querySelector('svg text')).toHaveTextContent('E')
  })
})
