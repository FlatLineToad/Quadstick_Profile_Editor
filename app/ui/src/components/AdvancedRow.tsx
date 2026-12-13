// An advanced setting on the «Avanzado» screen: its label with a mark of where the value comes from («Propio», «General» or
// «De fábrica»), whether it is unsaved and whether the profile row is invalid, the field to type it in (with unit,
// range and, for thresholds, the kPa they correspond to), its description and the «Restablecer» button.
//
// «Restablecer» only appears where there is something to remove: an own value, or a profile row that is invalid. When it is
// pressed the focus moves to the field (the button disappears with the focus on it).
//
// A change is applied immediately (like the rest of the app): the core tries it on the controller and, if invalid, the field
// shows its message. The numbers carry «−» and «+» for a pointer (the keyboard has ↑ and ↓). The yes/no settings (inverting an
// axis) are a switch, not a field.
import { useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { cn } from 'cn'
import type { ParamView } from '@/api/generated/ParamView'
import { NumberField } from '@/components/NumberField'
import { Button } from '@/components/ui/button'
import { composeNotice, useAppState, type NoticeText } from '@/state'
import { format } from '@/logic/number'
import { descriptionOf, labelOf, unitOf } from '@/logic/advanced'
import { capitalize } from '@/logic/text'
import { useFormatters, useTexts } from '@/i18n/state'

interface Props {
  p: ParamView
  /** The full name («Umbral suave del soplo del sensor 1»). */
  name: string
  /** This setting's row in the profile is invalid (the controller ignores it). */
  bad?: boolean
  /**
   * The row is a cell of the sip-and-puff table: the label, the help and the range come from the left-hand column
   * (`helpId` is the id of the text that carries them, which the field links to). Only the field, its marks and its button go here.
   */
  cell?: { helpId: string }
}

const mark = 'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium'

/** The marks next to the label: where the value comes from, whether it is unsaved and whether the row is invalid. */
function Marks({ p, bad }: { p: ParamView; bad: boolean }) {
  const t = useTexts()
  const unsaved = p.own !== p.saved
  return (
    <>
      <span
        data-origin={p.origin}
        // «De fábrica» and «De la sensibilidad» are the normal cases and are not drawn (only screen readers read them): the mark is
        // reserved for what this game changes.
        className={
          p.origin === 'factory' || p.origin === 'general'
            ? 'sr-only'
            : cn(mark, p.origin === 'own' ? 'bg-selection text-foreground' : 'bg-muted text-muted-foreground')
        }
      >
        {t.advanced.origin[p.origin]}
      </span>
      {unsaved && (
        <span className={cn(mark, 'border border-pending-border text-pending-text')}>{t.advanced.unsavedField}</span>
      )}
      {bad && <span className={cn(mark, 'bg-error-surface text-error-text')}>{t.advanced.notValid}</span>}
    </>
  )
}

export function AdvancedRow({ p, name, bad = false, cell }: Props) {
  const t = useTexts()
  const fmt = useFormatters()
  const set = useAppState((e) => e.setAdvanced)
  const reset = useAppState((e) => e.resetKey)
  // What the store gives back may be a function of the catalog: it is kept as is and composed when painting (it follows the language).
  const [resetError, setResetError] = useState<NoticeText | null>(null)
  const [switchError, setSwitchError] = useState<NoticeText | null>(null)
  const row = useRef<HTMLLIElement>(null)

  const kpa = p.kpa
  const unit = unitOf(t, p.unit)
  const value = p.effective
  // There is something to remove: an own value or an invalid row.
  const mustRemove = p.own !== null || bad

  // The connected controller does not read this setting: the own value is stored in the profile and the controller uses another.
  // It says which one, so the screen does not assume effective what the controller does not apply.
  const doesNotApply = !p.controller_applies && p.own !== null
  const fromController =
    p.kind === 'boolean' ? (p.on_controller === 1 ? t.advanced.yes : t.advanced.no) : `${format(p.on_controller)}${unit === '' ? '' : ` ${unit}`}`
  const doesNotApplyNote = doesNotApply && (
    <p data-not-applied="" className={cn('text-xs text-pending-text', !cell && '@min-[28rem]:col-span-2')}>
      {t.advanced.notAppliedRow(fromController, t.advanced.origin[p.origin_on_controller])}
    </p>
  )

  const resetButton = mustRemove && (
    <Button
      variant="secondary"
      size="sm"
      aria-label={t.advanced.resetAria(name)}
      onClick={() => {
        // The button disappears on reset: the focus stays on this row's field.
        row.current?.querySelector<HTMLElement>('input')?.focus()
        void reset(p.key).then((e) => setResetError(() => e))
      }}
    >
      <RotateCcw aria-hidden="true" />
      {t.advanced.reset}
    </Button>
  )

  // The row puts the «Restablecer» button beside the field (two columns) only if its CONTAINER (the `@container` of its group, in
  // `Advanced`) is 28 rem or wider; with less, the button drops below. In `rem`, and not with `sm:` (a window query): this way the
  // cut-off follows the root font size. With normal text that is a 448 px group: in a 900 px window with the sidebar expanded (~590 px)
  // the usual two columns remain.
  const errors = resetError && (
    <p role="alert" className={cn('rounded-md bg-error-surface px-2.5 py-1.5 text-xs text-error-text', !cell && '@min-[28rem]:col-span-2')}>
      {capitalize(composeNotice(resetError, t))}
    </p>
  )

  if (cell && p.kind !== 'boolean') {
    return (
      <li ref={row} className="grid content-start justify-items-start gap-1 py-3">
        <NumberField
          compact
          hiddenRange
          label={labelOf(t, p)}
          accessibleName={t.advanced.fieldAria(name)}
          value={value}
          min={p.min}
          max={p.max}
          step={p.step}
          integer={p.kind === 'integer'}
          unit={unit}
          describedBy={cell.helpId}
          beside={kpa === null ? undefined : t.advanced.kpa(format(kpa))}
          steppers={fmt.lowercase(name)}
          onApply={(v) => set(p.key, v)}
        />
        <div className="flex flex-wrap items-center gap-1">
          <Marks p={p} bad={bad} />
        </div>
        {resetButton}
        {doesNotApplyNote}
        {errors}
      </li>
    )
  }

  if (p.kind === 'boolean') {
    const active = p.effective === 1
    const descriptionId = `desc-${p.key}`
    return (
      <li ref={row} className="grid items-start gap-x-3 gap-y-1 py-2.5 @min-[28rem]:grid-cols-[minmax(0,1fr)_auto]">
        <div className="grid gap-0.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <label className="inline-flex cursor-pointer items-center gap-2 font-medium">
              <input
                type="checkbox"
                role="switch"
                checked={active}
                aria-describedby={descriptionId}
                className="size-4 accent-primary"
                onChange={(e) => {
                  setSwitchError(null)
                  void set(p.key, e.target.checked ? 1 : 0).then((r) => setSwitchError(() => r))
                }}
              />
              {labelOf(t, p)}
            </label>
            <span className="text-sm font-semibold">{active ? t.advanced.yes : t.advanced.no}</span>
            <Marks p={p} bad={bad} />
          </div>
          <p id={descriptionId} className="help">
            {descriptionOf(t, p)}
          </p>
          {switchError && (
            <p role="alert" className="rounded-md bg-error-surface px-2.5 py-1.5 text-xs text-error-text">
              {capitalize(composeNotice(switchError, t))}
            </p>
          )}
        </div>
        {resetButton && <div className="@min-[28rem]:self-center">{resetButton}</div>}
        {doesNotApplyNote}
        {errors}
      </li>
    )
  }

  return (
    <li ref={row} className="grid items-start gap-x-3 gap-y-1 py-2.5 @min-[28rem]:grid-cols-[minmax(0,1fr)_auto]">
      <NumberField
        label={labelOf(t, p)}
        accessibleName={t.advanced.fieldAria(name)}
        value={value}
        min={p.min}
        max={p.max}
        step={p.step}
        integer={p.kind === 'integer'}
        unit={unit}
        help={descriptionOf(t, p)}
        rangeInHelp
        annotations={<Marks p={p} bad={bad} />}
        beside={kpa === null ? undefined : t.advanced.kpa(format(kpa))}
        steppers={fmt.lowercase(name)}
        onApply={(v) => set(p.key, v)}
      />
      {resetButton && <div className="@min-[28rem]:self-center @min-[28rem]:pt-5">{resetButton}</div>}
      {doesNotApplyNote}
      {errors}
    </li>
  )
}
