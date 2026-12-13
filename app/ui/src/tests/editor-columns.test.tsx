// The Editor's two-column break: the map and «Presión en vivo» sit one below the
// other until the screen space reaches 1400 px with normal font (a window of about 1620), and then they become two
// columns of 3 and 2 parts. The break is written in `rem` (`@min-[87.5rem]`, 87.5 × 16 = 1400): so
// it rises with the root font, and with normal font it is the same number the owner decided. jsdom computes no container queries, so what is tested is what states them: the class on the
// container of the two cards. What comes out of that break, the size of the map photo from 900 to 1600 px, is really measured by
// `smoke.mjs --only map` in the window (`mapZonesByWidth`).
//
// The break was decided by the owner (2026-10-30): 1400 px with normal font (the map has the full width from 1200 to 1600 px of window and the photo does not
// shrink suddenly), not 1000 px («Presión en vivo» alongside from earlier, but with a narrower map). If it is ever changed,
// it is changed here and in `Editor.tsx`, the test is not relaxed.
//
// Beyond the break the photo gives way, and that is a consequence of the break (measured on 2026-10-31 in the real window with a reviewer's own probe
// that is not in the repository; the smoke test ends at 1600 px, before it): with normal text, 520 px of photo at
// 1650 px of window (one column) and 490 px at 1700 px (two columns); with text at 150 %, 520 px at 1700 px and 384 px at
// 1800 px. It never drops below 300 px nor below the 24 px of the press zones. The break thus falls between 1650 and 1700 px of
// window (1400 px of container plus its margins).
import { cleanup, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { openTree, mountApp } from './helpers'

afterEach(cleanup)

/** The text of the class that splits the grid into two columns (`@min-[87.5rem]:grid-cols-[…]`): its break, in rem, and its proportions. */
const BREAKPOINT = /^@min-\[(\d+(?:\.\d+)?)rem\]:grid-cols-\[(.+)\]$/

/** Tailwind's named widths (`max-w-5xl`…), in px. */
const NAMED: Record<string, number> = { xs: 320, sm: 384, md: 448, lg: 512, xl: 576, '2xl': 672, '3xl': 768, '4xl': 896, '5xl': 1024, '6xl': 1152, '7xl': 1280 }

/** What the end of a `max-w-…` class is worth in px; `Infinity` if it is not a cap; `null` if it cannot be resolved. */
function capInPx(value: string): number | null {
  if (['none', 'full', 'screen', 'fit', 'min', 'max'].includes(value)) return Infinity
  const px = /^\[(\d+(?:\.\d+)?)(px|rem)\]$/.exec(value)
  if (px) return Number(px[1]) * (px[2] === 'rem' ? 16 : 1)
  return NAMED[value] ?? null
}

describe('the Editor goes to two columns at 1400 px of space (87.5 rem)', () => {
  async function grid() {
    const { user } = await mountApp()
    await openTree(user)
    const map = document.querySelector<HTMLElement>('section[aria-labelledby="controller-title"]')!
    const live = document.querySelector<HTMLElement>('section[aria-labelledby="live-title"]')!
    expect(map, 'the map card is missing').not.toBeNull()
    expect(live, 'the «Live pressure» card is missing').not.toBeNull()
    return { map, live, grid: map.parentElement! }
  }

  it('the map and «Live pressure» are siblings in the same grid, the map first (3 parts) and the pressure after (2)', async () => {
    const { map, live, grid: r } = await grid()
    expect(live.parentElement).toBe(r)
    expect([...r.children]).toEqual([map, live])
    // And nobody reorders them with CSS (`order-*`): what is read first is what is seen first.
    for (const t of [map, live]) expect([...t.classList].filter((c) => /(?:^|:)-?order-/.test(c)), t.getAttribute('aria-labelledby')!).toEqual([])
    expect(screen.getByRole('heading', { level: 2, name: es.sensitivity.live })).toBeInTheDocument()
  })

  it('with less space, a single column (`grid-cols-1`); from 87.5 rem (1400 px) of container, 3fr and 2fr, and nothing else changes the grid', async () => {
    const { grid: r } = await grid()
    const classes = [...r.classList]
    expect(classes).toContain('grid-cols-1')
    // All the classes that change the columns with size (container, content or window query): only one.
    const withBreakpoint = classes.filter((c) => /^(?:@[^:]*|min-\[[^\]]*\]|max-\[[^\]]*\]|sm|md|lg|xl|2xl):grid-cols-/.test(c))
    expect(withBreakpoint, 'only one class splits the grid').toHaveLength(1)
    const breakpoint = BREAKPOINT.exec(withBreakpoint[0])
    expect(breakpoint, `the breakpoint class is ${withBreakpoint[0]}`).not.toBeNull()
    expect(breakpoint![1], 'the breakpoint, in container rem').toBe('87.5')
    // The 1400 px the owner decided, with normal font (1 rem = 16 px).
    expect(Number(breakpoint![1]) * 16, 'the breakpoint, in px with normal font').toBe(1400)
    expect(breakpoint![2], 'the proportions, map and pressure').toBe('minmax(0,3fr)_minmax(0,2fr)')
  })

  it('nothing else splits the grid: no other class with a size variant (flow, columns, flex…) and no fixed layout from elsewhere', async () => {
    const { map, live, grid: r } = await grid()
    // Any class with a variant (`@min-[1000px]:grid-flow-col`, `lg:flex`, `min-[900px]:columns-2`…) on the grid or on the two
    // cards would change their layout at another size. The only one allowed is the break above.
    for (const [name, el] of [['the grid', r], ['the map', map], ['«Live pressure»', live]] as const) {
      const withVariant = [...el.classList].filter((c) => c.includes(':') && !c.startsWith('hover:') && !c.startsWith('focus'))
      expect(withVariant.filter((c) => !BREAKPOINT.test(c)), `${name}: classes with a variant that are not the breakpoint`).toEqual([])
    }
    expect([...r.classList].filter((c) => BREAKPOINT.test(c))).toHaveLength(1)
    // And without a variant, nothing that makes the grid something else: no flex nor CSS columns nor own rows or flow; the cards, with no
    // own placement (`col-*`, `row-*`).
    expect([...r.classList].filter((c) => /^(?:flex|inline-flex|inline-grid|block|inline|contents|hidden|columns-|grid-flow-|grid-rows-|auto-cols-|auto-rows-)/.test(c)), 'classes that change what the grid is').toEqual([])
    for (const t of [map, live]) expect([...t.classList].filter((c) => /(?:^|:)-?(?:col|row)-(?:span|start|end|auto)/.test(c)), t.getAttribute('aria-labelledby')!).toEqual([])
  })

  it('no width cap (`max-w-*`) on the container or its ancestors prevents reaching the 1400 px of the breakpoint', async () => {
    const { grid: r } = await grid()
    const container = r.parentElement!.closest<HTMLElement>('.\\@container')!
    // The container measures, at most, its `max-w` minus its side padding: that is the width the query sees.
    const sidesPadding = (el: HTMLElement) => {
      const px = [...el.classList].map((c) => /^px-(\d+(?:\.\d+)?)$/.exec(c)).find(Boolean)
      return px ? 2 * 4 * Number(px[1]) : 0
    }
    for (let el: HTMLElement | null = container; el !== null; el = el.parentElement) {
      for (const cls of el.classList) {
        const cap = /(?:^|:)max-w-(.+)$/.exec(cls)
        if (!cap) continue
        const px = capInPx(cap[1])
        expect(px, `cannot tell how much «${cls}» is (on ${el.tagName.toLowerCase()}): add it to capInPx`).not.toBeNull()
        const usable = px! - (el === container ? sidesPadding(el) : 0)
        expect(usable, `«${cls}» leaves ${usable} px of usable width on ${el === container ? 'the Editor container' : el.tagName.toLowerCase()}: the breakpoint is not reached`).toBeGreaterThanOrEqual(1400)
      }
    }
  })

  it('the query is a container one, and the container is the one that wraps the whole Editor (not the card nor the window)', async () => {
    const { grid: r } = await grid()
    const container = r.parentElement!.closest<HTMLElement>('.\\@container')
    expect(container, '`@container` is missing on an ancestor of the grid').not.toBeNull()
    // It is the Editor's: it contains the profile title and also the sensitivity, which goes below the two cards.
    expect(container!.querySelector('h1')).toHaveTextContent('Árbol de Cristal')
    expect(within(container!).getByRole('heading', { level: 2, name: es.sensitivity.block.title })).toBeInTheDocument()
    expect(container!.contains(r)).toBe(true)
  })
})
