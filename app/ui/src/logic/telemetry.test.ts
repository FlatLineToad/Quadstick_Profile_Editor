// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Telemetry } from '@/api/generated/Telemetry'
import { createTelemetrySource } from './telemetry'

const sample = (t: number): Telemetry => ({
  t,
  raw: [2048, 2048, 2048, 2048, 2658],
  kpa: [0, 0, 0, 0],
  pct: [0, 0, 0, 0],
  lvl: [0, 0, 0, 0],
  joy: [0, 0],
  lip: 0,
  pad: { buttons: 0, lt: 0, rt: 0, lx: 0, ly: 0, rx: 0, ry: 0 },
  mode: 1,
})

describe('telemetry: at most one notice per frame', () => {
  it('groups the samples that arrive between two frames', () => {
    const frames: FrameRequestCallback[] = []
    const source = createTelemetrySource((f) => {
      frames.push(f)
      return frames.length
    })
    const views: number[] = []
    const remove = source.subscribe(() => views.push(source.last()!.t))
    source.publish(sample(1))
    source.publish(sample(2))
    source.publish(sample(3))
    expect(frames).toHaveLength(1)
    expect(views).toEqual([])
    frames.shift()!(0)
    expect(views).toEqual([3])
    source.publish(sample(4))
    frames.shift()!(16)
    expect(views).toEqual([3, 4])
    remove()
    source.publish(sample(5))
    frames.shift()?.(32)
    expect(views).toEqual([3, 4])
  })

  it('clearing leaves the source with no sample and notifies', () => {
    const source = createTelemetrySource((f) => {
      f(0)
      return 1
    })
    let notices = 0
    source.subscribe(() => notices++)
    source.publish(sample(1))
    expect(source.last()?.t).toBe(1)
    source.clear()
    expect(source.last()).toBeNull()
    expect(notices).toBe(2)
  })
})
