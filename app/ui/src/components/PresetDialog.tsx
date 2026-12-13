// The sensor 1 triggers preset when it would overwrite thresholds that had already been changed: it asks first.
// (With no own thresholds different from the preset's it does not ask: the core decides with `trigger_preset_overwrites_values`.)
//
// Focus: it starts on «Cancelar», which changes nothing. On cancelling or with Escape it returns to the preset button, which stays
// active; on confirming too, and the preset can be undone with «Descartar» as long as it has not been saved.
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

export function PresetDialog() {
  const dialog = useAppState((e) => e.dialog)
  const goBack = useAppState((e) => e.goBack)
  const confirm = useAppState((e) => e.confirmPs1TriggerPreset)
  const t = useTexts()
  const tp = t.dialogs.triggerPreset

  return (
    <AlertDialog open={dialog?.kind === 'triggerPreset'} onOpenChange={(o) => !o && goBack('triggerPreset')}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{tp.title}</AlertDialogTitle>
          <AlertDialogDescription className="text-foreground">{tp.text}</AlertDialogDescription>
          <p className="text-sm text-muted-foreground">{tp.note}</p>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="secondary">{tp.cancel}</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button onClick={() => void confirm()}>{tp.apply}</Button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
