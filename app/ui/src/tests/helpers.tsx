// To mount the whole app over the demo in the tests.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { StoreApi } from 'zustand'
import { App } from '@/App'
import { createDemo, type DemoOptions } from '@/api/demo'
import { createAppContext, type AppState } from '@/state'
import { es } from '@/i18n/catalogs/es'

type Demo = ReturnType<typeof createDemo>

/** Mounts the app over a demo without delays or telemetry. `before` runs before painting. */
export async function mountApp(options: DemoOptions = {}, before?: (p: Demo) => void) {
  const platform = createDemo({ delay: 0, coverDelay: 0, telemetry: false, ...options })
  before?.(platform)
  const user = userEvent.setup()
  const context = createAppContext(platform)
  const r = render(<App platform={platform} context={context} />)
  await screen.findAllByText(es.shortStatus.connected)
  return { ...platform, user, ...r, store: context.store, telemetry: context.telemetry }
}

/**
 * Clicks «Importar un perfil» (on Games). With nothing open the import creates a profile, so the «Datos del perfil» dialog
 * asks for its details first: this accepts what it proposes (the file's name and the platform chosen last) with its
 * «Importar» button, and waits for it to close.
 */
export async function clickImport(app: { user: ReturnType<typeof userEvent.setup>; store: StoreApi<AppState> }) {
  const nothingOpen = app.store.getState().openProfile === null
  await app.user.click(await screen.findByRole('button', { name: es.importExport.choose }))
  if (!nothingOpen) return
  const details = await screen.findByRole('dialog', { name: es.profileDetails.title })
  await app.user.click(within(details).getByRole('button', { name: es.profileDetails.import }))
  await waitFor(() => {
    if (details.isConnected) throw new Error('the «Datos del perfil» dialog is still open')
  })
}

/** The editor of an input already on screen (a gesture of the open part's panel, or a fixed row), found by its plain name. */
export function row(name: string): HTMLElement {
  const rows = [...document.querySelectorAll<HTMLElement>('[data-input-name]')].filter(
    (el) => el.getAttribute('data-input-name') === name,
  )
  if (rows.length !== 1) throw new Error(`there are ${rows.length} rows «${name}»`)
  return rows[0]
}

/**
 * The editor of a gesture in the mouthpiece view, found by its plain name («Soplo fuerte · tubo central»): if its part's
 * panel is not open, its row on the drawing opens it (showing the mouthpiece drawing first if the Xbox one is on screen).
 * A combination with no output has no row on the drawing: open its card first.
 */
export async function gesture(user: ReturnType<typeof userEvent.setup>, name: string): Promise<HTMLElement> {
  const open = () => [...document.querySelectorAll('[data-input-name]')].some((el) => el.getAttribute('data-input-name') === name)
  if (!open()) {
    if (screen.queryByRole('button', { name: es.deviceView.xbox, pressed: true })) await showDrawing(user, 'mouthpiece')
    const onDrawing = [...document.querySelectorAll<HTMLElement>('[data-gesture-name]')].find(
      (el) => el.getAttribute('data-gesture-name') === name,
    )
    if (!onDrawing) throw new Error(`the gesture «${name}» is not on the mouthpiece drawing`)
    await user.click(onDrawing)
  }
  return row(name)
}

/**
 * The Xbox controller drawing; if the mouthpiece one is on screen, it switches to it first (with a synchronous click,
 * so it can be used inside `waitFor` and `expect`).
 */
export function xboxDrawing(): HTMLElement {
  const shown = screen.queryByRole('group', { name: es.xboxController.title })
  if (shown) return shown
  fireEvent.click(within(screen.getByRole('group', { name: es.deviceView.drawing })).getByRole('button', { name: es.deviceView.xbox }))
  return screen.getByRole('group', { name: es.xboxController.title })
}

/** The next mount opens the editor on the Xbox controller, as if it had been chosen last time. */
export function startOnXbox() {
  localStorage.setItem('editor-view', 'xbox')
}

/**
 * Clicks a profile with no game in the Games grid (where they live since the Editor stopped listing them): with unsaved
 * changes the app asks first, so it does not wait for the Editor.
 */
export async function clickStandalone(user: ReturnType<typeof userEvent.setup>, name: string) {
  await goTo(user, es.nav.games)
  const grid = await screen.findByRole('list', { name: es.games.gameList })
  await user.click(within(grid).getByRole('button', { name: new RegExp(`^${name}`) }))
}

/** Opens a profile with no game from the Games grid and waits for the Editor. */
export async function openStandalone(user: ReturnType<typeof userEvent.setup>, name: string) {
  await clickStandalone(user, name)
  await screen.findByRole('heading', { level: 1, name })
}

/** Opens the test game's profile from the Games screen. */
export async function openTree(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: /^Árbol de Cristal/ }))
  await screen.findByRole('heading', { level: 1, name: 'Árbol de Cristal' })
}

/**
 * Presses a firmware update button («Actualizar a 0.6.0», «Instalar 0.6.0») and confirms it in the question it opens (what the
 * update does, how long the controller is out of the games, the profiles), whose confirm button says the same.
 */
export async function updateAndConfirm(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole('button', { name }))
  const question = await screen.findByRole('alertdialog')
  await user.click(within(question).getByRole('button', { name }))
}

export async function goTo(user: ReturnType<typeof userEvent.setup>, screenName: string) {
  const nav = screen.getByRole('navigation', { name: es.nav.title })
  await user.click(within(nav).getByRole('button', { name: screenName }))
}

/** Shows one of the editor's two drawings with its toggle (the app remembers the choice). */
export async function showDrawing(user: ReturnType<typeof userEvent.setup>, which: 'mouthpiece' | 'xbox') {
  const toggle = within(screen.getByRole('group', { name: es.deviceView.drawing })).getByRole('button', { name: es.deviceView[which] })
  if (toggle.getAttribute('aria-pressed') !== 'true') await user.click(toggle)
}

/**
 * With the profile open in the editor: changes the central hard puff output to Y (unsaved changes). It does it on the
 * mouthpiece drawing and, if the Xbox one was showing, goes back to it.
 */
export async function makeAChange(user: ReturnType<typeof userEvent.setup>) {
  const onXbox = screen.queryByRole('button', { name: es.deviceView.xbox, pressed: true }) !== null
  if (onXbox) await showDrawing(user, 'mouthpiece')
  await user.click(within(await gesture(user, 'Soplo fuerte · tubo central')).getByRole('button', { name: /Cambiar/ }))
  const selector = await screen.findByRole('dialog')
  await user.click(within(selector).getByRole('button', { name: es.outputSelector.categories.buttons }))
  await user.click(within(selector).getByRole('button', { name: /^Y(\s|$)/ }))
  await screen.findByText(es.changesBar.pending)
  if (onXbox) await showDrawing(user, 'xbox')
}

/** The «Descartar» question: waits for it to show up and confirms it with «Descartar los cambios». */
export async function confirmDiscard(user: ReturnType<typeof userEvent.setup>) {
  const question = await screen.findByRole('alertdialog', { name: es.dialogs.discard.title })
  await user.click(within(question).getByRole('button', { name: es.dialogs.discard.discard }))
}

/** Presses «Descartar» in the bar and confirms the question: throwing changes away asks for confirmation. */
export async function discardConfirming(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: es.changesBar.discard }))
  await confirmDiscard(user)
}

/**
 * Goes to «Avanzado» and waits for the groups to arrive. The advanced settings belong to the open profile: if there is none
 * (we are in «Juegos»), the «Árbol de Cristal» one is opened first.
 */
export async function openAdvanced(user: ReturnType<typeof userEvent.setup>) {
  if (screen.queryByRole('button', { name: /^Árbol de Cristal/ })) await openTree(user)
  await goTo(user, es.nav.advanced)
  await screen.findByRole('heading', { level: 2, name: 'Tubo izquierdo' })
}

/** Expands the «Avanzado» group with that title. */
export async function openAdvancedGroup(user: ReturnType<typeof userEvent.setup>, title: string): Promise<HTMLDetailsElement> {
  const details = screen.getByRole('heading', { level: 2, name: title }).closest('details')!
  if (!details.open) await user.click(within(details).getByText(title))
  return details
}

/** The tile of slot `n` in the «En el mando» row of Games. */
export function slotTile(n: number): HTMLElement {
  const tile = document.querySelector<HTMLElement>(`[data-slot-number="${n}"]`)
  if (!tile) throw new Error(`there is no tile for slot ${n}`)
  return tile
}

/** Opens the menu of slot `n` (its tile's button) and returns it. */
export async function openSlotMenu(user: ReturnType<typeof userEvent.setup>, n: number): Promise<HTMLElement> {
  await user.click(within(slotTile(n)).getByRole('button'))
  return screen.findByRole('dialog', { name: es.slots.controller.slot(n) })
}

/** The option of the profile `name` in an open slot menu (its name starts with the profile's). */
export function slotOption(menu: HTMLElement, name: string): HTMLElement {
  const start = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
  return within(within(menu).getByRole('group', { name: /./ })).getByRole('button', { name: start })
}

/** Puts the profile `name` in slot `n` from its menu (unsaved, like the app does). */
export async function chooseForSlot(user: ReturnType<typeof userEvent.setup>, n: number, name: string) {
  const menu = await openSlotMenu(user, n)
  await user.click(slotOption(menu, name))
}
