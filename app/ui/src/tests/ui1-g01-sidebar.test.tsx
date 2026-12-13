// With large font the sidebar is taller than the window and its
// bottom block («Informe de diagnóstico» and its help) ended up outside, with no way to reach it with the mouse; with the keyboard,
// focus scrolled the WHOLE APPLICATION (the root container was `overflow-hidden`, which can be scrolled programmatically) and the
// logo, the navigation and the header went off the top.
//
// jsdom neither measures nor does layout, so what is tested here is what is visible in the DOM: the sidebar scrolls inside itself
// (`overflow-y-auto`) and the root cannot be scrolled programmatically (`overflow-clip`). What is really seen is repeated by the
// `tools/size-matrix.mjs` script with the window (see `pista-UI1.md`).
import { cleanup, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { mountApp } from './helpers'

afterEach(() => cleanup())

const classes = (el: Element) => el.className.split(/\s+/)

describe('G-01: the sidebar with large font', () => {
  it('the sidebar scrolls inside itself: what does not fit in the window is not lost and does not drag the app along', async () => {
    await mountApp()
    const bar = screen.getByRole('complementary', { name: es.app.name })
    expect(classes(bar)).toContain('overflow-y-auto')
    // It does not scroll sideways: what does not fit is broken (`wrap-anywhere`) instead of opening a bottom bar.
    expect(classes(bar)).toContain('overflow-x-hidden')
    expect(classes(bar)).toContain('wrap-anywhere')
    // And it can shrink below its content (without `min-h-0` it would grow with it and there would be nothing to scroll).
    expect(classes(bar)).toContain('min-h-0')
  })

  it('the root container clips with `overflow-clip`, not with `overflow-hidden`: focus cannot scroll the whole app', async () => {
    await mountApp()
    const bar = screen.getByRole('complementary', { name: es.app.name })
    const root = bar.parentElement!
    expect(classes(root)).toContain('overflow-clip')
    expect(classes(root)).not.toContain('overflow-hidden')
  })

  it('the diagnostics report button and its help are still inside the bar, at the end', async () => {
    await mountApp()
    const bar = screen.getByRole('complementary', { name: es.app.name })
    const button = screen.getByRole('button', { name: es.diagnostics.button })
    expect(bar).toContainElement(button)
    expect(bar).toContainElement(screen.getByText(es.diagnostics.help))
  })
})

// Check with a window: a bare `overflow-y: auto` fixes focus, but the vertical bar (~16 px) takes width from the sidebar and the
// «Informe de diagnóstico» button, which did not break its text (`whitespace-nowrap`, `h-8`), ended up 10-12 px past the usable area: horizontal bar and cut-off edge.
// Fix: what is in the sidebar adapts to its width (the button breaks its text and grows in height; the navigation ones grow in height if the label drops to a second
// line) and, collapsed to icons, with less margin so that it fits even with the vertical bar. It is measured with the window by `tools/size-matrix.mjs`
// (`asideScrollWidth <= asideClientWidth` and the `right` of each button inside the usable area).
describe('G-01 (V6): the bar produces no horizontal scrollbar and does not clip the button', () => {
  it('the report button wraps its text and grows in height (it does not stay at `h-8` or at `whitespace-nowrap`)', async () => {
    await mountApp()
    const button = screen.getByRole('button', { name: es.diagnostics.button })
    const c = classes(button)
    expect(c).toEqual(expect.arrayContaining(['whitespace-normal', 'h-auto', 'min-h-8', 'text-left']))
    expect(c).not.toContain('whitespace-nowrap')
    expect(c).not.toContain('h-8')
  })

  it('the navigation buttons grow in height if their caption wraps to another line (`min-h-9`, not `h-9`)', async () => {
    await mountApp()
    const nav = screen.getByRole('navigation', { name: es.nav.title })
    for (const b of within(nav).getAllByRole('button')) {
      expect(classes(b), b.textContent ?? '').toEqual(expect.arrayContaining(['min-h-9']))
      expect(classes(b), b.textContent ?? '').not.toContain('h-9')
    }
  })

  it('folded to icons, the side margins are 0.25 rem (the icon fits even with the vertical scrollbar)', async () => {
    await mountApp()
    const bar = screen.getByRole('complementary', { name: es.app.name })
    const nav = screen.getByRole('navigation', { name: es.nav.title })
    expect(classes(nav)).toContain('@max-[44rem]/app:px-1')
    expect(classes(screen.getByRole('button', { name: es.diagnostics.button }).closest('div[class*="border-t"]')!)).toContain('@max-[44rem]/app:px-1')
    expect(bar).toContainElement(nav)
  })
})
