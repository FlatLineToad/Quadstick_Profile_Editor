// The dialog that asks for a mode's name, to add, duplicate or rename one: a text field of up to 40 characters, Enter accepts.
// The name is checked here as the core checks it (trimmed, at most 40 characters, no control characters) so the error shows next to the
// field without a trip to the core; if the core refuses anyway (`onSubmit` returns `false`), the dialog stays open.
import { useId, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { validModeName } from '@/logic/view'
import { useTexts } from '@/i18n/state'

interface Props {
  open: boolean
  title: string
  /** What the field starts with. */
  initial: string
  /** Receives the trimmed name; `true` closes the dialog, `false` (the core refused) leaves it open. */
  onSubmit(name: string, onError: (text: string) => void): Promise<boolean>
  onClose(): void
  /** Where the focus goes on closing if what opened the dialog is gone or disabled. */
  focusIfNotRestored?: () => HTMLElement | null
}

export function ModeNameDialog({ open, title, initial, onSubmit, onClose, focusIfNotRestored }: Props) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      {open && <Content title={title} initial={initial} onSubmit={onSubmit} onClose={onClose} focusIfNotRestored={focusIfNotRestored} />}
    </Dialog>
  )
}

function Content({ title, initial, onSubmit, onClose, focusIfNotRestored }: Omit<Props, 'open'>) {
  const t = useTexts()
  const tm = t.editor.modes
  const id = useId()
  const [name, setName] = useState(initial)
  const [bad, setBad] = useState(false)
  // The core's own refusal, in its words, next to the field.
  const [refusal, setRefusal] = useState<string | null>(null)
  // Enter pressed twice quickly must not send the name twice.
  const sending = useRef(false)

  const error = refusal ?? (bad ? t.errors.cause.mode.invalid_name : null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (sending.current) return
    const clean = name.trim()
    if (!validModeName(clean)) {
      setBad(true)
      return
    }
    sending.current = true
    setRefusal(null)
    try {
      if (await onSubmit(clean, setRefusal)) onClose()
    } finally {
      sending.current = false
    }
  }

  return (
    <DialogContent
      aria-describedby={undefined}
      focusIfNotRestored={focusIfNotRestored}
      // A click outside closes it only while the name is untouched: a pointer that slips must not throw away what was typed.
      onInteractOutside={(e) => {
        if (name !== initial) e.preventDefault()
      }}
    >
      <form onSubmit={(e) => void submit(e)} className="grid gap-4">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-1">
          <label htmlFor={`${id}-name`} className="text-sm font-medium">
            {tm.nameLabel}
          </label>
          <input
            id={`${id}-name`}
            type="text"
            autoComplete="off"
            className="min-h-9 rounded-md border border-foreground/30 bg-background px-2 py-1"
            value={name}
            aria-invalid={bad || refusal !== null}
            aria-describedby={error === null ? `${id}-help` : `${id}-help ${id}-error`}
            onChange={(e) => {
              setName(e.target.value)
              setBad(false)
              setRefusal(null)
            }}
          />
          <p id={`${id}-help`} className="help">
            {tm.nameHelp}
          </p>
          {error !== null && (
            <p id={`${id}-error`} role="alert" className="rounded-md bg-error-surface px-2.5 py-1.5 text-xs wrap-anywhere text-error-text">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">{tm.cancel}</Button>
          </DialogClose>
          <Button type="submit">{tm.accept}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}
