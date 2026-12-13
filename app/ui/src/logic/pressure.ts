// The pressure bar of a sensor, as on the bench page (firmware/web/config.html): 0 in the
// centre, sip to the left and puff to the right, with their soft, hard and
// maximum zones, in % of full scale.

import { formatters, texts } from '@/i18n/state'

export type PressureSide = 'sip' | 'puff'

export interface Zone {
  side: PressureSide
  kind: 'soft' | 'hard' | 'maximum'
  /** From the left edge of the bar, in %. */
  from: number
  to: number
  /** It is the zone of the level the controller reports now. */
  active: boolean
}

const clamp = (v: number) => Math.max(-100, Math.min(100, v))

/** Where a value in % of full scale falls on the bar (0 to 100, pressure 0 at 50). */
export function position(pct: number): number {
  return 50 + clamp(pct) / 2
}

/**
 * How far from 0, in % of full scale, a reading still counts as a tube at rest for the bar's marker: 1 %, 0.02 kPa on a
 * ±2 kPa sensor. At rest the reading wanders by about ±0.1 % (rev05b bench, 2026-11-30), which made the marker quiver
 * as if something were wrong; the soft threshold, the first that does something, is 8 % by default.
 */
export const REST_BAND_PCT = 1

/** Where the marker goes on the bar: [`position`], but still in the center while the reading is within the rest band. */
export function markerPosition(pct: number): number {
  return position(Math.abs(pct) < REST_BAND_PCT ? 0 : pct)
}

/** The zones of both sides. `thresholds` are soft, hard and maximum; `lvl` is the level (-2 to 2). */
export function barZones(
  sipThresholds: readonly [number, number, number],
  puffThresholds: readonly [number, number, number],
  lvl: number,
): Zone[] {
  const zones: Zone[] = []
  for (const [side, [soft, hard, maximum], sign] of [
    ['sip', sipThresholds, -1],
    ['puff', puffThresholds, 1],
  ] as const) {
    const level = lvl * sign
    const span = (kind: Zone['kind'], a: number, b: number, active: boolean) => {
      const [x, y] = [position(sign * a), position(sign * b)].sort((p, q) => p - q)
      zones.push({ side, kind, from: x, to: y, active })
    }
    span('soft', soft, hard, level === 1)
    span('hard', hard, maximum, level === 2)
    span('maximum', maximum, 100, level === 2)
  }
  return zones
}

/** The level in words («reposo», «soplo suave»…). */
export function levelText(lvl: number): string {
  const t = texts()
  const tp = t.pressure
  if (lvl <= -2) return tp.hardSip
  if (lvl === -1) return tp.softSip
  if (lvl >= 2) return tp.hardPuff
  if (lvl === 1) return tp.softPuff
  return tp.atRest
}

/** «0,62 kPa» (with the decimal of the active language). What rounds to zero comes out unsigned. */
export function formatKpa(kpa: number): string {
  const t = texts()
  return t.pressure.kpa(formatters().kpa(kpa))
}
