// Script for the size matrix (exhaustive app review, phase 4, UI track): repeats with the REAL window what the jsdom tests
// cannot measure because jsdom does not lay anything out.
//
//   node tools/size-matrix.mjs --exe PATH\qpe.exe [--out FOLDER] [--methods A,B] [--texts 1,1.5,2]
//                                        [--readings 2] [--game "Disco Elysium"] [--only matrix|tests]
//   node tools/size-matrix.mjs --dry-run        (opens nothing: prints the plan and the baseline numbers)
//
// It ONLY talks to the window through DevTools (CDP): it uses no system mouse or keyboard. It launches `qpe.exe --simulated` with its own data
// profile and a free debugging port (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`), refuses to do so if another
// `qpe.exe` is already alive, and when done kills only the process it launched (by its PID). The simulator is that of the current firmware, with the 5 profile slots:
// "Mando" carries the card "Cambio de perfil con el tubo lateral", "Juegos" the "En el mando" row with the slot number on the
// covers, and the Editor the slot in its header, so the matrix also measures all of that.
//
// THE MATRIX (60 combinations per font size and per method; 180 per method, 360 in total):
//   4 screens (Mando, Juegos, Editor with a profile open, Avanzado)
//   × 3 physical monitors (1366×768, 1920×1080, 2560×1440) × 5 Windows scales (100, 125, 150, 175, 200 %)
//   × 3 font sizes (100, 150, 200 %) — and all of it FOR BOTH METHODS of enlarging the font:
//     A = `html{font-size}`: changes the root font; the `md:` queries in the stylesheet do NOT move (the `rem` in a
//         media query are always worth what the browser has by default);
//     B = `Page.setFontSizes`: changes the browser's own font size, like the Windows setting; media queries DO move.
//   The CSS window of each combination: width = max(physical / scale, 900); height = max((physical − 80) / scale, 600) (the title bar and the
//   taskbar take ~80 px). Baseline (9f0b9a5, no fixes; V6 criterion): A fails 11/75 at 150 % and 32/75 at 200 %; B, 1/75 and 22/75.
//   GOAL: 0/60 at 100 %, 150 % and 200 %, with each method.
//
//   Two criteria, both with a goal of 0:
//     - the V6 one (comparable with the baseline): overlaps + overflows + outside > 0, or the screen scrolls sideways;
//     - the strict one: the V6 one plus what scrolls sideways inside its card, the sidebar with a horizontal bar or with its
//       last button (the diagnostic report) cut off even when scrolled to the bottom, and any ancestor of the bar scrolled
//       by program (focus hiding buttons scrolls the whole application).
//
// THE SEPARATE TESTS (each returns `{ id, name, ok, detail, data }`; one that fails does not stop the others):
//   G-01  Tab from the top of the page to the diagnostic report button with the font at 200 % at 911×600 and 1366×688 (it is
//         the 7th stop: skip link, language, the four sections, report): nothing scrolls by program, the bar has no horizontal
//         bar and the button stays INSIDE the visible area of the bar; the wheel over the bar scrolls it.
//   G-03  "999" typed in the "umbral del sorbo suave" field at 900, 1100 and 1400 px, with the font at 100, 150 and 200 %: the notice fits
//         in the control's box, overlaps nothing and the slider of that setting measures 120 px or more.
//   G-10  "Poner a cero": the position of "Calibrar joystick" at +0.2 / 2 / 4 / 6 / 7.5 / 8.5 / 9.5 s does not change (≤ 1 px), with the notice in view.
//   G-08  high contrast (emulated `forced-colors: active`): the zones and marks of the pressure bars stop being colour backgrounds that
//         Windows erases (`Canvas` is not valid; the marks are `CanvasText`). Leaves a capture.
//   G-14  text under 12 px: none in the card where gestures are edited (the editor's drawing card, on the mouthpiece with the
//         centre tube's panel open; the gesture table it replaced went away on 2026-12-03); the count for the other screens
//         comes out as information (that is where those from other files remain).
//   G-18  targets under 2 rem tall in that same card: none; the count for the other screens, information.
//
// Exits with code 1 if anything of the goal fails. Writes to the output folder: `size-matrix-A.json`, `size-matrix-B.json`,
// `tests.json`, `summary.txt` and the captures.
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { reviewLayout } from './layout.mjs'

// ---------------------------------------------------------------------------------------------------------------------------------
// Matrix data
// ---------------------------------------------------------------------------------------------------------------------------------

export const SCREENS = ['Mando', 'Juegos', 'Editor', 'Avanzado']
export const PHYSICAL_SIZES = [
  [1366, 768],
  [1920, 1080],
  [2560, 1440],
]
export const SCALES = [1, 1.25, 1.5, 1.75, 2]
export const TEXTS = [1, 1.5, 2]
export const METHODS = ['A', 'B']
export const METHOD_NAME = {
  A: 'html{font-size} (root font size; media queries do not move)',
  B: 'Page.setFontSizes (browser font size; media queries do move)',
}
/** How many combinations failed in the baseline 9f0b9a5 (V6 criterion), per method and font size. */
export const BASELINE = { A: { 1: 0, 1.5: 11, 2: 32 }, B: { 1: 0, 1.5: 1, 2: 22 } }
export const MIN_WIDTH = 900
export const MIN_HEIGHT = 600
export const HEIGHT_MARGIN = 80

/** The interface texts the script looks for. A test compares them with the Spanish catalog (`ui/src/i18n/catalogs/es.ts`): if they change there, they must be changed here. */
export const SEARCHED_TEXTS = { zero: 'Sensores de presión', calibrate: 'Joystick', nav: 'Secciones' }

/** The CSS window a physical monitor leaves at a Windows scale (with the application's minimum). */
export function cssWindow(physicalWidth, physicalHeight, scale) {
  return {
    w: Math.max(Math.round(physicalWidth / scale), MIN_WIDTH),
    h: Math.max(Math.round((physicalHeight - HEIGHT_MARGIN) / scale), MIN_HEIGHT),
  }
}

/** All the combinations of a method, in the order they are walked (screen → font → monitor → scale). `filter` narrows each axis. */
export function combinations(method, filter = {}) {
  const screens = filter.screens ?? SCREENS
  const texts = filter.texts ?? TEXTS
  const physicalSizes = filter.physicalSizes ?? PHYSICAL_SIZES
  const scales = filter.scales ?? SCALES
  const out = []
  for (const screen of screens)
    for (const text of texts)
      for (const [fw, fh] of physicalSizes)
        for (const scale of scales) {
          const { w, h } = cssWindow(fw, fh, scale)
          out.push({ method, screen, text, physical: `${fw}x${fh}`, fw, fh, scale, w, h })
        }
  return out
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Criteria and summary
// ---------------------------------------------------------------------------------------------------------------------------------

/** The V6 criterion, that of the baseline: something overlaps, is cut off or spills out, or the screen scrolls sideways. */
export const isBad = (f) => f.overlaps + f.overflows + f.outside > 0 || f.scrollH

/** The strict one: the V6 one plus what scrolls sideways inside its card and the defects of the sidebar. */
export const isBadStrict = (f) =>
  isBad(f) || f.scrolling > 0 || f.asideHorizontal || f.lastButtonTruncated || (f.scrolled ?? []).length > 0

/** Counts, per method and font size, how many combinations fail with each criterion (and on which screens). */
export function summarize(rows) {
  const out = {}
  for (const f of rows) {
    const m = (out[f.method] ??= {})
    const t = (m[f.text] ??= { total: 0, v6: 0, strict: 0, byScreen: {} })
    t.total++
    if (isBad(f)) t.v6++
    if (isBadStrict(f)) {
      t.strict++
      t.byScreen[f.screen] = (t.byScreen[f.screen] ?? 0) + 1
    }
  }
  return out
}

/** The summary as text, with the baseline beside it; it also returns whether the goal is met (0 everywhere). */
export function summaryText(rows, tests = []) {
  const r = summarize(rows)
  const lines = []
  let ok = true
  for (const method of Object.keys(r)) {
    lines.push(`Method ${method}: ${METHOD_NAME[method]}`)
    for (const text of Object.keys(r[method]).sort((a, b) => Number(a) - Number(b))) {
      const t = r[method][text]
      const before = BASELINE[method]?.[text]
      const where = Object.entries(t.byScreen).map(([p, n]) => `${p} ${n}`).join(', ')
      lines.push(
        `  font size ${Math.round(Number(text) * 100)} %: ${t.v6}/${t.total} fail (V6 criterion${before === undefined ? '' : `; baseline ${before}`}), ${t.strict}/${t.total} (strict)${where ? ` — strict by screen: ${where}` : ''}`,
      )
      if (t.v6 > 0 || t.strict > 0) ok = false
    }
  }
  for (const p of tests) {
    lines.push(`${p.ok ? 'OK  ' : 'BAD '} ${p.id} ${p.name}${p.detail ? ` — ${p.detail}` : ''}`)
    if (!p.ok) ok = false
  }
  lines.push(ok ? 'GOAL MET: 0 everywhere.' : 'GOAL NOT MET.')
  return { text: lines.join('\n'), ok }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// What is evaluated INSIDE the page. Each function is sent as text (`toString`), so it has to stand alone.
// ---------------------------------------------------------------------------------------------------------------------------------

/** The sidebar: does it scroll? Does it have a horizontal bar? Is its last button cut off even when scrolled to the bottom? Does anything scroll it by program? */
export function barMeasurements() {
  const aside = document.querySelector('aside')
  const scrolled = []
  for (let e = aside?.parentElement; e; e = e.parentElement) if (e.scrollTop !== 0) scrolled.push(e.tagName.toLowerCase())
  const rootFontSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  if (!aside) return { exists: false, asideScrolls: false, asideHorizontal: false, lastButtonTruncated: false, lastButtonOverhang: 0, scrolled, rootFontSize }
  const buttons = [...aside.querySelectorAll('button')]
  const last = buttons[buttons.length - 1]
  const before = aside.scrollTop
  aside.scrollTop = aside.scrollHeight
  const a = aside.getBoundingClientRect()
  const left = a.left
  const right = a.left + aside.clientWidth
  const top = a.top
  const bottom = a.top + aside.clientHeight
  const r = last ? last.getBoundingClientRect() : null
  const overhang = r ? Math.round(Math.max(r.bottom - bottom, top - r.top, r.right - right, left - r.left, 0)) : 0
  aside.scrollTop = before
  return {
    exists: true,
    asideScrolls: aside.scrollHeight > aside.clientHeight + 1,
    asideHorizontal: aside.scrollWidth > aside.clientWidth + 1,
    lastButtonTruncated: overhang > 1,
    lastButtonOverhang: overhang,
    scrolled,
    rootFontSize,
  }
}

/** Is there a notice of what was done in view? (the `data-region="notices"` region with text) */
const HAS_NOTICE = `(()=>{const r=document.querySelector('[data-region="notices"]');return !!r&&r.textContent.trim()!==''})()`
const NO_NOTICE = `!(${HAS_NOTICE})`

/** What focus does to the bar: the focused button, whether it is INSIDE the visible area of the bar, and which ancestors have scrolled. */
export function focusState() {
  const a = document.activeElement
  const aside = document.querySelector('aside')
  const r = a ? a.getBoundingClientRect() : null
  const ar = aside ? aside.getBoundingClientRect() : null
  const buttons = aside ? [...aside.querySelectorAll('button')] : []
  const scrolled = []
  for (let e = aside?.parentElement; e; e = e.parentElement) if (e.scrollTop !== 0) scrolled.push(e.tagName.toLowerCase())
  const inside =
    !!r && !!ar && !!aside && r.top >= ar.top - 1 && r.bottom <= ar.top + aside.clientHeight + 1 && r.left >= ar.left - 1 && r.right <= ar.left + aside.clientWidth + 1
  return {
    focus: a ? (a.getAttribute('aria-label') || a.textContent || a.tagName).trim().slice(0, 40) : '',
    inBar: !!aside && !!a && aside.contains(a),
    isLast: !!a && buttons.length > 0 && buttons[buttons.length - 1] === a,
    inside,
    asideScrollTop: aside ? aside.scrollTop : 0,
    asideHorizontal: aside ? aside.scrollWidth > aside.clientWidth + 1 : false,
    scrolled,
  }
}

/** The text under `floor` px (in screen px with the current root font) and the targets under `minimum` px tall, inside `scope`. */
export function sizeScan(scope, floor, minimum) {
  const root = (scope && document.querySelector(scope)) || document.body
  const visible = (el) => {
    if (el.checkVisibility && !el.checkVisibility()) return false
    const r = el.getBoundingClientRect()
    return !(r.width <= 1 && r.height <= 1)
  }
  const key = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}.${[...el.classList].slice(0, 3).join('.')}`
  const texts = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.textContent.trim()
    const el = n.parentElement
    if (!t || !el || !visible(el)) continue
    const px = Number.parseFloat(getComputedStyle(el).fontSize)
    if (px < floor) texts.push({ px: Math.round(px * 10) / 10, text: t.slice(0, 30), element: key(el) })
  }
  const targets = []
  for (const el of root.querySelectorAll('button, a[href], select, summary, [role=button], [role=switch], [role=tab], input:not([type=hidden])')) {
    if (!visible(el)) continue
    const r = el.getBoundingClientRect()
    if (r.height < minimum) targets.push({ height: Math.round(r.height * 10) / 10, width: Math.round(r.width), name: (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 30), element: key(el) })
  }
  return { texts, targets }
}

/** Emulated high contrast: what the children of each `[role=meter]` (zones and marks) actually paint. */
export function barsPainting() {
  const probe = (value) => {
    const d = document.createElement('div')
    d.style.backgroundColor = value
    document.body.appendChild(d)
    const c = getComputedStyle(d).backgroundColor
    d.remove()
    return c
  }
  const canvas = probe('Canvas')
  const canvasTextColor = probe('CanvasText')
  const gauges = [...document.querySelectorAll("[role='meter']")]
  const marks = { n: 0, bad: 0 }
  const zones = { n: 0, bad: 0 }
  const examples = []
  for (const m of gauges)
    for (const child of m.children) {
      const e = getComputedStyle(child)
      if (child.getAttribute('aria-hidden') === 'true') {
        marks.n++
        if (e.backgroundColor !== canvasTextColor) {
          marks.bad++
          examples.push(`mark ${e.backgroundColor}`)
        }
      } else if (/bg-zone-/.test(child.className)) {
        zones.n++
        const paints = e.backgroundImage !== 'none' || e.backgroundColor !== canvas
        if (!paints) {
          zones.bad++
          examples.push(`zone ${child.className.slice(0, 40)}`)
        }
      }
    }
  return { gauges: gauges.length, canvas, canvasTextColor, marks, zones, examples: examples.slice(0, 5), forced: typeof matchMedia === 'function' ? matchMedia('(forced-colors: active)').matches : false }
}

/** The box of the out-of-range value notice, that of its control and the width of that setting's slider. */
export function errorBoxes(preference) {
  const row = document.querySelector(`[data-sensitivity="${preference}"]`)
  const alert = row?.querySelector('[role=alert]')
  if (!row || !alert) return null
  const control = alert.parentElement.getBoundingClientRect()
  const a = alert.getBoundingClientRect()
  return {
    inside: a.left >= control.left - 1 && a.right <= control.right + 1,
    alert: `${Math.round(a.width)}×${Math.round(a.height)}`,
    control: Math.round(control.width),
    slider: Math.round(row.querySelector('input[type=range]').getBoundingClientRect().width),
  }
}

/** The positions (top and height) of the buttons with those texts, plus the scroll of `main` and the notice region. */
export function positions(texts) {
  const buttons = {}
  for (const t of texts) {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith(t))
    buttons[t] = b ? Math.round(b.getBoundingClientRect().top * 10) / 10 : null
  }
  const region = document.querySelector('[data-region="notices"]')
  const card = region?.firstElementChild
  return {
    buttons,
    mainScroll: document.querySelector('main')?.scrollTop ?? 0,
    notice: !!region && region.textContent.trim() !== '',
    regionPosition: region ? getComputedStyle(region).position : null,
    cardTop: card ? Math.round(card.getBoundingClientRect().top) : null,
  }
}

const buttonByText = (t, inside = 'document') => `[...${inside}.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith(${JSON.stringify(t)}))`

// ---------------------------------------------------------------------------------------------------------------------------------
// Session: the minimum the steps use. The real one talks CDP to the window; the tests replace it with one over jsdom.
// ---------------------------------------------------------------------------------------------------------------------------------

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** Sets the root font (`px`, for example '24px') or removes it, and signals with a `resize` as the browser does. */
async function setRootFontSize(s, px) {
  await s.ev(
    `(()=>{const r=document.documentElement;const v=${px === null ? 'null' : JSON.stringify(px)};if(v===null&&!r.style.fontSize)return 0;if(v===null)r.style.removeProperty('font-size');else r.style.fontSize=v;window.dispatchEvent(new Event('resize'));return 1})()`,
  )
}

/** Applies the large font by one of the two methods and leaves the other at its factory value. */
export async function applyFontSize(s, method, text) {
  if (method === 'A') {
    await s.setFontSizes(16, 13)
    await setRootFontSize(s, text === 1 ? null : `${Math.round(16 * text)}px`)
  } else {
    await setRootFontSize(s, null)
    await s.setFontSizes(Math.round(16 * text), Math.round(13 * text))
  }
}

/** Waits until an expression is true, checking every 100 ms (returns whether it was). Counts steps and not clock time, so that it works the same in a dry run. */
async function until(s, expression, ms = 8000) {
  for (let t = 0; t <= ms; t += 100) {
    try {
      if (await s.ev(expression)) return true
    } catch {
      // the page may be changing: retry
    }
    await s.wait(100)
  }
  return false
}

const pressButton = (s, text, inside = 'document') => s.ev(`(()=>{const b=${buttonByText(text, inside)};if(!b)return false;b.click();return true})()`)

/** Goes to a screen through the sidebar (the texts stay in the DOM even if the bar is folded to icons). */
async function goTo(s, screen) {
  const ok = await pressButton(s, screen, `document.querySelector('nav[aria-label=${JSON.stringify(SEARCHED_TEXTS.nav)}]')`)
  if (!ok) throw new Error(`there is no «${screen}» button in the sidebar`)
  await s.wait(400)
}

/** Opens a game's profile (from "Juegos") and leaves the editor in view; waits until there are no notices. */
export async function openProfile(s, game) {
  if (!(await until(s, `document.querySelector('aside')!==null`, 20000))) throw new Error('the window has not painted the sidebar')
  await goTo(s, 'Juegos')
  if (!(await until(s, `document.body.textContent.includes(${JSON.stringify(game)})`, 10000))) throw new Error(`the game «${game}» does not appear`)
  await s.ev(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes(${JSON.stringify(game)}));if(b)b.click();return !!b})()`)
  if (!(await until(s, `document.querySelector('#controller-title')!==null`, 10000))) throw new Error(`the profile of «${game}» did not open in the editor`)
  await until(s, NO_NOTICE, 10000)
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The matrix
// ---------------------------------------------------------------------------------------------------------------------------------

const MEASUREMENT_EXPRESSION = `(()=>{const d=(${reviewLayout})();const b=(${barMeasurements})();const h=document.querySelector('h1');const m=document.querySelector('main');return {h1:h?h.textContent:'',d,b,mainCH:m?m.clientHeight:0,mainSH:m?m.scrollHeight:0}})()`

/** One combination already set: `readings` consecutive readings (the simulated signal changes every frame) and keeps the worst value of each counter. */
export async function measureCombination(s, c, readings = 2) {
  await until(s, NO_NOTICE, 10000)
  const row = {
    method: c.method,
    screen: c.screen,
    text: c.text,
    physical: c.physical,
    scale: c.scale,
    cssWindow: `${c.w}x${c.h}`,
    overlaps: 0,
    overflows: 0,
    outside: 0,
    scrolling: 0,
    scrollH: false,
    asideScrolls: false,
    asideHorizontal: false,
    lastButtonTruncated: false,
    lastButtonOverhang: 0,
    scrolled: [],
    rootFontSize: 0,
    mainCH: 0,
    mainSH: 0,
    detail: [],
  }
  const detail = new Set()
  for (let i = 0; i < readings; i++) {
    const r = await s.ev(MEASUREMENT_EXPRESSION)
    const { d, b } = r
    row.overlaps = Math.max(row.overlaps, d.nOverlaps)
    row.overflows = Math.max(row.overflows, d.nOverflows)
    row.outside = Math.max(row.outside, d.nOutside)
    row.scrolling = Math.max(row.scrolling, d.nScrolling)
    row.scrollH ||= !!(d.page.doc || d.page.main)
    row.asideScrolls ||= b.asideScrolls
    row.asideHorizontal ||= b.asideHorizontal
    row.lastButtonTruncated ||= b.lastButtonTruncated
    row.lastButtonOverhang = Math.max(row.lastButtonOverhang, b.lastButtonOverhang)
    for (const e of b.scrolled) if (!row.scrolled.includes(e)) row.scrolled.push(e)
    row.rootFontSize = b.rootFontSize
    row.mainCH = r.mainCH
    row.mainSH = r.mainSH
    for (const x of d.overlaps) detail.add(`«${x.a.text}» and «${x.b.text}» overlap (${x.width}×${x.height} px)`)
    for (const x of d.overflows) detail.add(`«${x.text}» does not fit (${x.content} > ${x.box} px)`)
    for (const x of d.outside) detail.add(`«${x.text}» spills out of its card`)
    for (const x of d.scrolling) detail.add(`scrolls sideways inside «${x.card}» (${x.content} > ${x.box} px in ${x.element})`)
    if (b.asideHorizontal) detail.add('the sidebar has a horizontal scrollbar')
    if (b.lastButtonTruncated) detail.add(`the last button of the bar is cut off (${b.lastButtonOverhang} px)`)
    for (const e of b.scrolled) detail.add(`«${e}» was scrolled by script`)
    if (i < readings - 1) await s.wait(250)
  }
  row.detail = [...detail].slice(0, 6)
  return row
}

/** Walks the matrix of a method: 180 combinations (or those `filter` leaves). `onAdvance(i, n, row)` is called after each one. */
export async function walkMatrix(s, method, { filter, readings = 2, onAdvance } = {}) {
  const all = combinations(method, filter)
  const rows = []
  let screen = null
  let text = null
  for (const [i, c] of all.entries()) {
    if (c.screen !== screen) {
      screen = c.screen
      text = null
      await goTo(s, screen)
    }
    if (c.text !== text) {
      text = c.text
      await applyFontSize(s, method, text)
    }
    await s.viewport(c.w, c.h, c.scale)
    await s.wait(160)
    const row = await measureCombination(s, c, readings)
    rows.push(row)
    onAdvance?.(i + 1, all.length, row)
  }
  await applyFontSize(s, method, 1)
  await s.removeViewport()
  return rows
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The separate tests
// ---------------------------------------------------------------------------------------------------------------------------------

const test = (id, name, ok, detail, data) => ({ id, name, ok: !!ok, detail, data })

/** G-01: Tab to the diagnostic report button with the font at 200 %, and the wheel over the bar. */
export async function testG01(s, method) {
  const rows = []
  for (const [w, h, esc] of [
    [911, 600, 1.5],
    [1366, 688, 1],
  ]) {
    await goTo(s, 'Mando')
    await applyFontSize(s, method, 2)
    await s.viewport(w, h, esc)
    await s.wait(300)
    await s.ev(`(()=>{document.activeElement&&document.activeElement.blur();const a=document.querySelector('aside');a.scrollTop=0;for(let e=a.parentElement;e;e=e.parentElement)e.scrollTop=0;return 1})()`)
    // The walk starts at the top of the page, as after opening the app. `blur()` alone is not enough: WebView2 (Chromium)
    // goes on from the element that lost the focus (its «sequential focus navigation starting point»), and changing to
    // «Mando» leaves the focus on its title, so the 20 Tabs went through the whole screen (14 controls since the firmware
    // and LED ones), the page and the skip link, and the report was the 22nd (2026-12-05). Giving the focus to the
    // `body` for a moment moves that point to the top; from there the report is the 7th.
    await s.ev(`(()=>{const b=document.body;b.tabIndex=-1;b.focus({preventScroll:true});b.removeAttribute('tabindex');return 1})()`)
    const steps = []
    let reached = false
    for (let i = 1; i <= 20 && !reached; i++) {
      await s.key('Tab')
      await s.wait(120)
      const e = await s.ev(`(${focusState})()`)
      steps.push(e)
      reached = e.isLast
    }
    const end = steps[steps.length - 1] ?? {}
    const withoutScroll = steps.every((p) => p.scrolled.length === 0)
    // The wheel over the bar: if it scrolls, ONLY it must have scrolled.
    await s.wheel(30, Math.round(h / 2), 400)
    await s.wait(300)
    const wheel = await s.ev(`(${focusState})()`)
    rows.push({
      win: `${w}x${h}@${esc}`,
      stepsToButton: steps.length,
      reached,
      buttonInside: !!end.inside,
      withoutScrolling: withoutScroll,
      noHorizontalBar: !steps.some((p) => p.asideHorizontal),
      wheelOnlyBar: wheel.scrolled.length === 0,
    })
  }
  await applyFontSize(s, method, 1)
  await s.removeViewport()
  const bad = rows.filter((f) => !(f.reached && f.buttonInside && f.withoutScrolling && f.noHorizontalBar && f.wheelOnlyBar))
  return test(
    'G-01',
    `Tab to the diagnostic report with the font at 200 % (method ${method})`,
    bad.length === 0,
    bad.map((f) => `${f.win}: ${JSON.stringify(f)}`).join(' | '),
    rows,
  )
}

/** G-03: "999" typed in the soft-sip threshold field; the notice overlaps nothing. */
export async function testG03(s, method) {
  const PREF = 'sip_threshold_soft'
  const field = `[data-sensitivity="${PREF}"] input:not([type=range])`
  const type = async (text) => {
    await s.ev(`(()=>{const i=document.querySelector(${JSON.stringify(field)});if(!i)return false;i.scrollIntoView({block:'center'});i.focus();i.select();return true})()`)
    await s.typeText(text)
    await s.key('Enter')
  }
  await goTo(s, 'Editor')
  const rows = []
  for (const text of TEXTS) {
    await applyFontSize(s, method, text)
    for (const width of [900, 1100, 1400]) {
      await s.viewport(width, 760, 1)
      await s.wait(300)
      const before = await s.ev(`(()=>{const i=document.querySelector(${JSON.stringify(field)});return i?i.value:null})()`)
      if (before === null) {
        rows.push({ text, width, error: 'no field' })
        continue
      }
      await type('999')
      const exited = await until(s, `document.querySelector('[data-sensitivity="${PREF}"] [role=alert]')!==null`, 5000)
      const m = await s.ev(`(()=>{const d=(${reviewLayout})("section:has([data-sensitivity])");return {s:d.nOverlaps,d:d.nOverflows,f:d.nOutside,x:[...d.overlaps.map(x=>"«"+x.a.text+"» and «"+x.b.text+"» overlap"),...d.overflows.map(x=>"«"+x.text+"» does not fit")].slice(0,2)}})()`)
      const box = await s.ev(`(${errorBoxes})(${JSON.stringify(PREF)})`)
      await type(before)
      await until(s, `document.querySelector('[data-sensitivity="${PREF}"] [role=alert]')===null`, 3000)
      rows.push({ text, width, exited, overlaps: m.s, overflows: m.d, outside: m.f, detail: m.x, ...box })
    }
  }
  await applyFontSize(s, method, 1)
  await s.removeViewport()
  const bad = rows.filter((f) => f.error || !f.exited || f.overlaps + f.overflows + f.outside > 0 || !f.inside || f.slider < 120)
  return test(
    'G-03',
    `an out-of-range value typed in the field (method ${method}, font 100/150/200 %, 900/1100/1400 px)`,
    bad.length === 0,
    bad.map((f) => `font ${f.text} at ${f.width}: ${f.error ?? `notice ${f.alert} in a control of ${f.control}, slider ${f.slider}, overlapped ${f.overlaps}, outside ${f.outside}, inside ${f.inside}, appeared ${f.exited}`}`).join(' | '),
    rows,
  )
}

/** G-10: the "Poner a cero" notice moves nothing. */
export async function testG10(s) {
  await applyFontSize(s, 'A', 1)
  await s.viewport(1366, 688, 1)
  await goTo(s, 'Mando')
  await until(s, NO_NOTICE, 10000)
  const which = [SEARCHED_TEXTS.calibrate, SEARCHED_TEXTS.zero]
  const before = await s.ev(`(${positions})(${JSON.stringify(which)})`)
  if (!(await pressButton(s, SEARCHED_TEXTS.zero))) return test('G-10', 'the «Poner a cero» notice moves nothing', false, 'there is no «Poner a cero» button', { before })
  const samples = []
  let previous = 0
  for (const t of [0.2, 2, 4, 6, 7.5, 8.5, 9.5]) {
    await s.wait(Math.round((t - previous) * 1000))
    previous = t
    const p = await s.ev(`(${positions})(${JSON.stringify(which)})`)
    const jump = Math.max(...which.map((q) => Math.abs((p.buttons[q] ?? 0) - (before.buttons[q] ?? 0))))
    samples.push({ t, notice: p.notice, jump, mainScroll: p.mainScroll, regionPosition: p.regionPosition })
  }
  const seen = samples.some((m) => m.notice)
  const maxJump = Math.max(...samples.map((m) => m.jump))
  const absolute = samples.filter((m) => m.notice).every((m) => m.regionPosition === 'absolute')
  await s.removeViewport()
  return test(
    'G-10',
    'the «Poner a cero» notice moves nothing (+0.2 to +9.5 s)',
    seen && maxJump <= 1 && absolute,
    seen ? `maximum jump ${maxJump} px, region ${absolute ? 'overlaid' : 'IN THE FLOW'}` : 'the notice was not seen',
    { before, samples },
  )
}

/** G-08: emulated high contrast; the pressure bars still have zones and marks. */
export async function testG08(s, folder) {
  await applyFontSize(s, 'A', 1)
  await s.viewport(1366, 688, 1)
  await goTo(s, 'Mando')
  await s.forcedColors(true)
  await s.wait(500)
  const r = await s.ev(`(${barsPainting})()`)
  if (folder) await s.capture(join(folder, 'G-08-high-contrast-controller.png'))
  await s.forcedColors(false)
  await s.removeViewport()
  const ok = r.gauges > 0 && r.marks.n > 0 && r.zones.n > 0 && r.marks.bad === 0 && r.zones.bad === 0
  return test('G-08', 'high contrast: the pressure bars keep their zones and marks', ok, `gauges ${r.gauges}, marks ${r.marks.bad}/${r.marks.n} bad, zones ${r.zones.bad}/${r.zones.n} bad, forced ${r.forced}${r.examples.length ? `: ${r.examples.join('; ')}` : ''}`, r)
}

/** The editor's drawing card: where gestures are edited (the mouthpiece's cards and the panel of the chosen part). */
const DRAWING_CARD = 'section[aria-labelledby="controller-title"]'

/**
 * Leaves the editor on the mouthpiece drawing with the centre tube's panel open. The toggle's first button is the mouthpiece
 * (found by position, so it does not depend on the language); the card's title button opens the panel of its part.
 */
async function openCentrePanel(s) {
  await s.ev(`(()=>{const b=document.querySelectorAll('#controller-title ~ [role=group] button')[0];if(b&&b.getAttribute('aria-pressed')!=='true')b.click();return !!b})()`)
  await until(s, `document.querySelector('[data-region="device-map"] [data-part="center"]')!==null`, 5000)
  await s.ev(`(()=>{if(document.querySelector('section[aria-labelledby="part-detail"]'))return true;const b=document.querySelector('[data-part="center"] > button');if(b)b.click();return !!b})()`)
  return until(s, `document.querySelector('section[aria-labelledby="part-detail"]')!==null`, 5000)
}

/** G-14 and G-18: small text and targets, on each screen (information) and in the card where gestures are edited (target). */
export async function testG14AndG18(s) {
  await applyFontSize(s, 'A', 1)
  await s.viewport(1366, 688, 1)
  const byScreen = {}
  for (const screen of SCREENS) {
    await goTo(s, screen)
    byScreen[screen] = await s.ev(`(${sizeScan})(null,12,24)`)
  }
  await goTo(s, 'Editor')
  const withPanel = await openCentrePanel(s)
  const root = await s.ev(`Number.parseFloat(getComputedStyle(document.documentElement).fontSize)`)
  const card = await s.ev(`(${sizeScan})(${JSON.stringify(DRAWING_CARD)},12,${2 * root - 0.5})`)
  const info = Object.fromEntries(Object.entries(byScreen).map(([p, v]) => [p, { textsUnder12px: v.texts.length, targetsUnder24px: v.targets.length, examples: v.texts.slice(0, 3).map((t) => `${t.px}px «${t.text}»`) }]))
  await s.removeViewport()
  return [
    test('G-14', 'no text under 12 px in the drawing card, with a part panel open', withPanel && card.texts.length === 0, card.texts.slice(0, 3).map((t) => `${t.px}px «${t.text}» (${t.element})`).join('; '), { card: card.texts, rest: info }),
    test('G-18', 'no target under 2 rem tall in the drawing card, with a part panel open', withPanel && card.targets.length === 0, card.targets.slice(0, 3).map((o) => `${o.height}px «${o.name}» (${o.element})`).join('; '), { card: card.targets, rest: info }),
  ]
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------------------------------------------------------------

/** The whole script on an already open session. Returns `{ rows, tests }`. */
export async function execute(s, options = {}) {
  const o = { methods: METHODS, game: 'Disco Elysium', readings: 2, only: null, filter: undefined, folder: null, log: () => {}, ...options }
  await openProfile(s, o.game)
  const rows = []
  const tests = []
  if (o.only !== 'tests') {
    for (const method of o.methods) {
      o.log(`matrix, method ${method}…`)
      rows.push(...(await walkMatrix(s, method, { filter: o.filter, readings: o.readings, onAdvance: (i, n) => i % 25 === 0 && o.log(`  ${method} ${i}/${n}`) })))
    }
  }
  if (o.only !== 'matrix') {
    const safely = async (id, name, f) => {
      try {
        const r = await f()
        tests.push(...[r].flat())
      } catch (e) {
        tests.push(test(id, name, false, `exception: ${e.message}`))
      }
    }
    for (const method of o.methods) {
      o.log(`tests G-01 and G-03, method ${method}…`)
      await safely('G-01', `Tab to the report (method ${method})`, () => testG01(s, method))
      await safely('G-03', `typed value out of range (method ${method})`, () => testG03(s, method))
    }
    o.log('tests G-10, G-08, G-14 and G-18…')
    await safely('G-10', 'the notice moves nothing', () => testG10(s))
    await safely('G-08', 'high contrast', () => testG08(s, o.folder))
    await safely('G-14/G-18', 'small text and targets', () => testG14AndG18(s))
  }
  return { rows, tests }
}

/** The command-line arguments. */
export function readArguments(argv) {
  const o = { dryRun: false, exe: process.env.CONFIGURATOR_EXE ?? null, out: null, methods: METHODS, texts: null, readings: 2, game: 'Disco Elysium', only: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const value = () => {
      if (i + 1 >= argv.length) throw new Error(`missing value for ${a}`)
      return argv[++i]
    }
    if (a === '--dry-run') o.dryRun = true
    else if (a === '--exe') o.exe = value()
    else if (a === '--out') o.out = value()
    else if (a === '--methods') o.methods = value().split(',').map((x) => x.trim().toUpperCase())
    else if (a === '--texts') o.texts = value().split(',').map(Number)
    else if (a === '--readings') o.readings = Number(value())
    else if (a === '--game') o.game = value()
    else if (a === '--only') o.only = value()
    else throw new Error(`unknown argument: ${a}`)
  }
  for (const m of o.methods) if (!METHODS.includes(m)) throw new Error(`unknown method: ${m} (A or B)`)
  if (o.texts?.some((t) => !TEXTS.includes(t))) throw new Error(`possible font sizes: ${TEXTS.join(', ')}`)
  if (o.only && !['matrix', 'tests'].includes(o.only)) throw new Error('--only is matrix or tests')
  if (!(o.readings >= 1)) throw new Error('--readings must be 1 or more')
  return o
}

/** The plan, without opening anything. */
export function plan(o) {
  const filter = o.texts ? { texts: o.texts } : undefined
  const lines = [`Size matrix plan (${o.dryRun ? 'dry run: nothing is opened' : 'with the window'})`]
  for (const m of o.methods) {
    const all = combinations(m, filter)
    lines.push(`  method ${m} — ${METHOD_NAME[m]}: ${all.length} combinations (${all.length / (o.texts ?? TEXTS).length} per font size)`)
  }
  lines.push(`  screens: ${SCREENS.join(', ')}`, `  monitors: ${PHYSICAL_SIZES.map(([w, h]) => `${w}×${h}`).join(', ')}; scales: ${SCALES.map((e) => `${e * 100} %`).join(', ')}; font: ${TEXTS.map((t) => `${t * 100} %`).join(', ')}`)
  lines.push('  baseline 9f0b9a5 (failing, V6 criterion):', ...Object.entries(BASELINE).map(([m, v]) => `    method ${m}: ${Object.entries(v).sort((x, y) => Number(x[0]) - Number(y[0])).map(([t, n]) => `${Math.round(Number(t) * 100)} % → ${n}/75`).join(', ')}`))
  lines.push('  separate tests: G-01 (Tab and wheel), G-03 (provoked error), G-10 (notice and position), G-08 (high contrast), G-14 and G-18 (sizes)')
  return lines.join('\n')
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The real session: launch the exe and talk to it over CDP
// ---------------------------------------------------------------------------------------------------------------------------------

function configuratorProcesses() {
  const r = execFileSync('powershell', ['-NoProfile', '-Command', '(Get-Process qpe -ErrorAction SilentlyContinue | Measure-Object).Count'], { encoding: 'utf8' })
  return Number(r.trim())
}

function freePort() {
  return new Promise((res, rej) => {
    const srv = createServer()
    srv.on('error', rej)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => res(port))
    })
  })
}

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    ws.addEventListener('close', () => {
      for (const { rej } of this.pending.values()) rej(new Error('the window closed'))
      this.pending.clear()
    })
    ws.addEventListener('message', (m) => {
      const d = JSON.parse(m.data)
      if (d.id && this.pending.has(d.id)) {
        const { res, rej } = this.pending.get(d.id)
        this.pending.delete(d.id)
        if (d.error) rej(new Error(d.error.message))
        else res(d.result)
      }
    })
  }

  send(method, params = {}) {
    return new Promise((res, rej) => {
      const n = ++this.id
      this.pending.set(n, { res, rej })
      this.ws.send(JSON.stringify({ id: n, method, params }))
    })
  }
}

function killPid(pid) {
  try {
    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 15000 })
  } catch {
    // it was no longer there
  }
}

/** Launches the exe in simulated mode and returns the session. Refuses to launch anything if another `qpe.exe` is already alive. */
export async function launch({ exe, folder }) {
  const alive = configuratorProcesses()
  if (alive !== 0) throw new Error(`there are ${alive} qpe.exe alive: nothing is launched (there can be only one)`)
  const data = join(folder, 'data')
  const wv = join(folder, 'wv')
  const profiles = join(folder, 'profiles')
  for (const d of [data, wv, profiles]) mkdirSync(d, { recursive: true })
  const port = await freePort()
  const child = spawn(exe, ['--simulated', '--profiles', profiles, '--data', data], {
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`, WEBVIEW2_USER_DATA_FOLDER: wv },
    stdio: 'ignore',
  })
  let exited = false
  child.on('exit', () => (exited = true))
  const end = Date.now() + 40000
  let cdp = null
  while (Date.now() < end && !cdp) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
      const page = list.find((t) => t.type === 'page' && !t.url.startsWith('about:'))
      if (page) {
        if (new URL(page.url).hostname !== 'tauri.localhost') throw new Error(`the page is not the application's: ${page.url}`)
        const ws = new WebSocket(page.webSocketDebuggerUrl)
        await new Promise((res, rej) => {
          ws.addEventListener('open', res, { once: true })
          ws.addEventListener('error', () => rej(new Error('ws')), { once: true })
        })
        cdp = new Cdp(ws)
      }
    } catch (e) {
      if (String(e.message).includes("is not the application's")) {
        killPid(child.pid)
        throw e
      }
    }
    if (!cdp) await wait(250)
  }
  if (!cdp) {
    killPid(child.pid)
    throw new Error('the window did not open DevTools')
  }
  await cdp.send('Runtime.enable')
  await cdp.send('Page.enable')
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  const key = async (key, shift = false) => {
    const vk = { Tab: 9, Enter: 13, Escape: 27 }[key] ?? key.toUpperCase().charCodeAt(0)
    const base = { key, code: key, windowsVirtualKeyCode: vk, modifiers: shift ? 8 : 0 }
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(key === 'Enter' ? { text: '\r' } : {}) })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
  }
  return {
    wait,
    async ev(expression) {
      const r = await cdp.send('Runtime.evaluate', { expression: expression, awaitPromise: true, returnByValue: true })
      if (r.exceptionDetails) throw new Error(`JS: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`)
      return r.result.value
    },
    viewport: (width, height, scale) => cdp.send('Emulation.setDeviceMetricsOverride', { width: width, height: height, deviceScaleFactor: scale, mobile: false }),
    removeViewport: () => cdp.send('Emulation.clearDeviceMetricsOverride'),
    setFontSizes: (standard, fixed) => cdp.send('Page.setFontSizes', { fontSizes: { standard: standard, fixed: fixed } }),
    forcedColors: (on) => cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: on ? 'active' : 'none' }] }),
    key,
    typeText: (text) => cdp.send('Input.insertText', { text: text }),
    wheel: (x, y, dy) => cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy }),
    async capture(path) {
      const r = await cdp.send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(path, Buffer.from(r.data, 'base64'))
    },
    async close() {
      try {
        cdp.ws.close()
      } catch {
        // already closed
      }
      if (!exited) killPid(child.pid)
      const limit = Date.now() + 8000
      while (!exited && Date.now() < limit) await wait(200)
    },
  }
}

async function main(argv) {
  const o = readArguments(argv)
  console.log(plan(o))
  if (o.dryRun) return 0
  if (!o.exe) throw new Error('missing --exe PATH\\qpe.exe (or the CONFIGURATOR_EXE variable)')
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const out = o.out ?? join(tmpdir(), `size-matrix-${stamp}`)
  mkdirSync(out, { recursive: true })
  const s = await launch({ exe: o.exe, folder: join(out, 'run') })
  try {
    const { rows, tests } = await execute(s, {
      methods: o.methods,
      game: o.game,
      readings: o.readings,
      only: o.only,
      filter: o.texts ? { texts: o.texts } : undefined,
      folder: out,
      log: (t) => console.error(t),
    })
    for (const m of o.methods) writeFileSync(join(out, `size-matrix-${m}.json`), JSON.stringify(rows.filter((f) => f.method === m), null, 1))
    writeFileSync(join(out, 'tests.json'), JSON.stringify(tests, null, 1))
    const { text, ok } = summaryText(rows, tests)
    writeFileSync(join(out, 'summary.txt'), text)
    console.log(text)
    console.log(`Output in ${out}`)
    return ok ? 0 : 1
  } finally {
    await s.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(e.stack ?? e)
      process.exit(2)
    },
  )
}
