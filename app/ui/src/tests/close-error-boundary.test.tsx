// The window's X keeps working after a screen crashed (UIS-01/TAU-02): the error screen of the error boundary listens to
// `close_requested`, acknowledges it and asks with the usual dialog, so neither the window becomes unclosable nor unsaved
// changes are dropped without asking.
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from '@/App'
import { createDemo } from '@/api/demo'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { createAppContext, type AppContextValue } from '@/state'
import { es } from '@/i18n/catalogs/es'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const turn = () => new Promise((r) => setTimeout(r, 0))

function Maybe({ shouldBreak, platform, context }: { shouldBreak: boolean; platform: ReturnType<typeof createDemo>; context: AppContextValue }) {
  if (shouldBreak) throw new Error('it broke')
  return <App platform={platform} context={context} />
}

async function mountAndBreak() {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const platform = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
  const context = createAppContext(platform)
  const paint = (shouldBreak: boolean) => (
    <ErrorBoundary context={context}>
      <Maybe shouldBreak={shouldBreak} platform={platform} context={context} />
    </ErrorBoundary>
  )
  const r = render(paint(false))
  await screen.findAllByText(es.shortStatus.connected)
  return {
    ...platform,
    context,
    s: () => context.store.getState(),
    shouldBreak: () => r.rerender(paint(true)),
  }
}

describe('closing the window from the error screen', () => {
  it('with nothing to lose, it acknowledges and closes', async () => {
    const p = await mountAndBreak()
    const ack = vi.spyOn(p.api, 'ackCloseRequest')
    p.shouldBreak()
    expect(screen.getByRole('heading', { name: es.errors.screenTitle })).toBeInTheDocument()
    // The error screen announces that it listens.
    await vi.waitFor(() => expect(ack).toHaveBeenCalledTimes(1))
    const close = vi.spyOn(p.api, 'closeAndExit')
    await act(async () => {
      p.demo.simulateClose()
      await turn()
    })
    await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1))
    // Only the error screen listens now: one acknowledgement for the request, not two.
    expect(ack).toHaveBeenCalledTimes(2)
  })

  it('with unsaved changes, it asks with the close dialog and «Discard and close» closes', async () => {
    const p = await mountAndBreak()
    await act(async () => {
      await p.s().newStandaloneProfile()
      await p.s().assign(1, 'mp_center_puff', 'Y')
    })
    p.shouldBreak()
    const close = vi.spyOn(p.api, 'closeAndExit')
    await act(async () => {
      p.demo.simulateClose()
      await turn()
    })
    const dialog = await screen.findByRole('alertdialog', { name: es.dialogs.close.title })
    expect(close).not.toHaveBeenCalled()
    await userEvent.setup().click(within(dialog).getByRole('button', { name: es.dialogs.close.discardAndClose }))
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('without a context (start-up failed before there was a store) the error screen still paints', () => {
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
  })
})
