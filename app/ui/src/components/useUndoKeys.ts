// Ctrl+Z undoes the last edit of the open profile and Ctrl+Y (or Ctrl+Shift+Z) redoes it, anywhere in the Editor except where
// those keys already mean something: a text field (its own undo of what is typed) or an open dialog.
import { useEffect } from 'react'
import { useAppState } from '@/state'

/** The input types whose keys are not text: Ctrl+Z on them is the profile's. */
const NOT_TEXT = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color', 'file', 'image'])

function keysAreTheFieldsOwn(target: EventTarget | null): boolean {
  if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) return true
  if (!(target instanceof Element)) return false
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true
  if (target instanceof HTMLInputElement) return !NOT_TEXT.has(target.type)
  return target.closest('[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]') !== null
}

export function useUndoKeys() {
  const undo = useAppState((e) => e.undo)
  const redo = useAppState((e) => e.redo)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || !(e.ctrlKey || e.metaKey)) return
      const key = e.key.toLowerCase()
      const which = key === 'z' ? (e.shiftKey ? 'redo' : 'undo') : key === 'y' && !e.shiftKey ? 'redo' : null
      if (which === null || keysAreTheFieldsOwn(e.target)) return
      e.preventDefault()
      // Held down, one step: each waits for what is typed and for the core, and repeats would pile up.
      if (e.repeat) return
      void (which === 'undo' ? undo() : redo())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo])
}
