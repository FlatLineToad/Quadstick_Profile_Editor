// @vitest-environment node
//
// The mock-up reviews its profiles like the core: the cases of `crates/profiles/tests/review_cases.json`, which the core's
// `shared_review_cases` also runs, give the same findings here (without the file row). If they disagree, the core is right.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Fitted } from './generated/Fitted'
import type { DemoMode, DemoRow } from './demo-data'
import { reviewOf } from './demo'

interface CaseRow {
  output: string
  function: string
  inputs: string[]
}
interface Case {
  name: string
  modes: { channel: string; rows: CaseRow[] }[]
  findings: Record<string, unknown>[]
}

const fixture = JSON.parse(
  readFileSync(new URL('../../../crates/profiles/tests/review_cases.json', import.meta.url), 'utf8'),
) as { cases: Case[] }

const ALL_FITTED: Fitted = { ps: [true, true, true, true], lip: true, joy: true, in: true }

/** A case's mode as the mock-up keeps it: the first single-input row of each input is the editable one. */
function demoMode(mode: Case['modes'][number]): DemoMode {
  const seen = new Set<string>()
  const rows = mode.rows.map((r): DemoRow => {
    const [name, ...params] = r.function.split(' ')
    const fn = name === 'normal' ? {} : { function: name, ...(params.length > 0 ? { params: params.join(' ') } : {}) }
    if (r.inputs.length > 1) {
      return { input: r.inputs.join(' '), sequence: r.inputs, output: r.output, action: null, editable: false, ...fn }
    }
    const input = r.inputs[0]
    const editable = !seen.has(input)
    seen.add(input)
    return { input, output: r.output, action: null, editable, ...fn }
  })
  return { name: null, channel: mode.channel, rows }
}

describe('the mock-up reviews like the core', () => {
  it('reads the shared cases', () => {
    expect(fixture.cases.length).toBeGreaterThanOrEqual(12)
  })

  it.each(fixture.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const found = reviewOf(c.modes.map(demoMode), ALL_FITTED).map(({ cell_row: _row, ...rest }) => rest)
    expect(found).toEqual(c.findings)
  })
})
