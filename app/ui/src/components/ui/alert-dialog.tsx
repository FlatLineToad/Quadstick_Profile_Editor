// Based on the shadcn/ui alert dialog (MIT): to ask before something that cannot be
// undone. The buttons say what they do («Descartar y cerrar» / «Volver»).
import * as React from 'react'
import { cn } from 'cn'
import { AlertDialog as AlertDialogPrimitive } from 'radix-ui'

function AlertDialog(props: React.ComponentProps<typeof AlertDialogPrimitive.Root>) {
  return <AlertDialogPrimitive.Root data-slot="alert-dialog" {...props} />
}

const DIALOG = '[data-slot="alert-dialog-content"]'

// Sometimes a dialog opens on answering another one (replace the controller's profile and, once confirmed, overwrite its default values): the
// button just pressed no longer exists and the second one would open with the focus lost, not knowing where to return. That is why the
// last focused place that was not a dialog is remembered.
let lastOutsideDialog: HTMLElement | null = null
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (e) => {
    const el = e.target
    if (el instanceof HTMLElement && !el.closest(DIALOG)) lastOutsideDialog = el
  })
}

function AlertDialogContent({
  className,
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Content>) {
  // These dialogs open from the app's state, without a `Trigger`, and Radix only returns the focus to a `Trigger`:
  // without this, on closing one the focus would land at the start of the page. Whoever had the focus when it opened is stored and,
  // on closing, it is given back (if still there and enabled). Whoever needs to can take it elsewhere with
  // `onCloseAutoFocus` (and `preventDefault`). If on opening the focus is not in the page (it opens on answering another dialog), the
  // last focused place outside the dialogs is used.
  const before = React.useRef<HTMLElement | null>(null)
  return (
    <AlertDialogPrimitive.Portal>
      <AlertDialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/45" />
      <AlertDialogPrimitive.Content
        data-slot="alert-dialog-content"
        className={cn(
          // The contents are laid out so that they fit (they reflow with the width) and never scroll sideways
          // (`overflow-x-hidden`). `max-h` and `overflow-y-auto` are only the last resort for when the system text is so large
          // that they cannot fit in the window at all: nothing is left out of reach.
          'fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100vh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-x-hidden overflow-y-auto rounded-xl border bg-popover p-6 text-popover-foreground shadow-2xl outline-none sm:max-w-md',
          className,
        )}
        onOpenAutoFocus={(e) => {
          const active = document.activeElement
          const onPage = active instanceof HTMLElement && active !== document.body && !active.closest(DIALOG)
          before.current = onPage ? active : lastOutsideDialog
          onOpenAutoFocus?.(e)
        }}
        onCloseAutoFocus={(e) => {
          onCloseAutoFocus?.(e)
          if (e.defaultPrevented) return
          e.preventDefault()
          const el = before.current
          before.current = null
          if (el?.isConnected && !(el instanceof HTMLButtonElement && el.disabled)) el.focus({ preventScroll: true })
        }}
        {...props}
      />
    </AlertDialogPrimitive.Portal>
  )
}

function AlertDialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="alert-dialog-header" className={cn('flex flex-col gap-2 text-left', className)} {...props} />
}

function AlertDialogFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div data-slot="alert-dialog-footer" className={cn('flex flex-wrap justify-end gap-2 pt-1', className)} {...props} />
  )
}

function AlertDialogTitle({ className, ...props }: React.ComponentProps<typeof AlertDialogPrimitive.Title>) {
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn('text-lg leading-tight font-semibold', className)}
      {...props}
    />
  )
}

function AlertDialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Description>) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn('text-sm text-muted-foreground', className)}
      {...props}
    />
  )
}

const AlertDialogAction = AlertDialogPrimitive.Action
const AlertDialogCancel = AlertDialogPrimitive.Cancel

export {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
}
