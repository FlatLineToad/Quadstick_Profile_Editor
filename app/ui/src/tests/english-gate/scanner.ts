// The English gate's scanner: it reads the app's code (Rust, TypeScript, CSS, scripts, config) and finds Spanish in
// identifiers, comments, string literals and file names. `english-gate.test.ts` runs it over the whole `app/` tree and
// over planted examples. What may stay Spanish on purpose is listed in `exceptions.json`, each entry with its reason.
//
// It is a heuristic, not a translator: a word is Spanish when it is in `spanish-words.txt` (and not listed as an
// English word in `exceptions.json`), and a text is Spanish when it carries Spanish letters or enough Spanish words.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'

export type Kind = 'identifier' | 'comment' | 'string' | 'file-name'

/** One piece of a source file that the gate judges. */
export interface Lexeme {
  kind: 'identifier' | 'comment' | 'string'
  text: string
  line: number
}

export interface Finding {
  /** Path relative to `app/`, with `/`. */
  file: string
  line: number
  kind: Kind
  text: string
  why: string
}

export interface Lexicon {
  /** Spanish words, lowercase and without accents. */
  spanish: ReadonlySet<string>
  /** Words of the Spanish list that are also English (`no`, `real`…): never Spanish on their own. */
  english: ReadonlySet<string>
}

// ---------------------------------------------------------------------------------------------------------------------
// Words

/** Letters that only Spanish uses here (the guillemets «» are not: the English comments quote labels with them). */
const SPANISH_LETTERS = /[ñÑáéíóúÁÉÍÓÚüÜ¿¡]/
const NON_ASCII_LETTER = /[\u0080-￿]/

/**
 * Spanish function words that never stand for anything in English code or prose. Each one counts double in a text.
 * (`de`, `en`, `es`, `el`, `la`, `lo`, `y`, `con`, `sin`… are not here: language codes, `serde::de`, the `y` axis,
 * `lo`/`hi`, the `sin` function. They only count as weak evidence, see `WEAK`.)
 */
const STRONG = new Set(
  'los las una unos unas que para pero porque cuando donde como este esta esto estos estas ese esa eso esos esas muy tambien hay del sus aqui ahora siempre nunca tampoco mientras segun hacia desde hasta tiene tienen puede pueden debe deben'.split(
    ' ',
  ),
)
/** Spanish function words that are also English or code words: they count only next to other Spanish evidence. */
const WEAK = new Set('de el la lo al en es se su un y o con sin por mi tu si ya ni no mas'.split(' '))

/** Lowercase and without accents. */
export function normalize(word: string): string {
  return word
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
}

/** The words of an identifier: split at `_`, `-`, `.`, digits and camelCase humps. */
export function identifierWords(id: string): string[] {
  return id
    .split(/[^A-Za-zÀ-ÿ]+/)
    .flatMap((part) => part.match(/[A-ZÀ-ÖØ-Þ]+(?![a-zß-ÿ])|[A-ZÀ-ÖØ-Þ]?[a-zß-ÿ]+/g) ?? [])
}

/** The words of a text (prose): letters only, camelCase not split. */
function proseWords(text: string): string[] {
  return text.match(/[A-Za-zÀ-ÿ]+/g) ?? []
}

function isSpanishWord(word: string, lex: Lexicon): boolean {
  const w = normalize(word)
  return w.length >= 3 && lex.spanish.has(w) && !lex.english.has(w) && !WEAK.has(w)
}

/** Why an identifier is Spanish, or `null`. */
export function spanishIdentifier(id: string, lex: Lexicon): string | null {
  if (NON_ASCII_LETTER.test(id.replace(/[^A-Za-zÀ-ÿ]/g, ''))) return 'non-ASCII letter'
  const words = identifierWords(id)
  const spanish = words.filter((w) => isSpanishWord(w, lex) || STRONG.has(normalize(w)))
  if (spanish.length > 0) return `Spanish word «${spanish.join(', ')}»`
  // `fecha_de_hoy`: a Spanish connector between two words. Not `serde::de` (one word) nor `isEs` (a language code at the end).
  if (words.length >= 3 && words.slice(1, -1).some((w) => ['de', 'del', 'el', 'la', 'al', 'en'].includes(w.toLowerCase())))
    return 'Spanish connector between words'
  return null
}

/** The prose evidence of a text: Spanish letters, strong and weak function words, and vocabulary words. */
function proseScore(text: string, lex: Lexicon): { score: number; why: string } {
  if (SPANISH_LETTERS.test(text)) return { score: 99, why: 'Spanish letter' }
  const words = proseWords(text).map(normalize)
  const strong = new Set(words.filter((w) => STRONG.has(w)))
  const weak = new Set(words.filter((w) => WEAK.has(w)))
  const vocab = new Set(words.filter((w) => w.length >= 3 && lex.spanish.has(w) && !lex.english.has(w) && !STRONG.has(w) && !WEAK.has(w)))
  if (strong.size === 0 && vocab.size === 0) return { score: 0, why: '' }
  const score = strong.size * 2 + weak.size + vocab.size
  return { score, why: `Spanish words «${[...strong, ...vocab, ...weak].join(', ')}»` }
}

/** Why a comment line is Spanish prose, or `null`. Quoted labels («…», `…`, "…") are left out first. */
export function spanishComment(line: string, lex: Lexicon): string | null {
  const body = stripQuoted(line)
  const { score, why } = proseScore(body, lex)
  return score >= 2 ? why : null
}

/** Why a string literal is Spanish, or `null`. A single word is judged like an identifier. */
export function spanishString(text: string, lex: Lexicon): string | null {
  if (SPANISH_LETTERS.test(text)) return 'Spanish letter'
  const trimmed = text.trim()
  if (/^[A-Za-z][\w.-]*$/.test(trimmed)) return spanishIdentifier(trimmed, lex)
  const { score, why } = proseScore(text, lex)
  return score >= 2 ? why : null
}

/** The text without what it quotes: «…», `…`, "…". */
export function stripQuoted(text: string): string {
  return text
    .replace(/«[^»]*»/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/"[^"]*"/g, ' ')
    .replace(/“[^”]*”/g, ' ')
    .replace(/^[^«]*»/, ' ') // a quote that started on the line before
    .replace(/«[^»]*$/, ' ') // and one that goes on to the next line
}

/** English function words: a comment line with one of them is English prose, whatever Spanish labels it mentions. */
const ENGLISH = new Set('the is are of and to with that this it its in on for not be by an or from as when what which there'.split(' '))
export function hasEnglish(text: string): boolean {
  return proseWords(text).some((w) => ENGLISH.has(w.toLowerCase()))
}

// ---------------------------------------------------------------------------------------------------------------------
// Lexers

/** Rust, C and JSON(C): identifiers, strings and comments. Raw strings (`r#"…"#`), byte strings and nested block comments. */
export function lexCLike(source: string, options: { rust?: boolean; identifiers?: boolean } = {}): Lexeme[] {
  const { rust = false, identifiers = true } = options
  const c = source
  const out: Lexeme[] = []
  let i = 0
  let line = 1
  const isId = (ch: string | undefined) => ch !== undefined && /[A-Za-z0-9_]/.test(ch)
  const pushText = (kind: Lexeme['kind'], text: string, at: number) => out.push({ kind, text, line: at })
  while (i < c.length) {
    const ch = c[i]
    if (ch === '\n') {
      line++
      i++
    } else if (ch === '/' && c[i + 1] === '/') {
      let j = i
      while (j < c.length && c[j] !== '\n') j++
      pushText('comment', c.slice(i + 2, j), line)
      i = j
    } else if (ch === '/' && c[i + 1] === '*') {
      let depth = 1
      let j = i + 2
      while (j < c.length && depth > 0) {
        if (rust && c[j] === '/' && c[j + 1] === '*') {
          depth++
          j += 2
        } else if (c[j] === '*' && c[j + 1] === '/') {
          depth--
          j += 2
        } else j++
      }
      const body = c.slice(i + 2, Math.max(i + 2, j - 2))
      body.split('\n').forEach((l, k) => pushText('comment', l, line + k))
      line += body.split('\n').length - 1
      i = j
    } else if (rust && (ch === 'r' || ch === 'b' || ch === 'c') && !isId(c[i - 1]) && /^(b|c)?r#*"/.test(c.slice(i, i + 40))) {
      const m = /^(b|c)?r(#*)"/.exec(c.slice(i, i + 40))!
      const end = '"' + m[2]
      const start = i + m[0].length
      let j = c.indexOf(end, start)
      if (j < 0) j = c.length
      const text = c.slice(start, j)
      pushText('string', text, line)
      line += text.split('\n').length - 1
      i = j + end.length
    } else if (rust && ch === 'r' && c[i + 1] === '#' && isId(c[i + 2]) && !isId(c[i - 1])) {
      i += 2 // raw identifier r#type: the identifier follows
    } else if (ch === '"') {
      let j = i + 1
      let text = ''
      const at = line
      while (j < c.length && c[j] !== '"') {
        if (c[j] === '\\') {
          if (c[j + 1] === '\n') line++
          text += ' '
          j += 2
          continue
        }
        if (c[j] === '\n') line++
        text += c[j]
        j++
      }
      pushText('string', text, at)
      i = j + 1
    } else if (ch === "'") {
      // A character literal ('x', '\n', '\u{1F600}') or, in Rust, a lifetime ('a): neither is text.
      if (c[i + 1] === '\\') {
        let j = i + 2
        while (j < c.length && c[j] !== "'" && c[j] !== '\n') j++
        i = j + 1
      } else if (c[i + 2] === "'" || (c.codePointAt(i + 1)! > 0xffff && c[i + 3] === "'")) {
        i += c.codePointAt(i + 1)! > 0xffff ? 4 : 3
      } else i++
    } else if (/[0-9]/.test(ch)) {
      let j = i
      while (isId(c[j]) || c[j] === '.') j++
      i = j
    } else if (/[A-Za-z_]/.test(ch) || NON_ASCII_LETTER.test(ch)) {
      let j = i
      while (j < c.length && (isId(c[j]) || NON_ASCII_LETTER.test(c[j]))) j++
      if (identifiers) pushText('identifier', c.slice(i, j), line)
      i = j
    } else i++
  }
  return out
}

/** TypeScript, TSX and JavaScript, through the compiler's own parser. */
export function lexTs(path: string, source: string): Lexeme[] {
  const kind = path.endsWith('.tsx') || path.endsWith('.jsx') ? ts.ScriptKind.TSX : path.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS
  const sf = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, kind)
  const out: Lexeme[] = []
  const lineOf = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1
  const seen = new Set<number>()
  const comments = (ranges: ts.CommentRange[] | undefined) => {
    for (const r of ranges ?? []) {
      if (seen.has(r.pos)) continue
      seen.add(r.pos)
      const raw = source.slice(r.pos, r.end)
      const body = r.kind === ts.SyntaxKind.SingleLineCommentTrivia ? raw.slice(2) : raw.slice(2, -2)
      body.split('\n').forEach((l, k) => out.push({ kind: 'comment', text: l, line: lineOf(r.pos) + k }))
    }
  }
  const visit = (n: ts.Node) => {
    comments(ts.getLeadingCommentRanges(source, n.pos))
    comments(ts.getTrailingCommentRanges(source, n.end))
    if (ts.isJsxExpression(n) && !n.expression) comments(ts.getLeadingCommentRanges(source, n.getStart(sf) + 1))
    if (ts.isIdentifier(n) || ts.isPrivateIdentifier(n)) out.push({ kind: 'identifier', text: n.text, line: lineOf(n.getStart(sf)) })
    else if (ts.isStringLiteralLike(n) || ts.isTemplateLiteralToken(n)) out.push({ kind: 'string', text: n.text, line: lineOf(n.getStart(sf)) })
    else if (ts.isRegularExpressionLiteral(n)) out.push({ kind: 'string', text: n.text.slice(1, n.text.lastIndexOf('/')), line: lineOf(n.getStart(sf)) })
    else if (ts.isJsxText(n) && n.text.trim()) out.push({ kind: 'string', text: n.text.trim(), line: lineOf(n.getStart(sf)) })
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}

/** CSS: comments, and every name (classes, custom properties, keyframes, attribute selectors) as an identifier. */
export function lexCss(source: string): Lexeme[] {
  const out: Lexeme[] = []
  const blank = (s: string) => s.replace(/[^\n]/g, ' ')
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, (m, offset: number) => {
    const at = source.slice(0, offset).split('\n').length
    m.slice(2, -2)
      .split('\n')
      .forEach((l, k) => out.push({ kind: 'comment', text: l, line: at + k }))
    return blank(m)
  })
  withoutComments.split('\n').forEach((l, k) => {
    for (const m of l.matchAll(/"([^"]*)"|'([^']*)'/g)) out.push({ kind: 'string', text: m[1] ?? m[2], line: k + 1 })
    for (const m of l.replace(/"[^"]*"|'[^']*'/g, ' ').matchAll(/[A-Za-z_-][\w-]*/g)) out.push({ kind: 'identifier', text: m[0], line: k + 1 })
  })
  return out
}

/**
 * Line-comment formats (`#`): TOML, PowerShell, `.gitignore`, `.env` and the reference vectors. With `code`, the rest of
 * each line is read too: strings in quotes, and words (PowerShell `$variables`, TOML keys) as identifiers.
 */
export function lexHash(source: string, options: { code?: boolean; skipFirstWord?: boolean } = {}): Lexeme[] {
  const out: Lexeme[] = []
  let inBlock = false
  source.split('\n').forEach((raw, k) => {
    const line = k + 1
    let l = raw
    if (inBlock || l.includes('<#')) {
      // PowerShell block comment <# … #>
      const start = inBlock ? 0 : l.indexOf('<#') + 2
      const end = l.indexOf('#>', start)
      out.push({ kind: 'comment', text: l.slice(start, end < 0 ? undefined : end), line })
      inBlock = end < 0
      if (inBlock) return
      l = l.slice(end + 2)
    }
    let code = l
    // A `#` starts a comment when it is not inside quotes.
    let quote = ''
    for (let i = 0; i < l.length; i++) {
      const ch = l[i]
      if (quote) {
        if (ch === quote) quote = ''
      } else if (ch === '"' || ch === "'") quote = ch
      else if (ch === '#') {
        out.push({ kind: 'comment', text: l.slice(i + 1), line })
        code = l.slice(0, i)
        break
      }
    }
    if (!options.code) return
    for (const m of code.matchAll(/"([^"]*)"|'([^']*)'/g)) out.push({ kind: 'string', text: m[1] ?? m[2], line })
    const words = [...code.replace(/"[^"]*"|'[^']*'/g, ' ').matchAll(/[A-Za-z_][\w-]*/g)].map((m) => m[0])
    for (const w of options.skipFirstWord ? words.slice(1) : words) out.push({ kind: 'identifier', text: w, line })
  })
  return out
}

/** HTML: the comments, and the text between tags as strings. */
export function lexHtml(source: string): Lexeme[] {
  const out: Lexeme[] = []
  source.split('\n').forEach((l, k) => {
    for (const m of l.matchAll(/<!--(.*?)-->/g)) out.push({ kind: 'comment', text: m[1], line: k + 1 })
    for (const m of l.replace(/<!--.*?-->/g, '').matchAll(/>([^<>]+)</g)) if (m[1].trim()) out.push({ kind: 'string', text: m[1].trim(), line: k + 1 })
  })
  return out
}

/** The lexemes of a file by its extension, or `null` when the gate does not read its content (images, data). */
export function lex(path: string, source: string): Lexeme[] | null {
  const name = path.split('/').pop()!
  if (/\.(ts|tsx|mjs|cjs|js|jsx)$/.test(name)) return lexTs(path, source)
  if (name.endsWith('.rs')) return lexCLike(source, { rust: true })
  if (/\.(c|h)$/.test(name)) return lexCLike(source)
  if (/\.json$/.test(name)) return lexCLike(source, { identifiers: false })
  if (name.endsWith('.css')) return lexCss(source)
  if (name.endsWith('.html')) return lexHtml(source)
  if (/\.(toml|ps1)$/.test(name)) return lexHash(source, { code: true })
  if (name === 'function_vectors.txt') return lexHash(source, { code: true, skipFirstWord: true })
  if (name === '.gitignore' || name.startsWith('.env')) return lexHash(source)
  return null
}

// ---------------------------------------------------------------------------------------------------------------------
// Exceptions

export interface ExceptionEntry {
  /** A path glob relative to `app/` (`*` within a segment, `**` across segments). */
  file: string
  /** For `strings` / `comments`: a substring of the literal or comment line. For `identifiers`: the exact identifier. */
  text?: string
  category: string
  reason: string
}

export interface Exceptions {
  /** Folders and files the gate does not read at all (third-party code, build output). */
  excluded: ExceptionEntry[]
  /** Files whose content is data defined elsewhere (firmware, Steam): the gate checks only their name. */
  dataFiles: ExceptionEntry[]
  /** Files where every string literal may be Spanish (the Spanish catalog and the like). */
  spanishStringFiles: ExceptionEntry[]
  /** Files and folders whose Spanish name stays. */
  fileNames: ExceptionEntry[]
  strings: ExceptionEntry[]
  comments: ExceptionEntry[]
  identifiers: ExceptionEntry[]
  /** Words of the Spanish list that are English too: never Spanish on their own. */
  englishWords: { word: string; reason: string }[]
  /**
   * Proper nouns of fixtures (the demo catalogue: «El Faro del Norte», «Árbol de Cristal»…). A string, identifier or
   * comment whose Spanish words are all here is a name, not Spanish text. Without accents, lowercase.
   */
  fixtureWords: { words: string[]; reason: string }[]
}

const globCache = new Map<string, RegExp>()
export function globMatch(glob: string, path: string): boolean {
  let re = globCache.get(glob)
  if (!re) {
    const body = glob
      .split('**')
      .map((part) =>
        part
          .split('*')
          .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
          .join('[^/]*'),
      )
      .join('.*')
    re = new RegExp(`^${body}$`)
    globCache.set(glob, re)
  }
  return re.test(path)
}

// ---------------------------------------------------------------------------------------------------------------------
// The tree

/** Build output and dependencies, never source: not even their names are read. */
const NEVER = new Set(['node_modules', 'target', 'dist', '.git', 'gen'])

/** The files of `app/` the gate reads, relative to it with `/`. `.md` files are out of scope (docs are not translated yet). */
export function treeFiles(appRoot: string, exceptions: Exceptions): { files: string[]; dirs: string[] } {
  const files: string[] = []
  const dirs: string[] = []
  const walk = (abs: string, rel: string) => {
    for (const name of readdirSync(abs)) {
      const r = rel ? `${rel}/${name}` : name
      if (NEVER.has(name) || exceptions.excluded.some((e) => globMatch(e.file, r))) continue
      const p = join(abs, name)
      if (statSync(p).isDirectory()) {
        dirs.push(r)
        walk(p, r)
      } else if (!name.endsWith('.md')) files.push(r)
    }
  }
  walk(appRoot, '')
  return { files: files.sort(), dirs: dirs.sort() }
}

/** Why a file or folder name (one path segment) is Spanish, or `null`. */
export function spanishFileName(segment: string, lex: Lexicon): string | null {
  return spanishIdentifier(segment.replace(/\.[^.]*$/, ''), lex)
}

export interface Context {
  lexicon: Lexicon
  exceptions: Exceptions
  /** Words of the Spanish catalog (`es.ts`), normalized: a test that runs the interface in Spanish may assert them. */
  catalogWords: ReadonlySet<string>
}

/** The fixture words of the exceptions, as one set. */
export function fixtureSet(exceptions: Exceptions): Set<string> {
  return new Set(exceptions.fixtureWords.flatMap((g) => g.words.map(normalize)))
}

/**
 * A string that is a name in the code and not a text of the interface: camelCase or snake_case (`quitarViewport`,
 * `carpeta_perfiles`), or one token with the punctuation of a CSS selector or class (`#control-capa`, `.map-line`, `bg-zona-`,
 * `[data-region="avisos"]`). Interface texts have spaces between words, or are one word with no such punctuation.
 */
export function isCodeShaped(text: string): boolean {
  const t = text.trim()
  if (/^[a-z]+([A-Z_][A-Za-z0-9_]*)+$/.test(t)) return true
  return !/\s/.test(t) && /[#[\]=]|[a-z]-[a-z]|^-|-$|^\.[a-z]/.test(t)
}

/** Test code and tools of the interface: they run it in the `es` locale and query it by its Spanish texts. */
export function isUiTestOrTool(file: string): boolean {
  return /^ui\/(tools\/|src\/tests\/)/.test(file) || /^ui\/src\/.*\.test\.tsx?$/.test(file)
}

/**
 * A Spanish string of an interface test or tool is accepted when every Spanish word in it is a word of the Spanish
 * catalog: it asserts the interface as it shows in Spanish. A word the catalog does not have (a fixture in Spanish, a
 * leftover) still fails. That keeps the exception self-maintaining: it follows `es.ts`.
 */
export function coveredBy(words: string[], allowed: ReadonlySet<string>, lexicon: Lexicon): boolean {
  return words.every((w) => {
    const n = normalize(w)
    const spanish = SPANISH_LETTERS.test(w) || STRONG.has(n) || WEAK.has(n) || (n.length >= 3 && lexicon.spanish.has(n) && !lexicon.english.has(n))
    return !spanish || allowed.has(n)
  })
}

/** The raw findings of one file, before exceptions. */
export function scanSource(file: string, source: string, lexicon: Lexicon): Finding[] {
  const lexemes = lex(file, source)
  if (!lexemes) return []
  const out: Finding[] = []
  const seenIds = new Set<string>()
  for (const x of lexemes) {
    let why: string | null = null
    if (x.kind === 'identifier') {
      if (seenIds.has(`${x.text}:${x.line}`)) continue
      seenIds.add(`${x.text}:${x.line}`)
      why = spanishIdentifier(x.text, lexicon)
    } else if (x.kind === 'comment') why = spanishComment(x.text, lexicon)
    else why = spanishString(x.text, lexicon)
    if (why) out.push({ file, line: x.line, kind: x.kind, text: x.text.trim().slice(0, 160), why })
  }
  return out
}

export interface Report {
  findings: Finding[]
  /** Exceptions that waived nothing: stale, they must go. */
  unused: string[]
  filesRead: number
  /** How many findings each exception list waived. */
  waived: Record<string, number>
}

/** Runs the gate over a tree (the real `app/` or a temporary one). */
export function scanTree(appRoot: string, ctx: Context): Report {
  const { exceptions: ex, lexicon } = ctx
  const { files, dirs } = treeFiles(appRoot, ex)
  const fixtures = fixtureSet(ex)
  const withCatalog = new Set([...fixtures, ...ctx.catalogWords])
  const count = (list: string) => (waived[list] = (waived[list] ?? 0) + 1)
  const findings: Finding[] = []
  const used = new Set<ExceptionEntry>()
  const waived: Record<string, number> = {}
  const waive = (list: string, e: ExceptionEntry) => {
    used.add(e)
    waived[list] = (waived[list] ?? 0) + 1
  }
  for (const path of [...dirs, ...files]) {
    const segment = path.split('/').pop()!
    const why = spanishFileName(segment, lexicon)
    if (!why) continue
    const e = ex.fileNames.find((x) => globMatch(x.file, path))
    if (e) waive('fileNames', e)
    else findings.push({ file: path, line: 0, kind: 'file-name', text: segment, why })
  }
  let filesRead = 0
  for (const file of files) {
    const data = ex.dataFiles.find((x) => globMatch(x.file, file))
    if (data) {
      used.add(data)
      continue
    }
    const raw = scanSource(file, readFileSync(join(appRoot, file), 'utf8'), lexicon)
    filesRead++
    const stringFile = ex.spanishStringFiles.find((x) => globMatch(x.file, file))
    for (const f of raw) {
      if (f.kind === 'string') {
        if (stringFile) {
          waive('spanishStringFiles', stringFile)
          continue
        }
        const e = ex.strings.find((x) => globMatch(x.file, file) && f.text.includes(x.text ?? ''))
        if (e) {
          waive('strings', e)
          continue
        }
        if (coveredBy(proseWords(f.text), fixtures, lexicon)) {
          count('fixtureWords')
          continue
        }
        // Not for a code-shaped string (`quitarViewport`, `carpeta_perfiles`, `#control-capa`, `bg-zona-`, `stroke-activo`): those
        // are names, selectors and classes, not texts of the interface, even when their words are also in the catalog.
        if (isUiTestOrTool(file) && !isCodeShaped(f.text) && coveredBy(proseWords(f.text), withCatalog, lexicon)) {
          count('catalog')
          continue
        }
      } else if (f.kind === 'comment') {
        const e = ex.comments.find((x) => globMatch(x.file, file) && f.text.includes(x.text ?? ''))
        if (e) {
          waive('comments', e)
          continue
        }
        // English prose that names a fixture, or (in an interface test or tool) a Spanish label of the interface.
        const words = proseWords(stripQuoted(f.text))
        if (hasEnglish(f.text) && coveredBy(words, isUiTestOrTool(file) ? withCatalog : fixtures, lexicon)) {
          count(isUiTestOrTool(file) ? 'catalog' : 'fixtureWords')
          continue
        }
      } else if (f.kind === 'identifier') {
        const e = ex.identifiers.find((x) => globMatch(x.file, file) && f.text === x.text)
        if (e) {
          waive('identifiers', e)
          continue
        }
        if (coveredBy(identifierWords(f.text), fixtures, lexicon)) {
          count('fixtureWords')
          continue
        }
      }
      findings.push(f)
    }
  }
  const lists: [string, ExceptionEntry[]][] = [
    ['excluded', ex.excluded],
    ['dataFiles', ex.dataFiles],
    ['spanishStringFiles', ex.spanishStringFiles],
    ['fileNames', ex.fileNames],
    ['strings', ex.strings],
    ['comments', ex.comments],
    ['identifiers', ex.identifiers],
  ]
  const unused: string[] = []
  for (const [name, list] of lists) {
    for (const e of list) {
      const matchesAFile = name === 'excluded' ? existsUnder(appRoot, e.file) : used.has(e)
      if (!matchesAFile) unused.push(`${name}: ${e.file}${e.text !== undefined ? ` «${e.text}»` : ''}`)
    }
  }
  return { findings, unused, filesRead, waived }
}

/** Whether an `excluded` glob still names something (a plain path, or the parent folder of a glob). */
function existsUnder(appRoot: string, glob: string): boolean {
  const plain = glob.split('*')[0].replace(/\/$/, '')
  try {
    statSync(join(appRoot, plain))
    return true
  } catch {
    return false
  }
}

/** The words of every string literal of a source (the Spanish catalog), normalized. */
export function literalWords(path: string, source: string): Set<string> {
  const words = new Set<string>()
  for (const x of lexTs(path, source)) if (x.kind === 'string') for (const w of proseWords(x.text)) words.add(normalize(w))
  return words
}
