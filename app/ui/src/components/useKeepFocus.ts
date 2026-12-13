import { type FocusEvent, useLayoutEffect, useRef } from 'react'

/**
 * For a side panel whose controls come and go with what is chosen in it. When the control that had the focus disappears
 * (with a dialog that already returned the focus, or with «Quitar» itself) the browser leaves it on `body`, and with the
 * keyboard you return to the start of the page: then the focus goes to the panel's title. If the focus went elsewhere
 * (to the dialog, to another part of the page), it is forgotten.
 *
 * `title` goes on the panel's heading (with `tabIndex={-1}`), `onFocus` and `onBlur` on the panel.
 */
export function useKeepFocus() {
  const title = useRef<HTMLHeadingElement>(null)
  // The last control in the panel that had the focus.
  const last = useRef<HTMLElement | null>(null)
  const onFocus = (e: FocusEvent<HTMLElement>) => {
    last.current = e.target
  }
  const onBlur = (e: FocusEvent<HTMLElement>) => {
    if (e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget)) last.current = null
  }
  useLayoutEffect(() => {
    const el = last.current
    if (!el || el.isConnected) return
    last.current = null
    const active = document.activeElement
    if (!active || active === document.body) title.current?.focus({ preventScroll: true })
  })
  return { title, onFocus, onBlur }
}
