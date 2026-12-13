// «Descartar» in the changes bar asks before throwing away what is not saved: it cannot be undone, and the button is
// next to «Guardar». It says what is lost, and the focused button is the safe one («Volver»), so a second Enter
// in a row throws nothing away. It is the same alert dialog as «Restablecer»; it is drawn from the bar itself.
import { useMemo } from 'react'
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
import { unsavedChanges } from '@/logic/prefs'
import { useTexts } from '@/i18n/state'

export function DiscardDialog() {
  const open = useAppState((e) => e.dialog?.kind === 'discard')
  const name = useAppState((e) => e.profileName) ?? ''
  // What is not saved is stated by the core in the view (the profile, the controller's values or both); the advanced settings,
  // by their store. The interface does not compare against any copy of its own.
  const view = useAppState((e) => e.view)
  const withAdvanced = useAppState((e) => e.advanced?.saved === false)
  const unsaved = useMemo(() => unsavedChanges(view), [view])
  const goBack = useAppState((e) => e.goBack)
  const confirm = useAppState((e) => e.confirmDiscard)
  const t = useTexts()
  const td = t.dialogs.discard

  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && goBack('discard')}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{td.title}</AlertDialogTitle>
          <AlertDialogDescription className="text-foreground">
            {td.text(name, unsaved.profile, withAdvanced, unsaved.controller)}
          </AlertDialogDescription>
          <p className="text-sm text-muted-foreground">{td.note}</p>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="secondary">{td.goBack}</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button variant="danger" onClick={() => void confirm()}>
              {td.discard}
            </Button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
