// @vitest-environment jsdom
//
// The «Juegos» screen with the profiles in it (design of 2026-12-03, option A): the sidebar is Juegos · Editor · Avanzado · Mando
// (no «Perfiles») and the app starts in Juegos; the search box filters games and profiles with no game by name (case and accents
// ignored); the profiles with no game are one more card, with «Sin juego», that opens them in the editor. Over each cover, the
// slot and platform corners, and the platform written under the name (spec 2026-12-04 §5.2). The grid starts with the «Perfil
// nuevo» card, which opens «Datos del perfil»; a profile created with no image gets its game's cover, if it finds one.
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { coverSvg, DEMO_COVER_IMAGE, GAMES, ownCoverOf, STORE_GAMES } from '@/api/demo-data'
import { es } from '@/i18n/catalogs/es'
import { searchKey } from '@/logic/text'
import { goTo, mountApp } from './helpers'

afterEach(() => cleanup())

const grid = () => screen.getByRole('list', { name: es.games.gameList })
/** The names of the cards with a game or a profile, in order (not the «Perfil nuevo» card). */
const names = () =>
  within(grid())
    .getAllByRole('listitem')
    .filter((li) => !li.hasAttribute('data-new-profile'))
    .map((li) => li.querySelector('span.line-clamp-3')?.textContent ?? '')

describe('the sidebar', () => {
  it('has Juegos · Editor · Avanzado · Mando, in that order, and the app starts in Juegos', async () => {
    await mountApp({ slots: true })
    const nav = screen.getByRole('navigation', { name: es.nav.title })
    expect(within(nav).getAllByRole('button').map((b) => b.textContent)).toEqual([
      es.nav.games,
      es.nav.editor,
      es.nav.advanced,
      es.nav.controller,
    ])
    expect(within(nav).getByRole('button', { name: es.nav.games })).toHaveAttribute('aria-current', 'page')
    await screen.findByRole('heading', { level: 1, name: es.games.title })
  })
})

describe('Games: the search box', () => {
  it('filters the games and the profiles with no game by name, ignoring case and accents', async () => {
    const { user } = await mountApp({ slots: true })
    await screen.findByRole('button', { name: /^Zigurat/ })
    const search = screen.getByRole('searchbox', { name: es.games.search })
    await user.type(search, 'ARBOL')
    await waitFor(() => expect(names()).toEqual(['Árbol de Cristal']))
    await user.clear(search)
    await user.type(search, 'puff')
    await waitFor(() => expect(names()).toEqual(['Puff tests']))
    await user.clear(search)
    await waitFor(() => expect(names().length).toBeGreaterThan(2))
  })

  it('with nothing matching it says so, and the «En el mando» row stays', async () => {
    const { user } = await mountApp({ slots: true })
    await screen.findByRole('button', { name: /^Zigurat/ })
    await user.type(screen.getByRole('searchbox', { name: es.games.search }), 'xyzzy')
    expect(await screen.findByText(es.games.noMatch)).toBeVisible()
    // Only «Perfil nuevo» stays in the grid: the search does not filter it.
    expect(names()).toEqual([])
    expect(within(grid()).getAllByRole('listitem')).toHaveLength(1)
    expect(within(grid()).getByRole('button', { name: es.games.newProfile })).toBeVisible()
    expect(screen.getByRole('region', { name: es.slots.controller.title })).toBeInTheDocument()
  })

  it('there is no «Perfil nuevo» button beside it: it is the first card of the grid', async () => {
    await mountApp({ slots: true })
    await screen.findByRole('button', { name: /^Zigurat/ })
    expect(screen.getAllByRole('button', { name: es.games.newProfile })).toHaveLength(1)
    expect(within(grid()).getAllByRole('listitem')[0]).toHaveAttribute('data-new-profile')
  })

  it('searchKey drops case and accents', () => {
    expect(searchKey('  Ōkami no MORI ')).toBe('okami no mori')
    expect(searchKey('Árbol')).toBe('arbol')
  })
})

describe('Games: the slot and platform corners on the cards', () => {
  type Demo = Parameters<NonNullable<Parameters<typeof mountApp>[1]>>[0]
  /** The demo with slots, «Árbol de Cristal» (slot 2) set to Switch and «Puff tests» to PS5. */
  const withPlatforms = (more?: (p: Demo) => void) =>
    mountApp({ slots: true }, (p) => {
      void p.api.setProfileDetails('Arbol_de_Cristal.csv', { name: 'Árbol de Cristal', platform: 'switch', cover: { kind: 'keep' } })
      void p.api.setProfileDetails('Puff_tests.csv', { name: 'Puff tests', platform: 'ps5', cover: { kind: 'keep' } })
      more?.(p)
    })
  const card = (name: RegExp) => within(grid()).getByRole('button', { name })
  const ready = () => screen.findByRole('button', { name: /^Zigurat/ })

  it('draws the slot triangle only for a profile in a slot', async () => {
    await withPlatforms()
    await ready()
    await waitFor(() => expect(card(/^El Faro del Norte/).querySelector('[data-corner="slot"]')).toHaveTextContent('1'))
    expect(card(/^Árbol de Cristal/).querySelector('[data-corner="slot"]')).toHaveTextContent('2')
    expect(card(/^Zigurat/).querySelector('[data-corner="slot"]')).toBeNull()
    expect(card(/^Puff tests/).querySelector('[data-corner="slot"]')).toBeNull()
    // The circle the slot used to have over the cover is gone: the triangle replaces it.
    expect(grid().querySelector('[data-slot-chip]')).toBeNull()
  })

  it('draws the platform triangle with its colour and no text', async () => {
    await withPlatforms()
    await ready()
    const corner = card(/^Árbol de Cristal/).querySelector<HTMLElement>('[data-platform="switch"]')!
    expect(corner.style.backgroundColor).toBe('var(--platform-switch)')
    expect(corner.textContent).toBe('')
    // A Steam game with a profile is PC by default; a game with no profile has no platform yet.
    expect(card(/^El Faro del Norte/).querySelector('[data-platform="pc"]')).not.toBeNull()
    expect(card(/^Zigurat/).querySelector('[data-corner="platform"]')).toBeNull()
    expect(card(/^Puff tests/).querySelector('[data-platform="ps5"]')).not.toBeNull()
  })

  it('writes the platform under the name and in the button name', async () => {
    await withPlatforms()
    await ready()
    const tree = within(grid()).getByRole('button', { name: /Switch/ })
    expect(tree).toHaveAccessibleName(expect.stringMatching(/^Árbol de Cristal\b/))
    // Visible text under the name (so it is not told by colour alone), and in the button name after the slot.
    expect(within(tree).getByText(es.platforms.switch)).not.toHaveClass('sr-only')
    expect(tree).toHaveAccessibleName(expect.stringMatching(new RegExp(`${es.games.inSlot(2)} ${es.platforms.switch}$`)))
    expect(card(/^El Faro del Norte/)).toHaveAccessibleName(expect.stringMatching(new RegExp(`${es.games.inSlot(1)} ${es.platforms.pc}$`)))
    expect(card(/^Puff tests/)).toHaveAccessibleName(expect.stringMatching(new RegExp(`${es.platforms.ps5}$`)))
    expect(card(/^Zigurat/).textContent).not.toMatch(/PC|PS5|Switch|Xbox/)
  })

  it('a profile with no game and no platform shows neither the triangle nor the name', async () => {
    await mountApp({ slots: true })
    const puff = await within(await screen.findByRole('list', { name: es.games.gameList })).findByRole('button', { name: /^Puff tests/ })
    expect(puff.querySelector('[data-corner="platform"]')).toBeNull()
    expect(puff.textContent).not.toMatch(/PC|PS5|Switch|Xbox/)
  })

  it('the slots row has no triangles', async () => {
    await withPlatforms()
    await ready()
    const row = screen.getByRole('region', { name: es.slots.controller.title })
    await waitFor(() => expect(within(row).getAllByRole('button').length).toBeGreaterThan(0))
    expect(row.querySelector('[data-corner]')).toBeNull()
  })

  it('a standalone profile with its own cover shows it, with its corners', async () => {
    await withPlatforms((p) => {
      void p.api.setProfileDetails('Puff_tests.csv', { name: 'Puff tests', platform: 'ps5', cover: { kind: 'set', path: DEMO_COVER_IMAGE } })
    })
    await ready()
    const puff = card(/^Puff tests/)
    await waitFor(() => expect(puff.querySelector('img[data-cover]')).toHaveAttribute('src', coverSvg(ownCoverOf(DEMO_COVER_IMAGE))))
    expect(puff.querySelector('[data-platform="ps5"]')).not.toBeNull()
  })

  it('a standalone profile without its own cover keeps the file icon', async () => {
    await withPlatforms()
    await ready()
    const puff = card(/^Puff tests/)
    expect(puff.querySelector('img[data-cover]')).toBeNull()
    expect(puff.querySelector('svg')).not.toBeNull()
  })
})

describe('Games: the profiles with no game', () => {
  it('are one more card, after the games, with «Sin juego», that opens the profile in the editor', async () => {
    const { user } = await mountApp()
    const card = await within(await screen.findByRole('list', { name: es.games.gameList })).findByRole('button', { name: /^Puff tests/ })
    expect(card).toHaveTextContent(es.games.noGame)
    expect(names().at(-1)).toBe('Puff tests')
    await user.click(card)
    await screen.findByRole('heading', { level: 1, name: 'Puff tests' })
  })
})

describe('Games: the «Perfil nuevo» card', () => {
  /** The «Perfil nuevo» card's button. */
  const newCard = () => within(grid()).getByRole('button', { name: es.games.newProfile })
  const dialog = () => screen.findByRole('dialog', { name: es.profileDetails.title })

  it('is a button named «Perfil nuevo», with a + where the cover goes and no slot, platform or «Sin juego»', async () => {
    await mountApp({ slots: true })
    await screen.findByRole('button', { name: /^Zigurat/ })
    const card = newCard()
    expect(card).toHaveAttribute('type', 'button')
    expect(card.textContent?.trim()).toBe(es.games.newProfile)
    expect(card.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    expect(card.querySelector('.aspect-\\[2\\/3\\]')).not.toBeNull()
    expect(card.closest('li')?.querySelector('[data-edit-details]')).toBeNull()
  })

  it('opens «Datos del perfil» with a click, with Enter and with Space', async () => {
    const app = await mountApp({ slots: true })
    await screen.findByRole('button', { name: /^Zigurat/ })
    for (const press of [() => app.user.click(newCard()), () => app.user.keyboard('{Enter}'), () => app.user.keyboard(' ')]) {
      newCard().focus()
      await press()
      const box = await dialog()
      expect(within(box).getByRole('textbox', { name: es.profileDetails.name })).toHaveValue('')
      expect(app.store.getState().profileDetails?.mode).toBe('create')
      await app.user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(newCard()).toHaveFocus()
    }
  })

  /** Creates a profile named `name` from «Perfil nuevo», with no image, and waits for the Editor. */
  async function create(app: Awaited<ReturnType<typeof mountApp>>, name: string) {
    await goTo(app.user, es.nav.games)
    await app.user.click(newCard())
    const box = await dialog()
    expect(within(box).getByText(es.profileDetails.coverStatus.searchOnCreate)).toBeInTheDocument()
    await app.user.type(within(box).getByRole('textbox', { name: es.profileDetails.name }), name)
    await app.user.click(within(box).getByRole('button', { name: es.profileDetails.create }))
    await screen.findByRole('heading', { level: 1, name })
  }

  it('with no image, the profile gets the cover of the game its name names on the Steam store', async () => {
    const app = await mountApp({ slots: true })
    await screen.findByRole('button', { name: /^Zigurat/ })
    const store = STORE_GAMES[1]
    // Before its subtitle, and without the accents' case.
    await create(app, 'nieve eterna')
    expect(await app.api.profileCover('nieve_eterna.csv')).toBe(coverSvg(store.cover))
    expect((await app.api.standaloneProfiles()).find((p) => p.file === 'nieve_eterna.csv')?.own_cover).toBe(true)
  })

  it('an installed game with that name gives its cover', async () => {
    const app = await mountApp({ slots: true })
    await screen.findByRole('button', { name: /^Zigurat/ })
    const installed = GAMES.find((g) => g.name === 'Pequeña Nave')!
    await create(app, 'Pequena Nave')
    expect(await app.api.profileCover('Pequena_Nave.csv')).toBeNull()
    await create(app, 'Pequeña Nave')
    expect(await app.api.profileCover('Pequena_Nave_2.csv')).toBe(coverSvg(installed.cover!))
  })

  it('with no game of that name, the profile is created without a cover and nothing is said', async () => {
    const app = await mountApp({ slots: true })
    await screen.findByRole('button', { name: /^Zigurat/ })
    await create(app, 'Un juego que no existe')
    expect(await app.api.profileCover('Un_juego_que_no_existe.csv')).toBeNull()
    // No error anywhere: the errors region is there, empty.
    for (const alert of screen.queryAllByRole('alert')) expect(alert).toBeEmptyDOMElement()
  })
})
