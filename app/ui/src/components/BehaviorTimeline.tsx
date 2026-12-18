// The drawing of a behavior over time, from what the firmware engine did with it (`logic/behavior-guide.ts`): for each case
// (a short gesture, a long one, two short ones, or a ramp of pressure), the gesture above and the output below, with a time
// axis in seconds. «Force off» has one more row between them, a gesture that keeps the output on, because it only turns off
// what other gestures turn on.
//
// It is one image for assistive technology (`role="img"`), named by its text alternative (`functions.guideTimeline`); the
// labels are HTML text, so they grow with the text size, and the tracks are shapes only, stretched to the width.
import { Fragment } from 'react'
import { useTexts } from '@/i18n/state'
import { LENGTH_MS, SECONDS, isRamp, rampPoints, stretches, timelineOf } from '@/logic/behavior-guide'

/** The height of a track in its own units: its width is the number of steps. */
const HEIGHT = 10

/**
 * One row of a drawing: a 0/1 row as a rectangle per stretch, a ramp as the area under its line (twice as tall, so its slope
 * reads), with a dashed line at `level` (0 to 100) where the behavior compares it.
 */
function Track({ row, className, level }: { row: readonly number[]; className: string; level?: number }) {
  const ramp = isRamp(row)
  return (
    <svg
      viewBox={`0 0 ${row.length} ${HEIGHT}`}
      preserveAspectRatio="none"
      className={`block w-full overflow-visible ${ramp ? 'h-[2.5em]' : 'h-[1.25em]'}`}
      aria-hidden="true"
      focusable="false"
    >
      {ramp ? (
        <polygon points={rampPoints(row, HEIGHT)} className={className} fillOpacity={0.6} />
      ) : (
        stretches(row).map(([a, b]) => <rect key={a} x={a} y={0} width={b - a} height={HEIGHT} className={className} />)
      )}
      {ramp && level !== undefined && (
        <line
          x1={0}
          y1={HEIGHT - (level / 100) * HEIGHT}
          x2={row.length}
          y2={HEIGHT - (level / 100) * HEIGHT}
          className="stroke-foreground"
          strokeWidth={1}
          strokeDasharray="4 3"
          vectorEffect="non-scaling-stroke"
        />
      )}
      <line x1={0} y1={HEIGHT} x2={row.length} y2={HEIGHT} className="stroke-foreground" strokeWidth={1} vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

export function BehaviorTimeline({ fn }: { fn: string }) {
  const t = useTexts()
  const timeline = timelineOf(fn)
  if (!timeline) return null
  const name = t.functions.names[fn as keyof typeof t.functions.names]
  const keptOn = fn === 'force_off'
  // The percentage that «Above» and «Below a percentage» compare the ramp with: their first parameter.
  const level = fn === 'greater_than' || fn === 'less_than' ? (timeline.params[0] ?? undefined) : undefined
  return (
    <div
      role="img"
      aria-label={t.functions.guideTimeline(name, t.functions.guide[fn].drawing)}
      data-behavior-timeline={fn}
      className="grid grid-cols-[max-content_minmax(0,1fr)] items-center gap-x-3 gap-y-1 text-xs"
    >
      {timeline.scenarios.map((s) => (
        <Fragment key={s.name}>
          <p className="col-span-2 mt-2 font-medium text-foreground first:mt-0">{t.functions.guideScenarios[s.name]}</p>
          <span className="text-muted-foreground">{t.functions.guideGesture}</span>
          <Track row={s.gesture} className="fill-muted-foreground" level={level} />
          {keptOn && (
            <>
              <span className="text-muted-foreground">{t.functions.guideOthers}</span>
              <Track row={s.output.map(() => 1)} className="fill-muted-foreground" />
            </>
          )}
          <span className="font-medium text-foreground">{t.functions.guideOutput}</span>
          <Track row={s.output} className="fill-primary" />
        </Fragment>
      ))}
      <span />
      <div className="relative mt-1 h-[1.5em] text-muted-foreground">
        {SECONDS.map((sec) => {
          const at = ((sec * 1000) / LENGTH_MS) * 100
          const align = sec === 0 ? 'translate-x-0' : at >= 100 ? '-translate-x-full' : '-translate-x-1/2'
          return (
            <span key={sec} className={`absolute top-0 whitespace-nowrap tabular-nums ${align}`} style={{ left: `${at}%` }}>
              {t.functions.guideSeconds(sec)}
            </span>
          )
        })}
      </div>
    </div>
  )
}
