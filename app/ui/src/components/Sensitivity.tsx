// The Editor's sensitivity block: the sip and puff thresholds, the soft-gesture wait and the
// joystick FOR THIS GAME, with the controller's default value in the same place. The live pressure bars are not here: they are in
// the editor's «Presión en vivo» section, by the drawing.
//
// Sensitivity belongs to each game: each value comes from this game (a row of its profile), from the controller (`prefs.csv`, what
// games that do not define their own inherit) or from the factory, and the row says so in TEXT («De este juego», «Del mando»,
// «De fábrica»; colour only helps). If the value is this game's, «Restablecer» removes its row and the game goes back to
// inheriting. The «Este juego / Valor por omisión del mando» selector changes what the same controls edit: with the
// controller's, they show the controller's value, write to `prefs.csv` and «Volver a fábrica» leaves the factory one.
//
// A 0 in sip or puff means «use the common one» and is shown that way, with the common value, not as 0 %. What the controller
// cannot honour (`PrefView.problems`: a profile row that is invalid, or thresholds that do not fit together) is reported next
// to the value, composed from the core's data (`prefProblemsText`); «Restablecer» appears on those rows in case the problem is a game row. If it
// was not (the clash comes from the controller's values, and this game has no row of its own to remove), the core changes nothing and the
// row says so and explains where it is fixed (`noRowToRemove`), instead of staying inert.
//
// «Restablecer» disappears when pressed (there is nothing left to remove): the focus moves to the row's field so it is not lost.
import { useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { RotateCcw } from 'lucide-react'
import { cn } from 'cn'
import type { PrefScope } from '@/api/generated/PrefScope'
import type { PrefOrigin } from '@/api/generated/PrefOrigin'
import type { ProfileView } from '@/api/generated/ProfileView'
import { OptionsControl } from '@/components/OptionsControl'
import { PrefControl } from '@/components/PrefControl'
import { Button } from '@/components/ui/button'
import { composeNotice, useAppState, type NoticeText } from '@/state'
import { groupPrefs, prefHelp, prefLabel, controllerWithoutValues, prefProblemsText, prefValueText, type PrefControl as Control, type RowlessProblem } from '@/logic/prefs'
import { capitalize } from '@/logic/text'
import { useFormatters, useTexts } from '@/i18n/state'

const card = 'border-t border-border pt-4'

/** The joystick gains per direction and which groups each selector option links. */
const GAINS = ['deflection_multiplier_up', 'deflection_multiplier_down', 'deflection_multiplier_left', 'deflection_multiplier_right']
type Linking = 'none' | 'horizontal' | 'vertical' | 'all'
const LINKINGS: Linking[] = ['none', 'horizontal', 'vertical', 'all']
const LINKED_GROUP: Record<Linking, string[][]> = {
  none: [],
  horizontal: [[GAINS[2], GAINS[3]]],
  vertical: [[GAINS[0], GAINS[1]]],
  all: [GAINS],
}
/** Joystick, mouse and soft-gesture settings: they live in «Avanzado», under «Joystick». */
const ADVANCED_JOYSTICK = [
  'sip_puff_delay_soft',
  'joystick_deflection_minimum',
  'joystick_deflection_maximum',
  ...GAINS,
  'joystick_D_Pad_inner',
  'joystick_D_Pad_outer',
  'mouse_speed',
  'mouse_response_curve',
  'joystick_dead_zone_shape',
]
const LIP = ['lip_position_minimum', 'lip_position_maximum', 'enable_swap_inputs']
const LIGHTS_AND_SOUND = ['brightness', 'volume']
const OUTPUTS = ['digital_out_1', 'digital_out_2']
const GAME_SCOPE: PrefScope = 'game'
const mark = 'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium'

/** Where the value comes from, in text. */
function Origin({ origin, id }: { origin: PrefOrigin; id: string }) {
  const t = useTexts()
  return (
    <span
      id={id}
      data-origin={origin}
      className={cn(mark, origin === 'game' ? 'bg-selection text-foreground' : 'bg-muted text-muted-foreground')}
    >
      {t.sensitivity.block.origin[origin]}
    </span>
  )
}

interface RowProps {
  control: Control
  scope: PrefScope
  /** What is seen in the row («Suave»). */
  label: string
  /** The full name («umbral del sorbo suave»). */
  fullName: string
  help?: string
  /** Reports the value being sent (to copy it to the linked gains). */
  onChange?: (value: number) => void
}

/**
 * A setting: its name, where it comes from, «Restablecer» if there is something to remove, the control and its notices. It is remounted
 * with each scope (its `key` carries it): each one starts with the value and the error that belong to it.
 */
function SensitivityRow({ control, scope, label, fullName, help, onChange }: RowProps) {
  const t = useTexts()
  const tb = t.sensitivity.block
  const fmt = useFormatters()
  const reset = useAppState((e) => e.resetPref)
  const [error, setError] = useState<NoticeText | null>(null)
  // «Restablecer» found nothing of its own to remove: the problem comes from other values and it says where it is fixed. It
  // records with which value and from where it came: as soon as that changes (another is typed, or it is fixed on the controller), the notice is no longer needed.
  const [nothingToRemove, setNothingToRemove] = useState<{ value: number; origin: PrefOrigin } | null>(null)
  const warnNothing = nothingToRemove?.value === control.value && nothingToRemove.origin === control.origin
  const row = useRef<HTMLDivElement>(null)
  // What the screen reader reads with the slider and with the field, besides its name: where the value comes from, whether it uses the
  // common one, whether this game has its own (in the controller's scope) and what is not met. If it were only visible, it would not be read.
  const base = useId()
  const originId = `${base}-origin`
  const sharedId = `${base}-shared`
  const overriddenId = `${base}-overridden`
  const problemId = `${base}-problem`
  const modeId = (mode: number) => `${base}-mode-${mode}`
  // What the controller cannot honour, composed from the core's data in the active language.
  const problem = prefProblemsText(t, control.problems)
  const describedBy = [
    originId,
    control.usesShared ? sharedId : null,
    control.overridden !== null ? overriddenId : null,
    ...control.modes.map((m) => modeId(m.mode)),
    problem ? problemId : null,
  ]
    .filter(Boolean)
    .join(' ')
  const onController = scope === 'controller'
  const options = t.sensitivity.block.options[control.name]
  const noPart = t.sensitivity.block.missingPart[control.name]
  const remove = control.reset
  const unit = t.sensitivity.units[control.unit] ?? ''

  // The preference's own «Restablecer» uses the row's name; that of a common one, its own (it affects sip and puff).
  const toWhom = remove && (remove.name === control.name ? fullName : prefLabel(t, remove.name))

  return (
    <div
      ref={row}
      data-sensitivity={control.name}
      className={cn('grid min-w-0 gap-1 border-l-2 pl-1.5', control.origin === 'game' && !onController ? 'border-primary' : 'border-transparent')}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className="text-sm font-medium">{label}</p>
        <Origin origin={control.origin} id={originId} />
        {control.usesShared && (
          <span id={sharedId} className="text-xs text-muted-foreground">
            {tb.shared}
          </span>
        )}
        {problem && <span className={cn(mark, 'bg-error-surface text-error-text')}>{tb.cannotBeUsed}</span>}
        {remove && toWhom && (
          <Button
            variant="secondary"
            size="sm"
            className="ml-auto"
            aria-label={onController ? tb.useFactoryAria(toWhom) : tb.resetAria(toWhom)}
            onClick={() => {
              // The button disappears on reset: the focus stays on this row's field.
              row.current?.querySelector<HTMLElement>('input:not([type="range"])')?.focus()
              setError(null)
              setNothingToRemove(null)
              void reset(remove.name, scope).then((r) => {
                // As an updater: `r.text` may be a function of the catalog, and `setError(fn)` would call it as one.
                if (r.kind === 'error') setError(() => r.text)
                else if (r.kind === 'no_changes') setNothingToRemove({ value: control.value, origin: control.origin })
              })
            }}
          >
            <RotateCcw aria-hidden="true" />
            {onController ? tb.useFactory : tb.reset}
          </Button>
        )}
      </div>
      {options ? (
        <OptionsControl
          control={control}
          scope={scope}
          label={fullName}
          options={options.map((text, i) => ({ value: control.min + i, text }))}
          describedBy={describedBy}
        />
      ) : (
        <fieldset disabled={noPart !== undefined} className="m-0 min-w-0 border-0 p-0">
        <PrefControl
          control={control}
          scope={scope}
          label={label}
          fullName={fullName}
          describedBy={describedBy}
          onChange={onChange}
        />
        </fieldset>
      )}
      {noPart && <p className="help">{noPart}</p>}
      {control.overridden !== null && (
        <p id={overriddenId} className="help">
          {tb.overridden(`${control.overridden}${unit}`)}
        </p>
      )}
      {/* The sensitivity is the whole profile's; a mode can change a preference while it is active («Solo en este modo» of
          its tab). One line per mode, read with the control too. */}
      {control.modes.map((m) => (
        <p key={m.mode} id={modeId(m.mode)} className="help">
          {tb.inMode(m.mode, prefValueText(t, control.name, control.min, control.unit, m.value))}
        </p>
      ))}
      {problem && (
        <p id={problemId} className="rounded-md bg-error-surface px-2.5 py-1.5 text-xs text-error-text">
          {tb.problem(capitalize(problem))}
        </p>
      )}
      {warnNothing && toWhom && (
        <p role="status" className="rounded-md bg-info-surface px-2.5 py-1.5 text-xs text-info-text">
          {tb.noRowToRemove(fmt.lowercase(toWhom))}
        </p>
      )}
      {/* The problem is not on a row and the value is not this game's: there is no button (there would be nothing to remove) and it says where it is fixed. */}
      {problem && !remove && (
        <p className="rounded-md bg-info-surface px-2.5 py-1.5 text-xs text-info-text">{tb.noGameRow(fmt.lowercase(fullName))}</p>
      )}
      {error && (
        <p role="alert" className="rounded-md bg-error-surface px-2.5 py-1.5 text-xs text-error-text">
          {capitalize(composeNotice(error, t))}
        </p>
      )}
      {help && <p className="help">{help}</p>}
    </div>
  )
}

function InputGroup({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn('grid min-w-0 content-start gap-2', className)}>
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </div>
  )
}

/** What the controller cannot honour in the common ones: they have no row of their own on the screen, so it is reported alongside. */
function BadRowsWithoutRow({ rows, onDone }: { rows: RowlessProblem[]; onDone(): void }) {
  const t = useTexts()
  const tb = t.sensitivity.block
  const fmt = useFormatters()
  const reset = useAppState((e) => e.resetPref)
  const title = useId()
  const [error, setError] = useState<NoticeText | null>(null)
  // The rows whose «Restablecer» had nothing to remove (the problem comes from other values), with the problem they had (as data,
  // in JSON: the same problem in a new view is still the same).
  const [nothingToReset, setNothingToReset] = useState<Record<string, string>>({})
  const keyOf = (f: RowlessProblem) => JSON.stringify(f.problems)
  if (rows.length === 0) return null
  return (
    <div role="group" aria-labelledby={title} className="grid gap-1.5 rounded-md bg-error-surface px-3 py-2 text-error-text">
      <p id={title} className="text-sm font-semibold">
        {tb.problemsWithoutRowTitle}
      </p>
      <ul className="grid gap-1.5">
        {rows.map((f) => {
          const label = prefLabel(t, f.name)
          return (
          <li key={f.name} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="min-w-0 flex-1 basis-60">{`${label}: ${tb.problem(capitalize(prefProblemsText(t, f.problems) ?? ''))}`}</span>
            {f.resettable ? (
              <Button
                variant="secondary"
                size="sm"
                aria-label={tb.resetAria(label)}
                onClick={() => {
                  setError(null)
                  setNothingToReset((s) => Object.fromEntries(Object.entries(s).filter(([n]) => n !== f.name)))
                  void reset(f.name, 'game').then((r) => {
                    // As an updater, like above.
                    if (r.kind === 'error') setError(() => r.text)
                    else if (r.kind === 'no_changes') setNothingToReset((s) => ({ ...s, [f.name]: keyOf(f) }))
                    // With the last bad row gone, this list disappears with the focus on it.
                    else if (rows.length === 1) onDone()
                  })
                }}
              >
                <RotateCcw aria-hidden="true" />
                {tb.reset}
              </Button>
            ) : (
              // The problem is thresholds that do not fit together and this game has no row of its own: there is nothing to remove.
              <span className="basis-full text-xs">{tb.noGameRow(fmt.lowercase(label))}</span>
            )}
          </li>
          )
        })}
      </ul>
      {/* What did not change, with the problem it had: if the problem is another one, the notice is no longer needed. */}
      {rows.filter((f) => nothingToReset[f.name] === keyOf(f)).map((f) => (
        <p key={f.name} role="status" className="text-xs">
          {tb.noRowToRemove(fmt.lowercase(prefLabel(t, f.name)))}
        </p>
      ))}
      {error && (
        <p role="alert" className="text-xs">
          {capitalize(composeNotice(error, t))}
        </p>
      )}
    </div>
  )
}

export function SensitivityBlock({ view }: { view: ProfileView }) {
  const t = useTexts()
  const tb = t.sensitivity.block
  const scope = useAppState((e) => e.sensitivityScope)
  const g = useMemo(() => groupPrefs(view.prefs, scope), [view.prefs, scope])
  const title = useRef<HTMLHeadingElement>(null)
  const titleId = useId()
  const withController = useAppState((e) => e.controller?.kind === 'connected')
  const onController = scope === 'controller'
  if (view.prefs.length === 0) return null
  // With the controller's scope: without a connected controller its values are unknown (the factory ones are shown and what is changed waits for
  // a controller); with one, does it not hold any value of its own yet?
  const controllerNotConnected = onController && !withController
  const controllerAtFactory = onController && withController && controllerWithoutValues(view.prefs)

  const rowsOf = (column: 'sip' | 'puff') =>
    g[column].map((c) => {
      const level = t.sensitivity.levels[c.level!]
      const name = column === 'sip' ? t.sensitivity.sip : t.sensitivity.puff
      return (
        <SensitivityRow
          key={`${scope}:${c.name}`}
          control={c}
          scope={scope}
          label={level}
          fullName={t.sensitivity.controlAria(name, level)}
        />
      )
    })

  const othersOf = (names: string[]) =>
    g.other
      .filter((c) => names.includes(c.name))
      .map((c) => {
        const name = prefLabel(t, c.name)
        return (
          <SensitivityRow
            key={`${scope}:${c.name}`}
            control={c}
            scope={scope}
            label={name}
            fullName={name}
            help={prefHelp(t, c.name)}
          />
        )
      })

  // The rows of this block that a mode changes: each of them says in which mode and to what, so «salvo…» has to have one.
  const changedInAMode = [...g.sip, ...g.puff, ...g.other.filter((c) => LIGHTS_AND_SOUND.includes(c.name) || LIP.includes(c.name))].some(
    (c) => c.modes.length > 0,
  )

  return (
    <section aria-labelledby={titleId} className={card}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={titleId} ref={title} tabIndex={-1} className="text-lg font-semibold outline-none focus-visible:outline-2">
          {onController ? tb.controllerTitle : tb.title}
        </h2>
      </div>
      {view.modes.length > 1 && (
        <p className="mt-1 text-xs font-medium">
          {changedInAMode ? t.sensitivity.exceptInModes : t.sensitivity.sameInAllModes}
        </p>
      )}
      {/* Only on the controller's: in the editor the block carries no text under its title (the owner, 2026-12-11). */}
      {onController && (
        <p className="mt-1 help">
          <span>{tb.controllerHelp}</span> <span>{tb.sharedHelp}</span>
        </p>
      )}
      {controllerNotConnected && <p className="mt-2 rounded-md bg-info-surface px-2.5 py-1.5 text-xs text-info-text">{tb.controllerNotConnected}</p>}
      {controllerAtFactory && <p className="mt-2 rounded-md bg-info-surface px-2.5 py-1.5 text-xs text-info-text">{tb.controllerAtFactory}</p>}
      {/* Each row measures at least 17.8 rem (border and indent 0.5, «−» and «+» of 2 rem, three gaps of 0.25, the field with its range of 5.06 and a
          slider of 7.5 = 120 px): sip and puff go side by side only when two rows fit with their gap and the card's padding (38.6 rem;
          cut at 39), the delay with the joystick below it (in two columns) and, if three fit, to the right. With less, one column: at 29 rem the
          columns measured ~13 rem, the slider stayed at its minimum and the field's «%» overflowed the card (measured at text size 1.5 and 2). */}
      <div className="mt-3 grid grid-cols-1 gap-x-4 gap-y-4 @min-[39rem]:grid-cols-2 @min-[66rem]:grid-cols-3">
        {/* Left (two columns on wide screens): sip, puff and, in the gap under them, LED brightness next to the buzzer volume. */}
        <div className="grid min-w-0 content-start gap-x-4 gap-y-4 @min-[39rem]:col-span-2 @min-[39rem]:grid-cols-2">
          <InputGroup title={t.sensitivity.sip}>{rowsOf('sip')}</InputGroup>
          <InputGroup title={t.sensitivity.puff}>{rowsOf('puff')}</InputGroup>
          {othersOf(LIGHTS_AND_SOUND).length > 0 && (
            <InputGroup title={tb.lightsAndSound} className="@min-[39rem]:col-span-2">
              <div className="grid gap-x-4 gap-y-4 @min-[39rem]:grid-cols-2">{othersOf(LIGHTS_AND_SOUND)}</div>
            </InputGroup>
          )}
        </div>
        {/* Right: the lip. */}
        <div className="grid min-w-0 content-start gap-4 @min-[39rem]:col-span-2 @min-[66rem]:col-span-1">
          {othersOf(LIP).length > 0 && <InputGroup title={tb.lip}>{othersOf(LIP)}</InputGroup>}
        </div>
      </div>
      <div className="mt-3 empty:hidden">
        <BadRowsWithoutRow rows={g.withoutRow} onDone={() => title.current?.focus()} />
      </div>
    </section>
  )
}

/** The digital outputs (jack OUT) of the open profile, for the «Minijack» group of «Avanzado». */
export function AdvancedJackPrefs({ view }: { view: ProfileView }) {
  const t = useTexts()
  const g = useMemo(() => groupPrefs(view.prefs, GAME_SCOPE), [view.prefs])
  const rows = g.other.filter((c) => OUTPUTS.includes(c.name))
  if (rows.length === 0) return null
  return (
    <div className="grid gap-4 @min-[40rem]:grid-cols-2">
      {rows.map((c) => {
        const name = prefLabel(t, c.name)
        return (
          <SensitivityRow
            key={`game:${c.name}`}
            control={c}
            scope={GAME_SCOPE}
            label={name}
            fullName={name}
            help={prefHelp(t, c.name)}
          />
        )
      })}
    </div>
  )
}

/**
 * The joystick, mouse and soft-gesture settings of the open profile, for the «Joystick» group of «Avanzado»: the same rows as
 * the sensitivity block used to show, with the selector that links the four gains.
 */
export function AdvancedJoystickPrefs({ view }: { view: ProfileView }) {
  const t = useTexts()
  const tb = t.sensitivity.block
  const g = useMemo(() => groupPrefs(view.prefs, 'game'), [view.prefs])
  const schedule = useAppState((e) => e.schedulePref)
  const [link, setLink] = useState<Linking>('none')
  const linkId = useId()
  const rows = g.other.filter((c) => ADVANCED_JOYSTICK.includes(c.name))
  if (rows.length === 0) return null
  return (
    <div className="grid gap-4 @min-[40rem]:grid-cols-2">
      {rows.some((c) => GAINS.includes(c.name)) && (
        <div className="grid content-start gap-1 @min-[40rem]:col-span-2">
          <label htmlFor={linkId} className="text-sm font-medium">
            {tb.link}
          </label>
          <select
            id={linkId}
            value={link}
            className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
            onChange={(e) => setLink(e.target.value as Linking)}
          >
            {LINKINGS.map((n) => (
              <option key={n} value={n}>
                {t.sensitivity.block.links[n]}
              </option>
            ))}
          </select>
        </div>
      )}
      {rows.map((c) => {
        const name = prefLabel(t, c.name)
        return (
          <SensitivityRow
            key={`game:${c.name}`}
            control={c}
            scope={GAME_SCOPE}
            label={name}
            fullName={name}
            help={prefHelp(t, c.name)}
            onChange={(v) => {
              // The gains linked with this one take the same value.
              const group = LINKED_GROUP[link].find((gr) => gr.includes(c.name))
              for (const other of group ?? []) if (other !== c.name) void schedule(other, v, 'game')
            }}
          />
        )
      })}
    </div>
  )
}
