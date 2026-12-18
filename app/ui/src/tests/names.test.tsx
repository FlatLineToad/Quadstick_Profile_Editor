// WCAG 2.5.3, label in name: the accessible name of each control CONTAINS the text that is
// seen on it. Whoever drives the app by voice says what they read («Press L stick»); if the name is something else
// («Press left stick»), the command does not find the button.
//
// The controls of the four screens are walked, with their panels and dialogs open. Symbols (arrows, dots, parentheses)
// are removed from the visible text: the words are compared, in order and
// contiguous. What the control gives as a description (`aria-describedby`), what
// only screen readers read (`sr-only`) and a drawing hidden inside the control
// (`<svg aria-hidden>`: an icon, the initial of a missing cover) do not count as a label.
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import axe from 'axe-core'
import { computeAccessibleName } from 'dom-accessibility-api'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { openTree, openAdvanced, openAdvancedGroup, discardConfirming, gesture, makeAChange, goTo, mountApp, xboxDrawing, clickImport } from './helpers'

afterEach(() => cleanup())

// The keyboard text fields (`NumberField`) are checked the same way: their label is beside them, like the slider's.
const SLIDERS = 'input[type="range"], [role="slider"], input[type="text"]'
const CONTROLS = `button, [role="button"], [role="combobox"], ${SLIDERS}, a[href], [role="link"], summary`

/**
 * What is seen of a slider: it carries no text inside, its label is beside it. In this app it is, in
 * this order, a `<label for>`, the heading of its table row (`<th scope="row">`), the first paragraph of its row
 * in the sensitivity block (`[data-sensitivity]`: «Suave», «Espera del gesto suave») or the paragraph right before
 * it or any of its ancestors. `null` if there is none.
 */
function sliderCaption(control: Element): string | null {
  const label = control.id ? document.querySelector(`label[for="${control.id}"]`) : null
  if (label) return label.textContent ?? ''
  const heading = control.closest('tr')?.querySelector('th[scope="row"]')
  if (heading) return heading.textContent ?? ''
  const fromSensitivity = control.closest('[data-sensitivity]')?.querySelector('p')
  if (fromSensitivity) return fromSensitivity.textContent ?? ''
  // The LED brightness: its label above names the slider and the field next to it.
  const fromLed = control.closest('[data-led-brightness]')?.querySelector('label')
  if (fromLed) return fromLed.textContent ?? ''
  for (let e: Element | null = control; e && e.tagName !== 'MAIN'; e = e.parentElement) {
    const before = e.previousElementSibling
    if (before?.tagName === 'P') return before.textContent ?? ''
  }
  return null
}

/** The words of a text, lowercased and without symbols. */
export function words(text: string): string[] {
  return text.normalize('NFC').toLocaleLowerCase('es').match(/[\p{L}\p{N}]+/gu) ?? []
}

/** `part` appears in `all`, word by word and contiguous. */
export function contains(all: string[], part: string[]): boolean {
  if (part.length === 0) return true
  for (let i = 0; i + part.length <= all.length; i++) {
    if (part.every((p, k) => all[i + k] === p)) return true
  }
  return false
}

/** The text seen on a control: without what is only for readers or its description. */
function visibleText(control: Element): string {
  if (control.matches(SLIDERS)) return sliderCaption(control) ?? ''
  const descriptions = (control.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => document.getElementById(id))
  const outside = (el: Element) => {
    for (let e: Element | null = el; e && e !== control.parentElement; e = e.parentElement) {
      // `invisible` (`visibility: hidden`) is not seen either: a button that keeps the width of its other label (the countdown on «Mando»).
      if (e.classList.contains('sr-only') || e.classList.contains('invisible') || e.hasAttribute('hidden')) return true
      if (e.tagName === 'svg' && e.getAttribute('aria-hidden') === 'true') return true
      // What the control deliberately takes out of the name to give as a description (`aria-hidden` and in its `aria-describedby`): the
      // reason an option is not available. A description seen inside the control that does NOT go this way is visible text like
      // any other and has to be in the name (the state of the buttons of «¿Qué gesto activa…?»,
      // «Libre» or «Ahora: A», went only as a description and the name did not carry it, and this check did not see it).
      if (descriptions.includes(e as HTMLElement) && e.getAttribute('aria-hidden') === 'true') return true
    }
    return false
  }
  const walker = document.createTreeWalker(control, NodeFilter.SHOW_TEXT)
  const chunks: string[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.parentElement && !outside(n.parentElement)) chunks.push(n.textContent ?? '')
  }
  return chunks.join(' ')
}

/** The controls whose name does not contain their visible text. */
function withoutLabelInName(where: string): string[] {
  return [...document.body.querySelectorAll(CONTROLS)].flatMap((c) => {
    // A slider without a nearby label would be an empty check (every name contains nothing).
    if (c.matches(SLIDERS) && sliderCaption(c) === null) return [`${where}: a slider with no caption in view`]
    const visible = visibleText(c)
    const name = computeAccessibleName(c)
    return contains(words(name), words(visible)) ? [] : [`${where}: shows «${visible.trim()}», is named «${name}»`]
  })
}

describe('the check', () => {
  it('compares contiguous words and ignores symbols', () => {
    expect(contains(words('Press left stick'), words('Press L stick'))).toBe(false)
    expect(contains(words('Press L stick — Press left stick'), words('Press L stick'))).toBe(true)
    expect(contains(words('Right stick to the left'), words('→ R stick ←'))).toBe(false)
    expect(contains(words('Lower the threshold'), words('−'))).toBe(true)
    expect(contains(words('A: triggered by Hard puff · center'), words('A'))).toBe(true)
  })

  it('sees the failure on a real button and does not see it on a well-made one', () => {
    const bad = document.createElement('button')
    bad.setAttribute('aria-label', 'Press left stick')
    bad.textContent = 'Press L stick'
    const ok = document.createElement('button')
    ok.textContent = 'Press L stick'
    const long = document.createElement('span')
    long.className = 'sr-only'
    long.textContent = ' — Press left stick'
    ok.append(long)
    document.body.append(bad, ok)
    expect(withoutLabelInName('test')).toEqual(['test: shows «Press L stick», is named «Press left stick»'])
    bad.remove()
    ok.remove()
  })
})

describe('the check, with sliders', () => {
  /** A one-row table (`<th scope="row">sip soft</th>`) with a slider called `name`. */
  function tableWithSlider(name: string): HTMLElement {
    const table = document.createElement('table')
    const body = table.createTBody()
    const tr = body.insertRow()
    const th = document.createElement('th')
    th.scope = 'row'
    th.textContent = 'Soft sip'
    const td = tr.insertCell()
    const range = document.createElement('input')
    range.type = 'range'
    range.setAttribute('aria-label', name)
    td.append(range)
    tr.prepend(th)
    document.body.append(table)
    return table
  }

  it('the slider name has to contain the caption of its row', () => {
    const bad = tableWithSlider('Soft of the sip')
    expect(withoutLabelInName('table')).toEqual(['table: shows «Soft sip», is named «Soft of the sip»'])
    bad.remove()
    const ok = tableWithSlider('Soft sip threshold')
    expect(withoutLabelInName('table')).toEqual([])
    ok.remove()
  })

  it('a slider with no caption nearby is reported: it does not pass as empty', () => {
    const loose = document.createElement('input')
    loose.type = 'range'
    loose.setAttribute('aria-label', 'Whatever')
    document.body.append(loose)
    expect(withoutLabelInName('loose')).toEqual(['loose: a slider with no caption in view'])
    loose.remove()
  })
})

class FakeObserver {
  private fn: ResizeObserverCallback
  constructor(fn: ResizeObserverCallback) {
    this.fn = fn
  }
  observe(el: Element) {
    this.fn([{ target: el, contentRect: { width: 600 } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver)
  }
  unobserve() {}
  disconnect() {}
}

describe('the editor sliders', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['with the wide window', false],
    ['with the small window', true],
  ])('%s: the six thresholds and the other settings have the label in the name', async (_name, narrow) => {
    if (narrow) vi.stubGlobal('ResizeObserver', FakeObserver)
    const { user } = await mountApp()
    await openTree(user)
    const sliders = [...document.body.querySelectorAll(SLIDERS)]
    // Six thresholds (sip and puff × soft, hard, maximum) and the loose settings: nine in the sensitivity block.
    expect(sliders.length).toBeGreaterThanOrEqual(9)
    expect(sliders.map((d) => sliderCaption(d))).not.toContain(null)
    expect(withoutLabelInName('Editor')).toEqual([])
  })
})

describe('the sensitivity block with own values', () => {
  it('«Reset» and «Use factory value» carry their label in the name, in both scopes', async () => {
    const { user, store } = await mountApp()
    await openTree(user)
    const field = (name: string) => document.querySelector<HTMLInputElement>(`[data-sensitivity="${name}"] input[type="text"]`)!
    const write = async (name: string, text: string) => {
      await user.clear(field(name))
      await user.type(field(name), `${text}{Enter}`)
    }
    await write('sip_threshold_soft', '12')
    await waitFor(() => expect(screen.getByRole('button', { name: /^Restablecer umbral del sorbo suave$/ })).toBeInTheDocument())
    expect(withoutLabelInName('Sensitivity of this game, with an own value')).toEqual([])
    await act(() => store.getState().chooseSensitivityScope('controller'))
    await write('puff_threshold_soft', '15')
    await waitFor(() => expect(screen.getByRole('button', { name: /^Volver a fábrica umbral del soplo suave$/ })).toBeInTheDocument())
    expect(withoutLabelInName('Sensitivity of the controller, with an own value')).toEqual([])
  })
})

describe('the label is in the name (WCAG 2.5.3)', () => {
  it('in Games and in the Editor, with the panels and the dialogs open', async () => {
    const { user } = await mountApp()
    const failures: string[] = []
    const review = (where: string) => failures.push(...withoutLabelInName(where))
    const drawing = xboxDrawing
    const closeDialog = async (button: string) => {
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: button }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    }

    await screen.findByRole('heading', { level: 1, name: es.games.title })
    review('Games')

    await openTree(user)
    review('Editor')
    await gesture(user, 'Sorbo fuerte · tubo central')
    review('Editor, central tube chosen')
    await user.click(drawing().querySelector('[data-output="guide"]')!)
    review('Editor, Xbox button chosen')
    await user.click(within(screen.getByRole('region', { name: 'Botón Xbox' })).getByRole('button', { name: es.outputDetail.chooseGesture }))
    await screen.findByRole('dialog')
    review('Gesture selector')
    await closeDialog(es.gestureSelector.cancel)

    await user.click(within(await gesture(user, 'Sorbo fuerte · tubo central')).getByRole('button', { name: /Cambiar/ }))
    await screen.findByRole('dialog')
    review('Output selector')
    for (const category of Object.values(es.outputSelector.categories)) {
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: category }))
      review(`Output selector, ${category}`)
    }
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: es.outputSelector.categories.buttons }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Y(\s|$)/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).toBeEnabled())
    review('Editor with changes')

    expect(failures).toEqual([])
  }, 20_000) // many clicks with each screen's labels checked: with the machine busy it went over 5 s

  // Split in two (there are many clicks and together they went over a test's 5 s): the second part starts with an unsaved change.
  it('in Controller, Import and the Editor of an imported profile, with an unsaved change', async () => {
    const { user, demo, store } = await mountApp()
    const failures: string[] = []
    const review = (where: string) => failures.push(...withoutLabelInName(where))
    await openTree(user)
    await makeAChange(user)

    await goTo(user, es.nav.controller)
    review('Controller connected')
    await act(async () => demo.setState('searching'))
    await screen.findByText(es.controllerNotice.searching.title)
    review('Controller searching')
    await act(async () => demo.setState('connected'))

    await discardConfirming(user)
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).toBeDisabled())
    await goTo(user, es.nav.games)
    review('Import')
    await clickImport({ user, store })
    await screen.findByRole('heading', { name: es.importExport.reportTitle })
    review('Import report')
    await goTo(user, es.nav.editor)
    review('Editor of an imported profile')

    expect(failures).toEqual([])
  }, 20_000)
})

describe('the «Profiles folder» section', () => {
  it('its button carries «Change folder…» in the name: enabled, disabled because of changes and with the folder fixed', async () => {
    const { user } = await mountApp()
    const failures: string[] = []
    const region = () => screen.getByRole('region', { name: es.profilesFolder.title })

    await goTo(user, es.nav.games)
    await within(await screen.findByRole('region', { name: es.profilesFolder.title })).findByText(/Profiles$/)
    failures.push(...withoutLabelInName('Profiles folder, enabled'))
    expect(within(region()).getByRole('button', { name: es.profilesFolder.change })).toBeEnabled()

    await goTo(user, es.nav.games)
    await openTree(user)
    await makeAChange(user)
    await goTo(user, es.nav.games)
    await within(await screen.findByRole('region', { name: es.profilesFolder.title })).findByText(es.profilesFolder.reasonChanges)
    expect(within(region()).getByRole('button', { name: es.profilesFolder.change })).toBeDisabled()
    failures.push(...withoutLabelInName('Profiles folder, with unsaved changes'))
    cleanup()

    const locked = await mountApp({}, (p) => p.demo.setFolder('environment'))
    await goTo(locked.user, es.nav.games)
    await within(await screen.findByRole('region', { name: es.profilesFolder.title })).findByText(es.profilesFolder.reasonLocked)
    failures.push(...withoutLabelInName('Profiles folder, fixed'))
    cleanup()

    // With the saved-choice notice in view, their names are still those of their labels.
    const notice = 'La elección guardada es C:\\Quad\\Profiles; no se usa ahora porque quien instaló la app fijó otra carpeta.'
    const withNotice = await mountApp({}, (p) => {
      p.demo.setFolder('environment')
      p.demo.setFolderNotice({ code: 'not_used', path: 'C:\\Quad\\Profiles' })
    })
    await goTo(withNotice.user, es.nav.games)
    await within(await screen.findByRole('region', { name: es.profilesFolder.title })).findByText(notice)
    failures.push(...withoutLabelInName('Profiles folder, with the saved-choice notice'))
    expect(failures).toEqual([])
  })
})

describe('the «where the profile is» block (task 11e)', () => {
  it('«Try this profile on the controller» carries its label in the name, in the cases where it shows', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    const failures: string[] = []
    const button = () => screen.getByRole('button', { name: es.onController.try })
    for (const what of ['other', 'other_version', 'none', 'long'] as const) {
      await act(async () => demo.setSaved(what))
      await waitFor(() => expect(button()).toBeEnabled())
      failures.push(...withoutLabelInName(`Editor, the controller saves: ${what}`))
    }
    // And while it is being sent (disabled) it does not change name.
    expect(computeAccessibleName(button())).toBe(es.onController.try)
    expect(failures).toEqual([])
  })
})

describe('the label is in the name: what is new in task 14b', () => {
  it('Advanced with the groups open, the dialogs and the notices', async () => {
    const { user, demo, store } = await mountApp()
    const failures: string[] = []
    await openAdvanced(user)
    failures.push(...withoutLabelInName('Advanced, collapsed'))
    for (const g of ['Tubo central', 'Joystick', 'Autocero']) await openAdvancedGroup(user, g)
    await openAdvancedGroup(user, 'Tubo izquierdo')
    failures.push(...withoutLabelInName('Advanced, open'))
    await user.clear(screen.getByRole('textbox', { name: 'Zona muerta: valor' }))
    await user.type(screen.getByRole('textbox', { name: 'Zona muerta: valor' }), '0,4{Enter}')
    failures.push(...withoutLabelInName('Advanced, with an own value'))
    await user.click(screen.getByRole('button', { name: es.advanced.resetAll }))
    await screen.findByRole('alertdialog')
    failures.push(...withoutLabelInName('Advanced, reset dialog'))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: es.dialogs.reset.cancel }))
    await discardConfirming(user)
    await waitFor(() => expect(screen.getByRole('button', { name: es.changesBar.save })).toBeDisabled())
    await act(async () => demo.setPcCopyStale(true))
    await screen.findByText(es.pcCopy.title)
    await act(async () => demo.setControllerAtFactory(true))
    failures.push(...withoutLabelInName('Advanced, with the PC-copy notice'))
    await goTo(user, es.nav.controller)
    failures.push(...withoutLabelInName('Controller, with the factory notice'))
    await goTo(user, es.nav.games)
    await clickImport({ user, store })
    await screen.findByRole('heading', { name: es.importExport.reportTitle })
    failures.push(...withoutLabelInName('Import and export, with the import report (which carries the advanced settings)'))
    expect(failures).toEqual([])
  }, 30_000)
})

// axe flagged `label-content-name-mismatch` (serious) on the 14 buttons of «¿Qué gesto activa…?» and left
// 4 as «incomplete» in «¿Qué hace…?»: the name was just the gesture (or the output) and the button also shows its state. The rule is
// experimental in axe (it does not run unless requested), so it is requested here; and the two dialogs, and Juegos with its plates, are looked at
// whole. The reason a gesture cannot be used goes as a description.
describe('the selector buttons carry in the name everything they show (WCAG 2.5.3)', () => {
  const withRule = { runOnly: { type: 'rule' as const, values: ['label-content-name-mismatch'] } }
  const violations = async (where: Element) =>
    (await axe.run(where, withRule)).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 90)}`))

  it('«Which gesture triggers …?»: axe without `label-content-name-mismatch`, the state in the name and the reason as description', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await user.click(xboxDrawing().querySelector('[data-output="guide"]')!)
    await user.click(within(screen.getByRole('region', { name: 'Botón Xbox' })).getByRole('button', { name: es.outputDetail.chooseGesture }))
    const dialog = await screen.findByRole('dialog')
    expect(await violations(dialog)).toEqual([])
    const free = within(dialog).getByRole('button', { name: /^Sorbo suave Libre · tubo derecho$/ })
    expect(free).toHaveAccessibleDescription(/^Sensor 3 no montado$/i)
    expect(within(dialog).getByRole('button', { name: /^Sorbo suave Ahora: Atrás \(map\) · tubo izquierdo$/ })).not.toHaveAttribute('aria-describedby')
  })

  it('«What does … do?»: «Ahora» (now) and the game action go in the name', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await user.click(within(await gesture(user, 'Sorbo fuerte · tubo central')).getByRole('button', { name: /Cambiar/ }))
    const dialog = await screen.findByRole('dialog')
    expect(await violations(dialog)).toEqual([])
    expect(within(dialog).getByRole('button', { name: /^B Ahora En el juego: dodge$/ })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /^A En el juego: jump$/ })).toBeInTheDocument()
  })

  it('Games: the «Currently open» and «Has a profile» badges and the platform go in the card name', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await goTo(user, es.nav.games)
    // A Steam game's profile is PC unless told otherwise; the platform is written under the name.
    const card = screen.getByRole('button', { name: `Árbol de Cristal ${es.games.open} ${es.games.hasProfile} ${es.platforms.pc}` })
    expect(card).toBeInTheDocument()
    expect(await violations(document.body)).toEqual([])
  })
})
