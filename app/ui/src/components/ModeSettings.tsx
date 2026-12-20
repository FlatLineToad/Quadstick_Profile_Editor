// The «Solo en este modo» block of a mode's tab, under the drawing and the fixed rows: the settings the mode changes while it
// is active (rows `name,,value` of its sheet, `ModeView.settings`; the controller composes them on top of the profile's).
// - Each setting is named as the sensitivity names it (`prefLabel`). Its field takes the mode's range (the core's
//   `Capabilities::mode_settings`, which may be wider than the sensitivity slider's); the settings with options (the mouse
//   curve, the dead zone shape, swapping the lip) are chosen from them, as in the sensitivity. Beside it, what the rest of the
//   profile runs, and «Quitar».
// - A value from the file that the controller does not apply (`reason`) shows its error, and the field what can be
//   corrected: the number as it is written, or the profile's value if the file does not have a whole number there (and
//   then what the file says).
// - «+ Añadir ajuste» offers the settings the mode does not have yet. The one chosen comes with the profile's value, and the
//   focus goes to its field to change it.
// - With no settings and nothing being added, the block does not show: only «+ Añadir ajuste», whose name says the mode.
// - The accessible name of every control says the mode too («Velocidad del ratón en el modo 2»): the sensitivity has the same
//   settings for the whole profile on the same screen, and by name alone they would be the same ones.
// Everything is a click or the keyboard, with buttons of the app's size: nothing depends on dragging or on the right-click
// (an imprecise pointer, `app/PRODUCT.md`). The edits take their turn in the store, and «Quitar» removes the row on screen:
// a second one pressed before the first comes back is not sent (`rowsMoving`).
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Plus } from 'lucide-react'
import { cn } from 'cn'
import type { ModeSettingView } from '@/api/generated/ModeSettingView'
import type { ModeView } from '@/api/generated/ModeView'
import type { PrefView } from '@/api/generated/PrefView'
import { NumberField } from '@/components/NumberField'
import { Button } from '@/components/ui/button'
import { useAppState } from '@/state'
import { MODE_SETTINGS } from '@/logic/capabilities'
import { rowReasonText } from '@/logic/labels'
import { PUFF, SIP, clamp, prefLabel, prefValueText } from '@/logic/prefs'
import { capitalize } from '@/logic/text'
import { useFormatters, useTexts } from '@/i18n/state'

const NO_PREFS: readonly PrefView[] = []

/** The value written in the file, if it is a whole number; `null` if it is not (empty, a text, several inputs). */
function wholeNumber(text: string): number | null {
  const s = text.trim()
  return /^[+-]?\d+$/.test(s) ? Number(s) : null
}

export function ModeSettings({ mode, className }: { mode: ModeView; className?: string }) {
  const t = useTexts()
  const prefs = useAppState((e) => e.view?.prefs) ?? NO_PREFS
  const [adding, setAdding] = useState(false)
  // What takes the focus once it is on screen: the field of a setting just added, or «Añadir ajuste» (after «Quitar» or «Cancelar»).
  const [focus, setFocus] = useState<{ to: 'add' } | { to: 'setting'; name: string } | null>(null)
  const root = useRef<HTMLDivElement & HTMLElement>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const missing = Object.keys(MODE_SETTINGS).filter((n) => !mode.settings.some((s) => s.name === n))

  useEffect(() => {
    if (focus === null) return
    const target =
      focus.to === 'add'
        ? addRef.current
        : root.current?.querySelector(`[data-mode-setting="${focus.name}"]`)?.querySelector<HTMLElement>('input, select')
    // The view may not have come back yet: it is tried again when it does.
    if (!target) return
    target.focus()
    setFocus(null)
  }, [focus, mode.settings, adding])

  const addButton = missing.length > 0 && (
    <Button
      ref={addRef}
      variant="secondary"
      size="sm"
      className="w-fit"
      aria-label={t.modeSettings.addAria(mode.n)}
      onClick={() => setAdding(true)}
    >
      <Plus aria-hidden="true" />
      {t.modeSettings.add}
    </Button>
  )

  if (mode.settings.length === 0 && !adding) {
    if (!addButton) return null
    return (
      <div ref={root} className={className}>
        {addButton}
      </div>
    )
  }

  return (
    <section ref={root} aria-labelledby={titleId} className={cn('grid content-start gap-2', className)}>
      <h2 id={titleId} className="text-lg font-semibold">
        {t.modeSettings.title}
      </h2>
      <p className="help">{t.modeSettings.help}</p>
      {mode.settings.length > 0 && (
        <ul className="grid gap-3">
          {mode.settings.map((s) => (
            <Setting
              key={s.name}
              mode={mode.n}
              setting={s}
              unit={prefs.find((p) => p.name === s.name)?.unit ?? ''}
              onRemoved={() => setFocus({ to: 'add' })}
            />
          ))}
        </ul>
      )}
      {adding ? (
        <Picker
          mode={mode.n}
          missing={missing}
          prefs={prefs}
          onAdded={(name) => {
            setAdding(false)
            setFocus({ to: 'setting', name })
          }}
          onCancel={() => {
            setAdding(false)
            setFocus({ to: 'add' })
          }}
        />
      ) : (
        addButton
      )}
    </section>
  )
}

/** One setting of the mode: its field (or its options), what the rest of the profile runs, «Quitar» and what is wrong with it. */
function Setting({ mode, setting, unit, onRemoved }: { mode: number; setting: ModeSettingView; unit: string; onRemoved(): void }) {
  const t = useTexts()
  const fmt = useFormatters()
  const set = useAppState((e) => e.setModeSetting)
  const remove = useAppState((e) => e.removeModeSetting)
  const id = useId()
  const label = prefLabel(t, setting.name)
  const options = t.sensitivity.block.options[setting.name]
  const show = (v: number) => prefValueText(t, setting.name, setting.min, unit, v)
  const accessibleName = t.modeSettings.inModeAria(label, mode)

  // The field shows what is written if it can (a whole number; one of the options), otherwise the profile's value.
  const written = wholeNumber(setting.value)
  const fits = written !== null && (!options || options[written - setting.min] !== undefined)
  const value = fits ? written : (setting.profile_value ?? setting.min)
  const reason = setting.reason && t.sensitivity.block.problem(capitalize(rowReasonText(t, setting.reason)))
  const writtenText = setting.reason && !fits && setting.value.trim() !== '' ? t.modeSettings.written(setting.value) : null
  const elsewhere = setting.profile_value === null ? undefined : t.modeSettings.elsewhere(show(setting.profile_value))
  const reasonId = `${id}-reason`
  const writtenId = `${id}-written`
  const describedBy = [reason ? reasonId : null, writtenText ? writtenId : null].filter(Boolean).join(' ') || undefined

  /** Applies a value: `null` if it went through, the core's words if it refused, `undefined` if it was not sent. */
  const apply = async (v: number): Promise<string | null | undefined> => {
    let refusal: string | null = null
    const saved = await set(mode, setting.name, v, (text) => {
      refusal = text
    })
    return saved ? null : (refusal ?? undefined)
  }

  const removeButton = (
    <Button
      variant="secondary"
      size="sm"
      aria-label={t.modeSettings.removeAria(label, mode)}
      onClick={() => void remove(mode, setting.name).then((removed) => removed && onRemoved())}
    >
      {t.modeSettings.remove}
    </Button>
  )

  return (
    <li data-mode-setting={setting.name} className="grid gap-1">
      {options ? (
        <OptionsField
          label={label}
          accessibleName={accessibleName}
          value={value}
          options={options.map((text, i) => ({ value: setting.min + i, text }))}
          elsewhere={elsewhere}
          describedBy={describedBy}
          invalid={reason !== null}
          remove={removeButton}
          onApply={apply}
        />
      ) : (
        <NumberField
          label={label}
          accessibleName={accessibleName}
          value={value}
          min={setting.min}
          max={setting.max}
          step={1}
          integer
          unit={(t.sensitivity.units[unit] ?? '').trim()}
          annotations={removeButton}
          beside={elsewhere}
          help={SIP.includes(setting.name) || PUFF.includes(setting.name) ? t.modeSettings.zeroUsesShared : undefined}
          describedBy={describedBy}
          invalid={reason !== null}
          steppers={fmt.lowercase(accessibleName)}
          onApply={apply}
        />
      )}
      {reason && (
        <p id={reasonId} className="rounded-md bg-error-surface px-2.5 py-1.5 text-xs text-error-text">
          {reason}
        </p>
      )}
      {writtenText && (
        <p id={writtenId} className="help">
          {writtenText}
        </p>
      )}
    </li>
  )
}

/**
 * A setting with options: a list to choose from, which applies on choosing, with its error under it. The list shows the option
 * chosen at once, while its edit is on its way (as `OptionsControl` does), and goes back to the profile's if it isn't accepted.
 */
function OptionsField({
  label,
  accessibleName,
  value: current,
  options,
  elsewhere,
  describedBy,
  invalid,
  remove,
  onApply,
}: {
  label: string
  /** The accessible name, which has the visible label in it. */
  accessibleName: string
  value: number
  options: { value: number; text: string }[]
  elsewhere: string | undefined
  describedBy: string | undefined
  invalid: boolean
  remove: ReactNode
  onApply(value: number): Promise<string | null | undefined>
}) {
  const id = useId()
  const [value, setValue] = useState(current)
  const [error, setError] = useState<string | null>(null)
  const pending = useRef(false)
  const last = useRef(0)
  const fromCore = useRef(current)
  useEffect(() => {
    fromCore.current = current
    if (!pending.current) setValue(current)
  }, [current])

  const choose = (chosen: number) => {
    setValue(chosen)
    setError(null)
    pending.current = true
    const mine = ++last.current
    void onApply(chosen).then((refusal) => {
      // Only the result of the last one chosen counts.
      if (mine !== last.current) return
      pending.current = false
      if (refusal === null) return
      setError(refusal ?? null)
      setValue(fromCore.current)
    })
  }

  const elsewhereId = `${id}-elsewhere`
  const errorId = `${id}-error`
  const ids = [describedBy, elsewhere ? elsewhereId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined
  return (
    <div className="grid gap-0.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <label htmlFor={id} className="font-medium">
          {label}
        </label>
        {remove}
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <select
          id={id}
          value={value}
          aria-label={accessibleName}
          aria-describedby={ids}
          aria-invalid={invalid || error !== null ? true : undefined}
          className={cn(
            'h-9 rounded-md border bg-background px-2 text-sm',
            invalid || error !== null ? 'border-destructive' : 'border-input',
          )}
          onChange={(e) => choose(Number(e.target.value))}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.text}
            </option>
          ))}
        </select>
        {elsewhere && (
          <span id={elsewhereId} className="text-sm text-muted-foreground">
            {elsewhere}
          </span>
        )}
      </div>
      {error && (
        <p id={errorId} role="alert" className="rounded-md bg-error-surface px-2.5 py-1.5 text-xs text-error-text">
          {capitalize(error)}
        </p>
      )}
    </div>
  )
}

/** The list of the settings the mode does not have yet, with «Añadir» and «Cancelar». Escape cancels too. */
function Picker({
  mode,
  missing,
  prefs,
  onAdded,
  onCancel,
}: {
  mode: number
  missing: string[]
  prefs: readonly PrefView[]
  onAdded(name: string): void
  onCancel(): void
}) {
  const t = useTexts()
  const set = useAppState((e) => e.setModeSetting)
  const id = useId()
  const [choice, setChoice] = useState(missing[0])
  // What the list shows and «Añadir» adds: the choice, while the mode still lacks it. If the mode got it meanwhile (from the
  // sheet, a redo), the list no longer offers it and shows its first one: that one is what is added, never the one on screen.
  const current = missing.includes(choice) ? choice : missing[0]
  const [error, setError] = useState<string | null>(null)
  const select = useRef<HTMLSelectElement>(null)
  useEffect(() => select.current?.focus(), [])

  const add = async () => {
    if (current === undefined) return
    const [min, max] = MODE_SETTINGS[current]
    // It comes with what the rest of the profile runs: the mode does the same until its value is changed.
    const value = clamp(prefs.find((p) => p.name === current)?.value ?? min, min, max)
    setError(null)
    if (await set(mode, current, value, setError)) onAdded(current)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    onCancel()
  }

  return (
    <div className="grid w-fit max-w-full gap-2 rounded-md border border-border p-3" onKeyDown={onKeyDown}>
      <div className="grid gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          {t.modeSettings.setting}
        </label>
        <select
          ref={select}
          id={id}
          value={current ?? ''}
          aria-label={t.modeSettings.settingAria(mode)}
          aria-describedby={error ? `${id}-error` : undefined}
          className="h-9 max-w-full rounded-md border border-input bg-background px-2 text-sm"
          onChange={(e) => {
            setChoice(e.target.value)
            setError(null)
          }}
        >
          {missing.map((n) => (
            <option key={n} value={n}>
              {prefLabel(t, n)}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" aria-label={t.modeSettings.confirmAddAria(mode)} onClick={() => void add()}>
          {t.modeSettings.confirmAdd}
        </Button>
        <Button variant="secondary" size="sm" onClick={onCancel}>
          {t.modeSettings.cancel}
        </Button>
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="rounded-md bg-error-surface px-2.5 py-1.5 text-xs text-error-text">
          {capitalize(error)}
        </p>
      )}
    </div>
  )
}
