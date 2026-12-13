// @vitest-environment node
//
// Centralized texts: no component hand-writes visible text. Everything comes from the catalog (`i18n/catalogs/`).
//
// Each .tsx is read with the TypeScript compiler and literals containing letters are searched for:
// - between JSX tags (`<p>Hola</p>`);
// - in JSX expressions that end in text: `{'Hola'}`, `{c ? 'Sí' : 'No'}`, `{c && 'Nada'}`,
//   `` {`Total ${n}`} `` (calls, functions and comparisons do not count: they are not text);
// - in any attribute or property that is not one of those that never carry text (`className`, `id`,
//   `role`, `variant`, `data-*`, `on*`…): `title`, `aria-label`, `aria-valuetext`, `label=`…

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const SRC = fileURLToPath(new URL('..', import.meta.url))
const FOLDERS = ['screens', 'components', 'demo']
const LETTER = /\p{L}/u

/** Attributes and properties that never carry text to be read. */
const NO_TEXT = new Set([
  'className', 'id', 'key', 'type', 'role', 'variant', 'size', 'htmlFor', 'href', 'src', 'style', 'tabIndex',
  'mode', 'kind', 'orientation', 'defaultValue', 'value', 'name', 'side', 'align', 'asChild',
  'aria-hidden', 'aria-controls', 'aria-labelledby', 'aria-describedby', 'aria-live', 'aria-current',
  'aria-pressed', 'aria-expanded', 'aria-busy', 'aria-invalid', 'aria-orientation', 'aria-haspopup', 'aria-atomic',
  // A token of ARIA (`list`, `inline`, `both`), never read: the cell editor of the CSV sheet uses it.
  'aria-autocomplete',
  'd', 'viewBox', 'fill', 'stroke', 'strokeWidth', 'strokeLinecap', 'strokeLinejoin', 'strokeDasharray',
  'transform', 'xmlns', 'textAnchor', 'dominantBaseline', 'focusable', 'preserveAspectRatio', 'vectorEffect',
  'pointerEvents', 'fontWeight', 'fontSize', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'x2', 'y1', 'y2',
  'width', 'height', 'points', 'paintOrder', 'scope', 'colSpan', 'rowSpan', 'headers', 'dir', 'lang', 'min', 'max',
  'step', 'autoComplete', 'inputMode',
])

const isTextless = (name: string) => NO_TEXT.has(name) || name.startsWith('data-') || /^on[A-Z]/.test(name)

/** The chunks of literal text an expression can end in. */
function literals(e: ts.Expression): string[] {
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [e.text]
  if (ts.isTemplateExpression(e)) return [e.head.text, ...e.templateSpans.map((s) => s.literal.text)]
  if (ts.isParenthesizedExpression(e)) return literals(e.expression)
  if (ts.isConditionalExpression(e)) return [...literals(e.whenTrue), ...literals(e.whenFalse)]
  if (ts.isBinaryExpression(e)) {
    const op = e.operatorToken.kind
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return literals(e.right)
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.PlusToken) {
      return [...literals(e.left), ...literals(e.right)]
    }
  }
  return []
}

/** The texts hand-written in a .tsx file (empty if none). */
export function reviewSource(name: string, code: string): string[] {
  const source = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  const line = (n: ts.Node) => source.getLineAndCharacterOfPosition(n.getStart()).line + 1
  const record = (n: ts.Node, what: string, texts: string[]) => {
    for (const t of texts) if (LETTER.test(t)) found.push(`${name}:${line(n)} ${what} «${t.trim()}»`)
  }
  const visit = (n: ts.Node) => {
    if (ts.isJsxText(n)) record(n, 'text', [n.text])
    if (ts.isJsxExpression(n) && n.expression && !ts.isJsxAttribute(n.parent)) record(n, 'expression', literals(n.expression))
    if (ts.isJsxAttribute(n)) {
      const attribute = n.name.getText(source)
      const value = n.initializer
      if (!isTextless(attribute) && value) {
        if (ts.isStringLiteral(value)) record(n, attribute, [value.text])
        else if (ts.isJsxExpression(value) && value.expression) record(n, attribute, literals(value.expression))
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(source)
  return found
}

function tsxOf(folder: string): string[] {
  return readdirSync(folder).flatMap((n) => {
    const path = join(folder, n)
    if (statSync(path).isDirectory()) return tsxOf(path)
    return path.endsWith('.tsx') && !path.endsWith('.test.tsx') ? [path] : []
  })
}

describe('centralized texts', () => {
  const files = [...FOLDERS.flatMap((c) => tsxOf(join(SRC, c))), join(SRC, 'App.tsx'), join(SRC, 'Root.tsx')]

  it('there are components to review', () => {
    expect(files.length).toBeGreaterThan(10)
  })

  it('no .tsx of screens/, components/ or demo/ carries hand-written visible text', () => {
    expect(files.flatMap((path) => reviewSource(relative(SRC, path), readFileSync(path, 'utf8')))).toEqual([])
  })

  it('the review itself detects each way of hand-writing text', () => {
    const sample = [
      "const a = <p title='Hello' mode='sip' className='x y'>Save{'Cancel'}{c ? 'Yes' : es.x}{`Total ${n}`}{d && 'Nothing'}</p>",
      "const b = <X label='Tube' aria-valuetext='40 per cent' data-x='abc' onClick={() => f('ignored')} id={`a-${i}`}>{list.map((v) => v.name === 'z')}</X>",
      "const c = <Y heading={n ?? 'No name'} aria-label={es.ok}>{es.ok}{' · '}{`(${n})`}</Y>",
    ].join('\n')
    expect(reviewSource('sample.tsx', sample).map((h) => h.replace(/^sample\.tsx:\d+ /, ''))).toEqual([
      'title «Hello»',
      'text «Save»',
      'expression «Cancel»',
      'expression «Yes»',
      'expression «Total»',
      'expression «Nothing»',
      'label «Tube»',
      'aria-valuetext «40 per cent»',
      'heading «No name»',
    ])
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// Phase 3 of the translations plan: components read the catalog with `const t = useTexts()` and logic with
// `const t = texts()` (`i18n/state.ts`), never by importing a catalog (`i18n/catalogs/<lang>`): an import
// is fixed to one language and does not change when the language does.
//
// Phase 3 is done (F3.1-F3.9, 2026-11-11): the old re-export of the Spanish catalog (folder `texts/`) and the list of files still to migrate are gone,
// and no source file outside `i18n/` (the registry and the store) may import a catalog. The tests (`tests/`,
// `*.test.ts(x)`) can: they run in Spanish (`tests/setup.ts`) and look up texts with `es.x.y`, or with `en.x.y` after a change.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * A module specifier that is a catalog: `@/i18n/catalogs/es`, `../i18n/catalogs/es`, `./catalogs/en`… (the old
 * re-export in `texts/` is gone: importing it does not compile, and a test below fails if the folder comes back).
 */
export const isCatalog = (specifier: string) => /(^|\/)catalogs\/[^/]+$/.test(specifier)

/** Whether a source file imports (or re-exports) a catalog. Type-only imports count too: `Texts` comes from `@/i18n/state`. */
export function importsCatalog(name: string, code: string): boolean {
  const source = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  return source.statements.some(
    (s) =>
      (ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) &&
      s.moduleSpecifier !== undefined &&
      ts.isStringLiteral(s.moduleSpecifier) &&
      isCatalog(s.moduleSpecifier.text),
  )
}

/**
 * Where the catalog of the active language is read badly (empty if nowhere): `useTexts()` and `texts()` are always
 * stored in a variable called `t` (plan §2.4: that is what `used-texts.test.ts` follows), and inside a function, never
 * at module level, where it would stay in the language it was read in (§3.4).
 */
export function catalogReads(name: string, code: string): string[] {
  const source = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  const line = (n: ts.Node) => source.getLineAndCharacterOfPosition(n.getStart()).line + 1
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && ['useTexts', 'texts'].includes(n.expression.text) && n.arguments.length === 0) {
      const what = `${n.expression.text}()`
      const p = n.parent
      if (!(ts.isVariableDeclaration(p) && p.initializer === n && ts.isIdentifier(p.name) && p.name.text === 't')) {
        found.push(`${name}:${line(n)} ${what} outside «const t = ${what}»`)
      }
      let up: ts.Node | undefined = n.parent
      while (up && !ts.isFunctionLike(up)) up = up.parent
      if (!up) found.push(`${name}:${line(n)} ${what} at module level`)
    }
    ts.forEachChild(n, visit)
  }
  visit(source)
  return found
}

function sourcesOf(folder: string): string[] {
  return readdirSync(folder).flatMap((n) => {
    const path = join(folder, n)
    if (statSync(path).isDirectory()) return sourcesOf(path)
    return /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) ? [path] : []
  })
}

describe('the catalog is read from the active language (phase 3)', () => {
  const relPath = (path: string) => relative(SRC, path).split(sep).join('/')
  const sources = sourcesOf(SRC).filter((r) => {
    const rel = relPath(r)
    return !rel.startsWith('i18n/') && !rel.startsWith('tests/')
  })

  it('no file outside i18n/ and the tests imports a catalog', () => {
    expect(sources.filter((r) => importsCatalog(r, readFileSync(r, 'utf8'))).map(relPath)).toEqual([])
  })

  it('the old re-export of the catalog (folder texts/) no longer exists', () => {
    expect(sources.map(relPath).filter((r) => r.startsWith('texts/'))).toEqual([])
  })

  it('useTexts() and texts() are stored in «const t», inside a function', () => {
    expect(sources.flatMap((r) => catalogReads(relPath(r), readFileSync(r, 'utf8')))).toEqual([])
  })

  it('the review itself recognizes each way of importing or reading the catalog', () => {
    const ok = [`import { es } from '@/i18n/catalogs/es'`, `import { es } from '../i18n/catalogs/es'`, `import type { Texts } from '@/i18n/catalogs/en'`, `export { es } from '../i18n/catalogs/es'`]
    expect(ok.map((c) => importsCatalog('a.ts', c))).toEqual([true, true, true, true])
    expect(importsCatalog('a.ts', `import { useTexts } from '@/i18n/state'\nimport { esX } from '@/i18n/catalogs-old'`)).toBe(false)
    const sample = [
      'const bad = texts()',
      'function A() { const t = useTexts(); const textsOfA = useTexts(); return f(texts().x) }',
      'const B = () => { const t = texts(); return t }',
    ].join('\n')
    expect(catalogReads('m.ts', sample)).toEqual([
      'm.ts:1 texts() outside «const t = texts()»',
      'm.ts:1 texts() at module level',
      'm.ts:2 useTexts() outside «const t = useTexts()»',
      'm.ts:2 texts() outside «const t = texts()»',
    ])
  })
})
