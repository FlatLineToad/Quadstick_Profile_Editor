// Resetting advanced settings that have own values: they are lost, so it asks first.
// (Resetting a single value, or a group with no own values, does not ask.) It can be undone with «Descartar»
// as long as it has not been saved.
//
// Focus: on cancelling, the focus returns to the button that opened the dialog. On confirming, that button is disabled (there is
// nothing left to reset), so the focus goes to the group that was reset (its summary) or, if it was everything, to the title.
import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { useAppState, type OpenDialog } from '@/state'
import { titleOf } from '@/logic/advanced'
import { useTexts, type Texts } from '@/i18n/state'

type Reset = Extract<OpenDialog, { kind: 'reset' }>

/** Where the focus goes on confirming: the summary of the reset group, or the screen's title. */
function focusTarget(d: Reset | null, t: Texts): HTMLElement | null {
  const main = document.querySelector('main')
  if (d?.group) {
    const title = titleOf(t, d.group)
    const summary = [...(main?.querySelectorAll('summary') ?? [])].find((s) => s.querySelector('h2')?.textContent === title)
    if (summary) return summary
  }
  return main?.querySelector<HTMLElement>('h1') ?? null
}

export function ResetDialog() {
  const dialog = useAppState((e) => e.dialog)
  const goBack = useAppState((e) => e.goBack)
  const confirm = useAppState((e) => e.confirmReset)
  const t = useTexts()
  const tr = t.dialogs.reset
  const d = dialog?.kind === 'reset' ? dialog : null
  /** The last dialog opened (when it closes, `d` is already `null`) and whether it was closed by confirming. */
  const last = useRef<Reset | null>(null)
  const confirmed = useRef(false)
  useEffect(() => {
    if (d) last.current = d
  }, [d])

  return (
    <AlertDialog open={d !== null} onOpenChange={(o) => !o && goBack('reset')}>
      <AlertDialogContent
        onCloseAutoFocus={(e) => {
          if (!confirmed.current) return
          confirmed.current = false
          e.preventDefault()
          focusTarget(last.current, t)?.focus()
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{d?.group ? tr.groupTitle(titleOf(t, d.group)) : tr.allTitle}</AlertDialogTitle>
          <AlertDialogDescription className="text-foreground">
            {d && (d.group ? tr.groupText(d.own) : tr.allText(d.own))}
          </AlertDialogDescription>
          <p className="text-sm text-muted-foreground">{tr.note}</p>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="secondary">{tr.cancel}</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button
              variant="danger"
              onClick={() => {
                confirmed.current = true
                void confirm()
              }}
            >
              {tr.reset}
            </Button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
