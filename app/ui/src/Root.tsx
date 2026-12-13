// What is mounted in the window: inside Tauri, the real core; in a browser, the mock
// with made-up data (with `?demo` in the address the «Demo» handle appears to change the
// controller's state). If it cannot start (the Tauri adapter fails, or a build without demo opened in
// a browser), it says so instead of leaving the window blank, in the system's language.
//
// The language is chosen before the app paints (translations plan §3.1): `startLanguage` asks the core for
// `--language` and the saved one, and weighs them with the system's. Until then nothing is painted, for at most
// `INITIAL_LANGUAGE_WAIT_MS`: a core that takes longer (its lock held) gets the window painted in the system's language,
// and the saved one is applied when its answer arrives.
import { useEffect, useState } from 'react'
import { App } from '@/App'
import { createPlatform } from '@/api/startup'
import { errorDetail } from '@/api/errors'
import type { Platform } from '@/api/platform'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { ErrorScreen } from '@/components/ErrorScreen'
import { WindowClosed } from '@/demo/ClosedWindow'
import { startLanguage, useTexts } from '@/i18n/state'
import { createAppContext, type AppContextValue } from '@/state'

// The app's context (its store) is created here, outside the error boundary, so the boundary's error screen can still
// answer the window's X with it (the close protocol, `components/ErrorBoundary.tsx`).
type Startup =
  | { kind: 'loading' }
  | { kind: 'ready'; platform: Platform; context: AppContextValue }
  | { kind: 'error'; error: unknown }

export function Root() {
  const t = useTexts()
  const [closed, setClosed] = useState(false)
  const [startup, setStartup] = useState<Startup>({ kind: 'loading' })

  useEffect(() => {
    let live = true
    createPlatform({ onExit: () => setClosed(true) }).then(
      async (platform) => {
        await startLanguage(() => platform.api.initialLanguage())
        if (live) setStartup({ kind: 'ready', platform, context: createAppContext(platform) })
      },
      // The error, not its text: the text is composed when painting, in the active language.
      (e) => live && setStartup({ kind: 'error', error: e }),
    )
    return () => {
      live = false
    }
  }, [])

  if (closed) return <WindowClosed />
  if (startup.kind === 'error') return <ErrorScreen title={t.errors.startupTitle} detail={errorDetail(startup.error)} />
  if (startup.kind === 'loading') return null
  const panelDemo = new URLSearchParams(window.location.search).has('demo')
  return (
    <ErrorBoundary context={startup.context}>
      <App platform={startup.platform} context={startup.context} demoPanel={panelDemo} />
    </ErrorBoundary>
  )
}
