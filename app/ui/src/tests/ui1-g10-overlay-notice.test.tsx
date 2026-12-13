// A success notice («Pedido al mando: la presión en reposo vuelve a ser el cero.») took up room in the
// flow, pushed all the content down about 57 px and put it back after 8 s: the button about to be pressed moved in
// the middle of the gesture (for someone using a head mouse or a scanning switch, the gesture is slow).
//
// Fix: the notice about what was done (success or information) is painted OVER the content, taking up no room: it pushes nothing and puts nothing back, neither when
// appearing nor when leaving. Errors do NOT: they stay until closed, they push the content (so they cover nothing that has to be read or pressed) and they
// do not go away by themselves, so there is no jump that was not caused by whoever closes them.
//
// Where it is painted (2026-12-09): over the BOTTOM of the screen, not the top. At the top it covered the first row of the screen for 8 s, which in the
// Editor is the profile's title with the «Visual | Hoja CSV» switch. The `[data-region="notices"]` region goes in a box of no height right after
// `main`, out of the flow (`absolute`, at the bottom), and lets the mouse through to what is underneath except on the card itself, which has its close button.
// jsdom does no layout: what is tested is the structure (which region is which, and where) and that Tailwind really GENERATES the rules. What is measured with the window
// (position of «Calibrar joystick» at +0.7 / +2 / +4 / +6 / +7.5 / +8.5 s) is repeated by `tools/size-matrix.mjs`.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compile } from '@tailwindcss/node'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { goTo, mountApp } from './helpers'

// «Sensores de presión» counts down 3 s before taking the zero: here each of those seconds lasts 1 ms.
vi.mock('@/logic/countdown', () => ({ COUNTDOWN_SECONDS: 3, COUNTDOWN_TICK_MS: 1 }))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..')
const classes = (el: Element) => el.className.split(/\s+/)

const state = () => document.querySelector<HTMLElement>('[data-region="notices"]')!
const errors = () => document.querySelector<HTMLElement>('[data-region="errors"]')!

describe('G-10: the notice of what was done does not push the content', () => {
  it('the notices region is drawn over the bottom of the content: out of the flow, after `main`, letting the mouse through except on the card', async () => {
    await mountApp()
    const region = state()
    const main = document.querySelector('main')!
    // Not inside `main`, and after it: whatever is at the top of the screen (the Editor's title and its switch) is never under it.
    expect(main.contains(region)).toBe(false)
    expect(main.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(classes(region)).toEqual(expect.arrayContaining(['absolute', 'inset-x-0', 'bottom-0', 'pointer-events-none']))
    expect(classes(region)).not.toContain('top-0')
    // The box it hangs from takes no room: it is positioned, with nothing in the flow.
    expect(classes(region.parentElement!)).toEqual(expect.arrayContaining(['relative', 'h-0']))
  })

  it('`main` ends with room as tall as a notice, always there, and keeps what it brings into view above it', async () => {
    await mountApp()
    const main = document.querySelector('main')!
    // What is last on a screen (a «Restablecer» at the end of «Sensibilidad») can be scrolled above the notice: the smoke
    // test found it under the card, with `main` scrolled to the end.
    const room = main.lastElementChild!
    expect(room).toHaveAttribute('data-notice-room')
    expect(room).toHaveAttribute('aria-hidden', 'true')
    expect(classes(room)).toContain('h-24')
    // The focus and a cell brought into view stop above it.
    expect(classes(main)).toContain('scroll-pb-24')
  })

  it('the zero button leaves its notice in the overlaid region, whose card catches the mouse, and NOT in the errors one', async () => {
    const { user } = await mountApp()
    await goTo(user, es.nav.controller)
    await user.click(await screen.findByRole('button', { name: es.controller.zero }))
    await waitFor(() => expect(state().textContent?.trim()).not.toBe(''))
    expect(errors()).toBeEmptyDOMElement()
    expect(classes(state().firstElementChild!)).toContain('pointer-events-auto')
    // The errors region goes at the top of `main`, in the flow; the notices one outside it.
    expect(document.querySelector('main')!.contains(errors())).toBe(true)
    expect(state().contains(errors())).toBe(false)
    expect(errors().contains(state())).toBe(false)
  })

  it('an error DOES take its place: it goes in the errors region, which is not taken out of the flow, and stays until it is closed', async () => {
    const demo = await mountApp()
    vi.spyOn(demo.api, 'zero').mockRejectedValue('test failure')
    await goTo(demo.user, es.nav.controller)
    await demo.user.click(await screen.findByRole('button', { name: es.controller.zero }))
    // A string from Tauri is not shown (D-10): the generic message.
    await waitFor(() => expect(errors()).toHaveTextContent(es.errors.unknown))
    expect(state()).toBeEmptyDOMElement()
    expect(state().contains(errors())).toBe(false)
    // The errors region is not taken out of the flow.
    expect(classes(errors())).not.toContain('absolute')
    // It stays: the time of a normal notice passes and it is still there.
    await act(async () => new Promise((r) => setTimeout(r, 50)))
    expect(errors()).toHaveTextContent(es.errors.unknown)
  })
})

describe('G-10: Tailwind really generates the rules of the overlaid notice', () => {
  let css = ''

  beforeAll(async () => {
    const compiler = await compile(readFileSync(join(SRC, 'index.css'), 'utf8'), { base: SRC, onDependency() {} })
    const words = new Set<string>()
    for (const file of [join(SRC, 'components', 'Notices.tsx'), join(SRC, 'App.tsx')]) {
      for (const m of readFileSync(file, 'utf8').matchAll(/[\w-]+/g)) words.add(m[0])
    }
    css = compiler.build([...words])
  })

  /** The declarations of the rule of utility `cls`. */
  const ruleOf = (cls: string): string | null => {
    const i = css.indexOf(`.${cls}`)
    return i < 0 ? null : css.slice(i, css.indexOf('}', i) + 1)
  }

  it('takes the notices region out of the flow (`position: absolute`, full width and at the bottom)', () => {
    expect(ruleOf('absolute')).toMatch(/position:\s*absolute/)
    expect(ruleOf('inset-x-0')).toMatch(/inset-inline:\s*0/)
    expect(ruleOf('bottom-0')).toMatch(/bottom:\s*0/)
  })

  it('the room at the end of `main` and its scroll padding are as tall as a notice (6rem)', () => {
    expect(ruleOf('h-24')).toMatch(/height:\s*calc\(var\(--spacing\)\s*\*\s*24\)/)
    expect(ruleOf('scroll-pb-24')).toMatch(/scroll-padding-bottom:\s*calc\(var\(--spacing\)\s*\*\s*24\)/)
  })

  it('the region lets the mouse through and its card catches it', () => {
    expect(ruleOf('pointer-events-none')).toMatch(/pointer-events:\s*none/)
    expect(ruleOf('pointer-events-auto')).toMatch(/pointer-events:\s*auto/)
  })
})
