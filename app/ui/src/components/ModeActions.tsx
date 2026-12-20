// The line under the mode tabs (the owner's wish, 2026-12-18, as yoke has it): «Add mode» and, after the name of the mode on screen,
// what can be done with it: «Rename», «Duplicate» and «Remove». Discreet to look at (no border), but with the height of any other
// small button, for an imprecise pointer; and together, not a menu, which would be two targets. Add, rename and duplicate ask for the name in a dialog; remove asks
// only if the mode has rows with an output (they leave the profile, and «Descartar» brings them back until it is saved).
import { useEffect, useId, useRef, useState } from 'react'
import { Copy, Pencil, Plus, Trash2 } from 'lucide-react'
import type { ModeView } from '@/api/generated/ModeView'
import { ModeName } from '@/components/ModeHeader'
import { ModeNameDialog } from '@/components/ModeNameDialog'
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
import { MAX_MODE_NAME, modeTabId } from '@/logic/view'
import { useTexts } from '@/i18n/state'

/** What a profile can hold; the core refuses the 17th (`ModeReason::too_many`). */
const MAX_MODES = 16

type Open = 'add' | 'rename' | 'duplicate' | 'remove' | null

interface Props {
  modes: ModeView[]
  /** The number of the mode on screen. */
  selected: number
  onSelect(n: number): void
  /**
   * Only «Add mode»: what is on screen is not a mode (the CSV sheet's preferences), so there is none to rename, duplicate or
   * remove.
   */
  addOnly?: boolean
}

export function ModeActions({ modes, selected, onSelect, addOnly = false }: Props) {
  const t = useTexts()
  const tm = t.editor.modes
  const addMode = useAppState((e) => e.addMode)
  const duplicateMode = useAppState((e) => e.duplicateMode)
  const renameMode = useAppState((e) => e.renameMode)
  const removeMode = useAppState((e) => e.removeMode)
  const [open, setOpen] = useState<Open>(null)
  const labelId = useId()
  const confirmed = useRef(false)
  const mode = modes.find((m) => m.n === selected) ?? modes[0]
  const full = modes.length >= MAX_MODES
  const alone = modes.length <= 1
  const rows = mode.rows.filter((r) => r.output !== null).length
  // The title of the dialogs is text, not a node.
  const modeLabel = `${t.editor.mode(mode.n)}${mode.name === null ? '' : ` · ${mode.name}`}`

  // After removing, the focus goes to the tab of the mode that is shown: the «Remove» button can have been left disabled.
  const focusTab = useRef<number | null>(null)
  // Makes the effect below run even if nothing else changes (a refusal with no dialog open).
  const [, setRefused] = useState(0)
  useEffect(() => {
    if (focusTab.current === null) return
    document.getElementById(modeTabId(focusTab.current))?.focus()
    focusTab.current = null
  })

  const copyName = () => {
    if (mode.name === null) return ''
    const copy = tm.copyOf(mode.name)
    if ([...copy].length <= MAX_MODE_NAME) return copy
    // Too long: the base name is cut (by characters) so the copy's name fits.
    const extra = [...copy].length - [...mode.name].length
    return tm.copyOf([...mode.name].slice(0, MAX_MODE_NAME - extra).join('').trimEnd())
  }

  // The mode just created: the focus goes to its tab on closing the dialog (the button that opened it can be disabled by then).
  const created = useRef(1)
  const toCreated = () => document.getElementById(modeTabId(created.current))
  const afterNew = (view: { modes: unknown[] } | null) => {
    if (!view) return false
    created.current = view.modes.length
    onSelect(view.modes.length)
    return true
  }

  const remove = async () => {
    const view = await removeMode(mode.n)
    if (!view) {
      // The core refused: the focus goes back to the tab on screen, not to the page.
      focusTab.current = mode.n
      setOpen(null)
      setRefused((k) => k + 1)
      return
    }
    const next = Math.max(1, mode.n - 1)
    onSelect(next)
    focusTab.current = next
  }

  return (
    <>
      <div data-region="mode-actions" className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button variant="ghost" size="sm" className="px-2" disabled={full} onClick={() => setOpen('add')}>
          <Plus aria-hidden="true" />
          {tm.add}
        </Button>
        {!addOnly && (
          <div role="group" aria-labelledby={labelId} className="flex flex-wrap items-center gap-1 border-l border-border pl-3">
            <span id={labelId} className="mr-1 text-sm text-muted-foreground wrap-anywhere">
              <ModeName n={mode.n} name={mode.name} />
            </span>
            <Button variant="ghost" size="sm" className="px-2" onClick={() => setOpen('rename')}>
              <Pencil aria-hidden="true" />
              {tm.rename}
            </Button>
            <Button variant="ghost" size="sm" className="px-2" disabled={full} onClick={() => setOpen('duplicate')}>
              <Copy aria-hidden="true" />
              {tm.duplicate}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="px-2"
              disabled={alone}
              onClick={() => {
                if (rows === 0) void remove()
                else setOpen('remove')
              }}
            >
              <Trash2 aria-hidden="true" />
              {tm.remove}
            </Button>
          </div>
        )}
      </div>
      {full && <p className="w-full help">{tm.addLimit(MAX_MODES)}</p>}

      <ModeNameDialog
        open={open === 'add'}
        title={tm.nameTitleAdd}
        initial=""
        onSubmit={async (name, err) => afterNew(await addMode(name, err))}
        focusIfNotRestored={toCreated}
        onClose={() => setOpen(null)}
      />
      <ModeNameDialog
        open={open === 'rename'}
        title={tm.nameTitleRename(modeLabel)}
        initial={mode.name ?? ''}
        onSubmit={async (name, err) => (await renameMode(mode.n, name, err)) !== null}
        onClose={() => setOpen(null)}
      />
      <ModeNameDialog
        open={open === 'duplicate'}
        title={tm.nameTitleDuplicate(modeLabel)}
        initial={copyName()}
        onSubmit={async (name, err) => afterNew(await duplicateMode(mode.n, name, err))}
        focusIfNotRestored={toCreated}
        onClose={() => setOpen(null)}
      />

      <AlertDialog open={open === 'remove'} onOpenChange={(o) => !o && setOpen(null)}>
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            if (!confirmed.current) return
            confirmed.current = false
            e.preventDefault()
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{tm.removeTitle(modeLabel)}</AlertDialogTitle>
            <AlertDialogDescription className="text-foreground">{tm.removeText(rows)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button variant="secondary">{tm.cancel}</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button
                variant="danger"
                onClick={() => {
                  confirmed.current = true
                  void remove()
                }}
              >
                {tm.remove}
              </Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
