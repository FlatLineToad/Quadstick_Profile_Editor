// The «Live pressure» card: the bars take the whole
// width of the card and the two sticks go below, side by side. jsdom does not compute the layout,
// so here only the STRUCTURE that makes it possible is pinned down (the order, the query container, that
// no text is cut off with an ellipsis); that nothing overlaps or gets cut off at each width and
// scale is measured by the smoke test in the window (`tools/layout.mjs`, `npm run smoke`).
import { act, cleanup, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { openTree, goTo, mountApp } from './helpers'

afterEach(() => cleanup())

const CONTAINER = '[class~="@container/live"]'

async function editorCard() {
  const { user } = await mountApp()
  await openTree(user)
  return screen.getByRole('region', { name: es.sensitivity.live })
}

describe('the «Live pressure» card of the editor', () => {
  it('the four bars go together in a query container, and the sticks, below them all', async () => {
    const card = await editorCard()
    const container = card.querySelector(CONTAINER)
    expect(container).not.toBeNull()
    const bars = within(card).getAllByRole('meter')
    expect(bars).toHaveLength(4)
    for (const b of bars) expect(container!.contains(b)).toBe(true)

    const figures = [...card.querySelectorAll('figure')]
    expect(figures.map((f) => f.querySelector('figcaption')?.textContent)).toEqual([es.live.joystick, es.live.rightStick])
    for (const f of figures) {
      // After the last bar and outside their container: they do not share a row with them.
      expect(container!.contains(f)).toBe(false)
      expect(bars[3].compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    // The two sticks share a row that splits in two if they do not fit.
    expect(figures[0].parentElement).toBe(figures[1].parentElement)
    expect(figures[0].parentElement!.className).toContain('flex-wrap')
  })

  it('the caption of the scale is at the top, with sip on one side and puff on the other, only once', async () => {
    const card = await editorCard()
    for (const text of [es.live.sipScale, es.live.puffScale]) expect(within(card).getAllByText(text)).toHaveLength(1)
    const sip = within(card).getByText(es.live.sipScale)
    const puff = within(card).getByText(es.live.puffScale)
    expect(sip.parentElement).toBe(puff.parentElement)
    expect(sip.compareDocumentPosition(puff) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Each on a single line: «sip −100 %» split into three lines is what was seen.
    expect(sip.className).toContain('whitespace-nowrap')
    expect(puff.className).toContain('whitespace-nowrap')
  })

  it('no text of the card is cut off with an ellipsis: what does not fit wraps to the next line', async () => {
    const card = await editorCard()
    expect(card.querySelectorAll('[class*="truncate"], [class*="text-ellipsis"], [class*="line-clamp"]')).toHaveLength(0)
    // The texts of the card break wherever needed.
  })

  it('each tube says its name, its sensor on the board and its reading (the ones that are not fitted, that they are not)', async () => {
    const card = await editorCard()
    for (const n of [1, 2, 3, 4]) expect(within(card).getAllByText(es.live.board(n))).toHaveLength(1)
    for (const n of [1, 2, 3, 4]) expect(within(card).getByText(es.live.barName(n))).toBeVisible()
    // The demo is the rev04b board: PS3 and PS4 are not mounted.
    expect(within(card).getAllByText(es.live.notMounted)).toHaveLength(2)
    const bars = within(card).getAllByRole('meter')
    expect(bars.map((b) => b.getAttribute('aria-label'))).toEqual([
      es.live.sensorTube(1, es.live.barName(1)),
      es.live.sensorTube(2, es.live.barName(2)),
      es.live.sensorTube(3, es.live.barName(3)),
      es.live.sensorTube(4, es.live.barName(4)),
    ])
  })
})

describe('the live pressure of the «Controller» screen', () => {
  it('uses the same group of bars (query container), without sticks', async () => {
    const { user } = await mountApp()
    await goTo(user, es.nav.controller)
    const card = await screen.findByRole('region', { name: es.controller.pressureTitle })
    expect(card.querySelector(CONTAINER)).not.toBeNull()
    expect(within(card).getAllByRole('meter')).toHaveLength(4)
    expect(card.querySelectorAll('figure')).toHaveLength(0)
    expect(card.querySelectorAll('[class*="truncate"]')).toHaveLength(0)
  })

  // With no controller, the four bars said «Not mounted on this controller» («not mounted» was taken as the default) while
  // the section next to it says «No data from the controller» and the Editor, with the same bars, «No signal». With no controller it is not known what it has
  // mounted: it is «no signal», as in the Editor.
  it('with no controller, the four bars say «No signal», not «Not mounted»', async () => {
    const { user, demo } = await mountApp()
    await act(async () => demo.setState('searching'))
    await goTo(user, es.nav.controller)
    const card = await screen.findByRole('region', { name: es.controller.pressureTitle })
    const bars = within(card).getAllByRole('meter')
    expect(bars.map((b) => b.getAttribute('aria-valuetext'))).toEqual(Array(4).fill(es.live.noSignal))
    expect(within(card).queryAllByText(es.live.notMounted)).toHaveLength(0)
    expect(within(card).getAllByText(es.live.noSignal)).toHaveLength(4)
  })

  it('with a controller, the sensors it does not carry still say «Not mounted»', async () => {
    const { user } = await mountApp()
    await goTo(user, es.nav.controller)
    const card = await screen.findByRole('region', { name: es.controller.pressureTitle })
    expect(within(card).getAllByText(es.live.notMounted)).toHaveLength(2)
  })
})
