// @vitest-environment node
// The README section on the behaviors is generated from the app's texts and the engine's drawings
// (`tools/behaviors-doc.mjs`): the repository's `README.md` must be what the generator would write today, and the generator must catch a
// stale README and write only between its markers.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { FUNCTIONS } from '@/logic/behaviors'
import { es } from '@/i18n/catalogs/es'

const UI = fileURLToPath(new URL('../..', import.meta.url))
const run = (...args: string[]) => spawnSync(process.execPath, ['tools/behaviors-doc.mjs', ...args], { cwd: UI, encoding: 'utf8' })

describe('the README section on the behaviors', () => {
  it('README.md and docs/behaviors, at the root, are what the generator writes from the English texts', () => {
    const r = run('--lang', 'en', '--readme', '../../README.md', '--svg', '../../docs/behaviors', '--check')
    expect(r.stderr).toBe('')
    expect(r.status).toBe(0)
  }, 60_000)

  it('the generator catches a stale README, writes only between the markers and one drawing per behavior', () => {
    const dir = mkdtempSync(join(tmpdir(), 'behaviors-doc-test-'))
    try {
      const readme = join(dir, 'README.md')
      writeFileSync(readme, '# Title\n\nBefore.\n\n<!-- behaviors:start -->\nold\n<!-- behaviors:end -->\n\nAfter.\n')
      const args = ['--lang', 'es', '--readme', readme, '--svg', join(dir, 'docs', 'behaviors')]

      const stale = run(...args, '--check')
      expect(stale.status).toBe(1)
      expect(stale.stderr).toContain('README.md')

      expect(run(...args).status).toBe(0)
      expect(run(...args, '--check').status).toBe(0)

      const text = readFileSync(readme, 'utf8')
      expect(text.startsWith('# Title\n\nBefore.\n\n<!-- behaviors:start -->\n')).toBe(true)
      expect(text.endsWith('<!-- behaviors:end -->\n\nAfter.\n')).toBe(true)
      expect(text).not.toContain('\nold\n')
      expect(text).toContain(`## ${es.functions.guideTitle}`)
      for (const def of FUNCTIONS) {
        const name = es.functions.names[def.name as keyof typeof es.functions.names]
        expect(text).toContain(`### ${name}\n`)
        expect(text).toContain(es.functions.guide[def.name].what)
        expect(text).toContain(`](docs/behaviors/${def.name}.svg)`)
      }
      expect(text).toContain(es.functions.toggleTwice)
      const drawings = readdirSync(join(dir, 'docs', 'behaviors')).sort()
      expect(drawings).toEqual(FUNCTIONS.map((d) => `${d.name}.svg`).sort())
      const forceOff = readFileSync(join(dir, 'docs', 'behaviors', 'force_off.svg'), 'utf8')
      expect(forceOff).toContain(`>${es.functions.guideOthers}</text>`)
      expect(forceOff).toContain('<title id="title">')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('without the markers it says so and writes nothing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'behaviors-doc-test-'))
    try {
      const readme = join(dir, 'README.md')
      writeFileSync(readme, '# Title\n')
      const r = run('--lang', 'en', '--readme', readme, '--svg', join(dir, 'svg'))
      expect(r.status).toBe(2)
      expect(r.stderr).toContain('markers')
      expect(readFileSync(readme, 'utf8')).toBe('# Title\n')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
