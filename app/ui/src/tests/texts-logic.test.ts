// @vitest-environment node
//
// V2 (translations plan §4.4), the part `texts.test.ts` does not cover: no visible text written by hand OUTSIDE the
// components, and no formatting fixed to one language outside `i18n/format.ts`.
//
//   1. `logic/` and `api/` (without the mock-up and the generated types): no literal that reads as a sentence;
//   2. in `logic/`, `api/` and `state.ts`: a function that paints text (`label*`, `text*`, `message*`, `caption*`,
//      `title*`, `description*`, `notice*`) never returns a literal with letters;
//   3. `Intl.*`, `toLocale*` and `.replace('.', ',')` only in `i18n/format.ts`;
//   4. the attributes that carry text (`aria-label`, `title`, `aria-valuetext`, `alt`, `placeholder`…) are never on the
//      list of attributes without text that `texts.test.ts` skips.
//
// THE EXCEPTIONS ARE CLOSED: each one has its reason, and one nobody needs any more fails too.
// WHAT THE MOCK-UP (`api/demo*.ts`) SAYS is not covered: it imitates the core's raw English texts (the log, `CoreError.text`: D-3, D-9),
// and the texts it puts on screen come from `t.demo` (a component test covers that).

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const SRC = fileURLToPath(new URL('..', import.meta.url))
const rel = (r: string) => relative(SRC, r).split(sep).join('/')

function sourcesOf(folder: string): string[] {
  return readdirSync(folder).flatMap((n) => {
    const path = join(folder, n)
    if (statSync(path).isDirectory()) return n === 'generated' || n === 'node_modules' ? [] : sourcesOf(path)
    return /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) ? [path] : []
  })
}

const all = sourcesOf(SRC).map(rel)
const fromLogic = all.filter((r) => r.startsWith('logic/'))
const fromApi = all.filter((r) => r.startsWith('api/') && !/^api\/demo/.test(r))

const read = (r: string) => readFileSync(join(SRC, r), 'utf8')
const parse = (name: string, code: string) => ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

/** The text of a string-like literal (a template reports its fixed chunks), or `null` if the node is not one. */
function chunks(n: ts.Node): string[] | null {
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return [n.text]
  if (ts.isTemplateExpression(n)) return [n.head.text, ...n.templateSpans.map((s) => s.literal.text)]
  return null
}

// ---------------------------------------------------------------------------------------------------- 1. sentences

/** A literal that reads as a sentence: two or more words with letters (`input, textarea` counts; `Connected` does not). */
const isSentence = (text: string) => text.split(/\s+/).filter((p) => /\p{L}{2,}/u.test(p)).length >= 2

/**
 * Literals that look like a sentence and are not interface text. Key: `file: literal`; value: why.
 */
const ALLOWED_SENTENCES: Record<string, string> = {
  'logic/context-menu.ts: input, textarea, [contenteditable]': 'a CSS selector',
  'api/validation.ts: " must be a number': 'raw text of the log, in English (D-3): the mock-up imitates the core; the screen writes the cause from the catalog',
}

/** The sentences hand-written in a source file (`file: literal`). */
export function sentencesInSource(name: string, code: string): string[] {
  const found: string[] = []
  const visit = (n: ts.Node) => {
    // An import path or a type's literal is not text.
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n) || ts.isLiteralTypeNode(n)) return
    for (const t of chunks(n) ?? []) if (isSentence(t)) found.push(`${name}: ${t}`)
    ts.forEachChild(n, visit)
  }
  visit(parse(name, code))
  return found
}

describe('logic/ and api/ do not hand-write sentences (§4.4)', () => {
  const files = [...fromLogic, ...fromApi]

  it('there are files to review', () => {
    expect(fromLogic.length).toBeGreaterThan(10)
    expect(fromApi.length).toBeGreaterThan(5)
  })

  it('no sentence outside the closed list', () => {
    const findings = files.flatMap((r) => sentencesInSource(r, read(r))).filter((h) => !(h in ALLOWED_SENTENCES))
    expect(findings, 'Visible text goes in the catalog (i18n/catalogs/en.ts); a non-text literal goes in ALLOWED_SENTENCES with its reason').toEqual([])
  })

  it('each exception of the list is still needed', () => {
    const seen = new Set(files.flatMap((r) => sentencesInSource(r, read(r))))
    expect(Object.keys(ALLOWED_SENTENCES).filter((k) => !seen.has(k))).toEqual([])
  })

  it('the review itself sees a sentence, a template and a return with text, and lets an identifier and a key through', () => {
    const sample = [
      "const a = 'Save the profile'",
      'const b = `Total of ${n} games`',
      "const c = 'Connected'",
      "import x from 'a b c'",
      "type T = 'two words'",
    ].join('\n')
    expect(sentencesInSource('m.ts', sample)).toEqual(['m.ts: Save the profile', 'm.ts: Total of '])
  })
})

// ------------------------------------------------------------------------------------- 2. functions that paint text

const PAINT_NAME = /^(label|text|message|caption|title|description|notice)(Of)?$|(Label|Text|Message|Caption|Title|Description|Notice)(Of|In)?$/
const LETTER = /\p{L}/u

/** The literals a function body can end in: `return 'x'`, `=> 'x'`, `c ? 'x' : 'y'`, `a ?? 'x'`, `a || 'x'`. */
function outputLiterals(e: ts.Expression): string[] {
  const t = chunks(e)
  if (t) return t
  if (ts.isParenthesizedExpression(e)) return outputLiterals(e.expression)
  if (ts.isConditionalExpression(e)) return [...outputLiterals(e.whenTrue), ...outputLiterals(e.whenFalse)]
  if (ts.isBinaryExpression(e)) {
    const op = e.operatorToken.kind
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.PlusToken) {
      return [...outputLiterals(e.left), ...outputLiterals(e.right)]
    }
  }
  return []
}

/** The text literals returned by the functions of a source file that paint text (`file:line name «text»`). */
export function textOutputs(name: string, code: string): string[] {
  const source = parse(name, code)
  const found: string[] = []
  const nameOf = (f: ts.Node): string | null => {
    if ((ts.isFunctionDeclaration(f) || ts.isMethodDeclaration(f)) && f.name) return f.name.getText(source)
    if ((ts.isArrowFunction(f) || ts.isFunctionExpression(f)) && ts.isVariableDeclaration(f.parent) && ts.isIdentifier(f.parent.name)) return f.parent.name.text
    if ((ts.isArrowFunction(f) || ts.isFunctionExpression(f)) && ts.isPropertyAssignment(f.parent)) return f.parent.name.getText(source)
    return null
  }
  const line = (n: ts.Node) => source.getLineAndCharacterOfPosition(n.getStart()).line + 1
  const record = (f: ts.Node, e: ts.Expression, nom: string) => {
    for (const t of outputLiterals(e)) if (LETTER.test(t)) found.push(`${name}:${line(e)} ${nom} «${t.trim()}»`)
    void f
  }
  const visit = (n: ts.Node, current: { nom: string; f: ts.Node } | null) => {
    let now = current
    if (ts.isFunctionLike(n)) {
      const nom = nameOf(n)
      now = nom !== null && PAINT_NAME.test(nom) ? { nom, f: n } : nom !== null ? null : current
      if (now && (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && n.body && !ts.isBlock(n.body)) record(n, n.body, now.nom)
    }
    if (ts.isReturnStatement(n) && n.expression && now) record(n, n.expression, now.nom)
    ts.forEachChild(n, (h) => visit(h, now))
  }
  visit(source, null)
  return found
}

/** Closed list: `file:line name «text»` that look like text and are not (none today). */
const OUTPUTS_ALLOWED: Record<string, string> = {}

describe('the functions that paint text do not return literals (§4.4)', () => {
  const files = [...fromLogic, ...fromApi, 'state.ts']

  it('no label*/text*/message*… function returns hand-written text', () => {
    const findings = files.flatMap((r) => textOutputs(r, read(r))).filter((h) => !(h in OUTPUTS_ALLOWED))
    expect(findings, 'Return the text from the catalog (const t = texts())').toEqual([])
  })

  it('each exception is still needed', () => {
    const seen = new Set(files.flatMap((r) => textOutputs(r, read(r))))
    expect(Object.keys(OUTPUTS_ALLOWED).filter((k) => !seen.has(k))).toEqual([])
  })

  it('the review itself sees each way of returning text and is not misled by other functions', () => {
    const sample = [
      "function labelOf(x) { return x ? 'Left' : 'Right' }",
      "const textOf = (n) => `Row ${n}`",
      "const o = { messageOf(x) { return x ?? 'None' } }",
      "function other(x) { return 'Not painted' }",
      "function titleOf(t) { return t.dialogs.title }",
      "function noticeOf() { const f = () => 'inner'; return 42 }",
    ].join('\n')
    expect(textOutputs('m.ts', sample).map((h) => h.replace(/^m\.ts:\d+ /, ''))).toEqual([
      'labelOf «Left»',
      'labelOf «Right»',
      'textOf «Row»',
      'messageOf «None»',
    ])
  })
})

// ------------------------------------------------------------------------------------- 3. formatting in one language

const OUTSIDE_FORMAT = all.filter((r) => r !== 'i18n/format.ts')

/** Where a language is fixed outside `i18n/format.ts`: `Intl.*`, `toLocale*` (even without a language: it takes the system's) and `.replace('.', ',')`. */
export function fixedFormats(name: string, code: string): string[] {
  const source = parse(name, code)
  const found: string[] = []
  const line = (n: ts.Node) => source.getLineAndCharacterOfPosition(n.getStart()).line + 1
  const visit = (n: ts.Node) => {
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'Intl') {
      found.push(`${name}:${line(n)} Intl.${n.name.text}`)
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const method = n.expression.name.text
      if (/^toLocale/.test(method)) found.push(`${name}:${line(n)} ${method}()`)
      if (method === 'replace' && n.arguments.length === 2) {
        const [a, b] = n.arguments
        const decimalComma = (ts.isStringLiteral(a) && a.text === '.' && ts.isStringLiteral(b) && b.text === ',') ||
          (ts.isRegularExpressionLiteral(a) && /^\/\\\.\/g?$/.test(a.text) && ts.isStringLiteral(b) && b.text === ',')
        if (decimalComma) found.push(`${name}:${line(n)} .replace('.', ',')`)
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(source)
  return found
}

describe('the formatting that depends on the language only lives in i18n/format.ts (§4.4)', () => {
  it('no Intl, no toLocale* and no .replace(".", ",") outside it', () => {
    expect(OUTSIDE_FORMAT.flatMap((r) => fixedFormats(r, read(r)))).toEqual([])
  })

  it('i18n/format.ts does use it (otherwise the test proves nothing)', () => {
    expect(fixedFormats('i18n/format.ts', read('i18n/format.ts')).length).toBeGreaterThan(3)
  })

  it('the review itself sees each form', () => {
    const sample = ["new Intl.NumberFormat('es')", 'n.toLocaleString()', "d.toLocaleDateString('es-ES')", "x.toFixed(1).replace('.', ',')", 'x.replace(/\\./, ",")', "x.replace('a', 'b')"].join('\n')
    expect(fixedFormats('m.ts', sample).map((h) => h.replace(/^m\.ts:\d+ /, ''))).toEqual([
      'Intl.NumberFormat',
      'toLocaleString()',
      'toLocaleDateString()',
      ".replace('.', ',')",
      ".replace('.', ',')",
    ])
  })
})

// ------------------------------------------------------------------------------------- 4. attributes with text

describe('the attributes with text are not on the list of those that carry none (§4.4)', () => {
  it('aria-label, title, aria-valuetext, alt, placeholder… are reviewed in texts.test.ts', () => {
    const list = readFileSync(join(SRC, 'tests', 'texts.test.ts'), 'utf8')
    const block = list.slice(list.indexOf('const NO_TEXT'), list.indexOf('const isTextless'))
    expect(block.length).toBeGreaterThan(100)
    for (const attribute of ['aria-label', 'title', 'aria-valuetext', 'alt', 'placeholder', 'aria-roledescription', 'aria-description', 'label']) {
      expect(block, `${attribute} carries text: it must not be in NO_TEXT`).not.toMatch(new RegExp(`['"]${attribute}['"]`))
    }
  })
})
