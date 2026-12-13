import '@testing-library/jest-dom/vitest'
// The layout part; the texts belong to another track (`es.shortStatus.searching`, the notice in
// a single sentence). With no controller, the Controller screen showed:
//   - two «loading» icons (a circle with a gap, the sidebar's and the «Estado» card's) next to a notice that says «No
//     hay ningún mando conectado»: a final state with the icon of a wait. In this code they do not spin (they carry no `animate-spin`), but
//     the icon promises something the text denies. The «Sin mando» state now carries a loose plug, static.
//   - full-width stripes stacked (the red notice «No se puede conectar con el mando» and the yellow «Cambios sin guardar»): one of
//     them spent a whole row on each sentence. The title and the sentence of the notice now go on the same line when they fit, and drop to
//     the next only when they do not (the box is a `flex-wrap`); the detail stays on its own row.
// jsdom does no layout: the icon and the classes are tested; the height of the stripes is measured by the `size-matrix.mjs` script with the window.
import { act, cleanup, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { goTo, mountApp } from './helpers'

afterEach(() => cleanup())

const classes = (el: Element) => el.className.split(/\s+/)

describe('G-17: with no controller, no «loading» icon', () => {
  it('the sidebar and the «Status» card use an unplugged plug (static), not the waiting circle, and nothing spins', async () => {
    const { user, demo } = await mountApp()
    await act(async () => demo.setState('searching'))
    await goTo(user, es.nav.controller)
    const lateral = screen.getByRole('complementary', { name: es.app.name })
    const state = screen.getByRole('heading', { level: 2, name: es.controller.statusTitle }).closest('section')!
    for (const [where, box] of [['the sidebar', lateral], ['the «Status» card', state]] as const) {
      expect(box.querySelector('svg.lucide-loader-circle'), `${where}: waiting icon`).toBeNull()
      expect(box.querySelector('svg.lucide-unplug'), `${where}: the unplugged plug is missing`).not.toBeNull()
    }
    // And on the whole screen, nothing with a continuous animation.
    expect(document.querySelector('.animate-spin')).toBeNull()
  })

  it('with the controller connected the connected mark comes back (the change is only for the «No controller» state)', async () => {
    const { user } = await mountApp()
    await goTo(user, es.nav.controller)
    const lateral = screen.getByRole('complementary', { name: es.app.name })
    expect(lateral.querySelector('svg.lucide-unplug')).toBeNull()
    expect(within(lateral).getByText(es.shortStatus.connected)).toBeInTheDocument()
  })
})

describe('G-17: the top notice uses one row less', () => {
  it('the title and the sentence go in one row that wraps by itself (`flex-wrap`), and the detail takes its own', async () => {
    const { demo } = await mountApp()
    await act(async () => demo.setState('error'))
    const title = await screen.findByText(es.controllerNotice.error.title)
    const sentence = screen.getByText(es.controllerNotice.error.text)
    const box = title.parentElement!
    expect(sentence.parentElement).toBe(box)
    expect(classes(box)).toEqual(expect.arrayContaining(['flex', 'flex-wrap']))
    expect(classes(box)).not.toContain('grid')
    // They are still two paragraphs, in this order: the screen reader reads them with its usual pause.
    expect([...box.children].slice(0, 2)).toEqual([title, sentence])
    // The error detail (the core's raw text) drops to its row.
    const detail = screen.getByText(/^Detalle: /)
    expect(detail.parentElement).toBe(box)
    expect(classes(detail)).toContain('basis-full')
  })

  it('the «Technical details» disclosure of «Incompatible» also takes its own row', async () => {
    const { demo } = await mountApp()
    await act(async () => demo.setState('incompatible'))
    const summary = await screen.findByText(es.technicalDetails)
    const details = summary.closest('details')!
    expect(classes(details)).toContain('basis-full')
  })
})
