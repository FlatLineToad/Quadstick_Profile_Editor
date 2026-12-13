// Based on the shadcn/ui dialog (MIT). Without the closing «X»: each dialog of the configurator
// has its buttons named after what they do («Cancelar», «Volver»).
import * as React from 'react'
import { cn } from 'cn'
import { Dialog as DialogPrimitive } from 'radix-ui'

function Dialog(props: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogClose(props: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogContent({
  className,
  children,
  onOpenAutoFocus,
  onCloseAutoFocus,
  focusIfNotRestored,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  /**
   * Where the focus goes on closing if whoever opened the dialog is no longer in the page (what was chosen in the dialog removed it
   * before closing: «Elegir un gesto» stops existing as soon as the button has one). Without this, the focus would land on `body`.
   */
  focusIfNotRestored?: () => HTMLElement | null
}) {
  // As in `alert-dialog.tsx`: these dialogs open from the screen's state (a table cell, a button's panel),
  // without a `Trigger`, and Radix only returns the focus to a `Trigger`; without this, on closing one the focus would land on `body` and the keyboard
  // would go back to the start of the page. Whoever had the focus when it opened is stored and, on closing, it is given back (if still in the
  // page and enabled; if not, to `focusIfNotRestored`). Whoever needs to can take it elsewhere with `onCloseAutoFocus` (and
  // `preventDefault`).
  const before = React.useRef<HTMLElement | null>(null)
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/45" />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          // The contents are laid out so that they fit (they reflow with the width) and never scroll sideways
          // (`overflow-x-hidden`). `max-h` and `overflow-y-auto` are only the last resort for when the system text is so large
          // that they cannot fit in the window at all: nothing is left out of reach.
          'fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100vh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-x-hidden overflow-y-auto rounded-xl border bg-popover p-6 text-popover-foreground shadow-2xl outline-none sm:max-w-lg',
          className,
        )}
        onOpenAutoFocus={(e) => {
          const active = document.activeElement
          before.current = active instanceof HTMLElement && active !== document.body ? active : null
          onOpenAutoFocus?.(e)
        }}
        onCloseAutoFocus={(e) => {
          onCloseAutoFocus?.(e)
          if (e.defaultPrevented) return
          e.preventDefault()
          const el = before.current
          before.current = null
          if (el?.isConnected && !(el instanceof HTMLButtonElement && el.disabled)) el.focus({ preventScroll: true })
          else focusIfNotRestored?.()?.focus({ preventScroll: true })
        }}
        {...props}
      >
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="dialog-header" className={cn('flex flex-col gap-1.5 text-left', className)} {...props} />
}

function DialogFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="dialog-footer" className={cn('flex flex-wrap justify-end gap-2', className)} {...props} />
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn('text-lg leading-tight font-semibold', className)}
      {...props}
    />
  )
}

function DialogDescription({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn('text-sm text-muted-foreground', className)}
      {...props}
    />
  )
}

export { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle }
