// The window is closed with unsaved changes: «Descartar y cerrar» or «Volver». With no profile changes but unsaved
// slot changes, the same question about the slots. With nothing unsaved but the PC copy stale (the last save is only on
// the controller), it asks anyway, in other words: «Cerrar igualmente» or «Volver».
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
import { useAppState } from '@/state'
import { useTexts } from '@/i18n/state'

export function CloseDialog() {
  const open = useAppState((e) => e.dialog?.kind === 'close')
  const goBack = useAppState((e) => e.goBack)
  const closeAndExit = useAppState((e) => e.closeAndExit)
  const hasChanges = useAppState((e) => e.hasChanges)
  const slots = useAppState((e) => e.unsavedSlots)
  const staleCopy = useAppState((e) => e.pcCopyStale)
  const t = useTexts()
  const tc = t.dialogs.close
  // What leads the question: the profile's changes, else the slots', else the PC copy alone.
  const reason = hasChanges ? 'changes' : slots ? 'slots' : staleCopy ? 'copy' : 'changes'

  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && goBack('close')}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{reason === 'copy' ? tc.pcCopyTitle : reason === 'slots' ? tc.slotsTitle : tc.title}</AlertDialogTitle>
          <AlertDialogDescription>
            {reason === 'copy' ? tc.pcCopyText : reason === 'slots' ? tc.slotsText : tc.text}
            {reason === 'changes' && slots && <span className="mt-2 block">{tc.slotsToo}</span>}
            {staleCopy && reason !== 'copy' && <span className="mt-2 block">{tc.pcCopyToo}</span>}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="secondary">{tc.goBack}</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button variant="danger" onClick={() => void closeAndExit()}>
              {reason === 'copy' ? tc.closeAnyway : tc.discardAndClose}
            </Button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
