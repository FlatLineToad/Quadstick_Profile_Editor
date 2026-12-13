// WCAG AA contrast, in light and dark:
// - the theme's color pairs (index.css): 4.5:1 for text and 3:1 for non-text
//   (control borders, focus, pressure bars, marks);
// - the text actually seen on the screens, with the classes each element carries: its color,
//   the background under it and the opacities of its ancestors (jsdom does not compute styles, so
//   the Tailwind classes are resolved here against the theme's colors);
// - and that nothing applies opacity to a text: opacity lightens the text and eats the contrast.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { SLOT_COLOR, textColor as colourOn } from '@/logic/slots'
import { chooseForSlot, openSlotMenu, openTree, openAdvanced, openAdvancedGroup, discardConfirming, makeAChange, goTo, mountApp, openStandalone, xboxDrawing, clickImport } from './helpers'

afterEach(() => cleanup())

// With a file path: in the jsdom environment, `URL` is jsdom's and `readFileSync` does not accept it.
const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'index.css'), 'utf8')

type Theme = Record<string, string>

function tokens(re: RegExp): Theme {
  const block = re.exec(css)
  if (!block) throw new Error(`cannot find the block ${re}`)
  return Object.fromEntries([...block[1].matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]))
}

const THEMES: Record<'light' | 'dark', Theme> = {
  light: tokens(/:root \{([\s\S]*?)\}/),
  dark: tokens(/prefers-color-scheme: dark\) \{\s*:root \{([\s\S]*?)\}/),
}

function channels(hex: string): number[] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
}

function luminance(hex: string): number {
  const [r, g, b] = channels(hex)
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

/** `up` with opacity `alpha` over `down`. */
function mix(up: string, down: string, alpha: number): string {
  const a = channels(up)
  const b = channels(down)
  return `#${a.map((v, i) => Math.round(v * alpha + b[i] * (1 - alpha)).toString(16).padStart(2, '0')).join('')}`
}

/** [foreground, background, minimum] */
const PAIRS: [string, string, number][] = [
  ['foreground', 'background', 4.5],
  ['foreground', 'card', 4.5],
  ['foreground', 'accent', 4.5],
  ['foreground', 'selection', 4.5],
  ['foreground', 'muted', 4.5],
  ['muted-foreground', 'background', 4.5],
  ['muted-foreground', 'card', 4.5],
  ['muted-foreground', 'muted', 4.5],
  ['muted-foreground', 'sidebar', 4.5],
  ['primary-foreground', 'primary', 4.5],
  ['primary-foreground', 'primary-hover', 4.5],
  ['primary', 'card', 4.5],
  ['primary', 'background', 4.5],
  ['destructive', 'card', 4.5],
  ['pending-text', 'pending-surface', 4.5],
  ['success-text', 'success-surface', 4.5],
  ['error-text', 'error-surface', 4.5],
  ['info-text', 'info-surface', 4.5],
  // The severity words of the review panel, on its background (`components/ReviewPanel.tsx`; «Nota» is muted-foreground).
  ['error-text', 'background', 4.5],
  ['pending-text', 'background', 4.5],
  ['input', 'card', 3],
  ['input', 'background', 3],
  ['ring', 'background', 3],
  ['ring', 'card', 3],
  ['sip', 'card', 3],
  ['puff', 'card', 3],
  ['sip', 'track', 3],
  ['puff', 'track', 3],
  ['brand', 'track', 3],
  ['pending-border', 'pending-surface', 3],
  // `active` is also text (the level under a pressure bar, «soplo fuerte», 12 px): 4.5, not the 3 of a fill.
  ['active', 'card', 4.5],
  ['active', 'background', 4.5],
  ['active-text', 'active', 4.5],
  ['brand', 'card', 3],
  // The controller map: one color per sensor (PS1 to PS4). Hard = solid fill with `on-s` on top; soft = tint with the
  // sensor color on top; and the sensor border against the card (3:1). `light` is the green the photo is lit with:
  // the photo does not change with the theme, so it is seen (3:1) over the light parts of the casing and over the black of the buttons.
  ...[1, 2, 3, 4].flatMap((n): [string, string, number][] => [
    ['on-s', `s${n}`, 4.5],
    [`s${n}`, `s${n}-f`, 4.5],
    [`s${n}`, 'card', 3],
  ]),
  ['light', 'card', 3],
]

describe('AA contrast of the theme', () => {
  for (const [theme, t] of Object.entries(THEMES)) {
    it(`${theme} theme`, () => {
      const failures = PAIRS.flatMap(([a, b, min]) => {
        expect(t[a], `${theme}: missing --${a}`).toBeDefined()
        expect(t[b], `${theme}: missing --${b}`).toBeDefined()
        const r = contrast(t[a], t[b])
        return r >= min ? [] : [`${a} on ${b}: ${r.toFixed(2)} < ${min}`]
      })
      expect(failures).toEqual([])
    })
  }
})

// The corners over the covers in Games (spec 2026-12-04 §5.2, `components/CoverCorners.tsx`). They are painted over the cover,
// not over the app's background, so their colours are the same in light and dark. The slot number is text (4.5:1); each
// diagonal line is a non-text mark that keeps the triangle apart from a cover of its own colour (3:1 against its triangle):
// light on the platform colours, dark on the slot yellow, where a light line could not stand out.
describe('AA contrast of the corners over the covers', () => {
  const PLATFORMS: Record<string, string> = { pc: '#7c3aed', ps5: '#0070d1', switch: '#e60012', xbox: '#107c10' }

  it('the platform colours are those of the design, and the same in light and dark', () => {
    for (const [code, hex] of Object.entries(PLATFORMS)) {
      expect(THEMES.light[`platform-${code}`]?.toLowerCase(), code).toBe(hex)
      expect(THEMES.dark[`platform-${code}`], `${code} is not redefined in dark`).toBeUndefined()
    }
    expect(THEMES.light['on-platform']?.toLowerCase()).toBe('#ffffff')
    expect(THEMES.dark['on-platform']).toBeUndefined()
  })

  it('the slot number is black and reaches 4.5:1 on the slot yellow', () => {
    expect(colourOn(SLOT_COLOR)).toBe('#000000')
    expect(contrast('#000000', SLOT_COLOR)).toBeGreaterThanOrEqual(4.5)
  })

  it('each diagonal line reaches 3:1 against its own triangle', () => {
    for (const code of Object.keys(PLATFORMS)) {
      const r = contrast(THEMES.light['on-platform'], THEMES.light[`platform-${code}`])
      expect(r, `${code}: ${r.toFixed(2)}`).toBeGreaterThanOrEqual(3)
    }
    // The slot triangle's line is the colour of its number.
    expect(contrast(colourOn(SLOT_COLOR), SLOT_COLOR)).toBeGreaterThanOrEqual(3)
  })
})

// ------------------------------------------------------- the actual classes, resolved

function classes(el: Element): string[] {
  return (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
}

/**
 * The class without its variant if it applies to this element now; `null` if not. Only `disabled:`
 * is resolved; the other variants (hover, focus, sizes…) do not change the resting color.
 */
function applied(el: Element, c: string): string | null {
  if (c.startsWith('[')) return null
  const parts = c.split(':')
  const base = parts.pop()!
  for (const v of parts) {
    if (v !== 'disabled' || !el.matches(':disabled')) return null
  }
  return base
}

/**
 * The color (with its alpha) of the class `prefijo-<color>` that rules on the element. A class with a
 * variant that applies (`disabled:` on a disabled element) beats any without a variant,
 * wherever it is in the attribute: Tailwind writes the variants later in the stylesheet. Between
 * two of the same kind, the last one.
 */
function classColor(el: Element, prefix: string, t: Theme): { color: string; alpha: number } | null {
  let normal: { color: string; alpha: number } | null = null
  let withVariant: { color: string; alpha: number } | null = null
  for (const c of classes(el)) {
    const base = applied(el, c)
    const m = base && new RegExp(`^${prefix}-([a-z0-9-]+?)(?:/(\\d+))?$`).exec(base)
    if (!m || !t[m[1]]) continue
    const color = { color: t[m[1]], alpha: m[2] ? Number(m[2]) / 100 : 1 }
    if (c.includes(':')) withVariant = color
    else normal = color
  }
  return withVariant ?? normal
}

const isSvg = (el: Element) => el.namespaceURI === 'http://www.w3.org/2000/svg'

/** Shape `shape` of a drawing contains the point where the text `text` starts. */
function below(shape: Element, text: Element): boolean {
  const n = (el: Element, a: string) => Number(el.getAttribute(a) ?? 0)
  const x = n(text, 'x')
  const y = n(text, 'y')
  switch (shape.tagName) {
    case 'circle':
      return Math.hypot(x - n(shape, 'cx'), y - n(shape, 'cy')) <= n(shape, 'r')
    case 'rect':
      return x >= n(shape, 'x') && x <= n(shape, 'x') + n(shape, 'width') && y >= n(shape, 'y') && y <= n(shape, 'y') + n(shape, 'height')
    case 'path':
      // The stick sectors: their arrow goes in the middle of the sector.
      return true
    default:
      return false
  }
}

/** The background under an element: the nearest `bg-*` (blended if translucent). */
function backgroundOf(el: Element | null, t: Theme): string {
  if (!el) return t.background
  if (isSvg(el) && el.tagName !== 'svg') {
    // In a drawing, what is under a text is the last filled shape before it, in the same
    // group, which contains it.
    for (let before = el.previousElementSibling; before; before = before.previousElementSibling) {
      const padding = classColor(before, 'fill', t)
      if (!padding || !below(before, el)) continue
      return padding.alpha >= 1 ? padding.color : mix(padding.color, backgroundOf(el.parentElement, t), padding.alpha)
    }
    return backgroundOf(el.parentElement, t)
  }
  const own = classColor(el, 'bg', t)
  if (own) return own.alpha >= 1 ? own.color : mix(own.color, backgroundOf(el.parentElement, t), own.alpha)
  return backgroundOf(el.parentElement, t)
}

/** The text color of an element: its `text-*` (or `fill-*` in a drawing), or the inherited one. */
function textColor(el: Element | null, t: Theme): { color: string; alpha: number } {
  for (let e = el; e; e = e.parentElement) {
    const c = classColor(e, isSvg(e) ? 'fill' : 'text', t)
    if (c) return c
    if (e.tagName === 'svg') break
  }
  return { color: t.foreground, alpha: 1 }
}

/** The product of the opacities of the element and its ancestors. */
function opacity(el: Element | null): number {
  let o = 1
  for (let e = el; e; e = e.parentElement) {
    for (const c of classes(e)) {
      const m = /^opacity-(\d+)$/.exec(applied(e, c) ?? '')
      if (m) o *= Number(m[1]) / 100
    }
  }
  return o
}

/** A text someone can see (not the screen readers' one nor that of a closed dropdown). */
function isVisible(el: Element): boolean {
  for (let e: Element | null = el; e; e = e.parentElement) {
    if (e.classList.contains('sr-only') || e.hasAttribute('hidden')) return false
    const parent = e.parentElement
    if (parent?.tagName === 'DETAILS' && !(parent as HTMLDetailsElement).open && e.tagName !== 'SUMMARY') return false
  }
  return true
}

interface Reading {
  text: string
  contrast: number
}

/** The contrast of each visible text inside `root`, with theme `t`. */
function contrasts(root: Element, t: Theme): Reading[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const readings: Reading[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement
    const text = n.textContent?.trim() ?? ''
    if (!el || !text || !isVisible(el)) continue
    const background = backgroundOf(el, t)
    const ahead = textColor(el, t)
    const seen = mix(ahead.color, background, ahead.alpha * opacity(el))
    readings.push({ text, contrast: contrast(seen, background) })
  }
  return readings
}

function failing(root: Element, where: string): string[] {
  return Object.entries(THEMES).flatMap(([name, t]) =>
    contrasts(root, t)
      .filter((l) => l.contrast < 4.5)
      .map((l) => `${where} (${name}): «${l.text}» ${l.contrast.toFixed(2)}:1`),
  )
}

function element(label: string, cls: string, text?: string): HTMLElement {
  const el = document.createElement(label)
  el.className = cls
  if (text) el.textContent = text
  return el
}

describe('the text that is seen, with the classes it carries', () => {
  it('a disabled: class wins on a disabled element even if it comes before the normal one', () => {
    for (const t of Object.values(THEMES)) {
      const button = element('button', 'disabled:bg-muted disabled:text-muted-foreground bg-primary text-primary-foreground')
      expect(classColor(button, 'bg', t)).toEqual({ color: t.primary, alpha: 1 })
      expect(classColor(button, 'text', t)).toEqual({ color: t['primary-foreground'], alpha: 1 })
      button.toggleAttribute('disabled', true)
      expect(classColor(button, 'bg', t)).toEqual({ color: t.muted, alpha: 1 })
      expect(classColor(button, 'text', t)).toEqual({ color: t['muted-foreground'], alpha: 1 })
      // Without the normal class, the disabled one: alone it does not apply to an active element.
      const only = element('button', 'disabled:bg-muted')
      expect(classColor(only, 'bg', t)).toBeNull()
    }
  })

  it('«Save» disabled is measured with its disabled colour (grey on grey), not with the active one', async () => {
    const { user } = await mountApp()
    await openTree(user) // without an open profile the bar does not show up in Games
    const save = screen.getByRole('button', { name: es.changesBar.save })
    expect(save).toBeDisabled()
    for (const [name, t] of Object.entries(THEMES)) {
      expect(classColor(save, 'bg', t), name).toEqual({ color: t.muted, alpha: 1 })
      expect(textColor(save, t), name).toEqual({ color: t['muted-foreground'], alpha: 1 })
      const reading = contrasts(save, t).find((l) => l.text === es.changesBar.save)
      expect(reading, name).toBeDefined()
      expect(reading!.contrast, name).toBeCloseTo(contrast(t['muted-foreground'], t.muted), 5)
      expect(reading!.contrast, name).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('the check sees a text that falls short because of the opacity of an ancestor', () => {
    const root = element('div', 'bg-card')
    const faint = element('p', 'opacity-60')
    faint.append(element('span', 'text-muted-foreground', 'faint'))
    root.append(faint, element('p', 'text-foreground', 'fine'))
    document.body.append(root)
    for (const t of Object.values(THEMES)) {
      const l = contrasts(root, t)
      expect(l.find((x) => x.text === 'faint')!.contrast).toBeLessThan(4.5)
      expect(l.find((x) => x.text === 'fine')!.contrast).toBeGreaterThan(4.5)
    }
    root.remove()
  })

  it('the sensors that are not fitted: their name, their tube and the «not fitted on this controller» text reach 4.5:1', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const live = screen.getByRole('region', { name: es.sensitivity.live })
    // The demo is the rev04b board: PS3 and PS4 are not mounted.
    expect(within(live).getAllByText(es.live.notMounted)).toHaveLength(2)
    expect(failing(live, 'Editor, live pressure')).toEqual([])

    await goTo(user, es.nav.controller)
    await screen.findByRole('heading', { level: 1, name: es.controller.title })
    expect(within(document.querySelector('main')!).getAllByText(es.live.notMounted)).toHaveLength(2)
    expect(failing(document.querySelector('main')!, 'Controller')).toEqual([])
  })

  it('the whole window, on the four screens (with «Save» and «Discard» disabled)', async () => {
    const { user } = await mountApp()
    await screen.findByRole('heading', { level: 1, name: es.games.title })
    const failures = failing(document.body, 'Games')
    await openTree(user)
    expect(screen.getByRole('button', { name: es.changesBar.save })).toBeDisabled()
    failures.push(...failing(document.body, 'Editor'))
    await goTo(user, es.nav.controller)
    failures.push(...failing(document.body, 'Controller'))
    await goTo(user, es.nav.games)
    failures.push(...failing(document.body, 'Import and export'))
    expect(failures).toEqual([])
  })
})

describe('Games with a controller with slots', () => {
  it('The slot tiles, a slot menu with its options, the note of the unsaved slots and the screen with no controller reach 4.5:1', async () => {
    const { user, demo } = await mountApp({ slots: true })
    const tree = await screen.findByRole('region', { name: es.slots.controller.title })
    await chooseForSlot(user, 3, 'Puff tests')
    await screen.findByText(es.slots.pending)
    await openSlotMenu(user, 2)
    const failures = failing(document.body, 'Games with slots')
    await user.keyboard('{Escape}')
    act(() => demo.setState('searching'))
    await waitFor(() => expect(tree).not.toBeInTheDocument())
    failures.push(...failing(document.body, 'Games with no controller'))
    expect(failures).toEqual([])
  })
})

describe('Games and Controller with a controller with slots', () => {
  it('«On the controller» (with the active one and an unsaved one) in Games and the side tube gesture in Controller reach 4.5:1', async () => {
    const { user } = await mountApp({ slots: true })
    await screen.findByRole('region', { name: es.slots.controller.title })
    await chooseForSlot(user, 3, 'Puff tests')
    await screen.findByText(es.slots.pending)
    const failures = failing(document.body, 'On the controller in Games')
    await goTo(user, es.nav.controller)
    await screen.findByRole('region', { name: es.slots.gesture.title })
    failures.push(...failing(document.body, 'Controller with slots'))
    expect(failures).toEqual([])
  })
})

describe('the active slot of the controller and the slot of the profile in the Editor', () => {
  it('the active-slot bar of the controller (Games with no profile) and the «Slot n» / «no slot» chip of the Editor reach 4.5:1', async () => {
    const { user } = await mountApp({ slots: true })
    await screen.findByRole('region', { name: es.slots.bar.region })
    const failures = failing(document.body, 'active slot bar')
    await openTree(user)
    await waitFor(() => expect(document.querySelector('[data-region="editor-slot"]')).not.toBeNull())
    failures.push(...failing(document.body, 'Editor with a slot'))
    await openStandalone(user, 'Puff tests')
    await waitFor(() => expect(document.querySelector('[data-region="editor-slot"]')).toHaveTextContent(es.slots.noSlot))
    failures.push(...failing(document.body, 'Editor with no slot'))
    expect(failures).toEqual([])
  })
})

describe('the «Profiles folder» section', () => {
  it('all its texts reach 4.5:1: the factory one, the chosen one (with its note) and the fixed ones', async () => {
    const { user } = await mountApp()
    await goTo(user, es.nav.games)
    const section = async () => within(await screen.findByRole('region', { name: es.profilesFolder.title }))
    await (await section()).findByText(/Profiles$/)
    const region = () => screen.getByRole('region', { name: es.profilesFolder.title })
    const failures = failing(region(), 'factory folder')
    await user.click(within(region()).getByRole('button', { name: es.profilesFolder.change }))
    await within(region()).findByText(es.profilesFolder.origin.setting)
    expect(within(region()).getByText(/se quedan donde estaban/)).toBeVisible()
    failures.push(...failing(region(), 'chosen folder, with the note'))
    cleanup()

    for (const origin of ['argument', 'environment'] as const) {
      const locked = await mountApp({}, (p) => p.demo.setFolder(origin))
      await goTo(locked.user, es.nav.games)
      await within(await screen.findByRole('region', { name: es.profilesFolder.title })).findByText(es.profilesFolder.origin[origin])
      expect(within(region()).getByRole('button', { name: es.profilesFolder.change })).toBeDisabled()
      failures.push(...failing(region(), `fixed folder (${origin})`))
      cleanup()
    }

    // With the saved-choice notice (damaged settings, or covered by --profiles).
    for (const [title, text, data, before] of [
      ['damaged settings', 'No se pudo leer la elección de carpeta guardada (fichero de ajustes dañado o de otra versión); se usa la carpeta de fábrica.', { code: 'unreadable', default_used: true }, undefined],
      ['overridden choice', 'La elección guardada es C:\\Quad\\Profiles; no se usa ahora porque quien instaló la app fijó otra carpeta.', { code: 'not_used', path: 'C:\\Quad\\Profiles' }, 'argument' as const],
    ] as const) {
      const withNotice = await mountApp({}, (p) => {
        if (before) p.demo.setFolder(before)
        p.demo.setFolderNotice(data)
      })
      await goTo(withNotice.user, es.nav.games)
      await within(await screen.findByRole('region', { name: es.profilesFolder.title })).findByText(text)
      failures.push(...failing(region(), `folder with a notice (${title})`))
      cleanup()
    }

    // With unsaved changes the button is also disabled, with its reason.
    const withIt = await mountApp()
    await openTree(withIt.user)
    await makeAChange(withIt.user)
    await goTo(withIt.user, es.nav.games)
    await within(await screen.findByRole('region', { name: es.profilesFolder.title })).findByText(es.profilesFolder.reasonChanges)
    failures.push(...failing(region(), 'folder with unsaved changes'))
    expect(failures).toEqual([])
  })
})

describe('the sensitivity block', () => {
  it('all its texts reach 4.5:1 in light and in dark: inherited, own, overridden, with a bad row and in the controller scope', async () => {
    const { user, demo, store } = await mountApp()
    await openTree(user)
    const block = () => screen.getByRole('region', { name: /^(Sensibilidad|Sensibilidad del mando)$/ })
    const field = (n: string) => document.querySelector<HTMLInputElement>(`[data-sensitivity="${n}"] input[type="text"]`)!
    const failures = failing(block(), 'Sensitivity, everything inherited from the controller')
    // An own value (with «Restablecer»), a bad row in its own row and another with no own row.
    await user.clear(field('sip_threshold_soft'))
    await user.type(field('sip_threshold_soft'), '12{Enter}')
    await user.clear(field('puff_threshold_soft'))
    await user.type(field('puff_threshold_soft'), '15{Enter}')
    await waitFor(() => expect(within(block()).getAllByRole('button', { name: /^Restablecer/ })).toHaveLength(2))
    demo.setBadPrefRow('puff_threshold', 'abc')
    demo.setBadPrefRow('sip_puff_maximum', '500')
    await within(block()).findByText(es.sensitivity.block.problemsWithoutRowTitle)
    failures.push(...failing(block(), 'Sensitivity, with own values and bad rows'))
    // The controller's default value, with the controller having no own values: its note, and the one saying this game has its own.
    await act(() => store.getState().chooseSensitivityScope('controller'))
    demo.setState('searching')
    await within(block()).findByText(es.sensitivity.block.controllerNotConnected)
    await within(block()).findAllByText(/^Este juego usa el suyo \(/)
    failures.push(...failing(block(), 'Sensitivity, the controller at factory'))
    // And with one changed on the controller («Volver a fábrica»).
    await user.clear(field('sip_threshold'))
    await user.type(field('sip_threshold'), '50{Enter}')
    await waitFor(() => expect(within(block()).getByRole('button', { name: /^Volver a fábrica/ })).toBeInTheDocument())
    failures.push(...failing(block(), 'Sensitivity of the controller'))
    expect(failures).toEqual([])
  })
})

describe('nothing applies opacity to a text', () => {
  /** The elements with an opacity class (with or without a variant) that have text inside. */
  function opaqueWithText(): string[] {
    return [...document.body.querySelectorAll('[class*="opacity-"]')]
      .filter((el) => classes(el).some((c) => /(^|:)opacity-\d+$/.test(c)))
      .filter((el) => (el.textContent ?? '').trim() !== '')
      .map((el) => `<${el.tagName.toLowerCase()} class="${el.getAttribute('class')}">${el.textContent!.trim().slice(0, 40)}`)
  }

  it('on the four screens, with the buttons disabled and the gesture selector open', async () => {
    const { user, demo } = await mountApp()
    await screen.findByRole('heading', { level: 1, name: es.games.title })
    const seen = [...opaqueWithText()]

    await openTree(user)
    seen.push(...opaqueWithText())
    // A's gesture selector: the gesture A already activates comes out disabled.
    await user.click(xboxDrawing().querySelector('[data-output="guide"]')!)
    await user.click(within(screen.getByRole('region', { name: 'Botón Xbox' })).getByRole('button', { name: es.outputDetail.chooseGesture }))
    const selector = await screen.findByRole('dialog')
    seen.push(...opaqueWithText())
    await user.click(within(selector).getByRole('button', { name: es.gestureSelector.cancel }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await goTo(user, es.nav.controller)
    seen.push(...opaqueWithText())
    await act(async () => demo.setState('searching'))
    await screen.findByText(es.controllerNotice.searching.title)
    seen.push(...opaqueWithText())
    await act(async () => demo.setState('connected'))

    await goTo(user, es.nav.games)
    seen.push(...opaqueWithText())
    expect([...new Set(seen)]).toEqual([])
  })
})

describe('the «where the profile is» block (task 11e)', () => {
  it('all its texts and its button reach 4.5:1, in light and in dark, in the six cases', async () => {
    const m = await mountApp()
    await openTree(m.user)
    const block = () => document.querySelector<HTMLElement>('[data-region="profile-on-controller"]')!
    const failures: string[] = []
    const look = (where: string) => {
      expect(block()).not.toBeEmptyDOMElement()
      failures.push(...failing(block(), where))
    }
    look('another profile')
    for (const what of ['other_version', 'none', 'this', 'long'] as const) {
      await act(async () => m.demo.setSaved(what))
      await waitFor(() => expect(block()).not.toBeEmptyDOMElement())
      look(what)
    }
    await act(async () => m.demo.setSaved('other'))
    await m.user.click(await within(block()).findByRole('button', { name: es.onController.try }))
    await waitFor(() => expect(block()).toHaveTextContent(es.onController.trying))
    look('trying')
    expect(failures).toEqual([])
  })
})

describe('what is new in task 14b', () => {
  it('Advanced (groups open, marks, error), the notices and the import report reach 4.5:1', async () => {
    const { user, demo, store } = await mountApp()
    await openAdvanced(user)
    const failures = failing(document.body, 'Advanced, collapsed')
    for (const g of ['Joystick', 'Autocero']) await openAdvancedGroup(user, g)
    await openAdvancedGroup(user, 'Tubo izquierdo')
    await user.clear(screen.getByRole('textbox', { name: 'Zona muerta: valor' }))
    await user.type(screen.getByRole('textbox', { name: 'Zona muerta: valor' }), '0,4{Enter}')
    const soft = screen.getByRole('textbox', { name: 'Umbral suave del soplo del tubo izquierdo: valor' })
    await user.clear(soft)
    await user.type(soft, '40{Enter}')
    await screen.findByText(/tiene que quedar al menos 1 punto por debajo/)
    failures.push(...failing(document.body, 'Advanced, open, with marks and an error'))
    await user.keyboard('{Escape}')
    await discardConfirming(user)
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).toBeDisabled())

    // The dialog for the triggers preset (there is an own threshold on the left tube that it would override).
    const soft10 = () => screen.getByRole('textbox', { name: 'Umbral suave del soplo del tubo izquierdo: valor' })
    await user.clear(soft10())
    await user.type(soft10(), '10{Enter}')
    await waitFor(() => expect(soft10()).toHaveValue('10'))
    await user.click(screen.getByRole('button', { name: es.advanced.preset.button }))
    const preset = await screen.findByRole('alertdialog', { name: es.dialogs.triggerPreset.title })
    failures.push(...failing(preset, 'Advanced, trigger preset dialog'))
    await user.click(within(preset).getByRole('button', { name: es.dialogs.triggerPreset.cancel }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await discardConfirming(user)
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).toBeDisabled())

    await act(async () => demo.setControllerAtFactory(true))
    await act(async () => demo.setPcCopyStale(true))
    await screen.findByText(es.pcCopy.title)
    failures.push(...failing(document.body, 'Advanced, with the PC copy notice'))
    await goTo(user, es.nav.controller)
    await screen.findByText(es.factory.title)
    failures.push(...failing(document.body, 'Controller, with the factory notice'))
    await act(async () => demo.setState('searching'))
    await screen.findByText(es.controllerNotice.searching.title)
    failures.push(...failing(document.body, 'Controller, with no controller and with the PC copy'))
    await act(async () => demo.setState('connected'))
    await goTo(user, es.nav.games)
    await clickImport({ user, store })
    await screen.findByRole('heading', { name: es.importExport.reportTitle })
    failures.push(...failing(document.body, 'Import and export, with the import report (which carries the advanced settings)'))
    expect(failures).toEqual([])
  }, 30_000)
})
