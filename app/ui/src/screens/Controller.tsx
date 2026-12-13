// «Mando» screen: how it is, which firmware is in use (B, or the loader A in its rescue mode), when B was installed and the
// rescue firmware's version, its event log to save, which sensors it has mounted, the live pressure of each tube and the
// settings «Sensores de presión» (zero) and «Joystick» (calibrate), with the controller's LED brightness under them. With a
// controller with slots, also the side-tube gesture that moves from one to the other (the profiles of each slot are in Juegos).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Crosshair, FileDown, Gauge, LoaderCircle, X } from 'lucide-react'
import { Tooltip } from 'radix-ui'
import { cn } from 'cn'
import { FactoryNotice } from '@/components/FactoryNotice'
import { SensorBar } from '@/components/SensorBar'
import { BarGroup } from '@/components/BarGroup'
import { TestBench } from '@/components/TestBench'
import { SlotsBar } from '@/components/SlotsBar'
import { FACTORY_JOYSTICK, type JoystickSettings } from '@/logic/joystick'
import { ShortControllerStatus } from '@/components/ControllerStatusBrief'
import { FirmwarePanel } from '@/components/FirmwarePanel'
import { LedBrightness } from '@/components/LedBrightness'
import { Button } from '@/components/ui/button'
import { useAppState, type UpdateDate } from '@/state'
import { TUBES } from '@/logic/labels'
import { groupPrefs, FACTORY_THRESHOLDS } from '@/logic/prefs'
import { COUNTDOWN_SECONDS, COUNTDOWN_TICK_MS } from '@/logic/countdown'
import { useFormatters, useTexts } from '@/i18n/state'

// `min-w-0`: a card in a grid does not shrink below its content; with it, it shrinks and what does not fit wraps.
const card = 'min-w-0 border-t border-border pt-6'

export function Controller() {
  const t = useTexts()
  const controller = useAppState((e) => e.controller)
  const withSlots = useAppState((e) => e.slots !== null)
  const connected = controller?.kind === 'connected' ? controller : null
  const rescue = controller?.kind === 'rescue' ? controller : null
  const view = useAppState((e) => e.view)
  const prefs = useMemo(() => (view ? groupPrefs(view.prefs) : null), [view])
  const prefValue = (name: string) => view?.prefs.find((p) => p.name === name)?.value
  const joystick: JoystickSettings = {
    maxDeflection: prefValue('joystick_deflection_maximum') ?? FACTORY_JOYSTICK.maxDeflection,
    minDeflection: prefValue('joystick_deflection_minimum') ?? FACTORY_JOYSTICK.minDeflection,
  }
  const updateDate = useAppState((e) => e.updateDate)

  return (
    // `@container` and `@min-[…rem]`, not `md:`/`sm:`: the columns depend on the width of the screen in `rem` (which grows with the
    // text size), not on that of the window in pixels.
    <div className="@container mx-auto grid max-w-5xl gap-8 px-8 py-8">
      <header className="grid gap-1">
        <h1 tabIndex={-1} className="text-3xl font-semibold">{t.controller.title}</h1>
        <p className="text-muted-foreground">{t.controller.description}</p>
        <FactoryNotice />
      </header>

      <div className="grid gap-6 @min-[38rem]:grid-cols-[1.1fr_1fr]">
        <section aria-labelledby="controller-status" className={card}>
          <h2 id="controller-status" className="mb-3 text-lg font-semibold">
            {t.controller.statusTitle}
          </h2>
          <div className="text-base">
            <ShortControllerStatus />
          </div>
          {connected ? (
            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5">
              {connected.chip_id !== null && <ChipIdField id={connected.chip_id} />}
              <Field label={t.controller.board}>{connected.board}</Field>
              <Field label={t.controller.firmwareInUse}>{t.controller.inUseFirmware(connected.fw)}</Field>
              {updateDate !== null && <UpdateDateField date={updateDate} />}
              <Field label={t.controller.rescueFirmware} muted={connected.loader === null}>
                {connected.loader ?? t.controller.noRescueFirmware}
              </Field>
            </dl>
          ) : rescue ? (
            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5">
              {rescue.chip_id !== null && <ChipIdField id={rescue.chip_id} />}
              <Field label={t.controller.board}>{rescue.board}</Field>
              <Field label={t.controller.firmwareInUse}>{t.controller.inUseRescue(rescue.loader)}</Field>
              <Field label={t.controller.rescueFirmware}>{rescue.loader}</Field>
            </dl>
          ) : (
            controller &&
            controller.kind !== 'connected' && <p className="mt-3 text-muted-foreground">{t.controllerNotice[controller.kind].text}</p>
          )}
          {/* Only the firmware of the layout of the loader A keeps an event log (0.3.0 on), and A's rescue mode gives it too. */}
          {((connected !== null && connected.loader !== null) || rescue !== null) && <ControllerLog />}
          <FirmwarePanel />
        </section>

        <section aria-labelledby="controller-settings" className={card}>
          <h2 id="controller-settings" className="mb-3 text-lg font-semibold">
            {t.controller.calibrationTitle}
          </h2>
          <Calibration connected={connected !== null} />
          <div className="mt-6">
            <LedBrightness />
          </div>
          {/* In the rescue mode the controller is there, but not its firmware: it says so, and what to do. */}
          {!connected && <p className="mt-3 text-sm font-medium">{rescue ? t.controller.rescueNoCalibration : t.controller.noController}</p>}
        </section>
      </div>

      {/* A single grid gap, as a block: the bar's live region is always there and when empty takes up nothing; with the note visible,
          its margin separates it from the cards. With no slots (older firmware) there is no gap. */}
      {withSlots && (
        <div>
          <SlotsBar className="mb-6" />
        </div>
      )}

      <section aria-labelledby="controller-sensors" className={card}>
        <h2 id="controller-sensors" className="mb-3 text-lg font-semibold">
          {t.controller.testBenchTitle}
        </h2>
        <TestBench connected={connected} joystick={joystick} />
      </section>

      <section aria-labelledby="controller-pressure" className={card}>
        <h2 id="controller-pressure" className="text-lg font-semibold">
          {t.controller.pressureTitle}
        </h2>
        <p className="mb-4 help">{t.controller.pressureHelp}</p>
        <BarGroup>
          {TUBES.map((tube, i) => (
            <SensorBar
              key={tube}
              index={i}
              tube={t.live.barName(i + 1)}
              // With no controller it is not known what is mounted: the bar says «Sin señal», as in the Editor, not «No montado».
              fitted={connected?.fitted.ps[i] ?? true}
              sipThresholds={prefs?.sipThresholds ?? FACTORY_THRESHOLDS}
              puffThresholds={prefs?.puffThresholds ?? FACTORY_THRESHOLDS}
            />
          ))}
        </BarGroup>
      </section>
    </div>
  )
}

type Reading = 'zero' | 'calibrate'

/**
 * «Sensores de presión» and «Joystick», each with a countdown: a click starts it and the same button becomes «Cancelar (3)»,
 * «(2)», «(1)»; at the end the controller takes the reading. Another click on it, or Esc with the focus on it, cancels it, and
 * so do the controller going away and leaving the screen. What is coming, and that nothing changed if it was cancelled, goes in
 * the overlaid notice (`inform`), which takes up no room: a line under the buttons would push the LED brightness down and back.
 * One countdown at a time: while one runs, the other button waits.
 */
function Calibration({ connected }: { connected: boolean }) {
  const t = useTexts()
  const zero = useAppState((e) => e.zero)
  const calibrate = useAppState((e) => e.calibrateJoystick)
  const inform = useAppState((e) => e.inform)
  const [countdown, setCountdown] = useState<{ which: Reading; left: number } | null>(null)

  const cancel = useCallback(() => {
    setCountdown(null)
    inform((t) => t.controller.countdownCanceled)
  }, [inform])

  // Leaving the screen with a countdown running cancels it too: nothing is taken behind the user's back.
  const running = useRef(false)
  useEffect(() => {
    running.current = countdown !== null
  }, [countdown])
  useEffect(
    () => () => {
      if (running.current) inform((t) => t.controller.countdownCanceled)
    },
    [inform],
  )

  // One tick per second. If the controller goes away in the middle, the next tick comes at once and cancels, and says so.
  useEffect(() => {
    if (countdown === null) return
    const timer = window.setTimeout(
      () => {
        if (!connected) {
          cancel()
          return
        }
        if (countdown.left > 1) {
          setCountdown({ ...countdown, left: countdown.left - 1 })
          return
        }
        setCountdown(null)
        void (countdown.which === 'zero' ? zero() : calibrate())
      },
      connected ? COUNTDOWN_TICK_MS : 0,
    )
    return () => window.clearTimeout(timer)
  }, [countdown, connected, zero, calibrate, cancel])

  const press = (which: Reading) => {
    if (countdown?.which === which) {
      cancel()
      return
    }
    setCountdown({ which, left: COUNTDOWN_SECONDS })
    inform((t) => (which === 'zero' ? t.controller.zeroCountdown(COUNTDOWN_SECONDS) : t.controller.calibrateCountdown(COUNTDOWN_SECONDS)))
  }

  const button = (which: Reading, Icon: typeof Gauge, label: string) => {
    const counting = countdown?.which === which
    return (
      <Button
        variant="secondary"
        disabled={!connected || (countdown !== null && !counting)}
        aria-describedby={`${which}-help`}
        onClick={() => press(which)}
        onKeyDown={(e) => {
          if (counting && e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            cancel()
          }
        }}
      >
        {counting ? <X aria-hidden="true" /> : <Icon aria-hidden="true" />}
        {/* Both labels in the same cell, the one not in use `invisible` and `aria-hidden`: the button keeps the width of the
            longer one, so the one next to it does not move when the countdown starts, and its name is only the label in view. */}
        <span className="inline-grid">
          <span aria-hidden={counting || undefined} className={cn('col-start-1 row-start-1', counting && 'invisible')}>
            {label}
          </span>
          <span aria-hidden={!counting || undefined} className={cn('col-start-1 row-start-1 tabular-nums', !counting && 'invisible')}>
            {t.controller.cancelCountdown(counting ? countdown.left : COUNTDOWN_SECONDS)}
          </span>
        </span>
      </Button>
    )
  }

  return (
    <div className="flex flex-wrap gap-3">
      <WithHelp id="zero-help" help={t.controller.zeroHelp}>
        {button('zero', Gauge, t.controller.zero)}
      </WithHelp>
      <WithHelp id="calibrate-help" help={t.controller.calibrateHelp}>
        {button('calibrate', Crosshair, t.controller.calibrate)}
      </WithHelp>
    </div>
  )
}

/** The chip's id, in the «Estado» card: monospaced and selectable, so it can be read out or copied. */
function ChipIdField({ id }: { id: string }) {
  const t = useTexts()
  return (
    <Field label={t.controller.chipId}>
      <span className="font-mono select-text">{id}</span>
    </Field>
  )
}

/** A row of the «Estado» card: its label and its value (`muted`: a value that says there is none). */
function Field({ label, muted = false, children }: { label: string; muted?: boolean; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn('min-w-0 wrap-anywhere', muted ? 'text-muted-foreground' : 'font-medium tabular-nums')}>{children}</dd>
    </>
  )
}

/** «Fecha actualización»: when the firmware B in use was installed, in local time; meanwhile, that it is being read. */
function UpdateDateField({ date }: { date: UpdateDate }) {
  const t = useTexts()
  const f = useFormatters()
  const texts = t.controller.updateDate
  return (
    <Field label={texts.label} muted={date.kind !== 'known'}>
      {date.kind === 'known' ? f.updateDate(date.instant) : date.kind === 'reading' ? texts.reading : texts.unknown}
    </Field>
  )
}

/**
 * «Guardar el registro del mando»: the controller's own event log, to a text file. The first read of each connection holds the
 * controller a few seconds: meanwhile the button says so and cannot be pressed again.
 */
function ControllerLog() {
  const t = useTexts()
  const saving = useAppState((e) => e.savingControllerLog)
  const save = useAppState((e) => e.saveControllerLog)
  return (
    <div className="mt-4 grid gap-1.5">
      <div className="flex flex-wrap gap-3">
        <Button variant="secondary" disabled={saving} aria-describedby="controller-log-help" onClick={() => void save()}>
          {saving ? (
            <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
          ) : (
            <FileDown aria-hidden="true" />
          )}
          {saving ? t.controller.log.saving : t.controller.log.button}
        </Button>
      </div>
      <p id="controller-log-help" className="help">
        {t.controller.log.help}
      </p>
    </div>
  )
}

/** The button with its help in a tooltip on hover or focus; the text stays at hand for screen readers. */
function WithHelp({ id, help, children }: { id: string; help: string; children: ReactNode }) {
  return (
    <Tooltip.Provider delayDuration={300}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <span className="inline-flex">{children}</span>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            sideOffset={6}
            className="z-50 max-w-64 rounded-md border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md"
          >
            {help}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
      <span id={id} className="sr-only">
        {help}
      </span>
    </Tooltip.Provider>
  )
}
