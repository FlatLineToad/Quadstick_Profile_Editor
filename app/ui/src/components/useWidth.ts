// The width in pixels at which an element is drawn, following it when the window changes. Without
// `ResizeObserver` (the tests, in jsdom, which measures nothing either) it stays at `initialLetter`.
import { useLayoutEffect, useState, type RefObject } from 'react'

/**
 * The width of an element's content box (without padding or border): the same one `ResizeObserver` gives in
 * `contentRect`. The first measurement and the following ones have to be of the same
 * box; with plain `getBoundingClientRect` the first came out wider (padding and border included) and
 * a threshold like «the column fits» was decided differently at the start than after moving the window.
 */
export function contentWidth(el: Element): number {
  const px = (value: string) => Number.parseFloat(value) || 0
  const e = getComputedStyle(el)
  return (
    el.getBoundingClientRect().width -
    px(e.paddingLeft) -
    px(e.paddingRight) -
    px(e.borderLeftWidth) -
    px(e.borderRightWidth)
  )
}

export function useWidth(ref: RefObject<Element | null>, initial: number): number {
  const [width, setWidth] = useState(initial)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = (px: number) => {
      if (px > 0) setWidth(Math.round(px))
    }
    measure(contentWidth(el))
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((inputs) => measure(inputs[0].contentRect.width))
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return width
}
