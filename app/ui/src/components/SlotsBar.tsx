// The note «there are unsaved changes in the slots», with «Guardar las ranuras en el mando» and «Descartar los cambios de las
// ranuras» (they go back to being those the controller holds; it does not ask: it is redoing some assignments, not losing a profile).
// Putting a profile in a slot (or changing a colour or the gesture) writes nothing to the controller until here. If in the meantime another PC saved other slots on the controller, it
// asks before replacing them (the core says so with `needs_confirmation`).
//
// The live region is always on the page, empty if there is nothing unsaved: the note is announced when it leaves. While saving, the
// button is not disabled (it would lose the focus): it carries `aria-disabled` and does nothing.
import { useState } from 'react'
import { cn } from 'cn'
import { LoaderCircle, Save, Undo2 } from 'lucide-react'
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

/** `className` goes on the note (not on the live region, which is always there and takes up nothing when empty): for example, its margin with what is below. */
export function SlotsBar({ className }: { className?: string } = {}) {
  const unsaved = useAppState((e) => e.slots !== null && e.unsavedSlots)
  const saveSlots = useAppState((e) => e.saveSlots)
  const discardSlots = useAppState((e) => e.discardSlots)
  const [saving, setSaving] = useState(false)
  const [discarding, setDiscarding] = useState(false)
  const [question, setQuestion] = useState(false)
  const t = useTexts()
  const tr = t.slots
  const others = t.slots.changedOnController

  const save = async (confirm: boolean) => {
    if (saving || discarding) return
    setSaving(true)
    try {
      const r = await saveSlots(confirm)
      setQuestion(r?.kind === 'needs_confirmation')
    } finally {
      setSaving(false)
    }
  }

  const discard = async () => {
    if (saving || discarding) return
    setDiscarding(true)
    try {
      await discardSlots()
    } finally {
      setDiscarding(false)
    }
  }

  return (
    <div role="status" data-region="unsaved-slots">
      {unsaved && (
        <section
          className={cn(
            'flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-pending-text/40 bg-pending-surface px-4 py-2.5 text-pending-text',
            className,
          )}
        >
          <p className="min-w-0 flex-1 basis-60 text-sm">{tr.pending}</p>
          <Button aria-disabled={saving || undefined} onClick={() => void save(false)}>
            {saving ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Save aria-hidden="true" />}
            {saving ? tr.saving : tr.save}
          </Button>
          <Button variant="secondary" aria-disabled={discarding || undefined} onClick={() => void discard()}>
            {discarding ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Undo2 aria-hidden="true" />}
            {discarding ? tr.discarding : tr.discard}
          </Button>
        </section>
      )}

      <AlertDialog open={question} onOpenChange={(o) => !o && setQuestion(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{others.title}</AlertDialogTitle>
            <AlertDialogDescription className="text-foreground">{others.text}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button variant="secondary">{others.goBack}</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button onClick={() => void save(true)}>{others.replace}</Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
