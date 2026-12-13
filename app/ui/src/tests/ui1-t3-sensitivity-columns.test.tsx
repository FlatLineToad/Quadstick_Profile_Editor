// Measured with the window, on the merged branch: with the font at 150 % and 200 % the Editor's sensitivity block
// split sip and puff into two columns at 29 rem of container. Each row («−» button, slider, «+», field with its «%») needs ~17.9 rem
// (a 120 px slider), so each column measured ~13 rem: the slider stayed at its minimum (96 px at font 1.5), the «%» came out
// of the card (3 matrix failures) and the field error notice fell into a narrow column.
//
// The break between the two columns is computed from what was measured in the window (rem of the root font; the container is the Editor's `@container`,
// and the card takes its whole width):
//   row = border and indent 0.5 + 2 buttons of 2 + 3 gaps of 0.25 + field 5.06 + slider 7.5 (120 px, the minimum) = 17.81 rem
//   two columns = 2 rows + the gap between columns (1) + the card padding (2 × 1) = 38.6 rem
// And it cannot exceed 41.8 rem, the Editor's container in the narrowest window (900 px) with normal font: there the two columns
// already fitted and the design does not change.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compile } from '@tailwindcss/node'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { openTree, mountApp } from './helpers'

afterEach(() => cleanup())

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..')
const MIN_ROW = 0.5 + 2 * 2 + 3 * 0.25 + 5.06 + 7.5
const TWO_COLUMNS_MINIMUM = 2 * MIN_ROW + 1 + 2
const TWO_COLUMNS_MAXIMUM = 41.8

const classes = (el: Element) => el.className.split(/\s+/)
const breakpoint = (el: Element, utility: string): number | null => {
  const final = `rem]:${utility}`
  const c = classes(el).find((x) => x.startsWith('@min-[') && x.endsWith(final))
  return c ? Number(c.slice('@min-['.length, c.length - final.length)) : null
}

describe('Batch 3: the sensitivity block splits into two columns only when each row fits', () => {
  async function grid() {
    const { user } = await mountApp()
    await openTree(user)
    const section = document.querySelector('section:has([data-sensitivity])')!
    const r = [...section.querySelectorAll('div')].find((d) => classes(d).includes('grid-cols-1') && classes(d).some((c) => c.startsWith('@min-[')))
    expect(r, 'the column grid of the block is missing').toBeDefined()
    return r!
  }

  it('the breakpoint of the two columns is between what two rows need and the narrowest container with normal font', async () => {
    const r = await grid()
    const n = breakpoint(r, 'grid-cols-2')
    expect(n, 'the grid does not have the two-column breakpoint (grid-cols-2 with a container breakpoint in rem)').not.toBeNull()
    expect(n!).toBeGreaterThanOrEqual(TWO_COLUMNS_MINIMUM)
    expect(n!).toBeLessThanOrEqual(TWO_COLUMNS_MAXIMUM)
  })

  it('«Other settings» spans the two columns with the same breakpoint, and the three columns are still at 66 rem', async () => {
    const r = await grid()
    const n = breakpoint(r, 'grid-cols-2')!
    const others = [...r.children].find((h) => breakpoint(h, 'col-span-2') === n)
    expect(others, 'the «Others» group does not span the two columns').toBeDefined()
    expect(breakpoint(others!, 'col-span-2')).toBe(n)
    expect(breakpoint(r, 'grid-cols-3')).toBe(66)
    // Three columns: each row fits (3 rows + 2 gaps + the card padding).
    expect(66).toBeGreaterThanOrEqual(3 * MIN_ROW + 2 + 2)
  })

  it('nowhere in the code is the 29 rem breakpoint left', () => {
    const text = readFileSync(join(SRC, 'components/Sensitivity.tsx'), 'utf8')
    expect(text).not.toMatch(/@min-\[29rem\]/)
  })
})

describe('Batch 3: Tailwind generates the rule of the two-column breakpoint', () => {
  let css = ''
  beforeAll(async () => {
    const compiler = await compile(readFileSync(join(SRC, 'index.css'), 'utf8'), { base: SRC, onDependency() {} })
    const text = readFileSync(join(SRC, 'components/Sensitivity.tsx'), 'utf8')
    const words = new Set<string>()
    for (const m of text.matchAll(/[\w@\-[\]/.:,()&>%*]+/g)) if (m[0].includes('@min-[')) words.add(m[0])
    css = compiler.build([...words])
  })

  it('`@container (width >= Nrem)` with the N of the code', () => {
    const n = breakpoint(
      { className: readFileSync(join(SRC, 'components/Sensitivity.tsx'), 'utf8').match(/grid-cols-1 gap-x-4 gap-y-4 ([^"]+)"/)![1] } as Element,
      'grid-cols-2',
    )
    expect(n).not.toBeNull()
    expect(css).toContain(`@container (width >= ${n}rem)`)
  })
})
