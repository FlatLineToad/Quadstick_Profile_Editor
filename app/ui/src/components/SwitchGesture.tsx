// The «Cambio de perfil con el tubo lateral» card of the Mando screen: how long the gesture must be held (500 to 5000 ms) and whether
// the hard puff or the hard sip counts, with the gesture explained in plain words. The changes stay unsaved, like those
// of the slots: «Guardar las ranuras en el mando» saves them. With no slots (no controller or older firmware) nothing is drawn.
import { useId } from 'react'
import { NumberField } from '@/components/NumberField'
import { useAppState } from '@/state'
import { useTexts } from '@/i18n/state'

const MIN_MS = 500
const MAX_MS = 5000

export function SwitchGesture({ className, compact = false }: { className?: string; /** Only the time and the gesture, without title or explanation (inside the bench's Profile panel). */ compact?: boolean }) {
  const slots = useAppState((e) => e.slots)
  const connected = useAppState((e) => e.controller?.kind === 'connected')
  const slotsGesture = useAppState((e) => e.slotsGesture)
  const t = useTexts()
  const name = useId()
  if (slots === null || !connected) return null
  const g = t.slots.gesture
  const direction = slots.direction === 'sip' ? 'sip' : 'puff'

  const applyTime = async (ms: number) => {
    if (ms < MIN_MS) return g.tooShort(ms)
    if (ms > MAX_MS) return g.tooLong(ms)
    // On failure the notice at the top already says why: `undefined` puts back the time the controller has.
    return (await slotsGesture(ms, direction)) ? null : undefined
  }

  return (
    <section aria-labelledby="controller-gesture" className={className}>
      <h2 id="controller-gesture" className={compact ? 'sr-only' : 'text-base font-semibold'}>
        {g.title}
      </h2>
      <p className={compact ? 'sr-only' : 'mb-4 text-sm text-muted-foreground'}>{g.explanation(direction)}</p>
      <div className={compact ? 'flex flex-wrap items-start gap-x-6 gap-y-3' : 'flex flex-wrap items-start gap-x-8 gap-y-4'}>
        <NumberField
          label={compact ? g.timeShort : g.time}
          accessibleName={compact ? g.timeCompactName : undefined}
          value={slots.hold_ms}
          min={MIN_MS}
          max={MAX_MS}
          step={100}
          integer
          unit={g.unit}
          help={compact ? undefined : g.timeHelp}
          onApply={applyTime}
        />
        <fieldset className="grid gap-1.5">
          <legend className="mb-1 font-medium">{g.direction}</legend>
          {(['puff', 'sip'] as const).map((d) => (
            <label key={d} className="inline-flex min-h-6 cursor-pointer items-center gap-2">
              <input
                type="radio"
                name={name}
                value={d}
                checked={direction === d}
                className="size-4 accent-primary"
                onChange={() => void slotsGesture(slots.hold_ms, d)}
              />
              {d === 'puff' ? g.puff : g.sip}
            </label>
          ))}
        </fieldset>
      </div>
      {compact && <p className="mt-3 help">{g.timeHelp}</p>}
    </section>
  )
}
