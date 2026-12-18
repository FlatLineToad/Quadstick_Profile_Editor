// A field for typing a number with the keyboard. It is the only one the app uses: the thresholds and other
// editor values (next to their slider) and all those on «Avanzado».
//
// - You type (decimal comma or point); **Enter** or leaving the field applies it; **Escape** restores the previous
//   value. Nothing is sent while typing. A value equal to the one already there sends nothing.
// - **↑ and ↓** raise and lower by one step, like the «−» and «+» buttons: the number changes at once, and the command
//   goes out when the arrow is released or 150 ms pass without pressing it. Holding it down sends a single command,
//   with the final value, not one per repeat.
// - If the text is not a number, or whoever applies it rejects it (the core, with its message), the
//   field keeps what was typed, marked with an error (`aria-invalid` and the message linked with
//   `aria-describedby`), and nothing changes. It does not block the rest of the screen; it is fixed by typing another
//   value, with Escape, or by moving the slider (which brings a new value).
// - The unit and the range are always visible below and beside, not just in a `title`. The visible label
//   is part of the accessible name.
// - The error is drawn below the field, unless the user asks for `separateError` (a compact field in a tight row, next to a
//   slider): then the field does not draw it, it hands it to whoever receives it and still links it with `aria-describedby`.
//
// The value it shows (`value`) belongs to whoever uses it: if it changes from outside (the slider, an event), the
// field shows it, also when something had been typed without applying. When a command succeeds, the field ends up
// showing the value that arrived (if the core adjusts it, that one; if not, what was typed).
//
// Several commands can be in flight at once (another value is typed, or an arrow is pressed, before the previous one
// returns): each starts from the last value that is seen, not the last confirmed one, and only the result of the last
// counts. What is typed and not applied, and the commands in flight, are noted in the store (if there
// is one): «Guardar» and the profile changes wait for them before continuing.
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Minus, Plus } from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { composeNotice, useFieldRegistry, type NoticeText } from '@/state'
import { clampTo, decimalsOf, format, readNumber, sameValue, round } from '@/logic/number'
import { capitalize } from '@/logic/text'
import { useFormatters, useTexts } from '@/i18n/state'

/** The wait between the last arrow press and the command: holding it down sends a single one. */
export const ARROWS_WAIT_MS = 150

export interface NumberFieldProps {
  /** The visible label («Umbral suave»). In compact mode it is not shown: the table row provides it. */
  label: string
  /** The full accessible name, which contains the visible label («Umbral del sorbo suave: valor»). */
  accessibleName?: string
  /** The current value. */
  value: number
  min: number
  max: number
  /** How much the arrows raise and lower. */
  step: number
  /** Integers only (no decimals). */
  integer?: boolean
  /** `%`, `kPa`, `ms`… ('' if none). Shown beside the field and in the range. */
  unit: string
  /**
   * Applies the value. Gives `null` if it succeeded, the message saying why not (the field composes it when painting,
   * so it follows the language, shows it and does not touch the value) or `undefined` if it was not applied and there is nothing to say either (it was cancelled): the
   * field goes back to the previous value. May take a while.
   */
  onApply(value: number): Promise<NoticeText | null | undefined> | NoticeText | null | undefined
  /** An extra sentence describing the field (linked with `aria-describedby`). */
  help?: string
  /** On one line, for a table: without the label in view. */
  compact?: boolean
  /** The range goes on the same line as the help (if any), instead of on its own line. */
  rangeInHelp?: boolean
  /** The range is not shown (another text in the table provides it), but the field still links it with `aria-describedby`. */
  hiddenRange?: boolean
  /** Beside the label (marks such as «Propio» or «Sin guardar»). It does not count towards the field's name. */
  annotations?: ReactNode
  /** After the unit, on the same line (for example, the kPa of a threshold). It describes the field. */
  beside?: ReactNode
  /** The `id`s of other texts that describe the field (where its value comes from, a notice on its row): they are read before its range. */
  describedBy?: string
  /**
   * Where the error is shown when it does not fit inside the field itself (a compact, fixed-width field in a row next to a
   * slider: its message, on a single line, widened it until it overflowed the row and fell on top of its neighbour). `id` is that of the
   * element that draws it, outside the field (the field links it with `aria-describedby`), and `onChange` receives the message, or `null`
   * when there is no error any more. With this the field does NOT draw its error: whoever receives it draws it, where it does fit.
   */
  separateError?: { id: string; onChange(message: string | null): void }
  /**
   * With «−» and «+» on either side of the number, which do what ↓ and ↑ do (one step, the command when they stop being
   * pressed): for a pointer, where only typing or the arrows changed it. The text is what the field changes, in lower case,
   * for their names («Bajar umbral suave del soplo del tubo izquierdo»). They are out of the Tab order (the keyboard has the
   * arrows, and on «Avanzado» they would add some 80 stops) and pressing them leaves the focus where it was.
   */
  steppers?: string
  /**
   * The value shown is one the controller does not apply, and whoever uses the field says why in a text of its own (linked
   * with `describedBy`): the field is marked as invalid until a value is applied, as with its own errors.
   */
  invalid?: boolean
  /** Off: nothing can be typed or stepped (the control it belongs to is off). */
  disabled?: boolean
  className?: string
}

export function NumberField({
  label,
  accessibleName,
  value,
  min,
  max,
  step,
  integer = false,
  unit,
  onApply,
  help,
  compact = false,
  rangeInHelp = false,
  hiddenRange = false,
  annotations,
  beside,
  describedBy,
  separateError,
  steppers,
  invalid = false,
  disabled = false,
  className,
}: NumberFieldProps) {
  const t = useTexts()
  /** The active language's formatters: when they change, the field is written again in the new format. */
  const f = useFormatters()
  const id = useId()
  const registry = useFieldRegistry()
  const [text, setText] = useState(() => format(value))
  const [error, setError] = useState<NoticeText | null>(null)
  /** What is typed now, for the handlers (the state of the last paint may lag behind). */
  const currentText = useRef(text)
  /** Something is typed and not applied. */
  const dirty = useRef(false)
  /** A command is in flight: the `value` change that arrives belongs to that command (or another), not to outside. */
  const inFlight = useRef(false)
  /** The number of the last command: only its result counts. */
  const last = useRef(0)
  /** The value of the command in flight (the last one). */
  const target = useRef(value)
  /** The text of that command: leaving the field with that same text does not send it again. */
  const sent = useRef<string | null>(null)
  /** The last thing rejected, as typed: leaving the field with that same text does not send it again. */
  const rejected = useRef<string | null>(null)
  /** The last `value` that arrived. */
  const lastValue = useRef(value)
  /** The `value` that arrived while a command was in flight: it is the one shown when it returns. */
  const arrived = useRef<number | null>(null)
  /**
   * What was requested a moment ago and has not yet been seen arriving as `value`: when it arrives it is the result of
   * a command from this field (its own change, delayed), not a change from outside, and it does not touch what is typed.
   */
  const requested = useRef<number[]>([])
  /** The value of the pressed arrow, waiting for it to be released or 150 ms to pass. */
  const arrow = useRef<number | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const currentOnApply = useRef(onApply)
  useEffect(() => {
    currentOnApply.current = onApply
  })

  const writeText = (t: string) => {
    currentText.current = t
    setText(t)
  }

  const removeArrow = () => {
    clearTimeout(timer.current)
    arrow.current = null
  }

  // A new value from outside (the slider, an event…) takes precedence over what is typed.
  useEffect(() => {
    if (sameValue(value, lastValue.current)) return
    lastValue.current = value
    const mine = requested.current.findIndex((p) => sameValue(p, value))
    if (mine >= 0) {
      // The result of a command from this field, arriving after the command has returned: it is not from outside.
      requested.current = requested.current.slice(mine + 1)
      return
    }
    requested.current = []
    if (inFlight.current) {
      arrived.current = value
      return
    }
    removeArrow()
    dirty.current = false
    setError(null)
    writeText(format(value))
  }, [value])

  // A change of language: the value is written again with the new decimal mark, before painting (otherwise the old
  // text would differ from `format(value)` and count as typed and not applied). Only when nothing is typed, in flight,
  // waiting on an arrow or marked with an error: those keep what the person sees.
  const firstFormat = useRef(f)
  useLayoutEffect(() => {
    if (firstFormat.current === f) return
    firstFormat.current = f
    if (!dirty.current && !inFlight.current && arrow.current === null && error === null) writeText(format(lastValue.current))
    // It runs again when `error` changes, but the guard above makes it act only on a change of language.
  }, [f, error])

  const apply = async (updated: number, written: string) => {
    // What will remain if nothing is done: what was already sent (if a command is in flight) or what is there.
    const reference = inFlight.current ? target.current : lastValue.current
    if (sameValue(updated, reference)) {
      // Nothing to send. With no command in flight the field shows the value again, properly written; with one, its
      // result will set it.
      if (!inFlight.current) {
        dirty.current = false
        setError(null)
        writeText(format(lastValue.current))
      }
      return
    }
    const mine = ++last.current
    inFlight.current = true
    requested.current = [...requested.current, updated].slice(-8)
    target.current = updated
    sent.current = written
    arrived.current = null
    const request = (async (): Promise<NoticeText | null | undefined> => {
      try {
        return await currentOnApply.current(updated)
      } catch (e) {
        return e instanceof Error ? e.message : String(e)
      }
    })()
    registry?.track(request)
    const reason = await request
    if (mine !== last.current) return
    inFlight.current = false
    const arrivedValue = arrived.current
    arrived.current = null
    if (reason !== null) requested.current = requested.current.filter((p) => !sameValue(p, updated))
    // While the command was flying the person carried on: types something else or holds an arrow. Theirs takes precedence: the
    // result of this command does not touch the text (nor its error) and what gets applied will be decided by its own command.
    if (arrow.current !== null || currentText.current !== written) return
    if (reason === undefined) {
      // It was not applied and there is nothing to say: the previous value is restored.
      dirty.current = false
      rejected.current = null
      setError(null)
      writeText(format(lastValue.current))
    } else if (reason === null) {
      dirty.current = false
      rejected.current = null
      setError(null)
      writeText(format(arrivedValue ?? updated))
    } else {
      // What was typed stays, with its error.
      dirty.current = true
      rejected.current = written
      // As an updater: a message of the catalog is a function, and `setError(fn)` would call it as one.
      setError(() => reason)
      writeText(written)
    }
  }

  /** Sends the arrow that was waiting (on release, or after 150 ms without pressing). */
  const releaseArrow = () => {
    clearTimeout(timer.current)
    const v = arrow.current
    if (v === null) return
    arrow.current = null
    void apply(v, format(v))
  }

  const confirm = async () => {
    // An arrow that is waiting goes out now.
    if (arrow.current !== null) {
      releaseArrow()
      return
    }
    // Nothing typed.
    if (!dirty.current) return
    const written = currentText.current
    // Enter and then leaving the field does not send it twice.
    if (inFlight.current && written === sent.current) return
    // The same as what was already rejected: the error is still in view, no need to ask again.
    if (rejected.current === written) return
    const reading = readNumber(written, { integer, unit })
    if (!reading.ok) {
      rejected.current = written
      const reason: NoticeText =
        reading.reason === 'empty'
          ? (t) => t.field.empty
          : reading.reason === 'not_integer'
            ? (t) => t.field.notAWholeNumber(written.trim())
            : (t) => t.field.notANumber(written.trim())
      setError(() => reason)
      return
    }
    await apply(reading.value, written)
  }

  const returnToPrevious = () => {
    removeArrow()
    dirty.current = false
    rejected.current = null
    setError(null)
    writeText(format(lastValue.current))
  }

  const move = (direction: 1 | -1) => {
    // It starts from what is seen (if it is a number), not from the last confirmed value: with a command in flight, or with
    // another arrow pressed earlier, ↑ and ↓ cancel each other.
    const reading = readNumber(currentText.current, { integer, unit })
    const base = reading.ok ? reading.value : inFlight.current ? target.current : lastValue.current
    const next = clampTo(round(base + direction * step, Math.max(decimalsOf(step), decimalsOf(base))), min, max)
    dirty.current = true
    rejected.current = null
    setError(null)
    writeText(format(next))
    arrow.current = next
    clearTimeout(timer.current)
    timer.current = setTimeout(releaseArrow, ARROWS_WAIT_MS)
  }

  // What each handler needs from the last paint, for whoever calls it later (the store, the timer).
  const currentConfirm = useRef(confirm)
  const currentReleaseArrow = useRef(releaseArrow)
  useEffect(() => {
    currentConfirm.current = confirm
    currentReleaseArrow.current = releaseArrow
  })

  // If the field disappears with an arrow waiting, it is sent at once.
  useEffect(() => () => currentReleaseArrow.current(), [])

  // What is typed and not applied is noted in the store, which applies it before saving or changing profile.
  const notApplied = text !== format(value) && error === null
  useEffect(() => {
    if (!registry) return
    registry.register(id, notApplied ? () => currentConfirm.current() : null)
    return () => registry.register(id, null)
  }, [id, registry, notApplied])

  // The error, to whoever draws it outside the field (if any): on change, and `null` when the field disappears.
  const currentSeparateError = useRef(separateError)
  useEffect(() => {
    currentSeparateError.current = separateError
  })
  // Composed here (in the active language), so a change of language hands over the message again in the new one.
  const message = error === null ? null : composeNotice(error, t)
  useEffect(() => {
    currentSeparateError.current?.onChange(message)
  }, [message])
  useEffect(() => () => currentSeparateError.current?.onChange(null), [])

  const rangeId = `${id}-range`
  const errorId = separateError?.id ?? `${id}-error`
  const helpId = `${id}-help`
  const togetherId = `${id}-beside`
  const describedByIds = [describedBy, rangeId, beside ? togetherId : null, help ? helpId : null, error ? errorId : null]
    .filter(Boolean)
    .join(' ')
  const rangeName = t.field.range(format(min), format(max), unit)

  // «−» and «+» (`steppers`): one step from what is seen, like the arrows; at the end of the range, the one going out of it is off.
  const shownReading = readNumber(text, { integer, unit })
  const shown = shownReading.ok ? shownReading.value : value
  const stepButton = (direction: 1 | -1) => (
    <Button
      type="button"
      variant="secondary"
      size={compact ? 'icon-sm' : 'icon'}
      tabIndex={-1}
      aria-label={direction === 1 ? t.field.raise(steppers ?? '') : t.field.lower(steppers ?? '')}
      disabled={disabled || (direction === 1 ? shown >= max : shown <= min)}
      // The focus stays where it was (in the field, if it was there): the click only moves the number.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => move(direction)}
    >
      {direction === 1 ? <Plus aria-hidden="true" /> : <Minus aria-hidden="true" />}
    </Button>
  )

  const input = (
    <input
      id={id}
      type="text"
      inputMode={integer ? 'numeric' : 'decimal'}
      autoComplete="off"
      spellCheck={false}
      value={text}
      disabled={disabled}
      aria-label={compact ? (accessibleName ?? label) : accessibleName}
      aria-describedby={describedByIds}
      aria-invalid={error || invalid ? true : undefined}
      className={cn(
        'h-9 min-w-0 rounded-md border bg-card px-2 text-right text-sm font-semibold tabular-nums shadow-xs',
        error || invalid ? 'border-destructive' : 'border-input',
        // Compact: the width is fixed (`shrink-0`), so a field that is allowed to shrink wraps its range, not its input.
        compact ? 'h-8 w-16 shrink-0' : 'w-24',
      )}
      onChange={(e) => {
        dirty.current = true
        rejected.current = null
        writeText(e.target.value)
        setError(null)
      }}
      onFocus={(e) => {
        // With the keyboard it is reached with everything selected, to type over it.
        try {
          if (e.target.matches(':focus-visible')) e.target.select()
        } catch {
          // A browser without `:focus-visible`: the cursor is left where it is.
        }
      }}
      onBlur={() => void confirm()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          void confirm()
        } else if (e.key === 'Escape') {
          // With the command in flight there is nothing left to restore: the value that arrives will show.
          if (inFlight.current) return
          if (dirty.current || error) {
            e.preventDefault()
            e.stopPropagation()
            returnToPrevious()
          }
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault()
          move(e.key === 'ArrowUp' ? 1 : -1)
        }
      }}
      onKeyUp={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') releaseArrow()
      }}
    />
  )
  const unitMark = unit !== '' && (
    <span aria-hidden="true" className="text-sm text-muted-foreground">
      {unit}
    </span>
  )

  return (
    <div className={cn('grid gap-0.5', className)}>
      {!compact && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <label htmlFor={id} className="font-medium">
            {label}
          </label>
          {annotations}
        </div>
      )}
      {compact && hiddenRange && (
        // In the sip-and-puff table the label is provided by the left-hand column: here it remains as the field's label, not visible.
        <label htmlFor={id} className="sr-only">
          {label}
        </label>
      )}
      <div className={cn('flex items-center gap-1.5', steppers !== undefined && 'flex-wrap gap-y-0.5')}>
        {steppers !== undefined ? (
          // The «−», the number with its unit and the «+» never part: what goes beside them (the kPa) is what drops below.
          <span className="inline-flex shrink-0 items-center gap-1">
            {stepButton(-1)}
            {input}
            {unitMark}
            {stepButton(1)}
          </span>
        ) : (
          <>
            {input}
            {unitMark}
          </>
        )}
        {beside && (
          <span id={togetherId} className="text-sm text-muted-foreground">
            {beside}
          </span>
        )}
      </div>
      {rangeInHelp && help && !compact ? (
        // The help and the range on a single line («Evita que el gesto parpadee al soltar. De 0 a 10 %.»); each keeps its `id`.
        <p className="help">
          <span id={helpId}>{help}.</span> <span id={rangeId}>{rangeName}.</span>
        </p>
      ) : (
        <>
          <p id={rangeId} className={cn('help', hiddenRange && 'sr-only')}>
            {rangeName}
          </p>
          {help && (
            <p id={helpId} className="help">
              {help}
            </p>
          )}
        </>
      )}
      {message && !separateError && (
        <p id={errorId} role="alert" className="rounded-md bg-error-surface px-2.5 py-1.5 text-xs text-error-text">
          {capitalize(message)}
        </p>
      )}
    </div>
  )
}
