// Texts only for screen readers (`sr-only`) carry `position: absolute`. Without a positioned
// ancestor inside the scrolling area, they are placed relative to the window: with the log
// open and growing, the «Information» line of each row (in a list of maximum height with
// `overflow-y: auto`) ended up outside what is seen and lengthened the whole document, which then
// scrolled with the top bar and the menu.
//
// jsdom computes no styles and measures no boxes (`scrollHeight` is always 0), so this does NOT measure the document
// height: it checks by classes that every `sr-only` has a positioned ancestor
// (`relative`, `absolute`, `fixed` or `sticky`) and that the log list, the central area and the
// whole window are and clip what overflows. The real measurement (the document does not grow with 60
// lines in the open log) is done by the smoke test in the real window
// (`tools/smoke.mjs`).
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Log } from '@/components/Log'
import { AppContext } from '@/state'
import { es } from '@/i18n/catalogs/es'
import { openTree, goTo, mountApp } from './helpers'
import { contextWithLog } from './context'

afterEach(() => cleanup())

const POSITIONED = '.relative, .absolute, .fixed, .sticky'
const TRIMS = ['overflow-hidden', 'overflow-auto', 'overflow-y-auto', 'overflow-clip', 'overflow-scroll']

const nearestPositioned = (el: Element) => el.parentElement?.closest(POSITIONED) ?? null
const trims = (el: Element) => TRIMS.some((c) => el.classList.contains(c))

/** The `sr-only` elements of the document without a positioned ancestor, or whose ancestor is not clipped. */
function loose(): string[] {
  return [...document.querySelectorAll('.sr-only')].flatMap((el) => {
    const box = nearestPositioned(el)
    if (!box) return [`«${el.textContent}»: no positioned ancestor`]
    // Its box clips it if the box or any of its ancestors clips what overflows (or is fixed).
    let trimmed = box.classList.contains('fixed')
    for (let e: Element | null = box; e && !trimmed; e = e.parentElement) trimmed = trims(e)
    return trimmed ? [] : [`«${el.textContent}»: no ancestor clips it`]
  })
}

describe('the open log with many lines', () => {
  it('with 60 information lines: the list is positioned and clips, and each «Information» hangs from it', async () => {
    const ctx = contextWithLog(60)
    render(
      <AppContext.Provider value={ctx}>
        <Log />
      </AppContext.Provider>,
    )
    await act(async () => screen.getByRole('button', { name: es.log.show }).click())
    const list = screen.getByRole('list', { name: es.log.title })
    expect(list).toHaveClass('relative', 'overflow-y-auto', 'max-h-44')
    const info = within(list).getAllByText(es.log.level.info)
    expect(info).toHaveLength(60)
    for (const el of info) {
      expect(el).toHaveClass('sr-only')
      expect(nearestPositioned(el)).toBe(list)
    }
    expect(loose()).toEqual([])
  })

  it('without the `relative` class the check would see it (the list stops containing the sr-only elements)', async () => {
    const ctx = contextWithLog(3)
    render(
      <AppContext.Provider value={ctx}>
        <Log />
      </AppContext.Provider>,
    )
    await act(async () => screen.getByRole('button', { name: es.log.show }).click())
    const list = screen.getByRole('list', { name: es.log.title })
    list.classList.remove('relative')
    expect(loose()).toHaveLength(3)
  })
})

describe('the whole window', () => {
  it('the window and the central area are positioned and clip; no sr-only is left loose on any screen', async () => {
    const { user } = await mountApp()
    const win = document.querySelector('aside')!.parentElement!
    // `overflow-clip` and not `overflow-hidden`: it clips the same, but cannot be scrolled programmatically.
    expect(win).toHaveClass('relative', 'overflow-clip', 'h-full')
    const main = screen.getByRole('main')
    expect(main).toHaveClass('relative', 'overflow-y-auto')

    await act(async () => screen.getByRole('button', { name: es.log.show }).click())
    expect(loose()).toEqual([])
    await openTree(user)
    expect(loose()).toEqual([])
    await goTo(user, es.nav.controller)
    expect(loose()).toEqual([])
    await goTo(user, es.nav.games)
    expect(loose()).toEqual([])
    // There were `sr-only` elements to check (the editor has many).
    await goTo(user, es.nav.editor)
    expect(document.querySelectorAll('.sr-only').length).toBeGreaterThan(5)
    expect(loose()).toEqual([])
  })
})
