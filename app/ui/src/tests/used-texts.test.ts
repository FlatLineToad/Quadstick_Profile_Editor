// @vitest-environment node
//
// Every text of the source catalog (`i18n/catalogs/en.ts`; the other languages have exactly its keys) is used somewhere
// (otherwise it is surplus). A key counts as used if in the code appears:
// - the whole key (`es.editor.changed`, or `t.editor.changed` where `t` is the catalog: see `tIsTheCatalog`);
// - one of its parents with brackets (`es.shortStatus[kind]`, `t.controllerNotice[kind].title`):
//   dictionaries by key;
// - or its parent stored in a variable (`const c = t.pressure`, or `const t = es.pressure` in a file not migrated yet)
//   and `.key` in the same file.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { en } from '@/i18n/catalogs/en'

const SRC = fileURLToPath(new URL('..', import.meta.url))

function sources(folder: string): string[] {
  return readdirSync(folder).flatMap((n) => {
    const path = join(folder, n)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.(ts|tsx)$/.test(path) && !/\.test\.tsx?$/.test(path) && !path.includes(join('i18n', 'catalogs')) ? [path] : []
  })
}

function sheets(o: Record<string, unknown>, path: string[] = []): string[][] {
  return Object.entries(o).flatMap(([k, v]) =>
    v !== null && typeof v === 'object' ? sheets(v as Record<string, unknown>, [...path, k]) : [[...path, k]],
  )
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Whether in this file `t.` is the whole catalog of the active language (plan §2.4: the catalog variable is always `t`):
 * the file reads it from `i18n/state` (`useTexts`, `texts` or the type `Texts`) and does not declare any other `t`
 * (`const t = es.slots`, `const t = setTimeout(…)`, `for (const t of …)`). A file that does would make `t.controller.title`
 * look like a use of the top-level `controller.title`: there `t.` does not count, and the test fails until the other `t` is
 * renamed (a missed use is safe, a false one hides surplus).
 */
export function tIsTheCatalog(code: string): boolean {
  const readsFromState = /import\s[^;]*\b(useTexts|texts|Texts)\b[^;]*from\s+['"](@\/i18n\/state|(\.\.?\/)+(i18n\/)?state)['"]/.test(code)
  const otherT = /\b(const|let|var)\s+t\b(?!\s*=\s*(useTexts|texts)\(\))/.test(code)
  return readsFromState && !otherT
}

/** The prefixes under which the catalog is read in a file: `es.` always (files not migrated yet), `t.` if it is the catalog. */
const prefixesOf = (code: string) => (tIsTheCatalog(code) ? ['es', 't'] : ['es'])

/** Whether `parts` (a leaf of the catalog) is used in `code`. */
export function isUsed(parts: string[], code: string): boolean {
  const last = parts[parts.length - 1]
  return prefixesOf(code).some((p) => {
    // `t.` must not be the tail of another name (`fmt.`, `this.t.`); `es.` keeps the old reading.
    const before = p === 't' ? '(?<![\\w$.])' : ''
    const of = (n: number) => `${before}${p}\\.${escape(parts.slice(0, n).join('.'))}`
    return (
      new RegExp(`${of(parts.length)}(?![\\w])`).test(code) ||
      parts.slice(1).some((_, k) => new RegExp(`${of(k + 1)}\\[`).test(code)) ||
      (parts.length > 1 &&
        new RegExp(`=\\s*${of(parts.length - 1)}(?![\\w.\\[])`).test(code) &&
        new RegExp(`\\.${escape(last)}(?![\\w])`).test(code))
    )
  })
}

export function unused(): string[] {
  const texts = sources(SRC).map((r) => readFileSync(r, 'utf8'))
  return sheets(en)
    .filter((parts) => !texts.some((t) => isUsed(parts, t)))
    .map((p) => p.join('.'))
}

describe('texts of the catalog', () => {
  it('none is surplus', () => {
    expect(unused()).toEqual([])
  })

  it('counts `t.` only where `t` is the whole catalog', () => {
    const withT = (body: string) => `import { useTexts } from '@/i18n/state'\nfunction A() {\n  const t = useTexts()\n  ${body}\n}`
    expect(isUsed(['nav', 'controller'], withT('return t.nav.controller'))).toBe(true)
    expect(isUsed(['shortStatus', 'searching'], withT('return t.shortStatus[kind]'))).toBe(true)
    expect(isUsed(['dialogs', 'close', 'title'], withT('const c = t.dialogs.close\n  return c.title'))).toBe(true)
    expect(isUsed(['notices', 'saved'], `import type { Texts } from '@/i18n/state'\nnotify((t) => t.notices.saved(n))`)).toBe(true)
    // Not the catalog: no import from the store, another `t`, or `t.` as the tail of another name.
    expect(isUsed(['nav', 'controller'], 'return t.nav.controller')).toBe(false)
    expect(isUsed(['controller', 'title'], withT('const u = 1\n  { const t = es.slots; return t.controller.title }'))).toBe(false)
    expect(isUsed(['nav', 'controller'], withT('return fmt.nav.controller + this.t.nav.controller'))).toBe(false)
    expect(isUsed(['nav', 'controller'], withT('const timer = setTimeout(f, 1)\n  return t.nav.controllers'))).toBe(false)
    // `es.` keeps counting as before.
    expect(isUsed(['nav', 'controller'], 'x = es.nav.controller')).toBe(true)
  })
})

// app/README.md once quoted a caption the screen did not show. The table of where the profiles folder comes from cites
// the four captions of the section exactly as they appear on screen (in English, the language of these docs), in their
// order of precedence.
describe('app/README.md quotes the captions of the folder as the screen says them', () => {
  it('the column “The screen says” holds those of `en.profilesFolder.origin`', () => {
    const readme = readFileSync(join(SRC, '..', '..', 'README.md'), 'utf8')
    const rows = readme.split(/\r?\n/).filter((l) => /^\| [1-4] \|/.test(l))
    const captions = rows.map((l) => l.split('|')[3].trim().replace(/^“|”$/g, ''))
    const o = en.profilesFolder.origin
    expect(captions).toEqual([o.argument, o.environment, o.setting, o.default])
  })
})
