// Where the open profile stands relative to the controller.
//
// Opening a profile sends nothing to the controller, but the controller drawing lights up with what the
// CONTROLLER runs. The block at the top of the editor says which of the six cases it is and, if the controller runs something else,
// offers «Try this profile on the controller». Here the six cases are walked over the demo, with their texts,
// their button, the live region, axe and what must not be there (opacity, hover tooltips).
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { afterEach, describe, expect, it } from 'vitest'
import { App } from '@/App'
import { createDemo } from '@/api/demo'
import { es } from '@/i18n/catalogs/es'
import { openTree, discardConfirming, makeAChange, mountApp } from './helpers'

afterEach(() => cleanup())

/** The block's live region: always on the page, whether or not it has something to say. */
const region = () => document.querySelector<HTMLElement>('[data-region="profile-on-controller"]')
const block = () => region()!
const button = () => within(block()).queryByRole('button', { name: es.onController.try })
const bar = () => screen.getByRole('region', { name: es.changesBar.region })

type Fitted = Awaited<ReturnType<typeof mountApp>>

/** Sets what the controller stores and waits for the block to report it. */
async function withSaved(m: Fitted, what: Parameters<Fitted['demo']['setSaved']>[0], text: string | RegExp) {
  await act(async () => m.demo.setSaved(what))
  await waitFor(() => expect(block()).toHaveTextContent(text))
}

describe('the «where the profile stands» block', () => {
  it('is a live status region (status), not an alert', async () => {
    const m = await mountApp()
    await openTree(m.user)
    const r = block()
    expect(r).toHaveAttribute('role', 'status')
    expect(r.closest('[role="alert"], [role="alertdialog"]')).toBeNull()
    expect(r.getAttribute('aria-live')).toBeNull()
  })

  it('the controller stores the profile of another game: it says so with the name of the game and offers to try this one', async () => {
    const m = await mountApp()
    await openTree(m.user)
    expect(block()).toHaveTextContent(es.onController.other('El Faro del Norte'))
    expect(es.onController.other('El Faro del Norte')).toBe(
      'El mando está usando el perfil «El Faro del Norte» (el que tiene guardado), no este. Lo que se enciende en el dibujo es ese perfil.',
    )
    expect(button()).toBeEnabled()
    // A card (a `section` without a name: not one more region for screen readers).
    expect(block().querySelector('section')).toHaveAttribute('data-status', 'other')
    // Opening has not tried anything: there are no unsaved changes.
    expect(within(bar()).queryByText(es.changesBar.pending)).toBeNull()
  })

  it('«Try this profile on the controller»: it is left being tried, the bar says unsaved changes and the button goes away', async () => {
    const m = await mountApp()
    await openTree(m.user)
    await m.user.click(button()!)
    await waitFor(() => expect(block()).toHaveTextContent(es.onController.trying))
    expect(es.onController.trying).toBe('Este perfil se está probando en el mando (sin guardar).')
    expect(button()).toBeNull()
    expect(within(bar()).getByText(es.changesBar.pending)).toBeVisible()
    expect(within(bar()).getByText(es.changesBar.pendingWithController)).toBeVisible()
    // «Discard» returns the controller to what it had, and the block offers it again.
    await discardConfirming(m.user)
    await waitFor(() => expect(block()).toHaveTextContent(es.onController.other('El Faro del Norte')))
    expect(button()).toBeEnabled()
    expect(within(bar()).queryByText(es.changesBar.pending)).toBeNull()
  })

  it('try and save (the controller stores another profile: it asks to confirm): it ends up «saved on the controller»', async () => {
    const m = await mountApp()
    await openTree(m.user)
    await m.user.click(button()!)
    await waitFor(() => expect(block()).toHaveTextContent(es.onController.trying))
    await m.user.click(within(bar()).getByRole('button', { name: es.changesBar.save }))
    const notice = await screen.findByRole('alertdialog')
    await m.user.click(within(notice).getByRole('button', { name: es.dialogs.replace.replace }))
    await waitFor(() => expect(block()).toHaveTextContent(es.onController.saved))
    expect(es.onController.saved).toBe('Este perfil está guardado en el mando.')
    expect(button()).toBeNull()
    expect(within(bar()).getByText(es.changesBar.saved)).toBeVisible()
  })

  it('an edit also leaves it being tried, without touching the button', async () => {
    const m = await mountApp()
    await openTree(m.user)
    expect(button()).not.toBeNull()
    await makeAChange(m.user)
    await waitFor(() => expect(block()).toHaveTextContent(es.onController.trying))
    expect(button()).toBeNull()
  })

  it('the controller has another version of this same profile saved', async () => {
    const m = await mountApp()
    await openTree(m.user)
    await withSaved(m, 'other_version', es.onController.otherVersion('Árbol de Cristal'))
    expect(es.onController.otherVersion('Árbol de Cristal')).toBe(
      'El mando tiene guardada otra versión de «Árbol de Cristal». Lo que se enciende en el dibujo es esa versión.',
    )
    expect(button()).toBeEnabled()
  })

  it('the controller has no profile saved: it uses the factory one', async () => {
    const m = await mountApp()
    await openTree(m.user)
    await withSaved(m, 'none', es.onController.none)
    expect(es.onController.none).toBe(
      'El mando no tiene ningún perfil guardado y usa el de fábrica. Lo que se enciende en el dibujo no es este perfil.',
    )
    expect(button()).toBeEnabled()
  })

  it('the controller already stores this profile: a discreet line and no button', async () => {
    const m = await mountApp()
    await openTree(m.user)
    await withSaved(m, 'this', es.onController.saved)
    expect(button()).toBeNull()
    expect(within(block()).queryAllByRole('button')).toEqual([])
    // Discreet: no color card, in the gray of the supporting texts.
    expect(within(block()).getByText(es.onController.saved)).toHaveClass('text-muted-foreground')
  })

  it('with a very long name, the text wraps instead of overflowing', async () => {
    const m = await mountApp()
    await openTree(m.user)
    await withSaved(m, 'long', /Crónicas del Reino Olvidado: Edición Definitiva/)
    const text = within(block()).getByText(/Crónicas del Reino Olvidado: Edición Definitiva/)
    expect(text).toHaveClass('min-w-0')
    expect(text).toHaveClass('wrap-anywhere')
    expect(button()).toBeEnabled()
  })

  it('with no controller it says nothing (the notice at the top already tells it), but the live region stays in place', async () => {
    const m = await mountApp()
    await openTree(m.user)
    const before = region()
    await act(async () => m.demo.setState('searching'))
    await screen.findByText(es.controllerNotice.searching.title)
    await waitFor(() => expect(block()).toBeEmptyDOMElement())
    // The same element: a region that appears with its content already set is not announced.
    expect(region()).toBe(before)
    await act(async () => m.demo.setState('connected'))
    await waitFor(() => expect(block()).toHaveTextContent(es.onController.other('El Faro del Norte')))
    expect(region()).toBe(before)
  })

  it('the region is the same one throughout all the cases', async () => {
    const m = await mountApp()
    await openTree(m.user)
    const before = region()
    await m.user.click(button()!)
    await waitFor(() => expect(block()).toHaveTextContent(es.onController.trying))
    await discardConfirming(m.user)
    await waitFor(() => expect(button()).not.toBeNull())
    await withSaved(m, 'this', es.onController.saved)
    expect(region()).toBe(before)
  })

  it('with no open profile there is no block (nor is the one of another screen seen)', async () => {
    await mountApp()
    expect(region()).toBeNull()
  })

  it('pointers and clicks only: the button is a real button, with no hover tooltips and no opacity on the text', async () => {
    const m = await mountApp()
    await openTree(m.user)
    const states: Parameters<Fitted['demo']['setSaved']>[0][] = ['other', 'other_version', 'none', 'this', 'long']
    for (const what of states) {
      await act(async () => m.demo.setSaved(what))
      await waitFor(() => expect(block()).not.toBeEmptyDOMElement())
      const b = button()
      if (b) {
        expect(b.tagName).toBe('BUTTON')
        expect(b).toHaveAttribute('type', 'button')
        // App button size (h-9): the click target is the whole button.
        expect(b).toHaveAttribute('data-size', 'default')
      }
      expect(block().querySelectorAll('[title]')).toHaveLength(0)
      expect(block().querySelectorAll('[class*="opacity-"]')).toHaveLength(0)
    }
  })
})

describe('while it is being sent', () => {
  it('the button says «Trying…» and cannot be pressed again; afterwards the block says it is being tried', async () => {
    const m = await mountApp({ delay: 60 })
    await openTree(m.user)
    await m.user.click(await within(block()).findByRole('button', { name: es.onController.try }))
    const inProgress = await within(block()).findByRole('button', { name: es.onController.tryInProgress })
    expect(inProgress).toBeDisabled()
    await waitFor(() => expect(block()).toHaveTextContent(es.onController.trying))
    expect(within(block()).queryByRole('button')).toBeNull()
  })
})

describe('the mock-up panel', () => {
  it('«The controller stores» sets each case, so they can be seen and captured', async () => {
    const platform = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
    const user = userEvent.setup()
    render(<App platform={platform} demoPanel />)
    await screen.findAllByText(es.shortStatus.connected)
    await openTree(user)
    await user.click(screen.getByRole('button', { name: es.demo.show }))
    const panel = await screen.findByRole('complementary', { name: es.demo.title })
    const group = within(panel).getByRole('group', { name: es.demo.stores })
    const cases: [keyof typeof es.demo.storesOptions, string | RegExp][] = [
      ['none', es.onController.none],
      ['this', es.onController.saved],
      ['other_version', es.onController.otherVersion('Árbol de Cristal')],
      ['long', /Crónicas del Reino Olvidado/],
      ['other', es.onController.other('El Faro del Norte')],
    ]
    for (const [what, text] of cases) {
      await user.click(within(group).getByRole('button', { name: es.demo.storesOptions[what] }))
      await waitFor(() => expect(block()).toHaveTextContent(text))
    }
  })
})

describe('accessibility of the block (axe; contrast is measured by contrast.test.tsx)', () => {
  it('no violations in the six cases', async () => {
    const m = await mountApp()
    await openTree(m.user)
    const failures: string[] = []
    const look = async (where: string) => {
      const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })
      failures.push(...r.violations.map((v) => `${where}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.html.slice(0, 120)}`))
    }
    await look('other profile')
    for (const what of ['other_version', 'none', 'this', 'long'] as const) {
      await act(async () => m.demo.setSaved(what))
      await waitFor(() => expect(block()).not.toBeEmptyDOMElement())
      await look(what)
    }
    await act(async () => m.demo.setSaved('other'))
    await waitFor(() => expect(button()).not.toBeNull())
    await m.user.click(button()!)
    await waitFor(() => expect(block()).toHaveTextContent(es.onController.trying))
    await look('trying')
    await act(async () => m.demo.setState('searching'))
    await screen.findByText(es.controllerNotice.searching.title)
    await look('no controller')
    expect(failures).toEqual([])
  }, 20_000)
})
