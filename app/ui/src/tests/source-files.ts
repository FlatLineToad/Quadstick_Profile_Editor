// Helper for the tests that read the interface code: the `.tsx` files that are not tests and a pattern search
// that returns `file:line: match`. It is text reading: jsdom does no layout, and these tests pin down what the code
// SAYS (`rem` and not `px`, `text-xs` and not `text-[11px]`); what it does with large text is measured by the `size-matrix.mjs` script.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..')

function list(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name)
    if (e.isDirectory()) return e.name === 'tests' ? [] : list(path)
    return e.name.endsWith('.tsx') && !e.name.endsWith('.test.tsx') ? [path] : []
  })
}

export const SOURCES = list(SRC).map((path) => ({
  name: relative(SRC, path).split(sep).join('/'),
  text: readFileSync(path, 'utf8'),
}))

/** The matches of `pattern` (with `g`) in all the code, as `file:line: text`, except in the `except` files. */
export function matches(pattern: RegExp, except: readonly string[] = []): string[] {
  const output: string[] = []
  for (const { name, text } of SOURCES) {
    if (except.includes(name)) continue
    text.split('\n').forEach((line, i) => {
      for (const m of line.matchAll(pattern)) output.push(`${name}:${i + 1}: ${m[0]}`)
    })
  }
  return output
}
