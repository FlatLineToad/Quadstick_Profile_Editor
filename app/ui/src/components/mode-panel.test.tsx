// The Test bench's mode panel follows the mode the controller says it runs (the telemetry's `mode`, live since the
// firmware of 2026-11-14; before, always 1). It draws five circles, and more when the active mode is beyond the fifth:
// a profile has up to 16 modes, and 23 of the 316 factory profiles have 6 or 7.
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ModePanel } from './TestBench'

afterEach(() => cleanup())

/** The numbers of the circles drawn, and those filled (the active mode). */
function circles(container: HTMLElement) {
  const spans = [...container.querySelectorAll('ol li span')]
  return {
    shown: spans.map((s) => Number(s.textContent)),
    active: spans.filter((s) => s.className.split(/\s+/).includes('bg-active')).map((s) => Number(s.textContent)),
  }
}

describe('the mode panel of the Test bench', () => {
  it('fills the circle of the active mode', () => {
    const { container } = render(<ModePanel mode={3} />)
    expect(circles(container)).toEqual({ shown: [1, 2, 3, 4, 5], active: [3] })
  })

  it('draws more circles when the active mode is beyond the fifth', () => {
    const { container } = render(<ModePanel mode={7} />)
    expect(circles(container)).toEqual({ shown: [1, 2, 3, 4, 5, 6, 7], active: [7] })
  })

  it('with no telemetry, five circles and none filled', () => {
    const { container } = render(<ModePanel mode={null} />)
    expect(circles(container)).toEqual({ shown: [1, 2, 3, 4, 5], active: [] })
  })
})
