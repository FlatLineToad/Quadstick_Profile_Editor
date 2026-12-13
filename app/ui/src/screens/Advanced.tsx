// «Avanzado» screen: the fine settings of the sensors, the joystick and auto-zero. They belong TO THE OPEN PROFILE (rows of the
// `Preferences` sheet of its CSV): each game has its own and they travel with its profile. With no open profile the screen says
// so and leads to «Juegos»; with no controller they are shown and edited just the same.
//
// - A collapsible group per sensor (1 to 4), one for Joystick and one for Auto-zero. In each parameter: the field to
//   type the value (unit, range and, for thresholds, the kPa they are), where it comes from (own, general or
//   factory), whether it is unsaved and «Restablecer» (only where there is something to remove). Everything applies at once;
//   «Guardar» (the top bar) fixes it inside the profile and «Descartar» throws it away.
// - The thresholds of one direction (release, soft, hard and maximum) must be in order: the core rejects a value that breaks it.
// - The profile rows that are not valid (`problems`) are reported at the top, with the row marked; the controller ignores them, and
//   «Restablecer» removes them.
// - Today's controller reads none of these settings (`controller_applies`): a fixed notice says so while
//   any setting is not applied, and each setting with an own value shows the one the controller really uses (`on_controller`).
// - «Restablecer» on a group or on everything asks first if own values would be lost. «Gatillos del sensor 1» is a
//   preset, not the factory value.
// - Keyboard: the buttons that disappear when pressed (reset) leave the focus in a logical place, not at the top of the page.
import { useEffect } from 'react'
import { ChevronRight, CircleAlert, Gauge, Info, RotateCcw, TriangleAlert } from 'lucide-react'
import type { AdvancedView } from '@/api/generated/AdvancedView'
import type { GroupView } from '@/api/generated/GroupView'
import type { ParamView } from '@/api/generated/ParamView'
import type { Direction } from '@/api/generated/Direction'
import { AdvancedRow } from '@/components/AdvancedRow'
import { AdvancedJoystickPrefs, AdvancedJackPrefs } from '@/components/Sensitivity'
import { Button } from '@/components/ui/button'
import { composeNotice, useAppState } from '@/state'
import { keysWithProblem, descriptionOf, labelOf, groupProblems, groupOwnValues, orderReasonText, advancedReasonsText, titleOf, unitOf } from '@/logic/advanced'
import { format } from '@/logic/number'
import { capitalize } from '@/logic/text'
import { useTexts, type Texts } from '@/i18n/state'

const THRESHOLDS = ['release', 'soft', 'hard', 'max'] as const
type Threshold = (typeof THRESHOLDS)[number]

const thresholdOf = (key: string): Threshold | null => {
  const last = key.split('.').pop()
  return THRESHOLDS.find((u) => u === last) ?? null
}

const sensorOf = (g: GroupView): number | null => (g.group.kind === 'sensor' ? g.group.n : null)

const nameOf = (p: ParamView, sensor: number | null, t: Texts) => t.advanced.fullName(labelOf(t, p), p.direction, sensor)

export function Advanced() {
  const t = useTexts()
  const av = useAppState((e) => e.advanced)
  const loadError = useAppState((e) => e.advancedError)
  const profileName = useAppState((e) => e.profileName)
  const withController = useAppState((e) => e.controller?.kind === 'connected')
  const load = useAppState((e) => e.loadAdvanced)
  const preset = useAppState((e) => e.requestPs1TriggerPreset)
  const requestReset = useAppState((e) => e.requestReset)

  // On entering it is requested again: what is shown may have changed (the controller, an imported file).
  useEffect(() => {
    void load()
  }, [load])

  // With no open profile there are no settings to see or change: it is not an error, one just has to be chosen.
  if (av && !av.open_profile) return <NoProfile />

  const bad = av ? keysWithProblem(av) : new Set<string>()
  const own = av ? av.groups.reduce((n, g) => n + groupOwnValues(g), 0) : 0
  const mustRemove = av ? own > 0 || av.has_own_values || av.problems.length > 0 : false

  return (
    <div className="mx-auto grid max-w-5xl gap-6 px-8 py-8">
      <header className="grid gap-1">
        <h1 tabIndex={-1} className="text-3xl font-semibold">
          {profileName ? t.advanced.titleFor(profileName) : t.advanced.title}
        </h1>
      </header>

      {av && av.groups.some((g) => g.params.some((p) => !p.controller_applies)) && (
        // Not an `h2`: the `h2`s of this screen are the groups, and this notice always appears while any setting is not applied.
        <section role="note" aria-label={t.advanced.notAppliedTitle} className="grid gap-1 rounded-lg border border-pending-border bg-pending-surface px-4 py-2.5 text-pending-text">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
            {t.advanced.notAppliedTitle}
          </p>
          <p className="text-sm">{t.advanced.notApplied}</p>
        </section>
      )}

      {!withController && (
        <p className="flex items-start gap-2 rounded-lg bg-info-surface px-4 py-2 text-sm text-info-text">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          {t.advanced.noController}
        </p>
      )}

      {av && av.warnings.length > 0 && (
        <section role="alert" aria-labelledby="order-notices" className="grid gap-1 rounded-lg border border-destructive/40 bg-error-surface px-4 py-2.5 text-error-text">
          <h2 id="order-notices" className="flex items-center gap-2 text-sm font-semibold">
            <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
            {t.advanced.warningsTitle}
          </h2>
          <p className="text-sm">{t.advanced.warningsText}</p>
          <ul className="grid gap-0.5 text-sm">
            {av.warnings.map((a) => {
              const text = orderReasonText(t, a)
              return <li key={JSON.stringify(a)}>{capitalize(text)}</li>
            })}
          </ul>
        </section>
      )}

      {av && av.problems.length > 0 && <ProblemsNotice av={av} />}

      <section className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t pt-5 pb-2">
        <div className="grid max-w-prose flex-1 basis-80 gap-1">
          <Button variant="secondary" className="h-auto min-h-9 w-fit max-w-full py-1.5 text-left whitespace-normal" disabled={!av} onClick={() => void preset()}>
            <Gauge aria-hidden="true" />
            {t.advanced.preset.button}
          </Button>
          <p className="help">{t.advanced.preset.text}</p>
        </div>
        <Button variant="secondary" disabled={!av || !mustRemove} onClick={() => void requestReset({ all: true })}>
          <RotateCcw aria-hidden="true" />
          {t.advanced.resetAll}
        </Button>
      </section>

      {av === null ? (
        loadError ? (
          <section role="alert" className="grid justify-items-start gap-2 rounded-lg border border-destructive/40 bg-error-surface px-4 py-3 text-error-text">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
              {t.advanced.loadError}
            </h2>
            <p className="text-sm wrap-anywhere">{capitalize(composeNotice(loadError, t))}</p>
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              {t.advanced.retry}
            </Button>
          </section>
        ) : (
          <p role="status" className="text-muted-foreground">
            {t.advanced.loading}
          </p>
        )
      ) : (
        <div className="grid gap-3">
          {av.groups.map((g) => (
            <AdvancedGroup key={`${g.group.kind}-${sensorOf(g) ?? ''}`} g={g} bad={bad} />
          ))}
          <JackGroup />
        </div>
      )}
    </div>
  )
}

/** With no open profile: what has to be done, in a non-error tone. */
function NoProfile() {
  const t = useTexts()
  const goTo = useAppState((e) => e.goTo)
  return (
    <div className="mx-auto grid max-w-5xl gap-6 px-8 py-8">
      <h1 tabIndex={-1} className="text-3xl font-semibold">
        {t.advanced.title}
      </h1>
      <section aria-labelledby="no-profile" className="flex max-w-xl items-start gap-3 border-t pt-5">
        <Info aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
        <div className="grid justify-items-start gap-2">
          <h2 id="no-profile" className="text-base font-semibold">
            {t.advanced.noProfileTitle}
          </h2>
          <p>{t.advanced.noProfile}</p>
          <p className="text-sm text-muted-foreground">{t.advanced.noProfileNote}</p>
          <Button onClick={() => goTo('games')}>{t.advanced.goToGames}</Button>
        </div>
      </section>
    </div>
  )
}

/** The profile rows that are not valid: the controller ignores them; resetting the setting removes them. */
function ProblemsNotice({ av }: { av: AdvancedView }) {
  const t = useTexts()
  const params = new Map(av.groups.flatMap((g) => g.params.map((p) => [p.key, { p, sensor: sensorOf(g) }] as const)))
  return (
    <section aria-labelledby="problem-notices" className="grid gap-1 rounded-lg border border-pending-border bg-pending-surface px-4 py-2.5 text-pending-text">
      <h2 id="problem-notices" className="flex items-center gap-2 text-sm font-semibold">
        <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
        {t.advanced.problemsTitle(av.problems.length)}
      </h2>
      <p className="text-sm">{t.advanced.problemsText}</p>
      <ul className="grid gap-0.5 text-sm">
        {av.problems.map(({ key, reasons }, i) => {
          const known = params.get(key)
          const name = known ? `${nameOf(known.p, known.sensor, t)} (${key})` : key
          return <li key={`${key}-${i}`}>{t.advanced.problem(name, advancedReasonsText(t, key, reasons))}</li>
        })}
      </ul>
    </section>
  )
}

/** «Minijack»: the digital outputs of the jacks, as rows of the profile's `Preferences` sheet. */
function JackGroup() {
  const t = useTexts()
  const view = useAppState((e) => e.view)
  if (!view || !view.prefs.some((p) => p.name.startsWith('digital_out_'))) return null
  return (
    <details className="group border-t">
      <summary className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 py-4">
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
        <h2 className="text-lg font-semibold">{t.advanced.outputJack}</h2>
      </summary>
      <div className="@container grid gap-4 px-2 pb-5">
        <AdvancedJackPrefs view={view} />
      </div>
    </details>
  )
}

function AdvancedGroup({ g, bad }: { g: GroupView; bad: ReadonlySet<string> }) {
  const t = useTexts()
  const requestReset = useAppState((e) => e.requestReset)
  const view = useAppState((e) => e.view)
  const sensor = sensorOf(g)
  const own = groupOwnValues(g)
  const mustRemove = own > 0 || groupProblems(g, bad) > 0
  const unsaved = g.params.some((p) => p.own !== p.saved)
  const fromSensor = g.params.filter((p) => p.direction === null)

  return (
    <details className="group border-t">
      <summary className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 py-4">
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
        <h2 className="text-lg font-semibold">{titleOf(t, g.group)}</h2>
        {/* The loose spaces separate the words in the summary's name (what is seen is laid out in columns). */}
        {sensor !== null && (
          <>
            {' '}
            <span className="text-sm text-muted-foreground">{t.advanced.group.tube(sensor)}</span>
          </>
        )}{' '}
        <span className="rounded-full bg-muted px-2.5 py-0.5 text-sm font-medium text-muted-foreground">{t.advanced.group.fromThisGame(own)}</span>
        {unsaved && (
          <>
            {' '}
            <span className="rounded-full border border-pending-border px-2.5 py-0.5 text-sm font-medium text-pending-text">
              {t.advanced.group.unsaved}
            </span>
          </>
        )}
      </summary>
      <div className="@container grid gap-4 px-2 pb-5">
        {sensor === null ? (
          <>
            <ul className="divide-y">
              {g.params.map((p) => (
                <AdvancedRow key={p.key} p={p} name={nameOf(p, sensor, t)} bad={bad.has(p.key)} />
              ))}
            </ul>
            {g.group.kind === 'joystick' && view && <AdvancedJoystickPrefs view={view} />}
          </>
        ) : (
          <>
            {/* `group` and not `section`: with two sensors open, several regions called «Soplo» would be repeated landmarks. */}
            <div role="group" aria-labelledby={`general-${sensor}`} className="grid gap-1">
              <h3 id={`general-${sensor}`} className="text-sm font-semibold">
                {t.advanced.sections.general}
              </h3>
              {/* Maximum pressure and gesture margin, side by side when the group is 40 rem or wider (the breakpoint, of the container). */}
              <ul className="grid gap-x-6 divide-y @min-[40rem]:grid-cols-2 @min-[40rem]:divide-y-0">
                {fromSensor.map((p) => (
                  <AdvancedRow key={p.key} p={p} name={nameOf(p, sensor, t)} bad={bad.has(p.key)} />
                ))}
              </ul>
            </div>
            {/* The breakpoint, in `rem` of the container (the one above, `@container`): 47.5 rem is the usual 760 px with normal text size,
                and with large text the breakpoint rises with it instead of leaving two columns of 8 rem. */}
            {/* A table: on the left each threshold with its explanation (once only), and in two columns the puff and sip value.
                The columns are groups (for screen readers) and their rows line up with that of the labels through a subgrid:
                six rows (header, the four thresholds and the delay). */}
            <div aria-hidden="true" className="mx-auto h-px w-1/2 bg-border" />
            <div className="grid items-start gap-x-4 grid-cols-[minmax(6rem,1fr)_minmax(8rem,12rem)_minmax(8rem,12rem)]">
              <ThresholdLabels sensor={sensor} params={g.params.filter((p) => p.direction === 'puff')} />
              {(['puff', 'sip'] as const).map((d) => (
                <DirectionSection key={d} sensor={sensor} direction={d} params={g.params.filter((p) => p.direction === d)} bad={bad} />
              ))}
            </div>
          </>
        )}
        <div className="flex justify-end">
          <Button
            variant="secondary"
            size="sm"
            disabled={!mustRemove}
            aria-label={t.advanced.group.resetAria(titleOf(t, g.group))}
            onClick={() => void requestReset({ group: g.group })}
          >
            <RotateCcw aria-hidden="true" />
            {t.advanced.group.reset}
          </Button>
        </div>
      </div>
    </details>
  )
}

const thresholdHelp = (sensor: number, key: string) => `help-${sensor}-${thresholdOf(key) ?? key}`

/** The left column of the table: each threshold with its explanation and range, written once. */
function ThresholdLabels({ sensor, params }: { sensor: number; params: ParamView[] }) {
  const t = useTexts()
  return (
    <div className="grid grid-rows-subgrid row-span-6 content-start">
      <div />
      {params.map((p) => (
        <div key={p.key} className="grid content-start gap-0.5 py-3">
          <span className="font-medium">{labelOf(t, p)}</span>
          <p id={thresholdHelp(sensor, p.key)} className="help">
            {descriptionOf(t, p)}. {t.field.range(format(p.min), format(p.max), unitOf(t, p.unit))}.
          </p>
        </div>
      ))}
    </div>
  )
}

/** Puff or sip of a sensor: the four thresholds and the soft delay. */
function DirectionSection({
  sensor,
  direction,
  params,
  bad,
}: {
  sensor: number
  direction: Direction
  params: ParamView[]
  bad: ReadonlySet<string>
}) {
  const t = useTexts()
  const id = `${direction}-${sensor}`

  return (
    <div role="group" aria-labelledby={`section-${id}`} className="grid grid-rows-subgrid row-span-6 content-start">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
        <h3 id={`section-${id}`} className="text-sm font-semibold">
          {t.advanced.sections[direction]}
        </h3>
      </div>
      <ul className="grid grid-rows-subgrid row-span-5">
        {params.map((p) => (
          <AdvancedRow key={p.key} p={p} name={nameOf(p, sensor, t)} bad={bad.has(p.key)} cell={{ helpId: thresholdHelp(sensor, p.key) }} />
        ))}
      </ul>
    </div>
  )
}
