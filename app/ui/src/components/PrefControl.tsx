// A sensitivity setting: slider, «−» and «+» buttons and a field to type the value with the keyboard.
//
// All three do the same thing and stay in sync with each other: a click on the track jumps to that point, «−», «+» and the slider's
// arrows move one step at a time (or ten at a time for milliseconds), and the field applies what is typed with Enter or on
// leaving (`NumberField`). The keyboard is optional: it is not needed for anything.
//
// The 150 ms wait before trying it on the controller is handled by the store (`schedulePref`): this way «Guardar» sends
// what is pending first and «Descartar» throws it away. If the control disappears from the screen with something pending, it is
// sent at once. Each control writes to a `scope` (scope): the open profile's row (`game`) or the controller's default value
// (`controller`); when the scope changes it is remounted with the new one's value. If the core does not accept it, its explanation is shown and the
// control goes back to the value the core holds. The explanation, for both the slider and the field, goes below the WHOLE row (slider and
// field), at the control's full width: the field has a fixed width and a message inside it overflowed the row.
//
// Each change carries a number: if an old send finishes while a newer one is waiting (the old one
// was already in flight when the slider was moved again), its result touches nothing.
import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { Minus, Plus } from 'lucide-react'
import type { PrefScope } from '@/api/generated/PrefScope'
import { NumberField } from '@/components/NumberField'
import { Button } from '@/components/ui/button'
import { composeNotice, useAppState, type NoticeText } from '@/state'
import { clamp, step, type PrefControl as Control } from '@/logic/prefs'
import { capitalize } from '@/logic/text'
import { useFormatters, useTexts } from '@/i18n/state'

interface Props {
  control: Control
  /** What is seen in the row («Suave»). */
  label: string
  /** The full name for whoever cannot see the column or the row («umbral del sorbo suave»), if needed. */
  fullName?: string
  /** Where what is changed is written: the profile's row (by default) or the controller's default value. */
  scope?: PrefScope
  /**
   * The `id`s (separated by spaces) of the texts that explain this control (where its value comes from, a notice on the row),
   * for the screen reader to read with the slider and with the field.
   */
  describedBy?: string
  /** Reports the value just sent (the joystick gains' link selector copies it to the others). */
  onChange?: (value: number) => void
}

export function PrefControl({ control, label, fullName, scope = 'game', describedBy, onChange }: Props) {
  const t = useTexts()
  const fmt = useFormatters()
  const schedule = useAppState((e) => e.schedulePref)
  const empty = useAppState((e) => e.flushPref)
  const id = useId()
  const [value, setValue] = useState(control.value)
  const [error, setError] = useState<NoticeText | null>(null)
  // The error for what is typed in the field: the field has a fixed width and hands it over here, to be drawn below the whole row.
  const [fieldError, setFieldError] = useState<string | null>(null)
  const pending = useRef(false)
  /** The number of the last change: only its result counts. */
  const last = useRef(0)
  // The value the core holds now (from the latest view), to return to it if needed.
  const fromCore = useRef(control.value)
  useEffect(() => {
    fromCore.current = control.value
  })

  // What the controller says takes precedence, except while a change is waiting.
  useEffect(() => {
    if (!pending.current) setValue(control.value)
  }, [control.value])

  // If the control disappears with a change waiting, it is sent now.
  useEffect(() => {
    const name = control.name
    return () => void empty(name, scope)
  }, [control.name, scope, empty])

  const change = (updated: number) => {
    const v = clamp(updated, control.min, control.max)
    setValue(v)
    pending.current = true
    onChange?.(v)
    const mine = ++last.current
    void schedule(control.name, v, scope).then((r) => {
      if (mine !== last.current) return
      pending.current = false
      if (r.kind === 'done') {
        setError(null)
        return
      }
      // As an updater: `r.text` may be a function of the catalog, and `setError(fn)` would call it as one.
      if (r.kind === 'error') setError(() => r.text)
      setValue(fromCore.current)
    })
  }

  /**
   * What is typed in the field: it is sent as is, without clipping it to the range, so the core says why it is not valid
   * (with its message). Until the result arrives the slider is not touched: if it fails, it has not moved.
   */
  const writtenApply = async (updated: number): Promise<NoticeText | null | undefined> => {
    const mine = ++last.current
    pending.current = true
    const r = await schedule(control.name, updated, scope)
    // Another change (the slider, «−», «+») has superseded it: it was not applied and there is nothing to say.
    if (mine !== last.current) return undefined
    pending.current = false
    setError(null)
    if (r.kind === 'done') {
      setValue(updated)
      onChange?.(updated)
      return null
    }
    setValue(fromCore.current)
    return r.kind === 'error' ? r.text : undefined
  }

  /**
   * The value on the slider's grid (`min`, `min + step`…): the arrows move it one step at a time, like «−» and «+». A value
   * typed off the step (1303 ms) is shown at the nearest step; the field and the slider's text give the real one.
   */
  const onStep = (v: number) => {
    const p = step(control.unit)
    return clamp(control.min + Math.round((clamp(v, control.min, control.max) - control.min) / p) * p, control.min, control.max)
  }
  const unit = t.sensitivity.units[control.unit] ?? ''
  const name = fmt.lowercase(fullName ?? label)
  const full = control.max > control.min ? ((clamp(value, control.min, control.max) - control.min) / (control.max - control.min)) * 100 : 0
  const errorId = `${id}-error`
  const fieldErrorId = `${id}-field-error`
  const description = [error ? errorId : null, describedBy].filter(Boolean).join(' ') || undefined

  return (
    <div className="grid gap-1">
      {/* `items-start`: the field carries its range below it, and the slider and the buttons stay at the top, with it. */}
      <div className="flex items-start gap-1">
        <Button
          variant="secondary"
          size="icon-sm"
          aria-label={t.sensitivity.lower(name)}
          disabled={value <= control.min}
          onClick={() => change(value - step(control.unit))}
        >
          <Minus aria-hidden="true" />
        </Button>
        <input
          id={id}
          type="range"
          className="slider mt-1 min-w-16 flex-1"
          min={control.min}
          max={control.max}
          step={step(control.unit)}
          value={onStep(value)}
          aria-label={fullName ? capitalize(fullName) : undefined}
          aria-valuetext={`${value}${unit}`}
          aria-describedby={description}
          aria-invalid={error ? true : undefined}
          style={{ '--fill': `${full}%` } as CSSProperties}
          onChange={(e) => change(Number(e.target.value))}
        />
        <Button
          variant="secondary"
          size="icon-sm"
          aria-label={t.sensitivity.raise(name)}
          disabled={value >= control.max}
          onClick={() => change(value + step(control.unit))}
        >
          <Plus aria-hidden="true" />
        </Button>
        <NumberField
          compact
          // It may shrink: its range («De 5 a 100 %») wraps under the field instead of pushing the row out of its card
          // when the language makes it longer. The input itself keeps its width (`shrink-0` in the field).
          label={label}
          accessibleName={t.sensitivity.valueAria(capitalize(fullName ?? label))}
          value={value}
          min={control.min}
          max={control.max}
          step={step(control.unit)}
          integer
          unit={unit.trim()}
          onApply={writtenApply}
          describedBy={describedBy}
          separateError={{ id: fieldErrorId, onChange: setFieldError }}
        />
      </div>
      {error && (
        <p id={errorId} role="alert" className="rounded-md bg-error-surface px-2.5 py-1.5 text-xs wrap-anywhere text-error-text">
          {capitalize(composeNotice(error, t))}
        </p>
      )}
      {fieldError && (
        <p id={fieldErrorId} role="alert" className="rounded-md bg-error-surface px-2.5 py-1.5 text-xs wrap-anywhere text-error-text">
          {capitalize(fieldError)}
        </p>
      )}
    </div>
  )
}
