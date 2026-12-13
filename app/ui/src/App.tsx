// The configurator window: sidebar with the four sections, at the top the controller notice and
// the changes bar (on Controller and Games with no open profile, in its place, the controller's active slot), in the middle the screen and at the bottom
// the collapsible log.
import { useEffect, useRef, useState } from 'react'
import type { ControllerMode } from '@/api/api'
import type { Platform } from '@/api/platform'
import { ErrorNotice, StatusNotice } from '@/components/Notices'
import { PcCopyNotice } from '@/components/PcCopyNotice'
import { ControllerNotice } from '@/components/ControllerNotice'
import { ChangesBar } from '@/components/ChangesBar'
import { Sidebar } from '@/components/Sidebar'
import { ActiveSlotBar } from '@/components/ActiveSlotBar'
import { CloseDialog } from '@/components/CloseDialog'
import { PresetDialog } from '@/components/PresetDialog'
import { ProfileDetailsDialog } from '@/components/ProfileDetailsDialog'
import { ResetDialog } from '@/components/ResetDialog'
import { SaveDialogs } from '@/components/SaveDialogs'
import { Log } from '@/components/Log'
import { DemoPanel } from '@/demo/DemoPanel'
import { AppContext, createAppContext, useAppState, type AppContextValue, type ScreenId } from '@/state'
import { Advanced } from '@/screens/Advanced'
import { Editor } from '@/screens/Editor'
import { Games } from '@/screens/Games'
import { Controller } from '@/screens/Controller'
import { useTexts } from '@/i18n/state'

interface Props {
  platform: Platform
  /** Show the demo panel's handle (only with the demo). */
  demoPanel?: boolean
  /**
   * The context already created: `Root` creates it outside the error boundary (its error screen answers the window's X
   * with it), and the tests use it to touch the store from outside. Without it, the app creates its own.
   */
  context?: AppContextValue
}

export function App({ platform, demoPanel = false, context: given }: Props) {
  const t = useTexts()
  const [context] = useState(() => given ?? createAppContext(platform))
  const [mode, setMode] = useState<ControllerMode>('real')

  // The window title, in the active language (translations plan R7): the core says which controller this run talks to.
  useEffect(() => {
    let current = true
    platform.api.controllerMode().then(
      (m) => current && setMode(m),
      () => {},
    )
    return () => {
      current = false
    }
  }, [platform])
  useEffect(() => {
    platform.setTitle?.(t.app.windowTitle(mode)).catch(() => {})
  }, [platform, t, mode])

  useEffect(() => {
    // In development, StrictMode mounts, unmounts and mounts again: the cancelled start stops
    // listening by itself and applies nothing (see `start`).
    const signal = { canceled: false }
    let end: (() => void) | null = null
    void context.store
      .getState()
      .start(signal)
      .then((f) => {
        if (signal.canceled) f()
        else end = f
      })
    return () => {
      signal.canceled = true
      end?.()
    }
  }, [context])

  return (
    <AppContext.Provider value={context}>
      {/* `overflow-clip` and not `overflow-hidden`: `hidden` is a box that can be scrolled programmatically, and when giving the focus to
          something not visible (the button at the bottom of the sidebar, with large text) the browser scrolled the whole application. */}
      {/* The `app` container measures the window in `rem` of the root font size (a media query would always use 16 px): with
          less than 44 rem of width the sidebar folds into a column of icons and the screen recovers the room. */}
      <div className="@container/app h-full">
        <div className="relative grid h-full grid-cols-[13.5rem_minmax(0,1fr)] overflow-clip @max-[44rem]/app:grid-cols-[3.75rem_minmax(0,1fr)]">
          {/* First element the Tab key reaches, visible only with focus. Without it, each screen costs six Tabs (the sidebar) before reaching
              the content. It takes the focus to the screen's title, which is where a section change already leaves it. It goes inside the positioned box that clips (a loose
              `sr-only` would lengthen the document) and points to `main#content`, so axe recognises it as a skip link. */}
          <a
            href="#content"
            className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:border focus:bg-card focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-foreground focus:shadow-md"
            onClick={(e) => {
              e.preventDefault()
              const main = document.querySelector<HTMLElement>('main')
              ;(main?.querySelector<HTMLElement>('h1') ?? main)?.focus({ preventScroll: true })
            }}
          >
            {t.nav.skipToContent}
          </a>
          <Sidebar />
          <div className="flex min-h-0 min-w-0 flex-col">
            <header>
              <ControllerNotice />
              <PcCopyNotice />
              <ProfileBar />
            </header>
            <Content />
            {/* The notice of what was done: over the bottom of the content, taking no room (`StatusNotice`). */}
            <StatusNotice />
            <Log extra={demoPanel && platform.demo ? <DemoPanel /> : undefined} />
          </div>
        </div>
      </div>
      <CloseDialog />
      <SaveDialogs />
      <ResetDialog />
      <PresetDialog />
      <ProfileDetailsDialog />
    </AppContext.Provider>
  )
}

/**
 * The changes bar. On «Controller» and «Games» with no profile open it is not shown (the design
 * removes it: there is nothing to save or discard there) and, with a controller that has slots, the controller's
 * active slot appears in its place; with a profile open it stays in view, so that unsaved changes
 * are not lost from sight when changing section.
 */
function ProfileBar() {
  const screen = useAppState((e) => e.screen)
  const hasProfile = useAppState((e) => e.profileName !== null)
  if (!hasProfile && (screen === 'controller' || screen === 'games')) return <ActiveSlotBar />
  return <ChangesBar />
}

/**
 * The screen of the chosen section. When the section changes it returns to the very top and the focus goes to
 * its title, so that a screen reader says where one is.
 */
function Content() {
  const screen = useAppState((e) => e.screen)
  const main = useRef<HTMLElement>(null)
  const first = useRef(true)

  useEffect(() => {
    const el = main.current
    if (!el) return
    el.scrollTop = 0
    if (first.current) {
      first.current = false
      return
    }
    el.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true })
  }, [screen])

  return (
    // Errors (the `errors` region) go at the top, in the flow: they take their place and stay until closed, so they cover
    // nothing. The notice of what was done is drawn after `main`, over its bottom (`StatusNotice` in `App`): the room at the
    // end lets what is last on the screen be scrolled above it, and `scroll-pb-24` keeps what is brought into view (the
    // focus, a cell) above it too. The room is always there, so nothing moves when a notice comes or goes.
    <main id="content" tabIndex={-1} ref={main} className="relative min-h-0 flex-1 scroll-pb-24 overflow-y-auto">
      <ErrorNotice />
      <CurrentScreen screen={screen} />
      <div aria-hidden="true" data-notice-room className="h-24" />
    </main>
  )
}

function CurrentScreen({ screen }: { screen: ScreenId }) {
  switch (screen) {
    case 'controller':
      return <Controller />
    case 'games':
      return <Games />
    case 'editor':
      return <Editor />
    case 'advanced':
      return <Advanced />
  }
}
