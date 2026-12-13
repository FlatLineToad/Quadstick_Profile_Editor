// The controller drawing is only repainted if what it draws changes. Telemetry arrives 30 times a second and the pressure
// may not move the controller for hours (the `pad` is the same): before, the editor repainted ≈133 components per sample to
// draw the same thing (3,947 components per second; renderer at 19.6 % of a core).
//
// Counting uses the same React hook the window measurement used (`__REACT_DEVTOOLS_GLOBAL_HOOK__`, what
// DevTools looks at): the commits and, in each one, the function components that were painted again. The hook has to be
// in place before `react-dom` is loaded, which is why it goes in `vi.hoisted`.
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDemo } from '@/api/demo'
import type { RowView } from '@/api/generated/RowView'
import type { Pad } from '@/api/generated/Pad'
import type { Telemetry } from '@/api/generated/Telemetry'
import { ControllerMap } from '@/components/Gamepad'
import { AppContext, createAppContext } from '@/state'
import { padFromOutputs } from '@/logic/controller'
import { createTelemetrySource, padEquals } from '@/logic/telemetry'

const count = vi.hoisted(() => {
  const c = { commits: 0, components: 0 }
  const isComponent = (tag: number) => tag === 0 || tag === 1 || tag === 11 || tag === 14 || tag === 15
  const mount = (f: any) => {
    if (isComponent(f.tag)) c.components++
    for (let h = f.child; h; h = h.sibling) mount(h)
  }
  const visit = (next: any, prior: any) => {
    // `flags & 1` is `PerformedWork`: the component ran in this commit.
    if (isComponent(next.tag) && (next.flags & 1) === 1) c.components++
    if (next.child !== prior.child) {
      for (let h = next.child; h; h = h.sibling) {
        if (h.alternate) visit(h, h.alternate)
        else mount(h)
      }
    }
  }
  const nothing = () => {}
  const hook = {
    supportsFiber: true,
    isDisabled: false,
    renderers: new Map(),
    checkDCE: nothing,
    onScheduleFiberRoot: nothing,
    onCommitFiberUnmount: nothing,
    onPostCommitFiberRoot: nothing,
    sub: () => nothing,
    on: nothing,
    off: nothing,
    emit: nothing,
    inject(r: unknown) {
      const id = this.renderers.size + 1
      this.renderers.set(id, r)
      return id
    },
    onCommitFiberRoot(_id: number, root: any) {
      c.commits++
      if (root.current?.alternate) visit(root.current, root.current.alternate)
    },
  }
  Object.defineProperty(globalThis, '__REACT_DEVTOOLS_GLOBAL_HOOK__', { value: hook, configurable: true, writable: true })
  return c
})

afterEach(() => {
  cleanup()
})

const row = (input: string, output: string): RowView => ({
  row: null,
  inputs: input.split(' '),
  output,
  action: null,
  note: null,
  function: 'normal',
  params: '',
  available: true,
  supported: true,
  reason: null,
  editable: true,
})
const PROFILE = [row('mp_left_sip', 'A'), row('mp_center_puff_soft', 'B'), row('lip', 'X'), row('left', 'left_joy_left')]

const sample = (t: number, pad: Pad): Telemetry => ({
  t,
  raw: [2048, 2048, 2048, 2048, 2658],
  kpa: [0, 0, 0, 0],
  pct: [0, 0, 0, 0],
  lvl: [0, 0, 0, 0],
  joy: [0, 0],
  lip: 0,
  pad,
  mode: 1,
})

function mount() {
  const platform = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  const ctx = createAppContext(platform, source)
  const r = render(
    <AppContext.Provider value={ctx}>
      <ControllerMap rows={PROFILE} chosen={null} onChoose={() => {}} />
    </AppContext.Provider>,
  )
  return { ...r, source }
}

/** What it costs to publish `samples` one at a time: commits and components painted. */
function publishCost(source: ReturnType<typeof createTelemetrySource>, samples: Telemetry[]) {
  const before = { ...count }
  for (const m of samples) act(() => source.publish(m))
  return { commits: count.commits - before.commits, components: count.components - before.components }
}

describe('the controller drawing is only repainted if the pad changes', () => {
  it('30 samples with the pad still (one second of telemetry) make no commit and paint no component', () => {
    const { source } = mount()
    const still = padFromOutputs([])
    act(() => source.publish(sample(0, still)))
    const cost = publishCost(
      source,
      Array.from({ length: 30 }, (_, i) => sample(i + 1, { ...still })),
    )
    expect(cost).toEqual({ commits: 0, components: 0 })
  })

  it('with the pad pressed and still (a button held down), the same', () => {
    const { source } = mount()
    const tight = padFromOutputs(['A'])
    act(() => source.publish(sample(0, tight)))
    const cost = publishCost(
      source,
      Array.from({ length: 30 }, (_, i) => sample(i + 1, { ...tight })),
    )
    expect(cost).toEqual({ commits: 0, components: 0 })
  })

  it('when the pad really changes, it is repainted (once per change) and the button lights up and goes off', () => {
    const { source, container } = mount()
    act(() => source.publish(sample(0, padFromOutputs([]))))
    const zoneA = () => container.querySelector('[data-output="A"]')!
    expect(zoneA()).toHaveAttribute('data-status', 'assigned')
    const lights = publishCost(source, [sample(1, padFromOutputs(['A']))])
    expect(zoneA()).toHaveAttribute('data-status', 'lit')
    const turnsOff = publishCost(source, [sample(2, padFromOutputs([]))])
    expect(zoneA()).toHaveAttribute('data-status', 'assigned')
    expect(lights.commits).toBe(1)
    expect(turnsOff.commits).toBe(1)
    // Before, each commit painted ≈125 components (the whole drawing); now, `ControllerMap` and the label that changed (measured: 5 and 3).
    // The cap leaves room for one more component, not for painting everything again.
    expect(lights.components).toBeLessThanOrEqual(12)
    expect(turnsOff.components).toBeLessThanOrEqual(12)
  })

  it('`padEquals` looks at each button, trigger and axis (and treats «no controller» as one more value)', () => {
    const p = padFromOutputs(['A'])
    expect(padEquals(p, { ...p })).toBe(true)
    expect(padEquals(null, null)).toBe(true)
    expect(padEquals(p, null)).toBe(false)
    expect(padEquals(null, p)).toBe(false)
    for (const field of ['buttons', 'lt', 'rt', 'lx', 'ly', 'rx', 'ry'] as const) {
      expect(padEquals(p, { ...p, [field]: p[field] + 1 }), field).toBe(false)
    }
  })

  it('a controller change halfway through a trigger (analog axis) also repaints', () => {
    const { source, container } = mount()
    act(() => source.publish(sample(0, padFromOutputs([]))))
    const still = padFromOutputs([])
    const cost = publishCost(source, [
      sample(1, { ...still, lx: -16000 }),
      sample(2, { ...still, lx: -16000 }),
      sample(3, { ...still, lx: -20000 }),
    ])
    expect(cost.commits).toBe(2)
    expect(container.querySelector('[data-output="left_joy_left"]')).toHaveAttribute('data-status', 'lit')
  })
})
