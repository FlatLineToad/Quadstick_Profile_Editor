// @vitest-environment jsdom
//
// The two corners over a cover in Games (spec 2026-12-04 §5.2): top left, the yellow slot triangle with its number in
// black; bottom right, the platform triangle in its colour and with no text. Both only for looking (`aria-hidden`), sized
// in rem so they grow with the app's text size, and each with a 1 px line along its diagonal.
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { CoverCorners } from '@/components/CoverCorners'

afterEach(() => cleanup())

const corner = (root: ParentNode, which: 'slot' | 'platform') => root.querySelector<HTMLElement>(`[data-corner="${which}"]`)

describe('CoverCorners', () => {
  it('draws the slot triangle only for a profile in a slot', () => {
    const { container, rerender } = render(<CoverCorners slot={3} platform={null} />)
    const slot = corner(container, 'slot')!
    expect(slot).toHaveTextContent('3')
    expect(slot).toHaveAttribute('aria-hidden', 'true')
    // The slot yellow of the LEDs, with the number in black.
    expect(slot.style.backgroundColor).toBe('rgb(255, 208, 0)')
    expect(slot.style.color).toBe('rgb(0, 0, 0)')
    expect(corner(container, 'platform')).toBeNull()
    rerender(<CoverCorners slot={null} platform={null} />)
    expect(corner(container, 'slot')).toBeNull()
  })

  it('draws the platform triangle with its colour and no text', () => {
    const { container } = render(<CoverCorners slot={null} platform="switch" />)
    const platform = container.querySelector<HTMLElement>('[data-platform="switch"]')!
    expect(platform).toHaveAttribute('data-corner', 'platform')
    expect(platform).toHaveAttribute('aria-hidden', 'true')
    expect(platform.style.backgroundColor).toBe('var(--platform-switch)')
    expect(platform.textContent).toBe('')
    expect(corner(container, 'slot')).toBeNull()
  })

  it('each platform has its own colour variable', () => {
    for (const code of ['pc', 'ps5', 'switch', 'xbox'] as const) {
      const { container, unmount } = render(<CoverCorners slot={null} platform={code} />)
      expect(container.querySelector<HTMLElement>(`[data-platform="${code}"]`)!.style.backgroundColor).toBe(`var(--platform-${code})`)
      unmount()
    }
  })

  it('a dark line runs along the yellow diagonal and a light one along the platform diagonal', () => {
    const { container } = render(<CoverCorners slot={2} platform="xbox" />)
    const line = (which: 'slot' | 'platform') => corner(container, which)!.querySelector<HTMLElement>('[data-diagonal]')!
    expect(line('slot').style.backgroundColor).toBe('rgb(0, 0, 0)')
    expect(line('platform').style.backgroundColor).toBe('var(--on-platform)')
  })

  it('both triangles are sized in rem (they grow with the text size) and are clipped by the cover’s rounded corner', () => {
    const { container } = render(<CoverCorners slot={1} platform="pc" />)
    for (const which of ['slot', 'platform'] as const) expect(corner(container, which)!.className).toContain('2.75rem')
    // The box that holds them takes the cover's rounded corner and hides what goes past it; clicks go through to the card.
    const box = corner(container, 'slot')!.parentElement!
    expect(box.className).toContain('overflow-hidden')
    expect(box.className).toContain('rounded-[inherit]')
    expect(box.className).toContain('pointer-events-none')
  })

  it('with neither a slot nor a platform it draws nothing', () => {
    const { container } = render(<CoverCorners slot={null} platform={null} />)
    expect(container).toBeEmptyDOMElement()
  })
})
