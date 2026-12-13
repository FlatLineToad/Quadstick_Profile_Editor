// The editor in the smallest window (900 × 600). jsdom measures nothing, so a fake
// `ResizeObserver` is used that says everything measures 600 px, which is what the card measures at that size.
// - The thresholds have their own block: the drawing carries none.
// - The drawing sets the label font so that they are seen at 12.5 px and the captions at 11.5 px.
// - Texts only for screen readers (`sr-only`, which goes with `position: absolute`) have a
//   positioned ancestor inside the scrolling area: otherwise they are placed relative to the window
//   and lengthen the whole document, which then scrolls with the top bar and the menu.
import { cleanup, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EXTRA_FONT_SIZE, NAME_FONT_SIZE, PILL_FONT_SIZE } from '@/components/map-geometry'
import { es } from '@/i18n/catalogs/es'
import { openTree, mountApp, xboxDrawing } from './helpers'

const WIDTH = 600

class FakeObserver {
  private fn: ResizeObserverCallback
  constructor(fn: ResizeObserverCallback) {
    this.fn = fn
  }
  observe(el: Element) {
    this.fn([{ target: el, contentRect: { width: WIDTH } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver)
  }
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', FakeObserver)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the editor with the small window', () => {
  it('the drawing carries no thresholds: they are in the sensitivity block', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const map = screen.getByRole('heading', { level: 2, name: es.deviceView.title }).closest('section')!
    expect(within(map).queryAllByRole('slider')).toHaveLength(0)
    const block = screen.getByRole('region', { name: es.sensitivity.block.title })
    expect(within(block).getAllByRole('slider')).toHaveLength(10)
    expect(within(block).getByRole('slider', { name: /^Umbral del sorbo suave$/ })).toBeInTheDocument()
  })

  it('the drawing is painted at its size: the canvas measures what the card does and the font does not drop below 11.5 px', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const drawing = xboxDrawing()
    const [, , width] = drawing.getAttribute('viewBox')!.split(' ').map(Number)
    expect(width).toBe(WIDTH)
    const texts = [...drawing.querySelectorAll('text')]
    expect(texts.length).toBeGreaterThan(0)
    for (const t of texts) expect(Number(t.getAttribute('font-size'))).toBeGreaterThanOrEqual(11.5)
    expect(Math.min(NAME_FONT_SIZE, PILL_FONT_SIZE, EXTRA_FONT_SIZE)).toBeGreaterThanOrEqual(11.5)
  })

  it('the texts only for screen readers stay inside the scrolling area (they do not lengthen the window)', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const loose = [...document.querySelectorAll('main .sr-only')].filter((el) => {
      const box = el.parentElement?.closest('.relative, .absolute, .fixed, .sticky')
      return !box || !el.closest('main')!.contains(box)
    })
    expect(loose.map((el) => el.textContent)).toEqual([])
  })
})
