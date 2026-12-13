// The layout check, to run INSIDE the page (smoke.mjs sends it with
// `Runtime.evaluate`; it can also be pasted into a browser console with the mock). It depends
// on neither jsdom nor classes: it measures what the browser actually laid out.
//
// It looks at every visible piece of text in the whole window (with `Range.getClientRects`, which gives one box per line of
// text, not that of the whole element; 15 % is trimmed from the top and bottom, which is font
// air) and reports:
//
// - `overlaps` (overlaps): two different text boxes that overlap (more than 0.75 px on both axes). Except for the notice of what was done
//   (`[data-region="notices"]`), which sits on top of the content on purpose: what it covers with its solid background does not count
//   as overlapped; with a transparent background it does;
// - `overflows` (overflows): an element with text whose content does not fit in its box (`scrollWidth > clientWidth`
//   or, if it clips, `scrollHeight > clientHeight`): text cut with an ellipsis or that spills out
//   at the side. Those that scroll on purpose (`overflow: auto` or `scroll`) do not count;
// - `outside` (outside): text that spills out of the side of the card (`section`) it is in;
// - `scrolling` (scrolling): what scrolls sideways INSIDE its card (a wide table with `overflow-x: auto`): the content
//   is reached by scrolling it and so does not count as text spilling out, but the bar below is the sign that
//   it does not fit. Each width of the matrix sees it; the caller decides in which ones it is a failure (below the minimum
//   window width, 900 px, it is expected);
// - `page` (page): whether the whole page or `main` has a horizontal scrollbar.
//
// And the controls, which are not text and so are not seen by the above (fields to type a number, buttons,
// collapsible summaries):
// - a text field whose value does not fit (`scrollWidth > clientWidth`) is counted among the `overflows`
//   (`axis: 'field'`): a value that is seen cut off is a value that cannot be read;
// - a field, button or summary that spills out of the side of its card (`section`) or of the window is counted among the
//   `outside` (`text`: its accessible name).
//
// Text that only screen readers read (`sr-only`, 1 px) and what is not visible
// (`display: none`, `visibility: hidden`, opacity 0) does not count. Text clipped by an ancestor
// with `overflow: hidden` is measured only in the part that is visible.
//
// `scope` (scope): a selector to look only at what is inside it (a card); without it, the whole window.
//
// It has to stand alone (smoke.mjs sends it as text): no reference to anything outside.
export function reviewLayout(scope = null) {
  const TOLERANCE = 0.75
  const root = (scope && document.querySelector(scope)) || document.body
  const main = document.querySelector('main') ?? root
  const styles = new Map()
  const style = (el) => {
    let e = styles.get(el)
    if (!e) styles.set(el, (e = getComputedStyle(el)))
    return e
  }
  const summary = (el, text, box) => ({
    text: text.length > 48 ? `${text.slice(0, 45)}…` : text,
    element: `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}`,
    box: box ? [box.x0, box.y0, box.x1, box.y1].map((n) => Math.round(n * 10) / 10) : undefined,
  })

  /** The visible part of a box: clipped by the ancestors that cut (`overflow: hidden`/`clip`). */
  const clipped = (el, c) => {
    let [x0, y0, x1, y1] = [c.left, c.top, c.right, c.bottom]
    for (let a = el; a && a !== document.documentElement; a = a.parentElement) {
      const s = style(a)
      // What is inside something that scrolls is reached by scrolling it: nothing above it clips it, such as
      // the window, which has `overflow: hidden`.
      if (['auto', 'scroll'].includes(s.overflowX) || ['auto', 'scroll'].includes(s.overflowY)) break
      const clipsX = s.overflowX === 'hidden' || s.overflowX === 'clip'
      const clipsY = s.overflowY === 'hidden' || s.overflowY === 'clip'
      if (!clipsX && !clipsY) continue
      const r = a.getBoundingClientRect()
      if (clipsX) {
        x0 = Math.max(x0, r.left)
        x1 = Math.min(x1, r.right)
      }
      if (clipsY) {
        y0 = Math.max(y0, r.top)
        y1 = Math.min(y1, r.bottom)
      }
    }
    return x1 - x0 >= 2 && y1 - y0 >= 2 ? { x0, y0, x1, y1, lostX: c.right - c.left - (x1 - x0) } : null
  }

  /** The ancestor that scrolls (`overflow: auto` or `scroll`), if any: it clips what is inside. */
  const scrollable = (el) => {
    for (let a = el; a && a !== document.documentElement; a = a.parentElement) {
      const s = style(a)
      if (['auto', 'scroll'].includes(s.overflowX) || ['auto', 'scroll'].includes(s.overflowY)) return a
    }
    return null
  }

  const boxes = []
  const clippedByAncestor = []
  const withText = new Set()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node; (node = walker.nextNode()); ) {
    const text = node.textContent.replace(/\s+/g, ' ').trim()
    const el = node.parentElement
    if (!text || !el || /^(script|style|title|noscript)$/i.test(el.tagName)) continue
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    let any = false
    for (const c of range.getClientRects()) {
      if (c.width < 2 || c.height < 2) continue
      const box = clipped(el, c)
      if (!box) continue
      // The box of a line of text is that of the whole font (with room for the accents and the
      // descenders), taller than what is seen: with `leading-tight`, two consecutive lines touch without the
      // letters brushing. The body of the letters is measured: without the 15 % at the top and bottom.
      const margin = (box.y1 - box.y0) * 0.15
      boxes.push({ el, text, node, scrollable: scrollable(el), ...box, y0: box.y0 + margin, y1: box.y1 - margin })
      // An ancestor with `overflow: hidden` (an SVG drawing, a box) eats part of the line.
      if (box.lostX > 1.5 && !el.closest('header, footer')) clippedByAncestor.push({ ...summary(el, text), axis: 'clip', content: Math.round(c.width), box: Math.round(c.width - box.lostX), points: false })
      any = true
    }
    if (any) withText.add(el)
  }

  // The notice of what was done (`[data-region="notices"]`: success and information) is painted ON TOP of the content on purpose (it used to push it ~57 px
  // and give it back after 8 s): it is a layer, not a layout that gets overlapped. What it covers is hidden, not mixed with its text, ONLY if the card
  // has a solid background; with a translucent background they would be mixed, and that is still counted. The text inside the layer is compared with its
  // own as usual. Errors (`[data-region="errors"]`) take up their place and never overlap: they do not come in here.
  const LAYER = '[data-region="notices"]'
  const opaque = (c) => {
    if (c === 'transparent') return false
    const m = c.match(/\/\s*([\d.]+)(%?)\s*\)$/) ?? c.match(/^rgba\(\s*[^,]+,[^,]+,[^,]+,\s*([\d.]+)()\s*\)$/)
    return !m || parseFloat(m[1]) / (m[2] ? 100 : 1) >= 1
  }
  /** Is what is behind this text, inside the layer, a solid background? (that of the nearest ancestor that has a background) */
  const solidBackground = (el, layer) => {
    for (let a = el; a && layer.contains(a); a = a.parentElement) {
      const c = style(a).backgroundColor
      if (c !== 'transparent' && !/^rgba\(0, 0, 0, 0\)$/.test(c) && !/\/\s*0(\.0+)?(%?)\s*\)$/.test(c)) return opaque(c)
    }
    return false
  }
  const coveredByLayer = (a, b) => {
    const ca = a.el.closest(LAYER)
    const cb = b.el.closest(LAYER)
    if (ca === cb) return false
    const [inside, layer] = ca ? [a, ca] : [b, cb]
    return solidBackground(inside.el, layer)
  }

  // Two text boxes that overlap.
  const overlaps = []
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      if (a.node === b.node) continue
      if (coveredByLayer(a, b)) continue
      // What is inside something that scrolls (the window content, a wide table) and what
      // is outside never touch each other: the scrollable clips it.
      if (a.scrollable !== b.scrollable) continue
      const width = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)
      const height = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)
      if (width > TOLERANCE && height > TOLERANCE) {
        overlaps.push({ a: summary(a.el, a.text, a), b: summary(b.el, b.text, b), width: Math.round(width * 10) / 10, height: Math.round(height * 10) / 10 })
      }
    }
  }

  // An element with text whose content does not fit in its box.
  const overflows = []
  // The status lines of the header and footer (the profile name, the last line of the log)
  // are cut with an ellipsis on purpose: the same text is whole in the title and in the log.
  const singleLineClips = []
  for (const el of withText) {
    const s = style(el)
    // In an SVG the box measurements say nothing (what spills out is clipped by the drawing itself).
    if (el.namespaceURI === 'http://www.w3.org/2000/svg') continue
    if (s.display === 'inline' || el.clientWidth === 0) continue
    const scrolls = (o) => o === 'auto' || o === 'scroll'
    if (el.scrollWidth - el.clientWidth > 1 && !scrolls(s.overflowX)) {
      const withDots = (end) => {
        for (let a = el; a && a !== end.parentElement; a = a.parentElement) if (style(a).textOverflow === 'ellipsis') return true
        return false
      }
      const bar = el.closest('header, footer')
      if (bar && withDots(bar)) {
        singleLineClips.push(summary(el, el.textContent.replace(/\s+/g, ' ').trim()))
        continue
      }
      overflows.push({ ...summary(el, el.textContent.replace(/\s+/g, ' ').trim()), axis: 'x', content: el.scrollWidth, box: el.clientWidth, points: s.textOverflow === 'ellipsis' })
    } else if (el.scrollHeight - el.clientHeight > 1 && (s.overflowY === 'hidden' || s.overflowY === 'clip')) {
      // A very long game name is cut into two lines on purpose (the whole name is in the editor).
      if (s.webkitLineClamp !== 'none' && s.webkitLineClamp !== undefined) {
        singleLineClips.push(summary(el, el.textContent.replace(/\s+/g, ' ').trim()))
        continue
      }
      overflows.push({ ...summary(el, el.textContent.replace(/\s+/g, ' ').trim()), axis: 'y', content: el.scrollHeight, box: el.clientHeight, points: false })
    }
  }

  overflows.push(...clippedByAncestor)

  // Text fields have no text inside (their value is not a text node): they are looked at separately.
  const visible = (el) => el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  for (const field of root.querySelectorAll('input[type=text], input[type=search], input:not([type]), textarea')) {
    if (!visible(field) || field.clientWidth === 0) continue
    if (field.scrollWidth - field.clientWidth > 1) {
      overflows.push({ ...summary(field, field.getAttribute('aria-label') ?? field.value), axis: 'field', content: field.scrollWidth, box: field.clientWidth, points: false })
    }
  }

  // Text that spills out of the side of its card.
  const outside = []
  for (const c of boxes) {
    const card = c.el.closest('section') ?? root
    const r = card.getBoundingClientRect()
    // What scrolls inside the card (a wide table) may go past its edge: it is seen by scrolling it.
    if (c.scrollable && c.scrollable !== main && card.contains(c.scrollable)) continue
    if (c.x0 < r.left - 1 || c.x1 > r.right + 1) {
      outside.push({ ...summary(c.el, c.text, c), card: card.querySelector('h2')?.textContent ?? card.getAttribute('aria-label') ?? '', sides: [Math.round(r.left), Math.round(r.right)] })
    }
  }

  // Controls that spill out of the side of their card or of the window.
  for (const control of root.querySelectorAll('input:not([type=hidden]), button, summary, select')) {
    if (!visible(control)) continue
    const r = control.getBoundingClientRect()
    if (r.width < 2 || r.height < 2) continue
    const scroller = scrollable(control)
    // What scrolls inside its card (a wide table) is reached by scrolling it.
    if (scroller && scroller !== main && control.closest('section')?.contains(scroller)) continue
    const card = control.closest('section') ?? root
    const t = card.getBoundingClientRect()
    const name = control.getAttribute('aria-label') ?? control.textContent.replace(/\s+/g, ' ').trim()
    if (r.left < t.left - 1 || r.right > t.right + 1 || r.right > window.innerWidth + 1) {
      outside.push({ text: name.length > 48 ? `${name.slice(0, 45)}…` : name, element: control.tagName.toLowerCase(), card: card.querySelector('h2')?.textContent ?? card.getAttribute('aria-label') ?? '', sides: [Math.round(t.left), Math.round(t.right)] })
    }
  }

  // What scrolls sideways inside its card: the wide table, any box with `overflow-x: auto` that does not fit.
  const scrolling = []
  for (const el of root.querySelectorAll('*')) {
    if (el === main) continue
    const s = style(el)
    if (!['auto', 'scroll'].includes(s.overflowX)) continue
    if (!visible(el) || el.clientWidth === 0) continue
    const excess = el.scrollWidth - el.clientWidth
    if (excess > 1) {
      const card = el.closest('section')
      scrolling.push({
        element: `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}`,
        excess,
        content: el.scrollWidth,
        box: el.clientWidth,
        card: card?.querySelector('h2')?.textContent ?? card?.getAttribute('aria-label') ?? '',
      })
    }
  }

  const page = {
    doc: document.documentElement.scrollWidth - window.innerWidth > 1,
    main: main.scrollWidth - main.clientWidth > 1,
    width: window.innerWidth,
  }
  const trim = (l) => l.slice(0, 8)
  return {
    boxes: boxes.length,
    texts: withText.size,
    overlaps: trim(overlaps),
    nOverlaps: overlaps.length,
    overflows: trim(overflows),
    nOverflows: overflows.length,
    outside: trim(outside),
    nOutside: outside.length,
    scrolling: trim(scrolling),
    nScrolling: scrolling.length,
    singleLineClips: singleLineClips.length,
    page,
  }
}

/**
 * The controller map, measured in the page (like `reviewLayout`, it has to stand alone): the width of the photo and
 * what can actually be pressed of each of its 25 outputs. Each zone is walked with a half-pixel grid
 * and the browser is asked what is on top of each point (`elementFromPoint`: the same as a click does), so it
 * counts what is seen and what is not (the invisible zones that widen the small buttons) and subtracts what the
 * neighbouring zone takes from it (each zone is brought to the centre of the window before measuring it: what is outside does not respond).
 * Returns, per output, the width and height of the box of the points that are its own.
 *
 * - `photo`, `card`: what the photo and the map card measure in screen pixels;
 * - `mode`: `side` (labels at the sides, with lines) or `stacked` (photo on top and labels below);
 * - `zones`: `{ output: [width, height] }`; `[0, 0]` if nothing responds in that zone (without the transparent zone);
 * - `small`: the outputs that measure less than 24 px on some side (WCAG 2.5.8): it has to be empty;
 * - `mas small`: the one that measures least, with its measurements.
 */
export function measureMapZones() {
  const group = document.querySelector('svg[role=group]')
  if (!group) return null
  const photo = group.querySelector('image').getBoundingClientRect().width
  const card = group.closest('section').getBoundingClientRect().width
  const mode = group.querySelector('[data-control] polyline') ? 'side' : 'stacked'
  const zones = {}
  for (const z of group.querySelectorAll('[data-output]')) {
    // `elementFromPoint` only sees what is in the window: each zone is brought to the centre before measuring it.
    z.scrollIntoView({ block: 'center', inline: 'nearest' })
    const b = z.getBoundingClientRect()
    let x0 = Infinity
    let x1 = -Infinity
    let y0 = Infinity
    let y1 = -Infinity
    for (let y = Math.floor(b.y) - 6; y <= Math.ceil(b.bottom) + 6; y += 0.5) {
      for (let x = Math.floor(b.x) - 6; x <= Math.ceil(b.right) + 6; x += 0.5) {
        if (document.elementFromPoint(x, y)?.closest('[data-output]') !== z) continue
        x0 = Math.min(x0, x)
        x1 = Math.max(x1, x)
        y0 = Math.min(y0, y)
        y1 = Math.max(y1, y)
      }
    }
    zones[z.getAttribute('data-output')] = x1 < x0 ? [0, 0] : [Math.round((x1 - x0 + 0.5) * 10) / 10, Math.round((y1 - y0 + 0.5) * 10) / 10]
  }
  const small = Object.entries(zones)
    .filter(([, [a, h]]) => a < 24 || h < 24)
    .map(([s, [a, h]]) => `${s} ${a}×${h}`)
  const [smallest, measurements] = Object.entries(zones).sort((a, b) => Math.min(...a[1]) - Math.min(...b[1]))[0] ?? ['', [0, 0]]
  return { photo: Math.round(photo), card: Math.round(card), mode, n: Object.keys(zones).length, zones, small, smallest: `${smallest} ${measurements.join('×')}` }
}
