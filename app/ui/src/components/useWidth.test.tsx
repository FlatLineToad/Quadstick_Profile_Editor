// `useWidth` measures the content box from the very first time, just like `ResizeObserver` later: if
// the first measurement included padding and border, a threshold («does the column fit?») would be decided differently
// on mounting than after moving the window. jsdom measures nothing, so `getBoundingClientRect` and
// `ResizeObserver` are simulated here.
import { act, cleanup, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { contentWidth, useWidth } from './useWidth'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const BOX = { paddingLeft: 16, paddingRight: 16, borderLeft: '1px solid', borderRight: '1px solid' }

function Box() {
  const ref = useRef<HTMLDivElement>(null)
  const width = useWidth(ref, 111)
  return (
    <div ref={ref} data-testid="box" style={BOX}>
      {width}
    </div>
  )
}

/** A fake `ResizeObserver` that lets the callback be fired by hand. */
function fakeObserver() {
  const notices: ((width: number) => void)[] = []
  class Fake {
    private cb: ResizeObserverCallback
    constructor(cb: ResizeObserverCallback) {
      this.cb = cb
    }
    observe() {
      notices.push((width) => this.cb([{ contentRect: { width } } as ResizeObserverEntry], this as never))
    }
    disconnect() {}
    unobserve() {}
  }
  vi.stubGlobal('ResizeObserver', Fake)
  return (width: number) => notices.forEach((a) => a(width))
}

describe('useWidth', () => {
  it('the first measurement is that of the content box (800 minus padding and border), not that of the border box', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 800 } as DOMRect)
    render(<Box />)
    expect(screen.getByTestId('box')).toHaveTextContent('766')
    expect(contentWidth(screen.getByTestId('box'))).toBe(766)
  })

  it('afterwards it follows what ResizeObserver says, which is the same box', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 800 } as DOMRect)
    const resize = fakeObserver()
    render(<Box />)
    expect(screen.getByTestId('box')).toHaveTextContent('766')
    act(() => resize(700))
    expect(screen.getByTestId('box')).toHaveTextContent('700')
  })

  it('an element with no size (jsdom, hidden) stays at the initial width', () => {
    render(<Box />)
    expect(screen.getByTestId('box')).toHaveTextContent('111')
  })

  it('without padding or border the measurement is that of the element', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 320.4 } as DOMRect)
    const el = document.createElement('div')
    document.body.append(el)
    expect(contentWidth(el)).toBeCloseTo(320.4)
    el.remove()
  })
})
