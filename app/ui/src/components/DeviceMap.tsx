// The mouthpiece view of the editor, the reverse of the Xbox map: the photo of the controller and one card per part with
// what each of its gestures does (the output and, if the profile says it, what that button does in the game). The four tubes go above, in the order of their holes, and the joystick, the lip,
// the IN jack and the tube combinations below; a line joins each card with its place in the photo (the IN jack and the
// combinations have none). A gesture lights up green while it is done.
//
// The combinations card lists only the ones in use (16 rows would not fit); its panel lists them all, to give one a gesture.
// A gesture with several outputs is still one row of its card, with its outputs one after another («RT · LB»); with
// only one, it says what that button does in the game too («LT (apuntar)»). A behaviour other than the normal one goes
// last, in words («LT (apuntar) · Conmutar»): with several outputs, only when they all have it.
//
// Each row and each card title is a button that chooses the part: its panel opens beside the map, in the editor. The
// lines are only for looking (`aria-hidden`), and the tube's colour is never the only mark: its name is written.
//
// With less than 46 rem the photo goes first and the cards below it, in two columns or one, without lines.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { cn } from 'cn'
import type { Fitted } from '@/api/generated/Fitted'
import type { RowView } from '@/api/generated/RowView'
import type { Telemetry } from '@/api/generated/Telemetry'
import photo from '@/assets/mouthpiece-device.webp'
import { SENSOR_COLOR } from '@/components/sensor-color'
import { useTelemetrySource } from '@/state'
import { ANCHORS, inputLit, partFitted, partName, partRows, PARTS, type Part } from '@/logic/device'
import { shortGesture } from '@/logic/controller'
import { byGesture } from '@/logic/gesture-rows'
import { briefLabel, inputLabel, inputsLabel, TUBES } from '@/logic/labels'
import { useGameController } from '@/components/useGameController'
import { shownBehavior, type SensorPS } from '@/logic/map'
import { useTelemetrySelection } from '@/logic/telemetry'
import { useTexts } from '@/i18n/state'

interface Props {
  rows: RowView[]
  /** What the controller has mounted; `null` with no controller. */
  fitted: Fitted | null
  chosen: Part | null
  onChoose(part: Part): void
  /** Whether the rows light up with the controller's telemetry. `false` when the mode on screen isn't the controller's. */
  live?: boolean
}

const sensorOf = (part: Part): SensorPS | null => {
  const i = (TUBES as readonly string[]).indexOf(part)
  return i < 0 ? null : ((i + 1) as SensorPS)
}

const LINE_COLOR: Record<SensorPS, string> = { 1: 'stroke-s1', 2: 'stroke-s2', 3: 'stroke-s3', 4: 'stroke-s4' }

interface Line {
  part: Part
  x1: number
  y1: number
  x2: number
  y2: number
}

export function DeviceMap({ rows, fitted, chosen, onChoose, live = true }: Props) {
  const t = useTexts()
  const kind = useGameController()
  const cards = useMemo(
    () =>
      PARTS.map((part) => {
        const all = byGesture(partRows(rows, part))
        return { part, gestures: part === 'combinations' ? all.filter((g) => g.rows[0].output !== null) : all }
      }),
    [rows],
  )
  const inputs = useMemo(() => cards.flatMap((c) => c.gestures.map((g) => g.input)), [cards])
  const litOf = useCallback(
    (sample: Telemetry | null) => (live ? inputs.filter((i) => inputLit(i, sample)).join(' ') : ''),
    [inputs, live],
  )
  const lit = new Set(useTelemetrySelection(useTelemetrySource(), litOf).split(' '))

  const box = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const refs = useRef<Partial<Record<Part, HTMLElement | null>>>({})
  const [lines, setLines] = useState<Line[]>([])

  // The lines go from the card's edge that faces the photo to the part's place in it, measured as they are drawn.
  const measure = useCallback(() => {
    const frame = box.current?.getBoundingClientRect()
    const at = image.current?.getBoundingClientRect()
    if (!frame || !at || at.width === 0) return
    const next = PARTS.flatMap((part) => {
      const anchor = ANCHORS[part]
      const card = refs.current[part]?.getBoundingClientRect()
      if (!anchor || !card) return []
      const x2 = at.left - frame.left + (anchor.x / 100) * at.width
      const y2 = at.top - frame.top + (anchor.y / 100) * at.height
      const above = card.top < at.top
      return [{ part, x1: card.left - frame.left + card.width / 2, y1: (above ? card.bottom : card.top) - frame.top, x2, y2 }]
    })
    setLines((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next))
  }, [])
  useLayoutEffect(measure)
  useLayoutEffect(() => {
    if (!box.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [measure])

  return (
    <div className="@container/device mt-2" data-region="device-map">
      <div ref={box} className="relative grid grid-cols-12 items-start gap-2">
        {cards.map(({ part, gestures }) => {
          const sensor = sensorOf(part)
          const mounted = partFitted(part, fitted)
          return (
            <div
              key={part}
              ref={(el) => {
                refs.current[part] = el
              }}
              data-part={part}
              className={cn(
                'col-span-12 grid min-w-0 content-start gap-1 rounded-lg border bg-card px-2 py-1.5 @min-[28rem]/device:col-span-6',
                sensor === null ? '@min-[46rem]/device:col-span-3 @min-[46rem]/device:row-start-3' : '@min-[46rem]/device:col-span-3 @min-[46rem]/device:row-start-1',
                chosen === part ? 'border-2 border-primary bg-selection' : 'border-border',
                !mounted && 'border-dashed',
              )}
            >
              <button
                type="button"
                aria-pressed={chosen === part}
                onClick={() => onChoose(part)}
                className={cn(
                  'min-h-8 justify-self-start rounded-md border-[1.5px] px-2 text-sm font-semibold',
                  sensor !== null && mounted ? SENSOR_COLOR[sensor].legend : 'border-primary text-primary',
                )}
              >
                {partName(t, part)}
              </button>
              {!mounted && <p className="help">{t.deviceView.notFitted}</p>}
              {part === 'combinations' && gestures.length === 0 && (
                <p className="px-1.5 text-sm italic text-muted-foreground">{t.deviceView.noCombinations}</p>
              )}
              <ul className="grid gap-1">
                {gestures.map(({ input, rows: mine }) => {
                  const r = mine[0]
                  const outputs = mine.filter((f) => f.output !== null)
                  const buttons = mine.flatMap((f) => (f.output === null ? [] : [briefLabel(f.output, kind)]))
                  // The behaviour, if every output of the gesture has the same one: with different ones the line would have
                  // to say which goes with which, and the panel already does.
                  const behaviors = new Set(outputs.map(shownBehavior))
                  const behavior = behaviors.size === 1 ? [...behaviors][0] : null
                  // A combination says its tubes too («Sorbo fuerte · izquierdo + central»): its card holds four of them.
                  const label = part === 'combinations' ? shortGesture(input) : inputLabel(input).text.split(' · ')[0]
                  const direction = /_(sip|puff)(_soft)?$/.exec(input)?.[1]
                  const on = mounted && lit.has(input)
                  return (
                    <li key={input}>
                      <button
                        type="button"
                        data-input={input}
                        data-gesture-name={inputsLabel(r.inputs).text}
                        data-lit={on || undefined}
                        onClick={() => onChoose(part)}
                        className={cn(
                          'flex min-h-8 w-full flex-wrap items-center justify-between gap-x-2 rounded-md border px-1.5 text-left text-sm hover:border-primary',
                          on ? 'border-2 border-active bg-success-surface' : 'border-border',
                        )}
                      >
                        <span className="flex items-center gap-1">
                          {direction && <span aria-hidden="true">{direction === 'puff' ? '▲' : '▼'}</span>}
                          <span className="first-letter:uppercase">{label}</span>
                        </span>{' '}
                        {outputs.length === 0 ? (
                          <span className="ml-auto italic text-muted-foreground">{t.deviceView.free}</span>
                        ) : (
                          <span
                            className={cn(
                              'ml-auto min-w-0 text-right font-semibold wrap-anywhere',
                              outputs.every((f) => !f.available || !f.supported) && 'text-muted-foreground',
                            )}
                          >
                            {buttons.join(' · ')}
                            {/* What the button does in the game, as in the gesture table: «LT (apuntar)». A long one (up to 40 characters) is
                                never cut: button and action go to a second line of the row, to the right, and break there if they must.
                                With several outputs only the buttons go: the panel says each one's action. */}
                            {outputs.length === 1 && r.action && <span className="font-normal text-muted-foreground">{` (${r.action})`}</span>}
                            {behavior && (
                              <span data-behavior={behavior} className="font-normal text-muted-foreground">
                                {` · ${t.functions.short[behavior]}`}
                              </span>
                            )}
                          </span>
                        )}{' '}
                        <span className="sr-only">{partName(t, part)}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        })}
        {/* The photo keeps its white background in both themes: the controller is black. ds-allow-hardcode */}
        <div className="order-first col-span-12 mx-auto w-full max-w-[30rem] rounded-xl bg-white p-2 @min-[46rem]/device:order-none @min-[46rem]/device:row-start-2 @min-[46rem]/device:my-6"> {/* ds-allow-hardcode: plate of the photo */}
          <img ref={image} src={photo} alt={t.deviceView.photoAlt} width={1000} height={810} onLoad={measure} className="block h-auto w-full" />
        </div>
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 hidden size-full overflow-visible @min-[46rem]/device:block">
          {lines.map((l) => {
            const sensor = sensorOf(l.part)
            const color = sensor === null ? 'stroke-primary' : LINE_COLOR[sensor]
            return (
              <g key={l.part} className={cn('fill-none', color)} strokeWidth={chosen === l.part ? 3.5 : 2}>
                <line x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />
                <circle cx={l.x2} cy={l.y2} r={sensor === null ? 4 : 10} />
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}
