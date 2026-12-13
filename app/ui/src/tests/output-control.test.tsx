// The smoke test's `outputControl` table (`tools/output-control.mjs`) against the truth: `CONTROLS` and what the
// map paints. The smoke test looks at the line of the output control it presses; if its
// table drifts from `CONTROLS` (an output that changes control, a new control), it would look at another line and either fail for no
// reason or, worse, pass a press that has not lit its own.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { createDemo } from '@/api/demo'
import { ControllerMap } from '@/components/Gamepad'
import { CONTROLS } from '@/components/map-geometry'
import { AppContext, createAppContext } from '@/state'
import { OUTPUTS } from '@/logic/capabilities'
import { createTelemetrySource } from '@/logic/telemetry'
import { es } from '@/i18n/catalogs/es'
// @ts-expect-error JavaScript module from tools, no types
import { outputControl } from '../../tools/output-control.mjs'

afterEach(cleanup)

const controlOf = outputControl as (output: string) => string | null

function mountEmpty() {
  const platform = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
  const source = createTelemetrySource((publish) => {
    publish(0)
    return 1
  })
  render(
    <AppContext.Provider value={createAppContext(platform, source)}>
      <ControllerMap rows={[]} chosen={null} onChoose={() => {}} />
    </AppContext.Provider>,
  )
  return screen.getByRole('group', { name: es.xboxController.title })
}

describe('the smoke-test table that says which control each output belongs to', () => {
  it('matches CONTROLS: each output of each control gives the id of that control', () => {
    for (const def of CONTROLS) for (const s of def.outputs) expect(controlOf(s), `output «${s}» of control «${def.id}»`).toBe(def.id)
  })

  it('covers the 25 outputs of the map, with none extra and none missing', () => {
    const fromMap = CONTROLS.flatMap((d) => d.outputs)
    expect(fromMap).toHaveLength(25)
    expect([...fromMap].sort()).toEqual([...OUTPUTS].sort())
    // And all the controls in CONTROLS come from some output: none is left without a table.
    expect(new Set(fromMap.map(controlOf))).toEqual(new Set(CONTROLS.map((d) => d.id)))
  })

  it('what is not an output of the map belongs to no control (nor a name inherited from Object)', () => {
    for (const s of ['', 'zzz', 'constructor', 'toString', '__proto__', 'a', 'Left_stick', 'dpad', 'left', 'right']) expect(controlOf(s), `«${s}»`).toBeNull()
  })

  it('in the map drawing each zone (`data-output`) matches a control (`data-control`) that exists, and each control has its zones', () => {
    const drawing = mountEmpty()
    const zones = [...drawing.querySelectorAll('[data-output]')].map((z) => z.getAttribute('data-output')!)
    const controls = [...drawing.querySelectorAll('[data-control]')].map((c) => c.getAttribute('data-control')!)
    expect(zones).toHaveLength(25)
    expect(controls).toHaveLength(CONTROLS.length)
    for (const s of zones) expect(controls, `the control of «${s}»`).toContain(controlOf(s))
    for (const c of controls) expect(zones.filter((s) => controlOf(s) === c).length, `zones of control «${c}»`).toBeGreaterThan(0)
  })
})
