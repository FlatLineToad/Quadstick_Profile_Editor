// The controller the game sees, as a map: the photo of the controller in the centre and, outside, one label per button joined
// by a line (the name on top and the mouthpiece gesture below). When a button on the controller is pressed (or tested with the
// mouse or keyboard) it lights up on the photo, and its line turns green and thick. A click (or Enter / Space) on a button
// selects it: its panel opens below, in the editor.
//
// What is seen of each button does not depend on colour alone:
// - the line: solid with a gesture, dashed unassigned, green and thick if it is being sent;
// - the label: «Central ▲ Soplo fuerte» (the tube and the strength written out); solid fill = hard, tint = soft; below it,
//   the behaviour when it is not the normal one («Conmutar»), in words;
// - selected: the button filled (only a ring on those with a letter or a symbol, so as not to hide it) and a ring around its label.
//
// Which controller: the Xbox one, the DualSense (PS5 profiles) or the Switch 2 Pro (Switch profiles), each with its photo,
// its zones and the names of its buttons (`map-controllers.ts`); the outputs are the same 25 in all three.
//
// Each controller output is a real control (`role="button"`, with keyboard and focus) over its zone of the photo; the
// labels and lines are for looking only (`aria-hidden`: the button's name carries the same text) and can also
// be clicked with the mouse. The reading and tab order is: the left side from top to bottom, the centre, and the
// right side from top to bottom.
import { memo, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { cn } from 'cn'
import type { RowView } from '@/api/generated/RowView'
import { useTelemetrySource } from '@/state'
import { briefLabel, gameControllerTexts, outputLabel } from '@/logic/labels'
import type { ControllerKind } from '@/logic/game-controller'
import { outputGestures, activeOutputs } from '@/logic/controller'
import {
  litControl,
  outputStatus,
  outputLevel,
  outputPill,
  accessibleText,
  type OutputStatus,
  type MapPill,
} from '@/logic/map'
import { padEquals, padOfSample, useTelemetrySelection } from '@/logic/telemetry'
import { useTexts, type Texts } from '@/i18n/state'
import {
  layOutMap,
  measureApprox,
  type ControlDef,
  type LaidOutControl,
  type ControlEntry,
  type MapLayout,
} from './map-geometry'
import { annulusPath, pressZones, type PressableShape } from './map-press'
import { ARM, type ZoneShape } from './map-zones'
import { CONTROLLERS } from './map-controllers'
import { useWidth } from './useWidth'
import { useTextScale } from './useTextScale'
import { SENSOR_COLOR } from './sensor-color'

interface Props {
  rows: RowView[]
  chosen: string | null
  onChoose(output: string): void
  /** Whether the drawing lights up with the controller's telemetry. `false` when the tab on screen isn't the mode the controller is in. */
  live?: boolean
  /** The controller the game sees (by the profile's platform); the Xbox one if not given. */
  controller?: ControllerKind
}

/** The width of the drawing before it can be measured (and in the tests, where it is not measured). */
const INITIAL_WIDTH = 800

function pillClasses(p: MapPill): { rect: string; text: string } {
  // A gesture this controller does not perform (unmounted sensor, a row it does not execute): grey and dashed, without the sensor's colour.
  if (p.off) return { rect: 'fill-card stroke-muted-foreground', text: 'fill-muted-foreground' }
  // The lip and the joystick belong to no sensor: border in the brand colour.
  if (p.sensor === null || p.level === null) return { rect: 'fill-card stroke-primary', text: 'fill-primary' }
  const c = SENSOR_COLOR[p.sensor]
  return p.level === 'hard' ? { rect: c.solid, text: 'fill-on-s' } : { rect: c.tint, text: c.text }
}

/**
 * The name on a control's label. A single button carries what it does in the game, if the profile says it («Y - Saltar»);
 * the sticks and the d-pad carry it below the pill of each direction ([`extraText`]).
 */
function controlName(def: ControlDef, t: Texts, actions: ReadonlyMap<string, string>, kind: ControllerKind): string {
  if (def.id === 'LS') return t.xboxController.leftStick
  if (def.id === 'RS') return t.xboxController.rightStick
  if (def.id === 'dpad') return t.xboxController.dpad
  const name = briefLabel(def.outputs[0], kind)
  const action = actions.get(def.outputs[0])
  return action ? t.xboxController.nameWithAction(name, action) : name
}

/**
 * The line under the pill: why it does nothing or, if it does, that it follows the pressure; before that, the behaviour
 * when it is not the normal one («Conmutar»); and, in the sticks and the d-pad, what that direction does in the game, first.
 * The three are joined the same way (`actionBelow`): «correr · Conmutar · proporcional». The layout measures this line
 * (`map-geometry.ts`), so the label grows or wraps for it.
 */
function extraText(p: MapPill, t: Texts, action: string | undefined): string | null {
  const note =
    p.off === 'not_fitted' ? t.xboxController.notMounted : p.off === 'does_not_run' ? t.xboxController.doesNotRun : p.proportional ? t.xboxController.proportional : null
  const behavior = p.behavior === null ? null : (t.functions.short[p.behavior] ?? null)
  const after = behavior ? t.xboxController.actionBelow(behavior, note) : note
  return action ? t.xboxController.actionBelow(action, after) : after
}

/** What each output does in the game in the mode, from its rows (the first one that says it). */
function actionsOf(rows: readonly RowView[]): Map<string, string> {
  const actions = new Map<string, string>()
  for (const r of rows) if (r.output && r.action && !actions.has(r.output)) actions.set(r.output, r.action)
  return actions
}

/**
 * Which button gets the focus on a movement key (itself at the ends), in `order` (the reading order of the 25 outputs:
 * that of the tab key and of the arrows); `null` if it is not one of those keys or
 * if it comes with Alt, Control or Meta: those combinations belong to the browser (Alt + Left is «back») and are not intercepted.
 * Shift + arrow IS intercepted, on purpose: on a button it extends no selection and the browser gives it no other use
 * (pinned by a test in `map.test.tsx`).
 */
function arrowTarget(e: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey'>, current: string, order: readonly string[]): string | null {
  if (e.altKey || e.ctrlKey || e.metaKey) return null
  const key = e.key
  const i = order.indexOf(current)
  if (key === 'ArrowRight' || key === 'ArrowDown') return order[Math.min(order.length - 1, i + 1)]
  if (key === 'ArrowLeft' || key === 'ArrowUp') return order[Math.max(0, i - 1)]
  if (key === 'Home') return order[0]
  if (key === 'End') return order[order.length - 1]
  return null
}

const isActionKey = (e: KeyboardEvent) => e.key === 'Enter' || e.key === ' '

// -------------------------------------------------------------------------------- the shapes of the photo

interface ShapeProperties {
  className?: string
  style?: CSSProperties
  strokeWidth?: number
  strokeDasharray?: string
}

/**
 * The shapes of a zone, all with the same properties. The stroke width does not scale with the photo.
 * `memo`: the zones and their properties do not change with telemetry, so a commit caused by the pad does not repaint them.
 */
const Shapes = memo(function Shapes({ shapes, ...properties }: { shapes: readonly ZoneShape[] } & ShapeProperties) {
  return (
    <>
      {shapes.map((f, i) => {
        if (f.kind === 'circle') return <circle key={i} cx={f.cx} cy={f.cy} r={f.r} vectorEffect="non-scaling-stroke" {...properties} />
        if (f.kind === 'path') return <path key={i} d={f.d} vectorEffect="non-scaling-stroke" {...properties} />
        const r = ARM.rectangle
        return (
          <g key={i} transform={f.transform ?? undefined}>
            <g transform={r.transform}>
              <rect x={r.x} y={r.y} width={r.width} height={r.height} vectorEffect="non-scaling-stroke" {...properties} />
            </g>
            <g transform={ARM.cap.transform}>
              <path d={ARM.cap.d} vectorEffect="non-scaling-stroke" {...properties} />
            </g>
          </g>
        )
      })}
    </>
  )
})

/**
 * A ring around a zone, with a border in the card's colour so it shows on both light and dark. `filled` also paints the
 * inside in the ring's colour: a d-pad arm or a stick's sector is black on black and its outline alone does not say which it is.
 */
const Ring = memo(function Ring({ shapes, strokes, className, filled = false }: { shapes: readonly ZoneShape[]; strokes?: string; className?: string; filled?: boolean }) {
  return (
    <g className={className} pointerEvents="none">
      <Shapes shapes={shapes} className="fill-none stroke-card map-ring-halo" strokeWidth={6} strokeDasharray={strokes} />
      {filled && <Shapes shapes={shapes} className="fill-ring map-ring-fill" />}
      <Shapes shapes={shapes} className="fill-none stroke-ring map-ring" strokeWidth={3} strokeDasharray={strokes} />
    </g>
  )
})

/** The buttons with a letter or a symbol printed on them: chosen, only their ring, so as not to hide it. The rest are filled. */
const WITH_SYMBOL = new Set(['A', 'B', 'X', 'Y', 'back', 'start', 'guide'])

/**
 * The zone that receives the click: invisible, at least 24 × 24 screen px even if the button in the photo is
 * smaller (`map-press.ts`). With the mouse over it, it is tinted, to show what is about to be pressed.
 */
const Press = memo(function Press({ shapes }: { shapes: readonly PressableShape[] }) {
  return (
    <>
      {shapes.map((f, i) => {
        if (f.kind === 'circle') return <circle key={i} cx={f.cx} cy={f.cy} r={f.r} className="press-zone" strokeWidth={0} />
        if (f.kind === 'ring') return <path key={i} d={annulusPath(f)} className="press-zone" strokeWidth={0} />
        return <path key={i} d={f.d} className="press-zone" strokeWidth={f.widening} strokeLinejoin="round" />
      })}
    </>
  )
})

// ------------------------------------------------------------------------------------------ the map

export function ControllerMap({ rows, chosen, onChoose, live = true, controller = 'xbox' }: Props) {
  const t = useTexts()
  const model = CONTROLLERS[controller]
  const order = useMemo(() => model.controls.flatMap((def) => def.outputs), [model])
  // Only the `pad` changes what is drawn: with the controller still, the samples that arrive 30 times a second repaint nothing.
  const sampled = useTelemetrySelection(useTelemetrySource(), padOfSample, padEquals)
  const pad = live ? sampled : null
  const active = useMemo(() => activeOutputs(pad), [pad])
  const gestures = useMemo(() => outputGestures(rows), [rows])
  const actions = useMemo(() => actionsOf(rows), [rows])
  const canvas = useRef<SVGSVGElement>(null)
  const widthPx = useWidth(canvas, INITIAL_WIDTH)
  const text = useTextScale()
  const id = useId().replace(/:/g, '')
  const glowId = `glow-${id}`
  const plateId = `plate-${id}`
  const helpId = `controller-help-${id}`
  /** The button being tested with the mouse or keyboard, while it is held down. */
  const [trying, setTrying] = useState<string | null>(null)
  const [focused, setFocused] = useState<string | null>(null)
  /** The only button reached with the Tab key (the last one that had the focus); the others, with the arrows. */
  const [withTab, setWithTab] = useState(order[0])
  const buttons = useRef<Record<string, SVGGElement | null>>({})
  // When the focus reaches the button (`onFocus`) it becomes the Tab stop.
  const goTo = (output: string) => buttons.current[output]?.focus()
  const release = (output: string) => setTrying((p) => (p === output ? null : p))

  const { inputs, pills } = useMemo(() => {
    const pills = new Map<string, MapPill>()
    const inputs: ControlEntry[] = model.controls.map((def) => {
      const several = def.outputs.length > 1
      return {
        id: def.id,
        name: controlName(def, t, actions, controller),
        unassigned: t.xboxController.unassigned,
        rows: def.outputs.flatMap((s) => {
          const p = outputPill(s, gestures.get(s) ?? [], several)
          if (!p) return []
          pills.set(s, p)
          return [{ output: s, text: p.text, extra: extraText(p, t, several ? actions.get(s) : undefined) }]
        }),
      }
    })
    return { inputs, pills }
    // `t` changes with the language: the names and pills are composed again in the new one.
  }, [gestures, actions, t, model, controller])
  const map = useMemo(() => layOutMap(inputs, widthPx, measureApprox, { text, frame: model }), [inputs, widthPx, text, model])
  const press = useMemo(() => pressZones(map.scale, model), [map.scale, model])

  const levelOf = (s: string) => outputLevel(s, pad, trying)
  const stateOf = (s: string): OutputStatus => outputStatus(s, gestures, active, trying)
  const labelOf = (s: string) => {
    const action = actions.get(s)
    const own = outputLabel(s, controller).text
    const name = action ? t.xboxController.nameWithAction(own, action) : own
    return t.xboxController.buttonAria(name, accessibleText(s, gestures.get(s) ?? []))
  }
  const { photo } = map
  // What the map is and how to move around it with the keyboard: its name and description for screen readers. On screen
  // the card's title is enough (the owner, 2026-12-11).
  const texts = gameControllerTexts(t, controller)
  const help = texts.note === null ? t.xboxController.help : `${texts.note} ${t.xboxController.help}`

  return (
    <>
      <svg
        ref={canvas}
        viewBox={`0 0 ${map.width} ${map.height}`}
        role="group"
        aria-label={texts.title}
        aria-describedby={helpId}
        data-controller={controller}
        className="mx-auto block h-auto w-full select-none"
      >
        <defs>
          <filter id={glowId} x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="20" />
          </filter>
          <radialGradient id={plateId} cx="50%" cy="42%" r="72%">
            <stop offset="0" className="[stop-color:var(--plate-center)]" />
            <stop offset="0.55" className="[stop-color:var(--plate-mid)]" />
            <stop offset="1" className="[stop-color:var(--plate-edge)]" />
          </radialGradient>
        </defs>

        <rect x={photo.x} y={photo.y} width={photo.width} height={photo.height} rx={14} fill={`url(#${plateId})`} className="map-plate" />
        <image href={model.photo} x={photo.x} y={photo.y} width={photo.width} height={photo.height} aria-hidden="true" />

        {/* The zones of the photo: what lights up and what is pressed. One per output, in reading order. */}
        <g transform={`translate(${photo.x} ${photo.y}) scale(${map.scale})`}>
          {order.map((output) => {
            const shapes = model.zones[output]
            const level = levelOf(output)
            return (
              <g
                key={output}
                role="button"
                ref={(el) => {
                  buttons.current[output] = el
                }}
                tabIndex={withTab === output ? 0 : -1}
                aria-label={labelOf(output)}
                aria-pressed={chosen === output}
                data-output={output}
                data-status={stateOf(output)}
                data-level={level.toFixed(2)}
                className="controller-button cursor-pointer"
                onClick={() => onChoose(output)}
                onKeyDown={(e) => {
                  const target = arrowTarget(e, output, order)
                  if (target) {
                    e.preventDefault()
                    if (target !== output) goTo(target)
                    return
                  }
                  if (!isActionKey(e)) return
                  e.preventDefault()
                  if (e.repeat) return
                  setTrying(output)
                  onChoose(output)
                }}
                onKeyUp={(e) => {
                  if (isActionKey(e)) release(output)
                }}
                onPointerDown={(e) => {
                  // Only the primary button: the right one opens a menu and the middle one is not a click.
                  if (e.button === 0) setTrying(output)
                }}
                onPointerUp={() => release(output)}
                onPointerLeave={() => release(output)}
                onPointerCancel={() => release(output)}
                onFocus={() => {
                  setFocused(output)
                  setWithTab(output)
                }}
                onBlur={() => {
                  setFocused((e) => (e === output ? null : e))
                  release(output)
                }}
              >
                {level > 0 && (
                  <g pointerEvents="none">
                    <Shapes shapes={shapes} className="fill-light map-light" style={{ opacity: 0.85 * level, filter: `url(#${glowId})` }} />
                    <Shapes shapes={shapes} className="fill-none stroke-light map-light-ring" strokeWidth={4} style={{ opacity: Math.min(1, 0.4 + level) }} />
                  </g>
                )}
                {chosen === output && <Ring shapes={shapes} filled={!WITH_SYMBOL.has(output)} />}
                <Ring shapes={shapes} strokes="4 3" className="focus-ring" />
                <Press shapes={press[output]} />
              </g>
            )
          })}
        </g>

        {/* The lines and the labels: for looking, and they can also be clicked with the mouse. */}
        <g aria-hidden="true">
          {map.controls.map((c) => (
            <Label
              key={c.def.id}
              c={c}
              fontSizes={map.fontSizes}
              pills={pills}
              stateOf={stateOf}
              levelOf={levelOf}
              chosen={chosen}
              focused={focused}
              onChoose={onChoose}
            />
          ))}
        </g>
      </svg>
      <p id={helpId} className="sr-only">
        {help}
      </p>
      <Legend />
    </>
  )
}

// ------------------------------------------------------------------------------ a line and its label

interface LabelProperties {
  c: LaidOutControl
  fontSizes: MapLayout['fontSizes']
  pills: ReadonlyMap<string, MapPill>
  stateOf(s: string): OutputStatus
  levelOf(s: string): number
  chosen: string | null
  focused: string | null
  onChoose(s: string): void
}

/**
 * A label is only repainted if something it shows has changed. `stateOf` and `levelOf` are new functions on every
 * paint of the map (they look at the pad of that moment): they are compared by what they say about THIS control's outputs, which is the
 * only thing the label reads. With telemetry arriving at 30 Hz, a pad that moves one button repaints its label and not the others.
 */
function sameLabel(a: LabelProperties, b: LabelProperties): boolean {
  return (
    a.c === b.c &&
    a.fontSizes === b.fontSizes &&
    a.pills === b.pills &&
    a.chosen === b.chosen &&
    a.focused === b.focused &&
    a.onChoose === b.onChoose &&
    a.c.def.outputs.every((s) => a.levelOf(s) === b.levelOf(s) && a.stateOf(s) === b.stateOf(s))
  )
}

const Label = memo(function Label({ c, fontSizes, pills, stateOf, levelOf, chosen, focused, onChoose }: LabelProperties) {
  const outputs = c.def.outputs
  const lit = litControl(outputs, levelOf)
  const isChosen = chosen !== null && outputs.includes(chosen)
  // «Asignado» means the controller does something with this button: a gesture it does not execute (unmounted sensor, unsupported row) carries its
  // grey dashed pill, and the line cannot say otherwise.
  const withGesture = outputs.some((s) => pills.has(s))
  const assigned = outputs.some((s) => {
    const p = pills.get(s)
    return p !== undefined && !p.off
  })
  const withLine = c.line.length > 1
  const points = c.line.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const [x0, y0] = c.line[0] ?? [0, 0]
  const state = lit ? 'lit' : assigned ? 'assigned' : withGesture ? 'off' : 'free'
  const lineClass = lit ? 'stroke-active' : isChosen ? 'stroke-ring' : assigned ? 'stroke-primary' : 'stroke-muted-foreground'
  const thickness = lit ? 3.2 : isChosen ? 2.6 : assigned ? 2 : 1.5
  const strokes = !assigned && !lit && !isChosen ? '4 3' : undefined

  return (
    <g data-control={c.def.id} data-status={state} pointerEvents="none">
      {withLine && (
        <>
        {/* With a border in the card's colour, so the line shows over the light casing and over the black. */}
        <polyline points={points} fill="none" className="stroke-card map-halo" strokeWidth={thickness + 3} strokeOpacity={0.85} strokeLinejoin="round" strokeDasharray={strokes} />
        <polyline
            points={points}
            fill="none"
            className={cn(lineClass, 'map-line', lit && 'map-line-lit', isChosen && !lit && 'map-line-chosen')}
            strokeWidth={thickness} strokeLinejoin="round" strokeDasharray={strokes} />
        <circle
          cx={x0}
          cy={y0}
          r={lit ? 5.5 : 4.5}
          strokeWidth={1.5}
          className={cn(
              lit ? 'fill-active stroke-card' : assigned ? 'fill-primary stroke-card' : 'fill-card stroke-muted-foreground',
              'map-dot',
              lit && 'map-dot-lit',
            )}
        />
        </>
      )}
      {c.name.map((l) => (
        <text key={l.y} x={l.x} y={l.y} textAnchor={c.alignment} dominantBaseline="central" fontSize={fontSizes.name} className="fill-foreground font-bold map-name">
          {l.text}
        </text>
      ))}
      {c.unassigned && (
        <text x={c.unassigned.x} y={c.unassigned.y} textAnchor={c.alignment} dominantBaseline="central" fontSize={fontSizes.pill} className="fill-muted-foreground italic map-extra">
          {c.unassigned.text}
        </text>
      )}
      {c.rows.map((f) => {
        const p = pills.get(f.output)
        if (!p) return null
        const classes = pillClasses(p)
        const box = f.box
        const radio = Math.min(5, box.height / 2)
        return (
          <g key={f.output} data-chip={f.output} data-status={stateOf(f.output)} pointerEvents="auto" className="cursor-pointer" onClick={() => onChoose(f.output)}>
            {chosen === f.output && (
              <rect x={box.x - 3} y={box.y - 3} width={box.width + 6} height={box.height + 6} rx={radio + 3} className="fill-none stroke-ring map-ring" strokeWidth={2.5} />
            )}
            {focused === f.output && chosen !== f.output && (
              <rect x={box.x - 3} y={box.y - 3} width={box.width + 6} height={box.height + 6} rx={radio + 3} className="fill-none stroke-ring map-ring" strokeWidth={2} strokeDasharray="3 2" />
            )}
            {levelOf(f.output) > 0 && (
              <rect x={box.x - 2.5} y={box.y - 2.5} width={box.width + 5} height={box.height + 5} rx={radio + 2.5} className="fill-none stroke-active map-light-ring" strokeWidth={2.5} />
            )}
            <rect
              x={box.x}
              y={box.y}
              width={box.width}
              height={box.height}
              rx={radio}
              className={cn(classes.rect, 'map-pill', p.off && 'map-pill-off')}
              strokeWidth={1.5}
              strokeDasharray={p.off ? '4 3' : undefined}
            />
            {f.lines.map((l) => (
              <text key={l.y} x={l.x} y={l.y} textAnchor="middle" dominantBaseline="central" fontSize={fontSizes.pill} className={cn(classes.text, 'font-semibold map-pill-text')}>
                {l.text}
              </text>
            ))}
            {f.extra.map((l) => (
              <text key={l.y} x={l.x} y={l.y} textAnchor={c.alignment} dominantBaseline="central" fontSize={fontSizes.extra} className="fill-muted-foreground map-extra">
                {l.text}
              </text>
            ))}
          </g>
        )
      })}
    </g>
  )
}, sameLabel)

// ----------------------------------------------------------------------------------------- the legend

function Sample({ children, className }: { children: ReactNode; className: string }) {
  return <span className={cn('inline-block rounded-md border-[1.5px] px-2 text-sm leading-5 font-semibold', className)}>{children}</span>
}

const Legend = memo(function Legend() {
  const t = useTexts()
  const l = t.xboxController.legend
  return (
    <ul className="mt-3 flex flex-wrap items-center justify-center gap-x-8 gap-y-2 text-sm text-muted-foreground">
      <li className="flex flex-wrap items-center gap-1">
        {l.tube}
        {([1, 2, 3, 4] as const).map((n) => (
          <Sample key={n} className={SENSOR_COLOR[n].legend}>
            {t.live.tube(n)}
          </Sample>
        ))}
      </li>
      <li>{l.directions}</li>
      <li className="flex flex-wrap items-center gap-1">
        {l.level}
        <Sample className={SENSOR_COLOR[1].legend}>{t.live.hard}</Sample>
        <Sample className={SENSOR_COLOR[1].softLegend}>{t.live.soft}</Sample>
      </li>
    </ul>
  )
})
