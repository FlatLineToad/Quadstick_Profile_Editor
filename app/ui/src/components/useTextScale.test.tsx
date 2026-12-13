import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readTextScale, useTextScale } from './useTextScale'

/** Sets the root font size (in pixels; a string, as is): what changes the system text. */
const rootFontSize = (px: number | string) => {
  document.documentElement.style.fontSize = typeof px === 'number' ? `${px}px` : px
}

afterEach(() => {
  cleanup()
  rootFontSize('')
})

function Probe() {
  return <p data-testid="scale">{useTextScale()}</p>
}

/** What the hook writes, whole: `toHaveTextContent('2')` would also accept «1.25», which contains it. */
const scale = () => screen.getByTestId('scale').textContent

describe('the system text size', () => {
  it('with nothing, it is 1; with the root font at 24 px, 1.5; with something unreadable, 1', () => {
    expect(readTextScale()).toBe(1)
    rootFontSize(24)
    expect(readTextScale()).toBe(1.5)
    rootFontSize(0)
    expect(readTextScale()).toBe(1)
    rootFontSize('abc')
    expect(readTextScale()).toBe(1)
  })

  it('the hook starts with the root font size there is when rendering', () => {
    rootFontSize(24)
    render(<Probe />)
    expect(scale()).toBe('1.5')
  })

  it('and reads it again on mounting, in case it changed between rendering and mounting (the style sheet arrives later)', () => {
    // The first component reads 1; the second changes the root font size while rendering; when mounted, the effect reads it again.
    function ChangesRoot() {
      rootFontSize(24)
      return null
    }
    render(
      <>
        <Probe />
        <ChangesRoot />
      </>,
    )
    expect(scale()).toBe('1.5')
  })

  it('reads it again when the window size changes (the zoom changes it too)', () => {
    render(<Probe />)
    expect(scale()).toBe('1')
    rootFontSize(20)
    act(() => window.dispatchEvent(new Event('resize')))
    expect(scale()).toBe('1.25')
  })

  it('reads it again on returning to the window (the system changes it outside it)', () => {
    render(<Probe />)
    expect(scale()).toBe('1')
    rootFontSize(32)
    act(() => window.dispatchEvent(new Event('focus')))
    expect(scale()).toBe('2')
  })

  it('stops listening on unmounting: neither the window size nor the focus reads it again', () => {
    const { unmount } = render(<Probe />)
    unmount()
    const read = vi.spyOn(window, 'getComputedStyle')
    rootFontSize(24)
    act(() => {
      window.dispatchEvent(new Event('resize'))
      window.dispatchEvent(new Event('focus'))
    })
    expect(read).not.toHaveBeenCalled()
  })

  it('and while mounted it does read on each of the two (the control of the test above)', () => {
    render(<Probe />)
    const read = vi.spyOn(window, 'getComputedStyle')
    act(() => window.dispatchEvent(new Event('resize')))
    expect(read).toHaveBeenCalledTimes(1)
    act(() => window.dispatchEvent(new Event('focus')))
    expect(read).toHaveBeenCalledTimes(2)
  })
})
