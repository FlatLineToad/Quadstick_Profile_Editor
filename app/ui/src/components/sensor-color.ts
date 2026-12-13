import type { SensorPS } from '@/logic/map'

/** Each sensor's classes, written out in full so Tailwind finds them. */
export const SENSOR_COLOR: Record<SensorPS, { solid: string; tint: string; text: string; legend: string; softLegend: string }> = {
  1: { solid: 'fill-s1 stroke-s1', tint: 'fill-s1-f stroke-s1', text: 'fill-s1', legend: 'border-s1 bg-s1 text-on-s', softLegend: 'border-s1 bg-s1-f text-s1' },
  2: { solid: 'fill-s2 stroke-s2', tint: 'fill-s2-f stroke-s2', text: 'fill-s2', legend: 'border-s2 bg-s2 text-on-s', softLegend: 'border-s2 bg-s2-f text-s2' },
  3: { solid: 'fill-s3 stroke-s3', tint: 'fill-s3-f stroke-s3', text: 'fill-s3', legend: 'border-s3 bg-s3 text-on-s', softLegend: 'border-s3 bg-s3-f text-s3' },
  4: { solid: 'fill-s4 stroke-s4', tint: 'fill-s4-f stroke-s4', text: 'fill-s4', legend: 'border-s4 bg-s4 text-on-s', softLegend: 'border-s4 bg-s4-f text-s4' },
}
