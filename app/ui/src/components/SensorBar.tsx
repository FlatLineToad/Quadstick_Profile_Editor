// The live pressure of a sensor, as on the bench page: 0 in the centre (thick line), sip
// on the left and puff on the right, with the soft (amber), hard (green) and maximum (red)
// (dark green) zones; the zone of the current level is marked whole and a triangle points at the pressure. On the
// right, the kPa and the level in words.
//
// A sensor this controller does not have mounted: the bar is grey with a dashed border, without zones;
// its texts keep their usual colour (opacity would also lighten the text and lower the contrast).
//
// Layout: with little room (less than 27 rem of card) each sensor takes two rows, the name
// and the reading on top and the bar, at full width, below; with room, a single row (name, bar,
// reading). No text is clipped with an ellipsis: what does not fit wraps to the next line. The card
// has to be a query container named `live` (`BarGroup`).
//
// It is one of the few things repainted with telemetry (once per frame at most).
import { cn } from 'cn'
import { useTelemetrySource } from '@/state'
import { formatKpa, markerPosition, levelText, barZones } from '@/logic/pressure'
import { useTelemetry } from '@/logic/telemetry'
import { useTexts } from '@/i18n/state'

interface Props {
  /** The sensor (0 = PS1, left tube … 3 = PS4, side tube). */
  index: number
  tube: string
  fitted: boolean
  sipThresholds?: [number, number, number]
  puffThresholds?: [number, number, number]
}

const ZONE_COLOR = { soft: 'bg-zone-soft', hard: 'bg-zone-hard', maximum: 'bg-zone-maximum' } as const

export function SensorBar({ index, tube, fitted, sipThresholds, puffThresholds }: Props) {
  const t = useTexts()
  const sample = useTelemetry(useTelemetrySource())
  const withSignal = fitted && sample !== null
  const pct = withSignal ? sample.pct[index] : 0
  const lvl = withSignal ? sample.lvl[index] : 0
  const kpa = withSignal ? sample.kpa[index] : 0
  const zones = sipThresholds && puffThresholds ? barZones(sipThresholds, puffThresholds, lvl) : []
  const level = levelText(lvl)
  const reading = !fitted ? t.live.notMounted : sample === null ? t.live.noSignal : `${level} · ${formatKpa(kpa)}`

  return (
    <div className="grid gap-y-1 @min-[27rem]/live:grid-cols-[5.5rem_minmax(0,1fr)_9rem] @min-[27rem]/live:items-start @min-[27rem]/live:gap-x-3">
      {/* Above (or beside the bar, with room): the tube's name, with its board sensor below, and its reading. */}
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-0.5 @min-[27rem]/live:contents">
        <p className="text-sm leading-tight @min-[27rem]/live:col-start-1 @min-[27rem]/live:row-start-1 @min-[27rem]/live:pt-1">
          <span className="font-semibold">{tube}</span>
          <span className="block text-xs text-muted-foreground">{t.live.board(index + 1)}</span>
        </p>

        <p className="grid text-right leading-tight @min-[27rem]/live:col-start-3 @min-[27rem]/live:row-start-1 @min-[27rem]/live:pt-1">
          {fitted && sample !== null ? (
            <>
              <span className="font-mono text-base font-semibold tabular-nums">{formatKpa(kpa)}</span>
              <span className={cn('text-xs', lvl !== 0 ? 'font-semibold text-active' : 'text-muted-foreground')}>{level}</span>
            </>
          ) : (
            <span className="text-xs text-muted-foreground">{fitted ? t.live.noSignal : t.live.notMounted}</span>
          )}
        </p>
      </div>

      <div className="grid gap-0.5 pt-3 @min-[27rem]/live:col-start-2 @min-[27rem]/live:row-start-1 @min-[27rem]/live:pt-2">
        <div
          role="meter"
          aria-label={t.live.sensorTube(index + 1, tube)}
          aria-valuemin={-100}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct)}
          aria-valuetext={reading}
          className={cn(
            'relative h-4 rounded-sm border-2',
            fitted ? 'border-foreground bg-card' : 'border-dashed border-muted-foreground bg-muted',
          )}
        >
          {fitted && zones.map((z) => (
            <div
              key={`${z.side}-${z.kind}`}
              className={cn('absolute inset-y-0', ZONE_COLOR[z.kind], z.active ? 'opacity-90' : 'opacity-30')}
              style={{ left: `${z.from}%`, width: `${z.to - z.from}%` }}
            />
          ))}
          {fitted && zones.map((z) => (
              <div
                key={`mark-${z.side}-${z.kind}`}
                aria-hidden="true"
                className="absolute -inset-y-0.5 w-px bg-foreground"
                style={{ left: `${z.side === 'puff' ? z.from : z.to}%` }}
              />
          ))}
          <div
            aria-hidden="true"
            className={cn('absolute -inset-y-1.5 left-1/2 w-[3px] -translate-x-1/2', fitted ? 'bg-foreground' : 'bg-muted-foreground')}
          />
          {withSignal && (
            <div
              aria-hidden="true"
              className="absolute -top-3 h-2.5 w-3 -translate-x-1/2 bg-foreground [clip-path:polygon(0_0,100%_0,50%_100%)]"
              style={{ left: `${markerPosition(pct)}%` }}
            />
          )}
        </div>
      </div>
    </div>
  )
}
