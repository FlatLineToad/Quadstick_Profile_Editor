// @vitest-environment jsdom
//
// Juegos: in the «En el mando» row each slot is a tile whose small menu chooses the profile (of a game or with no game) that goes in
// it. The change stays unsaved until «Guardar las ranuras en el mando». The games in a slot carry its number on the cover. With no
// controller the row does not show; with a controller on the previous firmware (no slots), neither.
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SlotChip } from '@/components/SlotChip'
import { textColor } from '@/logic/slots'
import { es } from '@/i18n/catalogs/es'
import { capitalize } from '@/logic/text'
import { render } from '@testing-library/react'
import { chooseForSlot, mountApp, openSlotMenu, slotOption, slotTile } from './helpers'

afterEach(() => cleanup())

const TREE = 'Arbol_de_Cristal.csv'
const tm = es.slots.controller

async function withSlots() {
  const app = await mountApp({ slots: true })
  await screen.findByRole('region', { name: tm.title })
  return app
}

/** What slot `n` carries, from its menu: the file of the pressed option (null if none). */
async function inSlot(user: Awaited<ReturnType<typeof mountApp>>['user'], n: number) {
  const menu = await openSlotMenu(user, n)
  const pressed = within(within(menu).getByRole('group')).queryAllByRole('button', { pressed: true })
  const name = pressed.length === 0 ? null : pressed[0].textContent
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  return name
}

/** WCAG 2.x: contrast between two `#RRGGBB` colors. */
function contrast(a: string, b: string): number {
  const l = (hex: string) => {
    const [r, g, bl] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [x, y] = [l(a), l(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

describe('Games: the profile of each slot, in its menu', () => {
  it('the 5 tiles show their profile; the options are the profiles with a file (games and with no game), not the games with no profile', async () => {
    const { user } = await withSlots()
    expect(slotTile(1)).toHaveTextContent('El Faro del Norte')
    expect(slotTile(2)).toHaveTextContent('Árbol de Cristal')
    expect(slotTile(3)).toHaveTextContent(tm.free)
    const menu = await openSlotMenu(user, 3)
    const names = within(within(menu).getByRole('group', { name: tm.slotProfile(3) }))
      .getAllByRole('button')
      .map((o) => o.textContent)
    expect(names.some((n) => n?.includes('Árbol de Cristal'))).toBe(true)
    expect(names.some((n) => n?.includes('El Faro del Norte'))).toBe(true)
    expect(names.some((n) => n?.includes('Puff tests'))).toBe(true)
    expect(names.some((n) => n?.includes('Zigurat'))).toBe(false)
    expect(within(menu).queryAllByRole('button', { pressed: true })).toEqual([])
  })

  it('a profile that already goes in another slot says so in its option, and the current one is pressed', async () => {
    const { user } = await withSlots()
    const menu = await openSlotMenu(user, 1)
    expect(slotOption(menu, 'Árbol de Cristal')).toHaveAccessibleName(`Árbol de Cristal ${tm.nowIn(2)}`)
    expect(slotOption(menu, 'El Faro del Norte')).toHaveAttribute('aria-pressed', 'true')
  })

  it('the tile of a free slot has a dashed border; the chip carries the number in yellow (all the slots are)', async () => {
    await withSlots()
    expect(within(slotTile(3)).getByRole('button').className).toContain('border-dashed')
    expect(within(slotTile(1)).getByRole('button').className).not.toContain('border-dashed')
    const card = screen.getByRole('region', { name: tm.title })
    const chips = [...card.querySelectorAll<HTMLElement>('[data-slot-chip]')]
    expect(chips).toHaveLength(5)
    for (const c of chips) expect(c.style.backgroundColor).toBe('rgb(255, 208, 0)')
  })

  it('choosing a profile for a slot changes it without asking, closes the menu and stays pending until «Save the slots to the controller»', async () => {
    const { user } = await withSlots()
    await chooseForSlot(user, 3, 'Puff tests')
    await waitFor(() => expect(slotTile(3)).toHaveTextContent('Puff tests'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(slotTile(3)).toHaveTextContent(tm.unsaved)
    expect(screen.getByText(es.slots.pending)).toBeVisible()
    await user.click(screen.getByRole('button', { name: es.slots.save }))
    // «Puff tests» was never saved to the controller: the core cannot write its slot (UIS-03), so it stays
    // pending and the notice says what to do instead of «saved».
    await screen.findByText(es.slots.savedExceptNotOnController(['Puff tests']))
    expect(screen.queryByText(es.slots.saved)).toBeNull()
    expect(screen.getByText(es.slots.pending)).toBeVisible()
    expect(await inSlot(user, 3)).toContain('Puff tests')
  })

  it('a profile the controller already has is saved to its new slot and the pending notice goes away', async () => {
    const { user } = await withSlots()
    await chooseForSlot(user, 3, 'Árbol de Cristal')
    await waitFor(() => expect(slotTile(3)).toHaveTextContent('Árbol de Cristal'))
    await user.click(screen.getByRole('button', { name: es.slots.save }))
    await screen.findByText(es.slots.saved)
    await waitFor(() => expect(screen.queryByText(es.slots.pending)).toBeNull())
    expect(slotTile(3)).toHaveTextContent('Árbol de Cristal')
    expect(slotTile(3)).not.toHaveTextContent(tm.unsaved)
  })

  it('putting the profile of another slot in a taken one replaces the one that was there', async () => {
    const { user } = await withSlots()
    await chooseForSlot(user, 1, 'Árbol de Cristal')
    await waitFor(() => expect(slotTile(1)).toHaveTextContent('Árbol de Cristal'))
    expect(screen.getByText(es.slots.pending)).toBeVisible()
  })

  it('choosing the profile the slot already carries changes nothing', async () => {
    const { user, api } = await withSlots()
    const assign = vi.spyOn(api, 'assignSlot')
    await chooseForSlot(user, 1, 'El Faro del Norte')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(assign).not.toHaveBeenCalled()
    expect(screen.queryByText(es.slots.pending)).toBeNull()
  })

  it('«Discard the slot changes» goes back to what the controller saves', async () => {
    const { user } = await withSlots()
    await chooseForSlot(user, 4, 'Puff tests')
    await waitFor(() => expect(slotTile(4)).toHaveTextContent('Puff tests'))
    await user.click(screen.getByRole('button', { name: es.slots.discard }))
    await waitFor(() => expect(slotTile(4)).toHaveTextContent(tm.free))
    expect(slotTile(1)).toHaveTextContent('El Faro del Norte')
    expect(screen.queryByText(es.slots.pending)).toBeNull()
  })

  it('if the core does not let the profile be put in the slot, nothing changes and a notice is given', async () => {
    const { user, api } = await withSlots()
    // The words come from the cause (D-10); the core's text only goes to the log.
    vi.spyOn(api, 'assignSlot').mockRejectedValue({
      kind: 'slots',
      text: 'log text',
      cause: { kind: 'slots', reason: { code: 'slot_out_of_range', n: 9, max: 5 } },
    })
    await chooseForSlot(user, 3, 'Puff tests')
    await waitFor(() =>
      expect(screen.getAllByRole('alert').map((a) => a.textContent).join(' ')).toContain(capitalize(es.errors.cause.slots.slot_out_of_range(9, 5))),
    )
    expect(slotTile(3)).toHaveTextContent(tm.free)
    expect(screen.queryByText(es.slots.pending)).toBeNull()
  })

  it('two profiles with the same name are told apart in the options by their file', async () => {
    const { user } = await mountApp({ slots: true }, (p) => {
      vi.spyOn(p.api, 'standaloneProfiles').mockResolvedValue([
        { file: 'Arbol_2.csv', name: 'Árbol de Cristal', platform: null, own_cover: false },
      ])
    })
    await screen.findByRole('region', { name: tm.title })
    const menu = await openSlotMenu(user, 3)
    const texts = within(within(menu).getByRole('group')).getAllByRole('button').map((o) => o.textContent ?? '')
    expect(texts.filter((t) => t.includes('Arbol_2.csv')).length).toBe(1)
    expect(texts.filter((t) => t.includes(TREE)).length).toBe(1)
  })

  it('if the controller brings other slots (another PC), saving asks before replacing them', async () => {
    const { user, demo } = await withSlots()
    // A profile the controller has (a never-saved one would stay pending after saving: UIS-03).
    await chooseForSlot(user, 4, 'Árbol de Cristal')
    await screen.findByText(es.slots.pending)
    act(() => demo.changeControllerSlots())
    await user.click(screen.getByRole('button', { name: es.slots.save }))
    const question = await screen.findByRole('alertdialog', { name: es.slots.changedOnController.title })
    await user.click(within(question).getByRole('button', { name: es.slots.changedOnController.replace }))
    await screen.findByText(es.slots.saved)
    await waitFor(() => expect(screen.queryByText(es.slots.pending)).toBeNull())
  })

  it('with no controller connected the row stays, off, and says to connect it', async () => {
    const { demo } = await withSlots()
    act(() => demo.setState('searching'))
    await waitFor(() => expect(screen.getByRole('region', { name: tm.title })).toHaveAttribute('data-slots-off'))
    const row = screen.getByRole('region', { name: tm.title })
    expect(row).toHaveTextContent(tm.offline)
    expect(within(row).queryAllByRole('button')).toHaveLength(0)
    expect(row.querySelectorAll('[data-slot-off]')).toHaveLength(5)
    expect(document.querySelectorAll('[data-slot-number]')).toHaveLength(0)
  })

  it('with a controller on the previous firmware (no slots) the row stays, off, and says why', async () => {
    await mountApp()
    await screen.findByRole('button', { name: /^Árbol de Cristal/ })
    const row = screen.getByRole('region', { name: tm.title })
    expect(row).toHaveAttribute('data-slots-off')
    expect(row).toHaveTextContent(tm.noSlots)
    expect(within(row).queryAllByRole('button')).toHaveLength(0)
    expect(document.querySelectorAll('[data-slot-number]')).toHaveLength(0)
  })
})

describe('Games: the slot on the cards of the grid', () => {
  it('the games and profiles in a slot carry its yellow number over the cover, and say it in their name', async () => {
    await withSlots()
    const grid = screen.getByRole('list', { name: es.games.gameList })
    const faro = within(grid).getByRole('button', { name: /^El Faro del Norte/ })
    expect(faro).toHaveAccessibleName(expect.stringContaining(es.games.inSlot(1)))
    expect(faro.querySelector('[data-corner="slot"]')).toHaveTextContent('1')
    const zigurat = within(grid).getByRole('button', { name: /^Zigurat/ })
    expect(zigurat.querySelector('[data-corner="slot"]')).toBeNull()
    expect(zigurat).not.toHaveAccessibleName(expect.stringContaining('ranura'))
  })

  it('a slot changed in the row moves the number on the cards (unsaved too)', async () => {
    const { user } = await withSlots()
    await chooseForSlot(user, 3, 'Puff tests')
    const grid = screen.getByRole('list', { name: es.games.gameList })
    await waitFor(() =>
      expect(within(grid).getByRole('button', { name: /^Puff tests/ }).querySelector('[data-corner="slot"]')).toHaveTextContent('3'),
    )
  })
})

describe('SlotChip', () => {
  it('the number is readable on any color of the palette (4.5:1)', () => {
    for (const c of ['0050FF', 'FF8800', '00A651', 'E6007E', '7A3FF2', '00B5C8', 'FFD500', 'FFFFFF', '000000', '808080']) {
      const background = `#${c}`
      expect(contrast(textColor(background), background), c).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('paints the number with the right text color and, with no slot, the dash', () => {
    const { container } = render(
      <>
        <SlotChip n={3} color="#FFD000" />
        <SlotChip n={null} color="#000000" />
      </>,
    )
    const [withIt, without] = [...container.querySelectorAll<HTMLElement>('[data-slot-chip]')]
    expect(withIt).toHaveTextContent('3')
    expect(withIt.style.color).toBe('rgb(0, 0, 0)')
    expect(without).toHaveTextContent(es.slots.emptyChip)
  })
})
