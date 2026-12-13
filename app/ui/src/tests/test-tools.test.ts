// @vitest-environment node
//
// The test configuration and the screenshot tool.
//
// - The suite only passed with `--testTimeout=60000 --maxWorkers=3` on the command line: with the machine loaded, some
//   UI tests (axe, «las cuatro pantallas») exhaust the default 5 s. Now `vite.config.ts` sets it and a plain `npm test` is enough.
// - `tools/captures.mjs` did not close Edge if a wait failed, did not delete its temporary profile and expected
//   exactly 5 covers, which depends on how many cards fit in the window: it broke on the second pass (dark theme).
//   It does not run without a real Edge, so here its text is checked.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import config from '../../vite.config'

const here = dirname(fileURLToPath(import.meta.url))
const captures = readFileSync(join(here, '../../tools/captures.mjs'), 'utf8')

describe('the vitest configuration', () => {
  it('sets the time of each test to 60 s and limits the processes, without flags on the command line', () => {
    const test = (config as { test?: { testTimeout?: number; maxWorkers?: number | string } }).test
    expect(test?.testTimeout).toBe(60_000)
    expect(test?.maxWorkers).toBe(3)
  })
})

describe('tools/captures.mjs', () => {
  it('closes Edge and deletes its temporary profile even if a wait fails (LM-01, LM-03)', () => {
    const i = captures.indexOf('try {')
    const f = captures.lastIndexOf('} finally {')
    expect(i, 'the body goes in a try').toBeGreaterThan(-1)
    expect(f, 'with its finally').toBeGreaterThan(i)
    const final = captures.slice(f)
    expect(final).toContain('edge.kill()')
    expect(final).toMatch(/rmSync\(profile/)
    // No screenshots outside the try: the first command to the browser goes inside.
    expect(captures.indexOf("cdp('Page.enable')")).toBeGreaterThan(i)
  })

  it('does not expect an exact number of covers (LM-04)', () => {
    expect(captures).not.toMatch(/img\[data-cover\]'\)\.length === \d/)
  })
})
