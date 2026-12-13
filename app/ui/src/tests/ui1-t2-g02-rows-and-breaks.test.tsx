// The structure that `ui1-t2-g02-no-breaks-per-window.test.ts` (code reading) does not see: that the boxes that
// lose their `sm:` or their `px` really ask the container for the break, that this container exists above them, and that Tailwind generates the
// rules with the expected condition in `rem`. jsdom does no layout and evaluates no container queries: what is really seen is
// repeated by the `tools/size-matrix.mjs` script with the window.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compile } from '@tailwindcss/node'
import { cleanup, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { openTree, openAdvanced, openAdvancedGroup, mountApp } from './helpers'

afterEach(() => cleanup())

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..')
const classes = (el: Element) => el.className.split(/\s+/)

describe('G-02 batch 2: the rows of «Advanced» ask the container for their breakpoint, in rem', () => {
  it('each row has the two-column grid from 28 rem of container, with no window query, and a `@container` above it', async () => {
    const { user } = await mountApp()
    await openAdvanced(user)
    const group = await openAdvancedGroup(user, 'Tubo izquierdo')
    const rows = [...group.querySelectorAll('li')].filter((li) => classes(li).some((c) => c.startsWith('@min-[28rem]:grid-cols-')))
    // The two general sensor rows; the thresholds go in the puff and sip table (next test).
    expect(rows.length, 'rows with the container grid').toBeGreaterThanOrEqual(2)
    for (const li of rows) {
      expect(classes(li)).toContain('@min-[28rem]:grid-cols-[minmax(0,1fr)_auto]')
      expect(classes(li).filter((c) => /^(?:max-)?(?:sm|md|lg|xl|2xl):/.test(c)), 'window queries in the row').toEqual([])
      // A container query without a container is never met: the `@container` has to be above.
      expect(li.closest('[class~="@container"]'), 'the row has no `@container` above it').not.toBeNull()
    }
  })

  it('the «Reset» button of the row also follows the container (it centers and drops with the field, not with the window)', async () => {
    const { user } = await mountApp()
    await openAdvanced(user)
    const group = await openAdvancedGroup(user, 'Joystick')
    const curve = within(group).getByRole('textbox', { name: 'Curva: valor' })
    // Without its own value there is no button; when one is typed, it appears next to the field.
    await user.clear(curve)
    await user.type(curve, '1,5{Enter}')
    const button = await within(group).findByRole('button', { name: es.advanced.resetAria('Curva') })
    const box = button.parentElement!
    expect(classes(box)).toEqual(expect.arrayContaining(['@min-[28rem]:self-center', '@min-[28rem]:pt-5']))
    expect(classes(box).filter((c) => /^(?:max-)?(?:sm|md|lg|xl|2xl):/.test(c))).toEqual([])
  })

  it('the thresholds go in a three-column table (labels, puff and sip), with the columns as a six-row subgrid', async () => {
    const { user } = await mountApp()
    await openAdvanced(user)
    const group = await openAdvancedGroup(user, 'Tubo izquierdo')
    const table = [...group.querySelectorAll('div')].find((d) =>
      classes(d).includes('grid-cols-[minmax(6rem,1fr)_minmax(8rem,12rem)_minmax(8rem,12rem)]'),
    )
    expect(table, 'the puff and sip table is missing').toBeDefined()
    // Labels, puff and sip: three children sharing the same six rows.
    const columns = [...table!.children]
    expect(columns).toHaveLength(3)
    for (const c of columns) expect(classes(c)).toEqual(expect.arrayContaining(['grid-rows-subgrid', 'row-span-6']))
  })
})

describe('G-02 batch 2: the Editor asks for its width cap in rem', () => {
  it('the cap of the Editor is 100 rem (1600 px), on the container that wraps it', async () => {
    const { user } = await mountApp()
    await openTree(user)
    const container = screen.getByRole('heading', { level: 1, name: 'Árbol de Cristal' }).closest('[class~="@container"]')
    expect(container, 'the Editor has no `@container` above its title').not.toBeNull()
    // The Editor container's cap, in rem.
    expect(classes(container!)).toContain('max-w-[100rem]')
  })
})

describe('G-02 batch 2: Tailwind really generates the rules with the condition in rem', () => {
  let css = ''

  beforeAll(async () => {
    const sheet = readFileSync(join(SRC, 'index.css'), 'utf8')
    const compiler = await compile(sheet, { base: SRC, onDependency() {} })
    const words = new Set<string>(['max-w-[100rem]'])
    for (const r of ['screens/Editor.tsx', 'screens/Advanced.tsx', 'components/AdvancedRow.tsx']) {
      const text = readFileSync(join(SRC, r), 'utf8')
      for (const m of text.matchAll(/[\w@\-[\]/.:,()&>%*]+/g)) if (m[0].includes('@min-[') && m[0].length > 3) words.add(m[0])
    }
    css = compiler.build([...words])
  })

  /** The container-query condition of the block that contains the class. */
  const conditionOf = (cls: string): string | null => {
    const escaped = cls.replace(/([@[\]/:.,()&>%*])/g, (c) => String.fromCharCode(92) + c)
    const i = css.indexOf(`.${escaped}`)
    if (i < 0) return null
    const opening = css.lastIndexOf('@container', i)
    return opening < 0 ? null : css.slice(opening, css.indexOf('{', opening)).trim()
  }

  it('the conditions are `@container (width >= Nrem)`, with the expected numbers', () => {
    expect(conditionOf('@min-[87.5rem]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]')).toBe('@container (width >= 87.5rem)')
    expect(conditionOf('@min-[40rem]:grid-cols-2')).toBe('@container (width >= 40rem)')
    expect(conditionOf('@min-[28rem]:grid-cols-[minmax(0,1fr)_auto]')).toBe('@container (width >= 28rem)')
    expect(conditionOf('@min-[28rem]:self-center')).toBe('@container (width >= 28rem)')
    expect(conditionOf('@min-[28rem]:col-span-2')).toBe('@container (width >= 28rem)')
    expect(conditionOf('@min-[28rem]:pt-5')).toBe('@container (width >= 28rem)')
  })

  it('the width cap of the Editor comes out in rem and there is no window query left in the CSS of these three boxes', () => {
    expect(css).toMatch(/max-width:\s*100rem/)
    expect(css).not.toMatch(/@media \(width >= /)
  })
})
