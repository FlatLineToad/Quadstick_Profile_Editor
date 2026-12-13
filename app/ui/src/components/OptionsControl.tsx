// A setting that is a choice among a few options (the mouse curve, the shape of the dead zone): a dropdown instead of a
// 0-to-2 slider. It writes like `PrefControl` (`schedulePref`, with its delay) and shows the core's explanation if it does not accept it.
import { useEffect, useId, useRef, useState } from 'react'
import type { PrefScope } from '@/api/generated/PrefScope'
import { composeNotice, useAppState, type NoticeText } from '@/state'
import { useTexts } from '@/i18n/state'
import type { PrefControl as Control } from '@/logic/prefs'
import { capitalize } from '@/logic/text'

export interface Choice {
  value: number
  text: string
}

interface Props {
  control: Control
  label: string
  options: readonly Choice[]
  scope?: PrefScope
  describedBy?: string
}

export function OptionsControl({ control, label, options, scope = 'game', describedBy }: Props) {
  const t = useTexts()
  const schedule = useAppState((e) => e.schedulePref)
  const empty = useAppState((e) => e.flushPref)
  const id = useId()
  const [value, setValue] = useState(control.value)
  const [error, setError] = useState<NoticeText | null>(null)
  const pending = useRef(false)
  const last = useRef(0)
  const fromCore = useRef(control.value)
  useEffect(() => {
    fromCore.current = control.value
  })
  useEffect(() => {
    if (!pending.current) setValue(control.value)
  }, [control.value])
  useEffect(() => {
    const name = control.name
    return () => void empty(name, scope)
  }, [control.name, scope, empty])

  const change = (updated: number) => {
    setValue(updated)
    pending.current = true
    const mine = ++last.current
    void schedule(control.name, updated, scope).then((r) => {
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

  const errorId = `${id}-error`
  return (
    <div className="grid gap-1">
      <select
        value={value}
        aria-label={capitalize(label)}
        aria-describedby={[error ? errorId : null, describedBy].filter(Boolean).join(' ') || undefined}
        aria-invalid={error ? true : undefined}
        className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
        onChange={(e) => change(Number(e.target.value))}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.text}
          </option>
        ))}
      </select>
      {error && (
        <p id={errorId} role="alert" className="rounded-md bg-error-surface px-2.5 py-1.5 text-xs wrap-anywhere text-error-text">
          {capitalize(composeNotice(error, t))}
        </p>
      )}
    </div>
  )
}
