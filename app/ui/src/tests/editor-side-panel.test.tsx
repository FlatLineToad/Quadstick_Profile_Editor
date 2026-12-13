// The panel of the chosen button sits beside the controller map when the map card is wide enough (72 rem), so that
// choosing a button does not push the panel under the drawing. The column is always there, with a hint while no button
// is chosen: the map keeps its size when one is chosen. In a narrower card the panel stays below the map, as before,
// and the hint is not shown. jsdom computes no container queries, so what is tested is what states them.
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { openTree, mountApp, startOnXbox } from './helpers'

afterEach(cleanup)
// These tests work on the Xbox drawing; the editor opens on the mouthpiece unless the last choice was Xbox.
beforeEach(startOnXbox)

const card = () => document.querySelector<HTMLElement>('section[aria-labelledby="controller-title"]')!
const side = () => card().querySelector<HTMLElement>('[data-region="output-side"]')!

async function editor() {
  const { user } = await mountApp()
  await openTree(user)
  return user
}

describe('the panel of the chosen button is beside the controller map', () => {
  it('with no button chosen, the side column holds a hint that only shows when the column is beside the map', async () => {
    await editor()
    expect(side()).toHaveTextContent(es.outputDetail.empty)
    const hint = side().querySelector('p')!
    expect([...hint.classList]).toEqual(expect.arrayContaining(['hidden', '@min-[72rem]/map:block']))
  })

  it('choosing a button puts its panel in the side column, in place of the hint; closing brings the hint back', async () => {
    const user = await editor()
    await user.click(card().querySelector('[data-output]')!)
    const panel = document.querySelector<HTMLElement>('section[aria-labelledby="output-detail"]')!
    expect(side().contains(panel)).toBe(true)
    expect(side()).not.toHaveTextContent(es.outputDetail.empty)
    await user.click([...panel.querySelectorAll('button')].find((b) => b.textContent === es.outputDetail.close)!)
    expect(side()).toHaveTextContent(es.outputDetail.empty)
  })

  it('from 72 rem of card, two columns and the panel stays in view while scrolling; below that, one column', async () => {
    await editor()
    const grid = side().parentElement!
    expect([...grid.classList]).toEqual(expect.arrayContaining(['grid-cols-1', '@min-[72rem]/map:grid-cols-[minmax(0,1fr)_21rem]']))
    expect([...side().classList]).toEqual(expect.arrayContaining(['@min-[72rem]/map:sticky', '@min-[72rem]/map:top-2']))
    expect([...card().classList]).toContain('@container/map')
    // The map stays first: what is read first is what is seen first.
    expect(grid.firstElementChild!.querySelector('svg[role="group"]')).not.toBeNull()
  })
})
