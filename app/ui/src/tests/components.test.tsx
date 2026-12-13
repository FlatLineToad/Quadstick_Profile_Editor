// Loose components: the controller drawing with telemetry, the live regions, the error
// boundary, the startup that fails and the log at its limit.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDemo } from '@/api/demo'
import { createTauri } from '@/api/tauri'
import type { Telemetry } from '@/api/generated/Telemetry'
import { Notices } from '@/components/Notices'
import { ControllerNotice } from '@/components/ControllerNotice'
import { ControllerMap } from '@/components/Gamepad'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { Log } from '@/components/Log'
import { AppContext, createAppContext } from '@/state'
import { createTelemetrySource } from '@/logic/telemetry'
import { padFromOutputs } from '@/logic/controller'
import { Root } from '@/Root'
import { es } from '@/i18n/catalogs/es'

// The real adapter, with the possibility of making it fail in a test (`mockImplementationOnce`).
vi.mock('@/api/tauri', async (original) => {
  const m = await original<typeof import('@/api/tauri')>()
  return { ...m, createTauri: vi.fn(m.createTauri) }
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
})

function context() {
  const platform = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  return { ...createAppContext(platform, source), source, platform }
}

const sample = (outputs: string[]): Telemetry => ({
  t: 1,
  raw: [2048, 2048, 2048, 3031, 2658],
  kpa: [0, 1.2, 0, 0],
  pct: [0, 60, 0, 0],
  lvl: [0, 2, 0, 0],
  joy: [0, 0],
  lip: 0,
  pad: padFromOutputs(outputs),
  mode: 1,
})

describe('the controller drawing with the telemetry', () => {
  it('the button being sent lights up (green, with its thick green line), and goes off afterwards', async () => {
    const ctx = context()
    const rows = (await ctx.platform.api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })).modes[0].rows
    render(
      <AppContext.Provider value={ctx}>
        <ControllerMap rows={rows} chosen={null} onChoose={() => {}} />
      </AppContext.Provider>,
    )
    const b = () => document.querySelector('[data-output="B"]')!
    const line = () => document.querySelector('[data-control="B"]')!
    expect(b()).toHaveAttribute('data-status', 'assigned')
    expect(b().querySelector('.fill-light')).toBeNull()
    expect(line()).toHaveAttribute('data-status', 'assigned')
    act(() => ctx.source.publish(sample(['B'])))
    expect(b()).toHaveAttribute('data-status', 'lit')
    expect(b().querySelector('.fill-light')).not.toBeNull()
    expect(line()).toHaveAttribute('data-status', 'lit')
    const stroke = line().querySelectorAll('polyline')[1]
    expect(stroke).toHaveClass('stroke-active')
    expect(Number(stroke.getAttribute('stroke-width'))).toBeGreaterThan(3)
    act(() => ctx.source.publish(sample([])))
    expect(b()).toHaveAttribute('data-status', 'assigned')
    expect(b().querySelector('.fill-light')).toBeNull()
    expect(line()).toHaveAttribute('data-status', 'assigned')
  })

  it('the triggers light up in proportion to how far they are pressed', async () => {
    const ctx = context()
    const rows = (await ctx.platform.api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })).modes[0].rows
    render(
      <AppContext.Provider value={ctx}>
        <ControllerMap rows={rows} chosen={null} onChoose={() => {}} />
      </AppContext.Provider>,
    )
    const lt = () => document.querySelector('[data-output="left_trigger"]')!
    expect(lt()).toHaveAttribute('data-level', '0.00')
    act(() => ctx.source.publish(sample(['left_trigger'])))
    expect(lt()).toHaveAttribute('data-level', '1.00')
    expect(lt()).toHaveAttribute('data-status', 'lit')
    act(() => ctx.source.publish({ ...sample([]), pad: { ...padFromOutputs([]), lt: 128 } }))
    expect(lt()).toHaveAttribute('data-level', '0.50')
    expect(Number((lt().querySelector('.fill-light') as SVGElement).style.opacity)).toBeCloseTo(0.85 * (128 / 255), 3)
  })

  it('it is chosen with the keyboard too (Enter)', async () => {
    const ctx = context()
    const rows = (await ctx.platform.api.newStandaloneProfile({ name: 'Perfil 1', platform: 'pc', cover: null })).modes[0].rows
    const choose = vi.fn()
    render(
      <AppContext.Provider value={ctx}>
        <ControllerMap rows={rows} chosen={null} onChoose={choose} />
      </AppContext.Provider>,
    )
    const a = screen.getByRole('button', { name: /^A:/ })
    a.focus()
    await act(async () => {
      a.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(choose).toHaveBeenCalledWith('A')
  })
})

describe('D. live regions that are always there', () => {
  it('those of the notices and that of the controller exist empty and receive the content', async () => {
    const ctx = context()
    render(
      <AppContext.Provider value={ctx}>
        <ControllerNotice />
        <Notices />
      </AppContext.Provider>,
    )
    const status = document.querySelector('[role="status"][data-region="notices"]')!
    const alert = document.querySelector('[role="alert"][data-region="errors"]')!
    const controller = document.querySelector('[role="status"][data-region="controller"]')!
    expect(status).toBeEmptyDOMElement()
    expect(alert).toBeEmptyDOMElement()
    expect(controller).toBeEmptyDOMElement()

    await act(async () => {
      vi.spyOn(ctx.platform.api, 'zero').mockRejectedValue('test failure')
      await ctx.store.getState().zero()
    })
    expect(document.querySelector('[role="alert"][data-region="errors"]')).toBe(alert)
    // A string from Tauri is not shown (D-10): the generic message.
    expect(alert).toHaveTextContent(es.errors.unknown)

    await act(async () => {
      ctx.store.setState({ controller: { kind: 'searching' } })
    })
    expect(document.querySelector('[role="status"][data-region="controller"]')).toBe(controller)
    expect(controller).toHaveTextContent(es.controllerNotice.searching.title)
  })
})

describe('D2. the notice does not go away by itself with a pointer button pressed', () => {
  // The card pushes the page: if it went away (after 8 s) with a button pressed, everything would move up under the pointer and what was being pressed would be
  // released by accident (it switched off «guide» at 150 ms in the smoke test's walk through the families). The smoke test checks this in the real window.
  const eight = 8000
  const withNotice = async (kind: 'success' | 'error' = 'success') => {
    const ctx = context()
    render(
      <AppContext.Provider value={ctx}>
        <Notices />
      </AppContext.Provider>,
    )
    await act(async () => {
      ctx.store.setState({ notice: { kind, text: 'saved', id: 1, screen: 'games' } })
    })
    return ctx
  }
  const event = (kind: string) => act(() => void window.dispatchEvent(new Event(kind)))
  /** An event from a specific pointer (`pointerId`): one finger of the several there can be on a touch screen. */
  const pointer = (kind: string, id: number) => act(() => void window.dispatchEvent(Object.assign(new Event(kind), { pointerId: id })))
  const passes = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('with nothing pressed it goes away after 8 s, as always', async () => {
    const ctx = await withNotice()
    await passes(eight - 1)
    expect(ctx.store.getState().notice).not.toBeNull()
    await passes(1)
    expect(ctx.store.getState().notice).toBeNull()
  })

  it('with a button pressed it stays past that time, and on release it goes on with what it had left', async () => {
    const ctx = await withNotice()
    await passes(3000)
    await event('pointerdown')
    await passes(60_000)
    expect(ctx.store.getState().notice).not.toBeNull()
    await event('pointerup')
    await passes(eight - 3000 - 1)
    expect(ctx.store.getState().notice).not.toBeNull()
    await passes(1)
    expect(ctx.store.getState().notice).toBeNull()
  })

  it('a single click does not lengthen the notice (the count pauses, it does not restart)', async () => {
    const ctx = await withNotice()
    await passes(5000)
    await event('pointerdown')
    await event('pointerup')
    await passes(3000 - 1)
    expect(ctx.store.getState().notice).not.toBeNull()
    await passes(1)
    expect(ctx.store.getState().notice).toBeNull()
  })

  it('a new notice starts with the whole 8 s even if the previous one was almost used up', async () => {
    const ctx = await withNotice()
    await passes(7000)
    await act(async () => {
      ctx.store.setState({ notice: { kind: 'success', text: 'another', id: 2, screen: 'games' } })
    })
    await passes(eight - 1)
    expect(ctx.store.getState().notice).not.toBeNull()
    await passes(1)
    expect(ctx.store.getState().notice).toBeNull()
  })

  it.each(['pointercancel', 'blur'])('«%s» counts as a release (the pointerup does not arrive)', async (release) => {
    const ctx = await withNotice()
    await event('pointerdown')
    await passes(20_000)
    await event(release)
    await passes(eight)
    expect(ctx.store.getState().notice).toBeNull()
  })

  it('a notice that arrives with the button already pressed waits for it to be released', async () => {
    const ctx = context()
    render(
      <AppContext.Provider value={ctx}>
        <Notices />
      </AppContext.Provider>,
    )
    await event('pointerdown')
    await act(async () => {
      ctx.store.setState({ notice: { kind: 'success', text: 'saved', id: 1, screen: 'games' } })
    })
    await passes(30_000)
    expect(ctx.store.getState().notice).not.toBeNull()
    await event('pointerup')
    await passes(eight)
    expect(ctx.store.getState().notice).toBeNull()
  })

  it('a press on something that stops propagation counts too', async () => {
    const ctx = await withNotice()
    const plug = document.body.appendChild(document.createElement('button'))
    plug.addEventListener('pointerdown', (e) => e.stopPropagation())
    await act(async () => {
      plug.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    await passes(60_000)
    expect(ctx.store.getState().notice).not.toBeNull()
    await event('pointerup')
    await passes(eight)
    expect(ctx.store.getState().notice).toBeNull()
    plug.remove()
  })

  // With two fingers on the screen, lifting one resumed the count even though the other kept pressing (a single
  // «pressed» for all pointers). Each pointer counts by its `pointerId`.
  describe('with several pointers at once (touch screen)', () => {
    it('one is lifted and the count stays paused; on lifting the other it goes on with what it had left', async () => {
      const ctx = await withNotice()
      await passes(3000)
      await pointer('pointerdown', 1)
      await pointer('pointerdown', 2)
      await pointer('pointerup', 2)
      await passes(60_000)
      expect(ctx.store.getState().notice).not.toBeNull()
      await pointer('pointerup', 1)
      await passes(eight - 3000 - 1)
      expect(ctx.store.getState().notice).not.toBeNull()
      await passes(1)
      expect(ctx.store.getState().notice).toBeNull()
    })

    it('the order in which they are lifted does not matter', async () => {
      const ctx = await withNotice()
      await pointer('pointerdown', 1)
      await pointer('pointerdown', 2)
      await pointer('pointerup', 1)
      await passes(60_000)
      expect(ctx.store.getState().notice).not.toBeNull()
      await pointer('pointerup', 2)
      await passes(eight)
      expect(ctx.store.getState().notice).toBeNull()
    })

    it('the «pointercancel» of just one does not release the other', async () => {
      const ctx = await withNotice()
      await pointer('pointerdown', 1)
      await pointer('pointerdown', 2)
      await pointer('pointercancel', 1)
      await passes(60_000)
      expect(ctx.store.getState().notice).not.toBeNull()
      await pointer('pointerup', 2)
      await passes(eight)
      expect(ctx.store.getState().notice).toBeNull()
    })

    it('«blur» releases them all (their «pointerup» no longer arrive): the count goes on, and a new finger pauses it again', async () => {
      const ctx = await withNotice()
      await pointer('pointerdown', 1)
      await pointer('pointerdown', 2)
      await event('blur')
      await passes(4000)
      // A new finger, later: pause and, when lifted, it continues; the earlier two no longer count.
      await pointer('pointerdown', 3)
      await passes(60_000)
      expect(ctx.store.getState().notice).not.toBeNull()
      await pointer('pointerup', 3)
      await passes(eight - 4000 - 1)
      expect(ctx.store.getState().notice).not.toBeNull()
      await passes(1)
      expect(ctx.store.getState().notice).toBeNull()
    })
  })

  it('a change of the system time while it counts does not shorten the notice (the count does not use the clock time)', async () => {
    const ctx = await withNotice()
    await passes(1000)
    // The system clock jumps an hour forward (daylight saving, synchronisation): that time has not really passed.
    vi.setSystemTime(Date.now() + 3_600_000)
    await pointer('pointerdown', 1)
    await pointer('pointerup', 1)
    await passes(eight - 1000 - 1)
    expect(ctx.store.getState().notice).not.toBeNull()
    await passes(1)
    expect(ctx.store.getState().notice).toBeNull()
  })

  it('an error does not go away by itself, with the button pressed or without it', async () => {
    const ctx = await withNotice('error')
    await passes(60_000)
    await event('pointerdown')
    await event('pointerup')
    await passes(60_000)
    expect(ctx.store.getState().notice).not.toBeNull()
  })
})

describe('M6. a notice with a long path and no spaces', () => {
  // The user's folder: not a single space to break at.
  const PATH = 'C:\\Users\\ana\\OneDrive\\Documents\\Games\\Controller\\Profiles'

  it('the text shrinks and breaks wherever needed, and the close button stays in view', async () => {
    const ctx = context()
    render(
      <AppContext.Provider value={ctx}>
        <Notices />
      </AppContext.Provider>,
    )
    for (const kind of ['error', 'success'] as const) {
      await act(async () => {
        ctx.store.setState({ notice: { kind, text: `could not save to ${PATH}`, id: kind === 'error' ? 1 : 2, screen: 'games' } })
      })
      const region = document.querySelector(kind === 'error' ? '[role="alert"]' : '[role="status"][data-region="notices"]')!
      const text = within(region as HTMLElement).getByText(/could not save to/i)
      // Without `min-w-0` an element in a flex row does not shrink below the width of its longest word and
      // pushes the button out of the card; without `wrap-anywhere` the path has nowhere to break.
      const classes = text.className.split(/\s+/)
      expect(classes, kind).toContain('min-w-0')
      expect(classes, kind).toContain('wrap-anywhere')
      const close = within(region as HTMLElement).getByRole('button', { name: es.notices.close })
      expect(close).toBeVisible()
      // A button that does not shrink (32 px) even if the text is extremely long.
      expect(close.className.split(/\s+/)).toContain('shrink-0')
      expect(close.getAttribute('data-size')).toBe('icon-sm')
    }
  })

  it('the sentence of the «folder changed» notice does not end in a full stop stuck to the path', () => {
    const sentence = es.profilesFolder.changed(PATH)
    expect(sentence.endsWith(PATH)).toBe(true)
    expect(sentence).toContain(PATH)
  })
})

describe('B. failures on starting or painting', () => {
  it('a screen that fails shows an error in Spanish and «Reload», it does not stay blank', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    function Broken(): never {
      throw new Error('it broke')
    }
    render(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    )
    expect(screen.getByRole('heading', { name: es.errors.screenTitle })).toBeInTheDocument()
    expect(screen.getByText(es.errors.details('It broke'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: es.errors.reload })).toBeInTheDocument()
  })

  it('if the Tauri adapter fails on creation, it is said in Spanish', async () => {
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    vi.mocked(createTauri).mockImplementationOnce(() => {
      throw new Error('test failure creating the adapter')
    })
    render(<Root />)
    expect(await screen.findByRole('heading', { name: es.errors.startupTitle })).toBeInTheDocument()
    expect(screen.getByText(/Test failure creating the adapter/)).toBeInTheDocument()
  })

  it('in a browser the mock-up starts', async () => {
    render(<Root />)
    expect(await screen.findAllByText(es.shortStatus.connected)).not.toHaveLength(0)
  })
})

describe('H. the log at its limit', () => {
  it('open, it keeps scrolling to the end even if there are already 500 lines', async () => {
    const ctx = context()
    const lines = Array.from({ length: 500 }, (_, i) => ({ id: i + 1, time: '10:00:00', level: 'info', text: `line ${i + 1}` }))
    ctx.store.setState({ log: lines })
    render(
      <AppContext.Provider value={ctx}>
        <Log />
      </AppContext.Provider>,
    )
    await act(async () => screen.getByRole('button', { name: es.log.show }).click())
    const list = screen.getByRole('list', { name: es.log.title })
    let height = 5000
    Object.defineProperty(list, 'scrollHeight', { configurable: true, get: () => height })
    list.scrollTop = 0
    height = 5020
    await act(async () => {
      ctx.store.setState({ log: [...lines.slice(1), { id: 501, time: '10:00:01', level: 'info', text: 'line 501' }] })
    })
    await waitFor(() => expect(list.scrollTop).toBe(5020))
    expect(within(list).getAllByRole('listitem')).toHaveLength(500)
  })
})
