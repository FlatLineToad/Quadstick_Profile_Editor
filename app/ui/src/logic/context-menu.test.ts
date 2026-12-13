// The browser context menu does not appear outside text fields in the delivered `.exe`. The page's
// menu carries «Reload», and a reload left orphaned Tauri listeners; the one on a field (cut, copy, paste) stays.
import { afterEach, describe, expect, it } from 'vitest'
import { installContextMenu } from './context-menu'

const uninstall: (() => void)[] = []
afterEach(() => {
  uninstall.splice(0).forEach((f) => f())
  document.body.replaceChildren()
})

/** An element with its attributes, put in the page (or inside `parent`). */
function set(label: string, attributes: Record<string, string> = {}, parent: Element = document.body): Element {
  const el = document.createElement(label)
  for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, v)
  parent.append(el)
  return el
}

function rightButton(el: Element): boolean {
  const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
  el.dispatchEvent(e)
  return e.defaultPrevented
}

describe('the browser context menu', () => {
  it('does not appear on the page, on a button, on a checkbox or on a slider', () => {
    uninstall.push(installContextMenu(document))
    const which = [set('p'), set('button'), set('input', { type: 'checkbox' }), set('input', { type: 'range' })]
    for (const el of which) expect(rightButton(el), el.tagName + (el.getAttribute('type') ?? '')).toBe(true)
  })

  it('does appear on a text field, a number, a search, a text area and something editable: cut, copy and paste', () => {
    uninstall.push(installContextMenu(document))
    const editable = set('div', { contenteditable: 'true' })
    const which = [set('input'), set('input', { type: 'number' }), set('input', { type: 'search' }), set('textarea'), editable, set('span', {}, editable)]
    for (const el of which) expect(rightButton(el), el.tagName + (el.getAttribute('type') ?? '')).toBe(false)
  })

  it('once uninstalled it appears everywhere again', () => {
    installContextMenu(document)()
    expect(rightButton(set('p'))).toBe(false)
  })
})
