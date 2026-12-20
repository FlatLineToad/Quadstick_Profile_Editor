// The «Datos del perfil» dialog (spec 2026-12-04 §5.1), drawn over the demo: creating from «Perfil nuevo» in Games,
// editing from the pencil next to a card, importing with nothing open. The name is required, the platform is a group of
// four radios moved with the arrow keys (none checked when editing a profile that has none), the cover is chosen with
// the system's dialog, and the preview card shows the chosen platform's corner. The core's refusals show under the field
// they belong to; any other error, in the dialog too. Esc closes and gives the focus back to what opened it.
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEMO_COVER_IMAGE, DEMO_COVER_NOT_IMAGE } from '@/api/demo-data'
import { es } from '@/i18n/catalogs/es'
import { mountApp } from './helpers'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const t = es.profileDetails

const dialog = () => screen.findByRole('dialog', { name: t.title })
const radio = (box: HTMLElement, name: string) => within(box).getByRole('radio', { name })
const nameField = (box: HTMLElement) => within(box).getByRole('textbox', { name: t.name })

/** Clicks «Perfil nuevo» on Games and waits for the dialog. */
async function openNew(app: Awaited<ReturnType<typeof mountApp>>) {
  await app.user.click(await screen.findByRole('button', { name: es.games.newProfile }))
  return dialog()
}

describe('the profile details dialog', () => {
  it('create: name is required and the platform comes preselected', async () => {
    const app = await mountApp()
    // The platform chosen last is Switch: «Perfil nuevo» proposes it.
    await act(() => app.api.setProfileDetails('Puff_tests.csv', { name: 'Puff tests', platform: 'switch', cover: { kind: 'keep' } }))
    const create = vi.spyOn(app.api, 'newStandaloneProfile')
    const box = await openNew(app)
    expect(nameField(box)).toHaveFocus()
    expect(nameField(box)).toHaveValue('')
    expect(nameField(box)).toHaveAttribute('maxlength', '100')
    expect(radio(box, 'Switch')).toBeChecked()
    expect(within(box).getAllByRole('radio').filter((r) => (r as HTMLInputElement).checked)).toHaveLength(1)

    await app.user.click(within(box).getByRole('button', { name: t.create }))
    const error = es.errors.cause.profile_data.empty_name
    expect(within(box).getByRole('alert')).toHaveTextContent(error)
    expect(nameField(box)).toHaveAttribute('aria-invalid', 'true')
    expect(nameField(box)).toHaveAccessibleDescription(expect.stringContaining(error))
    expect(nameField(box)).toHaveFocus()
    // Nothing reached the core, and the dialog stays.
    expect(create).not.toHaveBeenCalled()
    expect(app.store.getState().profileDetails?.mode).toBe('create')
  })

  it('edit: a profile without platform shows none checked and saves with none', async () => {
    const app = await mountApp()
    const save = vi.spyOn(app.api, 'setProfileDetails')
    const pencil = await screen.findByRole('button', { name: t.editAria('Puff tests') })
    await app.user.click(pencil)
    const box = await dialog()
    expect(nameField(box)).toHaveValue('Puff tests')
    expect(within(box).getAllByRole('radio')).toHaveLength(4)
    for (const r of within(box).getAllByRole('radio')) expect(r).not.toBeChecked()

    await app.user.clear(nameField(box))
    await app.user.type(nameField(box), 'Puffs')
    await app.user.click(within(box).getByRole('button', { name: t.save }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(save).toHaveBeenCalledWith('Puff_tests.csv', { name: 'Puffs', platform: null, cover: { kind: 'keep' } })
    const grid = screen.getByRole('list', { name: es.games.gameList })
    expect(within(grid).getByRole('button', { name: /^Puffs/ })).toBeInTheDocument()
    // The focus goes back to the pencil, which now carries the new name.
    expect(screen.getByRole('button', { name: t.editAria('Puffs') })).toHaveFocus()
  })

  it('the platform group moves with the arrow keys', async () => {
    const app = await mountApp()
    const box = await openNew(app)
    const group = within(box).getByRole('radiogroup', { name: t.platform })
    expect(radio(group, 'PC')).toBeChecked()
    await app.user.click(radio(group, 'PC'))
    await app.user.keyboard('{ArrowRight}')
    expect(radio(group, 'PS5')).toBeChecked()
    expect(radio(group, 'PS5')).toHaveFocus()
    await app.user.keyboard('{ArrowRight}')
    expect(radio(group, 'Switch')).toBeChecked()
    await app.user.keyboard('{ArrowLeft}')
    expect(radio(group, 'PS5')).toBeChecked()
    expect(radio(group, 'PC')).not.toBeChecked()
  })

  it('the preview shows the chosen platform corner', async () => {
    const app = await mountApp()
    const box = await openNew(app)
    expect(box.querySelectorAll('[data-corner="platform"]')).toHaveLength(1)
    expect(box.querySelector('[data-platform="pc"]')).not.toBeNull()
    await app.user.click(radio(box, 'Xbox'))
    expect(box.querySelector('[data-platform="xbox"]')).not.toBeNull()
    expect(box.querySelector('[data-platform="pc"]')).toBeNull()
    // A new profile has no slot: no slot corner.
    expect(box.querySelector('[data-corner="slot"]')).toBeNull()
  })

  it('the cover’s help says which images are taken and how large: JPEG or PNG, up to 8 MiB', async () => {
    const app = await mountApp()
    const box = await openNew(app)
    const help = t.coverHelp(8)
    expect(help).toContain('JPEG')
    expect(help).toContain('PNG')
    expect(help).toContain('8\u00a0MiB')
    expect(within(box).getByRole('group', { name: t.cover })).toHaveAccessibleDescription(expect.stringContaining(help))
  })

  it('the cover group says in words which cover there is, and announces the change', async () => {
    const app = await mountApp()
    const box = await openNew(app)
    const group = within(box).getByRole('group', { name: t.cover })
    // A polite live region (the preview is only for looking): what a screen reader has instead of the picture.
    const status = within(group).getByRole('status')
    expect(status).toHaveTextContent(t.coverStatus.searchOnCreate)
    expect(group).toHaveAccessibleDescription(expect.stringContaining(t.coverStatus.searchOnCreate))

    await app.user.click(within(box).getByRole('button', { name: t.chooseImage }))
    await waitFor(() => expect(status).toHaveTextContent(t.coverStatus.chosen('cover.png')))
    expect(group).toHaveAccessibleDescription(expect.stringContaining(t.coverStatus.chosen('cover.png')))
    // Taking the chosen image back: no image again, so the game’s cover will be looked for.
    await app.user.click(within(box).getByRole('button', { name: t.removeCover }))
    expect(status).toHaveTextContent(t.coverStatus.searchOnCreate)
  })

  it('a game’s profile without an image says the Steam cover is used', async () => {
    const app = await mountApp()
    await app.user.click(await screen.findByRole('button', { name: t.editAria('Árbol de Cristal') }))
    const box = await dialog()
    const status = within(within(box).getByRole('group', { name: t.cover })).getByRole('status')
    expect(status).toHaveTextContent(t.coverStatus.none(true))
  })

  it('editing a profile with its own cover: the group says so, and that «Quitar portada» removes it on saving', async () => {
    const app = await mountApp()
    await act(() => app.api.setProfileDetails('Puff_tests.csv', { name: 'Puff tests', platform: null, cover: { kind: 'set', path: DEMO_COVER_IMAGE } }))
    await act(() => app.store.getState().loadGames())
    await app.user.click(await screen.findByRole('button', { name: t.editAria('Puff tests') }))
    const box = await dialog()
    const status = within(within(box).getByRole('group', { name: t.cover })).getByRole('status')
    expect(status).toHaveTextContent(t.coverStatus.own)
    await app.user.click(within(box).getByRole('button', { name: t.removeCover }))
    expect(status).toHaveTextContent(t.coverStatus.removed)
    // Choosing an image after removing it: the new one is what is said.
    await app.user.click(within(box).getByRole('button', { name: t.chooseImage }))
    await waitFor(() => expect(status).toHaveTextContent(t.coverStatus.chosen('cover.png')))
  })

  it('rejected_cover_shows_error', async () => {
    const app = await mountApp()
    const box = await openNew(app)
    await app.user.click(within(box).getByRole('button', { name: t.chooseImage }))
    const url = await app.api.coverPreview(DEMO_COVER_IMAGE)
    await waitFor(() => expect(box.querySelector('img[data-preview]')).toHaveAttribute('src', url))

    vi.spyOn(app.dialogs, 'chooseImage').mockResolvedValueOnce(DEMO_COVER_NOT_IMAGE)
    await app.user.click(within(box).getByRole('button', { name: t.chooseImage }))
    const error = es.errors.cause.profile_data.cover_not_image
    await waitFor(() => expect(within(box).getByRole('alert')).toHaveTextContent(error))
    expect(within(box).getByRole('group', { name: t.cover })).toHaveAccessibleDescription(expect.stringContaining(error))
    // The dialog stays, with the image chosen before.
    expect(screen.getByRole('dialog', { name: t.title })).toBe(box)
    expect(box.querySelector('img[data-preview]')).toHaveAttribute('src', url)
  })

  it('an image the preview cannot draw is refused like one that is not an image, and the one before stays', async () => {
    const app = await mountApp()
    const box = await openNew(app)
    await app.user.click(within(box).getByRole('button', { name: t.chooseImage }))
    const url = await app.api.coverPreview(DEMO_COVER_IMAGE)
    await waitFor(() => expect(box.querySelector('img[data-preview]')).toHaveAttribute('src', url))

    // A PNG cut short: its signature is right, so the core takes it, and only drawing it fails.
    const cut = 'data:image/png;base64,iVBORw0KGgo='
    vi.spyOn(app.dialogs, 'chooseImage').mockResolvedValueOnce('C:\\Users\\demo\\Pictures\\cut.png')
    vi.spyOn(app.api, 'coverPreview').mockResolvedValueOnce(cut)
    await app.user.click(within(box).getByRole('button', { name: t.chooseImage }))
    await waitFor(() => expect(box.querySelector('img[data-preview]')).toHaveAttribute('src', cut))
    fireEvent.error(box.querySelector('img[data-preview]')!)

    const error = es.errors.cause.profile_data.cover_not_image
    await waitFor(() => expect(within(box).getByRole('alert')).toHaveTextContent(error))
    expect(within(box).getByRole('group', { name: t.cover })).toHaveAccessibleDescription(expect.stringContaining(error))
    expect(box.querySelector('img[data-preview]')).toHaveAttribute('src', url)
    // What is sent is the image shown: the one before.
    const create = vi.spyOn(app.api, 'newStandaloneProfile')
    await app.user.type(nameField(box), 'Celeste')
    await app.user.click(within(box).getByRole('button', { name: t.create }))
    await screen.findByRole('heading', { level: 1, name: 'Celeste' })
    expect(create).toHaveBeenCalledWith({ name: 'Celeste', platform: 'pc', cover: DEMO_COVER_IMAGE })
  })

  it('an image the preview cannot draw, chosen first, leaves no image chosen', async () => {
    const app = await mountApp()
    const box = await openNew(app)
    vi.spyOn(app.api, 'coverPreview').mockResolvedValueOnce('data:image/png;base64,iVBORw0KGgo=')
    await app.user.click(within(box).getByRole('button', { name: t.chooseImage }))
    await waitFor(() => expect(box.querySelector('img[data-preview]')).not.toBeNull())
    fireEvent.error(box.querySelector('img[data-preview]')!)
    await waitFor(() => expect(within(box).getByRole('alert')).toHaveTextContent(es.errors.cause.profile_data.cover_not_image))
    expect(box.querySelector('img[data-preview]')).toBeNull()
    expect(within(box).getByRole('button', { name: t.removeCover })).toBeDisabled()
  })

  it('create: with no image, it says the game’s cover will be looked for on Steam, and that it is while it is created', async () => {
    const app = await mountApp()
    // The core does not answer: the dialog stays sending.
    vi.spyOn(app.api, 'newStandaloneProfile').mockImplementation(() => new Promise(() => {}))
    const box = await openNew(app)
    const status = () => within(box).getAllByRole('status').find((s) => s.id.endsWith('-cover-status'))
    expect(status()).toHaveTextContent(t.coverStatus.searchOnCreate)
    await app.user.type(nameField(box), 'Hades')
    await app.user.click(within(box).getByRole('button', { name: t.create }))
    await waitFor(() => expect(status()).toHaveTextContent(t.coverStatus.searching))
    // With an image chosen nothing is looked for: the status says which image.
    cleanup()
    const again = await mountApp()
    const box2 = await openNew(again)
    await again.user.click(within(box2).getByRole('button', { name: t.chooseImage }))
    await waitFor(() => expect(box2.querySelector('img[data-preview]')).not.toBeNull())
    expect(within(box2).getAllByRole('status').find((s) => s.id.endsWith('-cover-status'))).not.toHaveTextContent(t.coverStatus.searchOnCreate)
  })

  it('Esc closes and the focus returns to the opener', async () => {
    const app = await mountApp()
    const before = await app.api.standaloneProfiles()
    const opener = await screen.findByRole('button', { name: es.games.newProfile })
    await app.user.click(opener)
    await dialog()
    await app.user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(opener).toHaveFocus()
    expect(app.store.getState().profileDetails).toBeNull()
    expect(await app.api.standaloneProfiles()).toEqual(before)
  })

  it('Perfil nuevo creates and opens the Editor', async () => {
    const app = await mountApp()
    const box = await openNew(app)
    await app.user.type(nameField(box), 'Mario Kart 8 Deluxe')
    await app.user.click(radio(box, 'Switch'))
    await app.user.click(within(box).getByRole('button', { name: t.create }))
    await screen.findByRole('heading', { level: 1, name: 'Mario Kart 8 Deluxe' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(app.store.getState().screen).toBe('editor')
    expect(app.store.getState().profileName).toBe('Mario Kart 8 Deluxe')
    expect(app.store.getState().standaloneProfiles.find((p) => p.name === 'Mario Kart 8 Deluxe')?.platform).toBe('switch')
  })

  it('the Editor’s «Datos del perfil» opens the dialog for the open profile', async () => {
    const app = await mountApp()
    const box = await openNew(app)
    await app.user.type(nameField(box), 'Hades')
    await app.user.click(within(box).getByRole('button', { name: t.create }))
    await screen.findByRole('heading', { level: 1, name: 'Hades' })

    const opener = screen.getByRole('button', { name: es.editor.details })
    await app.user.click(opener)
    const edit = await dialog()
    expect(nameField(edit)).toHaveValue('Hades')
    expect(radio(edit, 'PC')).toBeChecked()
    await app.user.clear(nameField(edit))
    await app.user.type(nameField(edit), 'Hades II{Enter}')
    await screen.findByRole('heading', { level: 1, name: 'Hades II' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(opener).toHaveFocus()
  })

  it('import with nothing open: a refused file shows the core’s error in the dialog, which stays open', async () => {
    const app = await mountApp()
    vi.spyOn(app.dialogs, 'chooseProfile').mockResolvedValueOnce('C:\\Users\\demo\\Downloads\\Notes.txt')
    await app.user.click(await screen.findByRole('button', { name: es.importExport.choose }))
    const box = await dialog()
    expect(nameField(box)).toHaveValue('Notes')
    await app.user.click(within(box).getByRole('button', { name: t.import }))
    await waitFor(() => expect(within(box).getByRole('alert')).toHaveTextContent(es.errors.cause.unsupportedFormat('txt')))
    expect(app.store.getState().profileDetails?.mode).toBe('import')
    // Shown in the dialog, not as a notice at the top.
    expect(app.store.getState().notice).toBeNull()
  })

  it('edit: a profile whose file was deleted by hand says it is not found, not that its name is not valid', async () => {
    const app = await mountApp()
    // The core's answer when the CSV is no longer in the folder (its card stays: a game's entry is kept).
    vi.spyOn(app.api, 'setProfileDetails').mockRejectedValueOnce({
      kind: 'io',
      text: 'could not read or write a file: Puff_tests.csv is not in the profiles folder',
      cause: { kind: 'io', reason: 'not_found', detail: 'Puff_tests.csv is not in the profiles folder' },
    })
    await app.user.click(await screen.findByRole('button', { name: t.editAria('Puff tests') }))
    const box = await dialog()
    await app.user.click(within(box).getByRole('button', { name: t.save }))
    await waitFor(() => expect(within(box).getByRole('alert')).toHaveTextContent(es.errors.cause.ioNotFound('Puff_tests.csv')))
    expect(within(box).queryByText(es.errors.cause.invalidProfileName('Puff_tests.csv'))).toBeNull()
    expect(app.store.getState().profileDetails?.mode).toBe('edit')
  })

  it('while it is being sent, the primary button is disabled and Enter does not send it again', async () => {
    const app = await mountApp()
    let release!: () => void
    const create = app.api.newStandaloneProfile.bind(app.api)
    const spy = vi.spyOn(app.api, 'newStandaloneProfile').mockImplementation(async (details) => {
      await new Promise<void>((r) => (release = r))
      return create(details)
    })
    const box = await openNew(app)
    await app.user.type(nameField(box), 'Celeste')
    await app.user.click(within(box).getByRole('button', { name: t.create }))
    const primary = within(box).getByRole('button', { name: t.create })
    await waitFor(() => expect(primary).toHaveAttribute('aria-disabled', 'true'))
    // Still focusable: the focus does not get lost while it waits.
    expect(primary).toHaveFocus()
    await app.user.click(primary)
    await app.user.type(nameField(box), '{Enter}')
    expect(spy).toHaveBeenCalledTimes(1)
    await act(async () => release())
    await screen.findByRole('heading', { level: 1, name: 'Celeste' })
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('while it is being sent, Esc and «Cancelar» do not close it: the dialog closes when the core is done', async () => {
    const app = await mountApp()
    let release!: () => void
    const create = app.api.newStandaloneProfile.bind(app.api)
    vi.spyOn(app.api, 'newStandaloneProfile').mockImplementation(async (details) => {
      await new Promise<void>((r) => (release = r))
      return create(details)
    })
    const box = await openNew(app)
    await app.user.type(nameField(box), 'Celeste')
    await app.user.click(within(box).getByRole('button', { name: t.create }))
    await waitFor(() => expect(within(box).getByRole('button', { name: t.create })).toHaveAttribute('aria-disabled', 'true'))
    const cancel = within(box).getByRole('button', { name: t.cancel })
    expect(cancel).toHaveAttribute('aria-disabled', 'true')

    await app.user.keyboard('{Escape}')
    await app.user.click(cancel)
    // Still open, with what is being sent: closing it now would not stop the profile from being created.
    expect(screen.getByRole('dialog', { name: t.title })).toBe(box)
    expect(app.store.getState().profileDetails?.mode).toBe('create')

    await act(async () => release())
    await screen.findByRole('heading', { level: 1, name: 'Celeste' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('after a refusal, Esc closes it again', async () => {
    const app = await mountApp()
    const box = await openNew(app)
    await app.user.click(within(box).getByRole('button', { name: t.create }))
    expect(within(box).getByRole('alert')).toHaveTextContent(es.errors.cause.profile_data.empty_name)
    await app.user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(app.store.getState().profileDetails).toBeNull()
  })

  it('the pencil is outside the card’s button, named with the profile, and at least 32 px', async () => {
    await mountApp()
    const grid = screen.getByRole('list', { name: es.games.gameList })
    const card = within(grid).getByRole('button', { name: /^Puff tests/ })
    const pencil = within(grid).getByRole('button', { name: t.editAria('Puff tests') })
    expect(card.contains(pencil)).toBe(false)
    expect(pencil.closest('li')).toBe(card.closest('li'))
    expect(pencil).toHaveClass('size-8')
    // After the card in the Tab order, grey and with no box (it sits next to the name, not over the cover).
    expect(card.compareDocumentPosition(pencil) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(pencil).toHaveClass('text-muted-foreground')
    expect(pencil).not.toHaveClass('shadow-sm')
    // The name leaves room for it on the right, so that a long one never runs under it.
    expect(within(card).getByText('Puff tests')).toHaveClass('pr-9')
    // A game without a profile has nothing to edit: no pencil for it, and its name takes the whole width.
    const games = await screen.findAllByRole('listitem')
    const withoutProfile = games.filter((li) => li.hasAttribute('data-game') && !within(li).queryByText(es.games.hasProfile))
    expect(withoutProfile.length).toBeGreaterThan(0)
    for (const li of withoutProfile) {
      expect(within(li).queryByRole('button', { name: /^Editar/ })).toBeNull()
      expect(li.querySelector('[id$="-name"]')).not.toHaveClass('pr-9')
    }
  })
})

describe('deleting the profile from its details', () => {
  const question = (name: string) => screen.findByRole('alertdialog', { name: t.deleteTitle(name) })

  it('asks first, with «Cancelar» focused, and cancelling returns to the dialog', async () => {
    const app = await mountApp()
    const drop = vi.spyOn(app.api, 'deleteProfile')
    await app.user.click(await screen.findByRole('button', { name: t.editAria('Puff tests') }))
    const box = await dialog()
    await app.user.click(within(box).getByRole('button', { name: t.delete }))
    const ask = await question('Puff tests')
    expect(ask).toHaveAccessibleDescription(expect.stringContaining(t.deleteText))
    // Neither a game's, nor open with changes, nor in a slot: nothing is said about those.
    expect(ask).not.toHaveTextContent(t.deleteGame)
    expect(ask).not.toHaveTextContent(t.deleteChanges)
    expect(within(ask).getByRole('button', { name: t.cancel })).toHaveFocus()
    await app.user.click(within(ask).getByRole('button', { name: t.cancel }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(drop).not.toHaveBeenCalled()
    expect(within(await dialog()).getByRole('button', { name: t.delete })).toHaveFocus()
  })

  it('confirmed, the card goes, the notice says where the copy is and the focus goes to the screen’s title', async () => {
    const app = await mountApp()
    await app.user.click(await screen.findByRole('button', { name: t.editAria('Puff tests') }))
    await app.user.click(within(await dialog()).getByRole('button', { name: t.delete }))
    await app.user.click(within(await question('Puff tests')).getByRole('button', { name: t.delete }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByRole('alertdialog')).toBeNull()
    const grid = screen.getByRole('list', { name: es.games.gameList })
    expect(within(grid).queryByRole('button', { name: /^Puff tests/ })).toBeNull()
    // Shown, and said by the screen reader's live region: two nodes.
    expect(await screen.findAllByText(/Puff_tests\.deleted\./)).not.toHaveLength(0)
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
  })

  it('a game’s open profile with changes: the question says the game stays and the changes are lost', async () => {
    const app = await mountApp()
    await screen.findByRole('button', { name: t.editAria('Árbol de Cristal') })
    const { games, openGame } = app.store.getState()
    await act(() => openGame(games!.find((g) => g.appid === 2100120)!))
    await act(() => app.store.getState().assign(1, 'mp_left_puff', 'dpad_N'))
    act(() => app.store.getState().goTo('games'))
    await app.user.click(await screen.findByRole('button', { name: t.editAria('Árbol de Cristal') }))
    await app.user.click(within(await dialog()).getByRole('button', { name: t.delete }))
    const ask = await question('Árbol de Cristal')
    expect(ask).toHaveTextContent(t.deleteChanges)
    expect(ask).toHaveTextContent(t.deleteGame)
    await app.user.click(within(ask).getByRole('button', { name: t.delete }))
    await waitFor(() => expect(app.store.getState().openProfile).toBeNull())
    expect(app.store.getState().hasChanges).toBe(false)
  })

  it('refused by the core: the dialog stays and shows why', async () => {
    const app = await mountApp()
    vi.spyOn(app.api, 'deleteProfile').mockRejectedValueOnce({ kind: 'io', text: 'access denied', cause: { kind: 'io', reason: 'permission_denied', detail: 'x' } })
    await app.user.click(await screen.findByRole('button', { name: t.editAria('Puff tests') }))
    await app.user.click(within(await dialog()).getByRole('button', { name: t.delete }))
    await app.user.click(within(await question('Puff tests')).getByRole('button', { name: t.delete }))
    const box = await dialog()
    expect(await within(box).findByRole('alert')).toBeInTheDocument()
    expect(nameField(box)).toHaveValue('Puff tests')
  })

  it('is not there when creating', async () => {
    const app = await mountApp()
    const box = await openNew(app)
    expect(within(box).queryByRole('button', { name: t.delete })).toBeNull()
  })
})
