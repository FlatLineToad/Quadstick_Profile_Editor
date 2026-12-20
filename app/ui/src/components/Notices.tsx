// The notice of the last thing that happened (saved, exported, an error). Errors stay until they are
// closed, or until the person leaves the screen where they appeared or starts another opening (`state.ts`); everything else goes away
// by itself after 8 seconds (the countdown pauses while a pointer button is held down). Everything is also kept in the log.
// Nothing that only informs takes the place of an error: it waits for the error to be closed, or is not shown (`state.ts`).
//
// The store keeps what the notice says as a function of the catalog (`NoticeText`), not as finished words: they are
// composed here, when painting, so a notice already showing changes language with the app (translations plan §3.4).
//
// Normal notices (`StatusNotice`) are drawn over the BOTTOM of the content, taking no room (they push nothing when they appear or
// go, and show whatever the scroll), and let the mouse through except on their card. Not over the top: for 8 s they covered the
// first row of the screen, which in the Editor is the profile's title with the «Visual | Hoja CSV» switch. `main` ends
// with room as tall as a notice, so what is last on a screen can always be scrolled above it (`App`). The error
// (`ErrorNotice`) goes in the flow, above the content, so it does not cover the first row of what is below while it lasts, and it
// is brought into view when it appears.
//
// The two live regions (`status` for normal things, `alert` for errors) are ALWAYS on the
// page, empty if there is nothing: this way screen readers announce what is put inside them.
import { useEffect, useRef, useState } from 'react'
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { composeNotice, useAppState, type Notice, type NoticeAction } from '@/state'
import { capitalize } from '@/logic/text'
import { useTexts } from '@/i18n/state'

const DURATION_MS = 8000

/** A shortcut as it is written on the keys (`Control+Z` → «Ctrl+Z»): data, the same in every language. */
const keysText = (keys: string) => keys.replaceAll('Control', 'Ctrl')

function ActionButton({ action }: { action: NoticeAction }) {
  const t = useTexts()
  return (
    <Button variant="secondary" size="sm" className="-my-0.5 shrink-0" aria-keyshortcuts={action.keys} onClick={action.run}>
      {composeNotice(action.label, t)}
      {action.keys && (
        <kbd aria-hidden="true" className="font-sans text-xs font-normal">
          {keysText(action.keys)}
        </kbd>
      )}
    </Button>
  )
}

function Card({ notice, onClose, className }: { notice: Notice; onClose(): void; className: string }) {
  const t = useTexts()
  const card = useRef<HTMLDivElement>(null)
  // An error is not pinned: if the page is scrolled down, it appears out of view. It is brought just close enough (not at all, if already visible). Without moving the
  // focus or animating: the `alert` region already announces it.
  useEffect(() => {
    if (notice.kind !== 'error') return
    const el = card.current
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' })
  }, [notice.kind])
  return (
    <div
      ref={card}
      className={cn(
        'mx-6 flex items-start gap-3 rounded-lg border px-4 py-2.5 shadow-sm',
        className,
        notice.kind === 'error' && 'border-destructive/40 bg-error-surface text-error-text',
        notice.kind === 'success' && 'border-primary/30 bg-success-surface text-success-text',
        notice.kind === 'info' && 'border-info-text/25 bg-info-surface text-info-text',
      )}
    >
      {notice.kind === 'error' ? (
        <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      ) : notice.kind === 'success' ? (
        <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      ) : (
        <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      )}
      {/* `min-w-0` and `wrap-anywhere`: a long path with no spaces (the profiles folder) is broken wherever
          needed instead of pushing the close button out of the card. */}
      <p className="min-w-0 flex-1 wrap-anywhere whitespace-pre-line">{capitalize(composeNotice(notice.text, t))}</p>
      {notice.action && <ActionButton action={notice.action} />}
      <Button variant="ghost" size="icon-sm" className="-my-1 -mr-2" aria-label={t.notices.close} onClick={onClose}>
        <X aria-hidden="true" />
      </Button>
    </div>
  )
}

/**
 * Whether a pointer button (mouse, pen or finger) is held down anywhere in the window. The notice going away while a button is
 * held down under it would change what is under the pointer (a card that pushed the page used to move everything below it, and
 * a controller button in the photo went off in the middle of the test): the countdown waits. It listens in
 * capture to also see presses on something that stops propagation. Each pointer counts by its `pointerId`: on a touch
 * screen, with two fingers down, lifting one does not release the other. If the window loses focus with something pressed, its `pointerup` events no longer
 * arrive: they are all taken as released.
 */
function useButtonPressed(): boolean {
  const [pressed, setPressed] = useState(false)
  useEffect(() => {
    const pointers = new Set<number>()
    const down = (e: PointerEvent) => {
      pointers.add(e.pointerId)
      setPressed(true)
    }
    const up = (e: PointerEvent) => {
      pointers.delete(e.pointerId)
      setPressed(pointers.size > 0)
    }
    const releaseAll = () => {
      pointers.clear()
      setPressed(false)
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    window.addEventListener('blur', releaseAll)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
      window.removeEventListener('blur', releaseAll)
    }
  }, [])
  return pressed
}

/**
 * The notice of what was done (success or information), drawn over the bottom of the content (see the top of the file): a box
 * of no height, after `main`, from which the region hangs upwards. It goes away by itself after 8 s.
 */
export function StatusNotice() {
  const notice = useAppState((e) => e.notice)
  const close = useAppState((e) => e.closeNotice)
  const pressed = useButtonPressed()

  // While a button is held down the countdown PAUSES (it is not restarted: a single click does not extend the notice); on release it continues with what
  // was left. Each new notice starts with the full 8 seconds.
  const remaining = useRef({ id: -1, ms: DURATION_MS })
  useEffect(() => {
    if (!notice || notice.kind === 'error') return
    if (remaining.current.id !== notice.id) remaining.current = { id: notice.id, ms: DURATION_MS }
    if (pressed) return
    // `performance.now()` and not `Date.now()`: if the system time changes during a pause, the countdown is neither lengthened nor shortened.
    const start = performance.now()
    const timer = setTimeout(close, remaining.current.ms)
    return () => {
      clearTimeout(timer)
      remaining.current.ms -= performance.now() - start
    }
  }, [notice, close, pressed])

  return (
    <div className="relative z-10 h-0">
      <div role="status" data-region="notices" className="pointer-events-none absolute inset-x-0 bottom-0">
        {notice && notice.kind !== 'error' && <Card key={notice.id} notice={notice} onClose={close} className="pointer-events-auto mb-3" />}
      </div>
    </div>
  )
}

/** The error, in the flow at the top of the content: it stays until it is closed. */
export function ErrorNotice() {
  const notice = useAppState((e) => e.notice)
  const close = useAppState((e) => e.closeNotice)
  return (
    <div role="alert" data-region="errors">
      {notice?.kind === 'error' && <Card key={notice.id} notice={notice} onClose={close} className="mt-3" />}
    </div>
  )
}

/** Both regions together, for a piece of the app shown without its layout (a test). */
export function Notices() {
  return (
    <>
      <StatusNotice />
      <ErrorNotice />
    </>
  )
}
