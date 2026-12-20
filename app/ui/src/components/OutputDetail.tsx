// The panel of a button chosen in the controller drawing: what it does in the game (optional, it is shown on the drawing),
// which gestures activate it (each as drop-downs that move the button to another gesture, and «Quitar»), or, if none
// activates it, «Elegir un gesto». Each line is one row of the profile: a gesture that also does other things keeps
// doing them, whether the button is moved to it or away from it.
import { useId, useRef, useState } from 'react'
import { Info, Plus, X } from 'lucide-react'
import type { RowView } from '@/api/generated/RowView'
import { GestureFunction } from '@/components/GestureFunction'
import { type GestureField, GesturePicker } from '@/components/GesturePicker'
import { Button } from '@/components/ui/button'
import { useKeepFocus } from '@/components/useKeepFocus'
import { useAppState } from '@/state'
import { inputOf, inputsLabel, outputLabel, rowReasonText } from '@/logic/labels'
import { useGameController } from '@/components/useGameController'
import { outputGestures } from '@/logic/controller'
import { useTexts } from '@/i18n/state'

interface Props {
  output: string
  /** The mode the buttons act on: the one on screen. */
  mode: number
  rows: RowView[]
  onChooseGesture(): void
  onClose(): void
}

export function OutputDetail({ output, mode, rows, onChooseGesture, onClose }: Props) {
  const t = useTexts()
  const removeRow = useAppState((e) => e.removeRow)
  const moveRow = useAppState((e) => e.moveRow)
  // Where the last gesture was moved to, and from which drop-down: its new line gives that drop-down the focus back. Each
  // line is keyed by its row and its gesture: moving keeps the row's number but changes its gesture, so the line is a new
  // one and takes the focus when it appears (the confirm button the focus was on is gone). It is forgotten when the move
  // ends: by then the new line is there. If the move was not done there is none, and a line that comes to that gesture
  // later, from another edit, does not take the focus.
  const [moved, setMoved] = useState<{ to: string; field: GestureField } | null>(null)
  const gestures = outputGestures(rows).get(output) ?? []
  const kind = useGameController()
  const outputName = outputLabel(output, kind).text
  const { title, onFocus, onBlur } = useKeepFocus()

  return (
    <section
      aria-labelledby="output-detail"
      onFocus={onFocus}
      onBlur={onBlur}
      className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2 rounded-lg border border-foreground/30 bg-background px-3 py-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 ref={title} id="output-detail" tabIndex={-1} className="text-sm font-semibold">
          {outputName}
        </h3>
        <Button variant="ghost" size="sm" onClick={onClose}>
          <X aria-hidden="true" />
          {t.outputDetail.close}
        </Button>
      </div>
      <ActionField key={`${mode}-${output}`} mode={mode} output={output} current={gestures.find((f) => f.action)?.action ?? ''} enabled={gestures.length > 0} />
      {gestures.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">{t.outputDetail.noGesture}</p>
          <Button size="sm" onClick={onChooseGesture}>
            <Plus aria-hidden="true" />
            {t.outputDetail.chooseGesture}
          </Button>
        </div>
      ) : (
        <>
          <p className="text-sm">{t.outputDetail.triggeredBy}</p>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
            {gestures.map((f) => {
              const gesture = inputsLabel(f.inputs).text
              const at = f.row
              return (
                <li key={`${at}-${inputOf(f)}`} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <GesturePicker
                    input={inputOf(f)}
                    output={output}
                    rows={rows}
                    gesture={gesture}
                    focusField={moved?.to === inputOf(f) ? moved.field : undefined}
                    onMove={(to, field) => {
                      if (at === null) return
                      const mine = { to, field }
                      setMoved(mine)
                      void moveRow(mode, at, inputOf(f), to).then(() => setMoved((now) => (now === mine ? null : now)))
                    }}
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    className="ml-auto"
                    aria-label={t.outputDetail.removeAria(gesture, outputName)}
                    onClick={() => {
                      if (at !== null) void removeRow(mode, at, inputOf(f))
                    }}
                  >
                    {t.outputDetail.remove}
                  </Button>
                  <GestureFunction mode={mode} row={f} gesture={gesture} />
                  {f.reason && (
                    <p className="flex w-full items-start gap-1.5 text-xs text-muted-foreground">
                      <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                      <span className="block first-letter:uppercase">{rowReasonText(t, f.reason)}</span>
                    </p>
                  )}
                  {/* Keyed by row and gesture too: after a removal another gesture's row can take this number, and it must
                      not inherit this field's draft or its refusal. */}
                  {at !== null && (
                    <NoteField key={`${mode}-${at}-${inputOf(f)}`} mode={mode} row={at} input={inputOf(f)} gesture={gesture} current={f.note ?? ''} />
                  )}
                </li>
              )
            })}
          </ul>
          <Button variant="ghost" size="sm" className="w-fit" onClick={onChooseGesture}>
            <Plus aria-hidden="true" />
            {t.outputDetail.anotherGesture}
          </Button>
        </>
      )}
    </section>
  )
}

/**
 * The note of a gesture's row (column K of the profile, row `row` of the file): one line of free text the controller
 * ignores. It is saved on leaving the field or with Enter (the focus stays in the field, also when the core refuses it);
 * Escape goes back to what is saved; empty removes it. A text the core refused is not sent again until it changes. Its
 * accessible name says whose gesture it is (`gesture`, as the panel names it): there is one per gesture in the panel.
 */
export function NoteField({
  mode,
  row,
  input,
  gesture,
  current,
}: {
  mode: number
  row: number
  input: string
  gesture: string
  current: string
}) {
  const t = useTexts()
  const setNoteAt = useAppState((e) => e.setNoteAt)
  const id = useId()
  // What is typed while it is not saved; `null` = what the profile says.
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The last text the core refused: leaving the field with it unchanged does not send it again.
  const refused = useRef<string | null>(null)
  const save = async () => {
    if (draft === null || draft === refused.current) return
    if (draft.trim() === current) {
      setDraft(null)
      return
    }
    // Only a refusal marks the text: one not sent because another row edit was under way is sent on the next try.
    let refusal = false
    const saved = await setNoteAt(mode, row, input, draft, (text) => {
      refusal = true
      setError(text)
    })
    if (saved) setDraft(null)
    else if (refusal) refused.current = draft
  }
  return (
    <div className="grid w-full gap-1">
      <label htmlFor={`${id}-note`} className="text-sm font-medium">
        {t.outputDetail.note}
      </label>
      <input
        id={`${id}-note`}
        aria-label={t.outputDetail.noteOf(gesture)}
        type="text"
        autoComplete="off"
        className="min-h-9 w-full rounded-md border border-foreground/30 bg-background px-2 py-1"
        value={draft ?? current}
        aria-invalid={error !== null}
        aria-describedby={[`${id}-help`, error !== null && `${id}-error`].filter(Boolean).join(' ')}
        onChange={(e) => {
          setDraft(e.target.value)
          setError(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            void save()
          } else if (e.key === 'Escape' && draft !== null) {
            e.preventDefault()
            setDraft(null)
            setError(null)
          }
        }}
        onBlur={() => void save()}
      />
      <p id={`${id}-help`} className="help">
        {t.outputDetail.noteHelp}
      </p>
      {error !== null && (
        <p id={`${id}-error`} role="alert" className="rounded-md bg-error-surface px-2.5 py-1.5 text-xs wrap-anywhere text-error-text">
          {error}
        </p>
      )}
    </div>
  )
}

/**
 * What the button does in the game («Saltar»): optional, it is kept in the profile with the button's gestures (so without a
 * gesture there is nowhere to keep it, and the field is disabled) and both drawings show it next to the button's name (the
 * mouthpiece view has this same field in the panel of each part, one per gesture with an output). It is
 * saved on leaving the field or with Enter; Escape goes back to what is saved; empty removes it.
 */
export function ActionField({
  mode,
  output,
  current,
  enabled,
  label,
  help = true,
}: {
  mode: number
  output: string
  current: string
  enabled: boolean
  /** The label, when the panel has several of these fields and each must say whose it is; by default, the plain one. */
  label?: string
  /** Whether the line of help goes below. Without it nothing is lost: the label says what the field is. */
  help?: boolean
}) {
  const t = useTexts()
  const setAction = useAppState((e) => e.setAction)
  const id = useId()
  // What is typed while it is not saved; `null` = what the profile says.
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const value = draft ?? current
  const save = async () => {
    if (draft === null) return
    if (draft.trim() === current) {
      setDraft(null)
      return
    }
    if (await setAction(mode, output, draft, setError)) setDraft(null)
  }
  return (
    <div className="grid gap-1">
      <label htmlFor={`${id}-action`} className="text-sm font-medium">
        {label ?? t.outputDetail.action}
      </label>
      <input
        id={`${id}-action`}
        type="text"
        autoComplete="off"
        maxLength={40}
        disabled={!enabled}
        placeholder={enabled ? t.outputDetail.actionPlaceholder : undefined}
        className="min-h-9 max-w-80 rounded-md border border-foreground/30 bg-background px-2 py-1 disabled:cursor-not-allowed disabled:opacity-60"
        value={enabled ? value : ''}
        aria-invalid={error !== null}
        aria-describedby={[help && `${id}-help`, error !== null && `${id}-error`].filter(Boolean).join(' ') || undefined}
        onChange={(e) => {
          setDraft(e.target.value)
          setError(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            void save()
          } else if (e.key === 'Escape' && draft !== null) {
            e.preventDefault()
            setDraft(null)
            setError(null)
          }
        }}
        onBlur={() => void save()}
      />
      {help && (
        <p id={`${id}-help`} className="help">
          {enabled ? t.outputDetail.actionHelp : t.outputDetail.actionNoGesture}
        </p>
      )}
      {error !== null && (
        <p id={`${id}-error`} role="alert" className="rounded-md bg-error-surface px-2.5 py-1.5 text-xs wrap-anywhere text-error-text">
          {error}
        </p>
      )}
    </div>
  )
}
