// The controller's general LED brightness (`brightness` of its `prefs.csv`), in «Controller» under the two buttons of
// «Calibrate». It works with no profile open: it is the controller's value, for every game.
//
// A slider with «−» and «+» and a field to type the number in, with the look of a sensitivity setting (`PrefControl`). Each
// change (slider, buttons or field) is shown on the controller at once, as provisional (at most one send every 150 ms, with
// the latest value), and saved 600 ms after the last one, the same with the pointer and with the arrows of the keyboard: the
// flash is not written at every step. If
// the control goes away with a change waiting (another screen), it is saved at once; closing the app saves it too, and waits
// for every send on its way (`holdLedBrightness`), because the process ends without unmounting anything. The sends go one
// after the other, in order; a provisional one that a newer change overtook while it waited is not sent.
//
// The slider shows what the controller says (`controller.led_brightness.value`), except while a change of its own waits or is
// on its way: then, what was put (a poll that read the controller before the change does not move it back). Each change carries
// a number and only the result of the last one counts; when it ends, saved or refused, the slider follows the controller again,
// whose state the store has just read. A save refused because the controller was not at rest leaves the brightness shown,
// unsaved: the store says so in a notice, and the slider stays where it is because that is what the controller shows.
//
// Off with no controller (like the two buttons) and while something is being tried on the controller without saving: its
// `commit` would save that too (`app/PROTOCOL.md` §2). A note says why, and another one if the active profile sets its own
// brightness (the LEDs show that one, not this).
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { Minus, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { NumberField } from '@/components/NumberField'
import { useAppState } from '@/state'
import { clamp, step } from '@/logic/prefs'
import { capitalize } from '@/logic/text'
import { useFormatters, useTexts } from '@/i18n/state'

/** While the slider moves, at most one provisional send every this many ms. */
export const LED_PREVIEW_MS = 150
/** It is saved this long after the last change. */
export const LED_SAVE_MS = 600
/** The range and step of `brightness`, the same as in «Sensitivity». */
const MIN = 0
const MAX = 100
const STEP = step('percent')

type Timer = ReturnType<typeof setTimeout>

export function LedBrightness() {
  const t = useTexts()
  const fmt = useFormatters()
  const setLedBrightness = useAppState((e) => e.setLedBrightness)
  const hold = useAppState((e) => e.holdLedBrightness)
  const controller = useAppState((e) => e.controller)
  const brightness = controller?.kind === 'connected' ? controller.led_brightness : null
  const id = useId()
  /** What was put while a change of its own waits or is on its way; `null`: what the controller says. */
  const [put, setPut] = useState<number | null>(null)
  /** The last value the controller said: without a controller the slider stays there, off. */
  const [known, setKnown] = useState<number | null>(null)
  /** What the field says is wrong with what was typed (drawn under the whole row, as in `PrefControl`). */
  const [fieldError, setFieldError] = useState<string | null>(null)
  if (brightness && brightness.value !== known) setKnown(brightness.value)
  /** The value of the last change. */
  const latest = useRef(0)
  /** The number of the last change: only its result counts. */
  const last = useRef(0)
  /** The change the controller refused to show: its save, if already on its way, is not sent. */
  const refused = useRef<number | null>(null)
  const previewTimer = useRef<Timer | null>(null)
  const saveTimer = useRef<Timer | null>(null)
  /** The sends, one after the other: a provisional one never lands after the save that follows it. */
  const queue = useRef<Promise<unknown>>(Promise.resolve())

  const stopTimers = useCallback(() => {
    if (previewTimer.current !== null) clearTimeout(previewTimer.current)
    if (saveTimer.current !== null) clearTimeout(saveTimer.current)
    previewTimer.current = null
    saveTimer.current = null
  }, [])

  /** Sends the latest value: shown only, or saved. */
  const send = useCallback(
    (save: boolean) => {
      const mine = last.current
      const value = latest.current
      const run = queue.current.then(() => {
        if (save) return refused.current === mine ? false : setLedBrightness(value, true)
        // A preview that waited its turn (behind a slow save: the controller can take 5 s to answer `busy`) while a newer
        // change came is not sent: the LEDs would replay the drag. The newer one sends its value, and a save always follows.
        return mine !== last.current ? true : setLedBrightness(value, false)
      })
      queue.current = run
      void run.then((done) => {
        // A newer change waits or is on its way: its result is the one that counts.
        if (mine !== last.current) return
        // Shown: the save is still to come.
        if (done && !save) return
        // Refused before saving: nothing more is sent for this change (the refusal is already in a notice).
        if (!save) {
          refused.current = mine
          stopTimers()
        }
        setPut(null)
      })
    },
    [setLedBrightness, stopTimers],
  )

  /** Sends the save of what waits at once; resolves when every send has returned. */
  const flush = useCallback(() => {
    if (saveTimer.current !== null) {
      stopTimers()
      send(true)
    }
    return queue.current
  }, [send, stopTimers])

  // Closing the app awaits `flush` (`holdLedBrightness`). If the control goes away with a change waiting, it is saved now,
  // and closing still waits for that save until it has returned.
  useEffect(() => {
    const stop = hold(flush)
    return () => void flush().then(stop, stop)
  }, [hold, flush])

  const change = (updated: number) => {
    const v = clamp(updated, MIN, MAX)
    setPut(v)
    latest.current = v
    last.current++
    previewTimer.current ??= setTimeout(() => {
      previewTimer.current = null
      send(false)
    }, LED_PREVIEW_MS)
    if (saveTimer.current !== null) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => {
      stopTimers()
      send(true)
    }, LED_SAVE_MS)
  }

  const value = put ?? brightness?.value ?? known
  const shown = value === null ? null : `${fmt.percentage(value)}${t.sensitivity.units.percent ?? ''}`
  const underTest = brightness?.blocked === 'under_test'
  const disabled = !brightness || underTest
  const own = brightness?.own ?? null
  const name = fmt.lowercase(t.controller.ledBrightness)
  const full = value === null ? 0 : ((clamp(value, MIN, MAX) - MIN) / (MAX - MIN)) * 100
  const helpId = `${id}-help`
  const fieldErrorId = `${id}-field-error`
  const percent = (t.sensitivity.units.percent ?? '').trim()
  const ownId = `${id}-own`
  const underTestId = `${id}-under-test`
  const describedBy = [underTest ? underTestId : null, own !== null ? ownId : null, helpId].filter(Boolean).join(' ')

  return (
    <div className="grid gap-1" data-led-brightness>
      <label htmlFor={id} className="text-sm font-medium">
        {t.controller.ledBrightness}
      </label>
      <div className="flex items-start gap-1">
        <Button
          variant="secondary"
          size="icon-sm"
          aria-label={t.sensitivity.lower(name)}
          disabled={disabled || value === null || value <= MIN}
          onClick={() => value !== null && change(value - STEP)}
        >
          <Minus aria-hidden="true" />
        </Button>
        <input
          id={id}
          type="range"
          className="slider mt-1 min-w-16 flex-1"
          min={MIN}
          max={MAX}
          step={STEP}
          value={value ?? MIN}
          disabled={disabled}
          aria-valuetext={shown ?? undefined}
          aria-describedby={describedBy}
          style={{ '--fill': `${full}%` } as CSSProperties}
          onChange={(e) => change(Number(e.target.value))}
        />
        <Button
          variant="secondary"
          size="icon-sm"
          aria-label={t.sensitivity.raise(name)}
          disabled={disabled || value === null || value >= MAX}
          onClick={() => value !== null && change(value + STEP)}
        >
          <Plus aria-hidden="true" />
        </Button>
        {/* The number, to read it and to type it: the same change as the slider (shown at once, saved 600 ms later). */}
        <NumberField
          compact
          label={t.controller.ledBrightness}
          accessibleName={t.sensitivity.valueAria(capitalize(t.controller.ledBrightness))}
          value={value ?? MIN}
          min={MIN}
          max={MAX}
          step={STEP}
          integer
          unit={percent}
          disabled={disabled || value === null}
          describedBy={describedBy}
          separateError={{ id: fieldErrorId, onChange: setFieldError }}
          onApply={(v) => {
            // A value outside 0-100 % sends nothing (`change` would clamp it to the end, which is not what was typed).
            if (v < MIN || v > MAX) return (t) => t.field.outOfRange(String(MIN), String(MAX), percent)
            change(v)
            return null
          }}
        />
      </div>
      {fieldError && (
        <p id={fieldErrorId} role="alert" className="rounded-md bg-error-surface px-2.5 py-1.5 text-xs wrap-anywhere text-error-text">
          {capitalize(fieldError)}
        </p>
      )}
      {underTest && (
        <p id={underTestId} className="rounded-md bg-info-surface px-2.5 py-1.5 text-xs text-info-text">
          {t.controller.ledBrightnessUnderTest}
        </p>
      )}
      {own !== null && (
        <p id={ownId} className="help">
          {t.controller.ledBrightnessOwn(fmt.percentage(own))}
        </p>
      )}
      <p id={helpId} className="help">
        {t.controller.ledBrightnessHelp}
      </p>
    </div>
  )
}
