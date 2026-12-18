// The editor's mouthpiece view: chosen with a button, it shows what each gesture of each part does and opens the panel of
// the part. In the demo profile the center tube's hard puff is A («jump»).
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Telemetry } from '@/api/generated/Telemetry'
import { es } from '@/i18n/catalogs/es'
import { rowsOf } from '@/logic/gesture-rows'
import { mountApp, openTree, row } from './helpers'

afterEach(() => {
  cleanup()
  localStorage.clear()
})

async function editor() {
  const app = await mountApp()
  await openTree(app.user)
  return app
}

const toggle = (name: string) => within(screen.getByRole('group', { name: es.deviceView.drawing })).getByRole('button', { name })
const card = (part: string) => document.querySelector<HTMLElement>(`[data-part="${part}"]`)!
const rowOf = (input: string) => document.querySelector<HTMLElement>(`button[data-input="${input}"]`)!

describe('the mouthpiece view', () => {
  it('starts on the mouthpiece, its button first, and remembers the Xbox controller once chosen', async () => {
    const { user } = await editor()
    expect(screen.queryByRole('group', { name: es.xboxController.title })).toBeNull()
    expect(screen.getByRole('img', { name: es.deviceView.photoAlt })).toBeInTheDocument()
    expect(document.querySelectorAll('[data-part]')).toHaveLength(8)
    expect(rowOf('mp_center_puff')).toHaveTextContent('A')
    const buttons = within(screen.getByRole('group', { name: es.deviceView.drawing })).getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual([es.deviceView.mouthpiece, es.deviceView.xbox])
    expect(toggle(es.deviceView.mouthpiece)).toHaveAttribute('aria-pressed', 'true')

    await user.click(toggle(es.deviceView.xbox))
    expect(screen.getByRole('group', { name: es.xboxController.title })).toBeInTheDocument()
    expect(localStorage.getItem('editor-view')).toBe('xbox')
    cleanup()
    await editor()
    expect(screen.getByRole('group', { name: es.xboxController.title })).toBeInTheDocument()
  })

  it('ignores an unknown remembered value', async () => {
    localStorage.setItem('editor-view', 'other')
    await editor()
    expect(screen.getByRole('img', { name: es.deviceView.photoAlt })).toBeInTheDocument()
  })

  it('the combinations card lists the ones in use; its panel, all sixteen under the name of each combination', async () => {
    const { user } = await editor()
    const combinations = card('combinations')
    // The demo profile uses three: left + center sip, center + right sip and puff.
    expect([...combinations.querySelectorAll('button[data-input]')].map((b) => b.getAttribute('data-input'))).toEqual([
      'mp_left_center_sip',
      'mp_right_center_puff',
      'mp_right_center_sip',
    ])
    expect(combinations).toHaveTextContent('Sorbo fuerte · izquierdo + central')

    await user.click(within(combinations).getByRole('button', { name: es.deviceView.combinations }))
    const panel = screen.getByRole('region', { name: es.deviceView.combinations })
    expect(within(panel).getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual([
      es.editor.groups.leftCenter,
      es.editor.groups.centerRight,
      es.editor.groups.leftRight,
      es.editor.groups.triple,
    ])
    expect(panel.querySelectorAll('li[data-input-name]')).toHaveLength(16)

    // A new one, given a gesture from the panel, shows up on the card.
    const triple = 'Soplo fuerte · los tres tubos'
    await user.click(within(row(triple)).getByRole('button', { name: /Cambiar/ }))
    const selector = await screen.findByRole('dialog')
    await user.click(within(selector).getByRole('button', { name: es.outputSelector.categories.buttons }))
    await user.click(within(selector).getByRole('button', { name: /^Y(\s|$)/ }))
    await waitFor(() => expect(rowOf('mp_triple_puff')).toHaveTextContent('Y'))
  })

  it('with no combination in use the card says so', async () => {
    const app = await editor()
    for (const input of ['mp_left_center_sip', 'mp_right_center_puff', 'mp_right_center_sip']) {
      // Each by its row in the view as it is now: removing one moves the rows after it up.
      const s = app.store.getState()
      const [r] = rowsOf(s.view!.modes[0].rows, input)
      await s.removeRow(1, r.row!, input)
    }
    await waitFor(() => expect(card('combinations')).toHaveTextContent(es.deviceView.noCombinations))
    expect(card('combinations').querySelectorAll('button[data-input]')).toHaveLength(0)
  })

  it('a card opens the panel of its part; its output opens the selector and «Remove» leaves the gesture free', async () => {
    const { user } = await editor()
    await user.click(toggle(es.deviceView.mouthpiece))
    await user.click(within(card('center')).getByRole('button', { name: es.editor.groups.center }))
    const panel = screen.getByRole('region', { name: es.editor.groups.center })

    await user.click(within(panel).getByRole('button', { name: /^A .*Soplo fuerte · tubo central/ }))
    expect(await screen.findByRole('dialog', { name: es.outputSelector.title('Soplo fuerte · tubo central') })).toBeInTheDocument()
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: es.outputSelector.cancel }))

    await user.click(within(panel).getByRole('button', { name: es.outputDetail.removeAria('Soplo fuerte · tubo central', 'A') }))
    await waitFor(() => expect(rowOf('mp_center_puff')).toHaveTextContent(es.deviceView.free))
    expect(screen.getByRole('heading', { name: es.editor.groups.center, level: 3 })).toHaveFocus()
  })

  it('each row says what its button does in the game, as the Xbox map does', async () => {
    const { user } = await editor()
    await user.click(toggle(es.deviceView.mouthpiece))
    expect(rowOf('mp_center_puff')).toHaveTextContent('A (jump)')
    // A gesture whose button has no in-game name says only the button.
    expect(rowOf('up').textContent).not.toMatch(/\(/)
  })

  it('a row whose behaviour is not «normal» says it after the button, and its name carries it; a normal one shows nothing new', async () => {
    const app = await editor()
    await app.user.click(toggle(es.deviceView.mouthpiece))
    const s = app.store.getState()
    const [r] = rowsOf(s.view!.modes[0].rows, 'mp_center_puff')
    await s.setFunctionAt(1, r.row!, 'mp_center_puff', 'toggle')
    await waitFor(() => expect(rowOf('mp_center_puff')).toHaveTextContent(`A (jump) · ${es.functions.short.toggle}`))
    // The row is a button: what a screen reader hears carries it too.
    expect(rowOf('mp_center_puff')).toHaveAccessibleName(new RegExp(es.functions.short.toggle))
    // The demo profile has other behaviours too (a «force_off»); every gesture whose rows are all normal shows none.
    const view = app.store.getState().view!.modes[0].rows
    const normal = [...document.querySelectorAll<HTMLElement>('button[data-input]')].filter((b) =>
      rowsOf(view, b.dataset.input!).every((x) => x.function === 'normal'),
    )
    expect(normal.length).toBeGreaterThan(5)
    for (const b of normal) expect(b.querySelector('[data-behavior]'), b.dataset.input).toBeNull()
  })

  it('with several outputs, the behaviour shows when they all share it', async () => {
    const app = await editor()
    await app.user.click(toggle(es.deviceView.mouthpiece))
    // A second output for the centre tube's hard puff, then the same behaviour for both.
    await app.store.getState().addOutput(1, 'mp_center_puff', 'B')
    await waitFor(() => expect(rowOf('mp_center_puff')).toHaveTextContent('A · B'))
    const rows = () => rowsOf(app.store.getState().view!.modes[0].rows, 'mp_center_puff')
    await app.store.getState().setFunctionAt(1, rows()[0].row!, 'mp_center_puff', 'pulse')
    // Only one of the two: which one it is, the panel says; the line does not guess.
    await waitFor(() => expect(rows()[0].function).toBe('pulse'))
    expect(rowOf('mp_center_puff').querySelector('[data-behavior]')).toBeNull()
    await app.store.getState().setFunctionAt(1, rows()[1].row!, 'mp_center_puff', 'pulse')
    await waitFor(() => expect(rowOf('mp_center_puff')).toHaveTextContent(`A · B · ${es.functions.short.pulse}`))
  })

  it('the panel of a part writes what each button does in the game; the card and the Xbox map show it', async () => {
    const { user } = await editor()
    await user.click(toggle(es.deviceView.mouthpiece))
    await user.click(within(card('center')).getByRole('button', { name: es.editor.groups.center }))
    const panel = screen.getByRole('region', { name: es.editor.groups.center })

    // One field per gesture with an output, each named after its button; a free gesture has none.
    const fields = within(panel).getAllByRole('textbox', { name: /en el juego$/ })
    expect(fields.length).toBe(card('center').querySelectorAll('button[data-input]').length - card('center').querySelectorAll('button[data-input] .italic').length)
    const field = within(panel).getByRole('textbox', { name: es.outputDetail.actionOf('A') })
    expect(field).toHaveValue('jump')

    await user.clear(field)
    await user.type(field, 'saltar{Enter}')
    await waitFor(() => expect(rowOf('mp_center_puff')).toHaveTextContent('A (saltar)'))
    expect(within(panel).getByRole('textbox', { name: es.outputDetail.actionOf('A') })).toHaveValue('saltar')

    // The same name, on the Xbox map: it is the same datum of the profile.
    await user.click(toggle(es.deviceView.xbox))
    expect(within(screen.getByRole('group', { name: es.xboxController.title })).getByRole('button', { name: /A - saltar/ })).toBeInTheDocument()

    // Empty removes it, here too.
    await user.click(toggle(es.deviceView.mouthpiece))
    await user.click(within(card('center')).getByRole('button', { name: es.editor.groups.center }))
    const again = within(screen.getByRole('region', { name: es.editor.groups.center })).getByRole('textbox', { name: es.outputDetail.actionOf('A') })
    await user.clear(again)
    await user.tab()
    await waitFor(() => expect(rowOf('mp_center_puff').textContent).not.toMatch(/\(/))
  })

  it('lights the gesture being done', async () => {
    const { user, telemetry } = await editor()
    await user.click(toggle(es.deviceView.mouthpiece))
    const sample: Telemetry = {
      t: 0,
      raw: [],
      kpa: [0, 1, 0, 0],
      pct: [0, 50, 0, 0],
      lvl: [0, 2, 0, 0],
      joy: [0, 0],
      lip: 0,
      pad: { buttons: 0, lt: 0, rt: 0, lx: 0, ly: 0, rx: 0, ry: 0 },
      mode: 1,
    }
    act(() => telemetry.publish(sample))
    await waitFor(() => expect(rowOf('mp_center_puff')).toHaveAttribute('data-lit'))
    expect(rowOf('mp_center_puff_soft')).not.toHaveAttribute('data-lit')
    expect(rowOf('mp_left_puff')).not.toHaveAttribute('data-lit')
  })
})
