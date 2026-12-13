// «Guardado en el mando, falta la copia del PC»: a notice that does NOT go away by itself.
//
// When the controller saves and the PC's profiles folder cannot be written, the save is not an error (what
// the controller holds is the important part), but the PC copy falls behind. The «Guardar» notice disappears after 8 s and,
// if the flow continues (save and leave), it is lost: this one stays in view, on every screen, while the
// flag is set, and goes away by itself when a retry succeeds (on saving, on reconnecting the controller,
// on closing the app, or with the button).
//
// The button always appears while the copy is behind: retrying only writes that copy, without touching the controller or what
// is unsaved. With changes to ANOTHER profile, «Guardar» cannot continue while the PC lacks the latest of the one the controller
// holds (it would replace it): the button is the way out, and the text says so.
//
// The live region (`status`) is always on the page, empty if there is nothing to say: what enters is announced.
// It is not atomic (`aria-atomic="false"`): when something inside changes («Al guardar los cambios de ahora…» appears, the
// button turns into «Reintentando…») that is announced, and the title, the text and the reason are not read again.
import { LoaderCircle, RefreshCw, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAppState } from '@/state'
import { capitalize } from '@/logic/text'
import { causeMessage } from '@/api/errors'
import { useTexts } from '@/i18n/state'

export function PcCopyNotice() {
  const stale = useAppState((e) => e.pcCopyStale)
  return (
    <div role="status" aria-atomic="false" data-region="pc-copy">
      {stale && <Content />}
    </div>
  )
}

function Content() {
  const t = useTexts()
  const cause = useAppState((e) => e.copyCause)
  // Why the PC copy failed, in the screen's words (the operating system's text stays in the log).
  const reason = cause ? causeMessage(cause) : null
  const hasChanges = useAppState((e) => e.hasChanges)
  const retrying = useAppState((e) => e.retryingCopy)
  const retry = useAppState((e) => e.retryPcCopy)

  return (
    <div data-status="pc-copy-stale" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b bg-pending-surface px-6 py-2.5 text-pending-text">
      <TriangleAlert aria-hidden="true" className="size-5 shrink-0" />
      <div className="grid min-w-0 flex-1 basis-96 gap-0.5">
        <p className="font-semibold">{t.pcCopy.title}</p>
        <p>{t.pcCopy.text}</p>
        {reason && <p className="text-xs wrap-anywhere">{t.pcCopy.reason(capitalize(reason))}</p>}
        {hasChanges && <p className="text-xs">{t.pcCopy.withChanges}</p>}
      </div>
      <Button variant="secondary" disabled={retrying} onClick={() => void retry()}>
        {retrying ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <RefreshCw aria-hidden="true" />}
        {retrying ? t.pcCopy.retrying : t.pcCopy.retry}
      </Button>
    </div>
  )
}
