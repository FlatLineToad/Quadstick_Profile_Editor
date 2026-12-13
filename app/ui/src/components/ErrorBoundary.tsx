// If a screen fails to render, instead of staying blank it shows what is happening (in the active language)
// and a button to reload. What was saved is not lost: it is on the controller and on the PC.
//
// With the app's context (`context`, given by `Root`), the error screen also keeps the window's X working (the close
// protocol, `app/src-tauri/README.md`): the app's screens and their `close_requested` listener are gone, so this screen listens,
// acknowledges each request and asks with the usual close dialog. Without it the shell would hold the window for a few
// seconds and then let it close without asking, dropping unsaved changes the core still has.
import { Component, useEffect, type ErrorInfo, type ReactNode } from 'react'
import { errorDetail } from '@/api/errors'
import { CloseDialog } from '@/components/CloseDialog'
import { ErrorScreen } from '@/components/ErrorScreen'
import { useTexts } from '@/i18n/state'
import { AppContext, type AppContextValue } from '@/state'

/** What is painted on failure. A function component: the class cannot use `useTexts`, and this way it follows the language. */
function FailureScreen({ error }: { error: unknown }) {
  const t = useTexts()
  return <ErrorScreen title={t.errors.screenTitle} text={t.errors.screenText} detail={errorDetail(error)} />
}

/** Listens to the window's X while the error screen is shown, and paints the close dialog. */
function CloseAfterFailure({ context }: { context: AppContextValue }) {
  useEffect(() => {
    let live = true
    let leave: (() => void) | null = null
    context.store
      .getState()
      .listenForClose()
      .then(
        (d) => {
          if (live) leave = d
          else d()
        },
        // Not listening: the shell decides on its own (it lets the window close after a few seconds).
        () => {},
      )
    return () => {
      live = false
      leave?.()
    }
  }, [context])
  return (
    <AppContext.Provider value={context}>
      <CloseDialog />
    </AppContext.Provider>
  )
}

interface AppState {
  error: unknown
}

interface Props {
  children: ReactNode
  /** The app's context, so the error screen can still answer the window's X. */
  context?: AppContextValue
}

export class ErrorBoundary extends Component<Props, AppState> {
  state: AppState = { error: null }

  static getDerivedStateFromError(error: unknown): AppState {
    return { error }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    // For whoever debugs; the user sees the screen's text.
    console.error(error, info.componentStack)
  }

  render() {
    if (this.state.error !== null) {
      return (
        <>
          <FailureScreen error={this.state.error} />
          {this.props.context && <CloseAfterFailure context={this.props.context} />}
        </>
      )
    }
    return this.props.children
  }
}
