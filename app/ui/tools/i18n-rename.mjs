// Renames the catalog keys from Spanish to English (translations plan, phase 4, task K2), with the table
// `tools/i18n-keys.json` (task K1: old path -> new path).
//
//   node tools/i18n-rename.mjs             checks the table and shows what would change (writes nothing)
//   node tools/i18n-rename.mjs --apply    the same, and writes the changes
//   node tools/i18n-rename.mjs --out D  writes the changed files under D instead (to review the diff)
//
// What it does, in this order:
// 1. Checks the table against the AST of `src/i18n/catalogs/en.ts`: every old path exists; each entry renames one
//    segment (the parent of a new path is the new path of its parent); no two new paths are equal and none collides
//    with a path that stays. It lists the keys that stay, so a Spanish one left out of the table is seen.
// 2. Code: for each entry, the TypeScript language service (`findRenameLocations`, over `tsconfig.test.json`: the app
//    and its tests) from the declaration of the key in `en.ts` AND in `es.ts`. That covers `en.ts`, `es.ts`, `t.x.y`,
//    aliases (`const tb = t.sensitivity.block` + `tb.title`), union accesses (`t.controllerNotice[kind].title`), the
//    string literals typed by the catalog (`keyof Texts['gestureTable']['rows']`, `Texts['x']['y']`) and the
//    `as Record<…, { name; help }>` type literals. Two entries that want different text at the same place stop it.
// 3. What the language service does not see: the catalog paths written inside strings and comments
//    (`'dialogos.noController.entendido'`, `` `es.carpeta.origen` ``), in `src` and in `tools`. Only a run of at least two
//    segments that is a real path of the catalog, or one after `es.`, `en.` or `t.`, so that a file name
//    (`'diagnostico.txt'`) or a word is not touched.
// 4. `src/i18n/catalogs/*.source.json`: its keys are paths. They are renamed with the table and re-sorted; the values
//    (the English texts) are not touched.
//
// Before writing, every file is read again: if it changed since the service read it (someone else editing the tree),
// nothing is written and the script must be run again. Only the spans of the old names change in each file.
//
// APPLIED on 2026-11-11 (120 files). Running it again stops at step 1, because the old paths are no longer in `en.ts`:
// it stays as the record of how the keys were renamed, and as the base for another table. What it did not cover and
// was fixed by hand: a comparison with a literal (`f.key === 'soploSuave'`, no contextual type), a core value used
// as a key in a test (`saving-4b`: `name: 'mando'` → `otherVersion.controller`), the key names written as data in
// tests (`used-texts`: `['nav', 'mando']`; `reglas/en.test.ts`: the button regex, `luego:` and `toEqual({ sorboSuave… })`).

import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const UI = fileURLToPath(new URL('..', import.meta.url))
const ts = createRequire(join(UI, 'package.json'))('typescript')
const APPLY = process.argv.includes('--apply')
const EN = join(UI, 'src', 'i18n', 'catalogs', 'en.ts')
const ES = join(UI, 'src', 'i18n', 'catalogs', 'es.ts')
const table = JSON.parse(readFileSync(join(UI, 'tools', 'i18n-keys.json'), 'utf8'))
const RENAME = table.rename
const STAY_BEHIND = table.stayBehind ?? {}
const rel = (f) => relative(UI, f).split(sep).join('/')
const failures = []

// ------------------------------------------------------------------ 1. the catalog tree and the table

/** The object literal of `export const <name> = {…}` (through `as`, `satisfies` and parentheses). */
function rootOf(sf, name) {
  let root
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && n.name.getText(sf) === name) root = n.initializer
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return withoutWrapper(root)
}
function withoutWrapper(e) {
  while (e && (ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isParenthesizedExpression(e))) e = e.expression
  return e
}
/** Every key of a catalog: path -> name node of its declaration. */
function keys(sf, name) {
  const output = new Map()
  const walk = (obj, path) => {
    for (const p of obj.properties) {
      if (!ts.isPropertyAssignment(p)) throw new Error(`${rel(sf.fileName)}: ${path}: only "key: value" is supported (${ts.SyntaxKind[p.kind]})`)
      const k = ts.isStringLiteral(p.name) ? p.name.text : p.name.getText(sf)
      const r = path ? `${path}.${k}` : k
      output.set(r, p.name)
      const v = withoutWrapper(p.initializer)
      if (ts.isObjectLiteralExpression(v)) walk(v, r)
    }
  }
  walk(rootOf(sf, name), '')
  return output
}

const enSource = ts.createSourceFile(EN, readFileSync(EN, 'utf8'), ts.ScriptTarget.Latest, true)
const esSource = ts.createSourceFile(ES, readFileSync(ES, 'utf8'), ts.ScriptTarget.Latest, true)
const enKeys = keys(enSource, 'en')
const esKeys = keys(esSource, 'es')
const PATHS = new Set(enKeys.keys())

/** The new path of an old one (or of a path that stays): each segment, renamed if the table says so. */
function renamedPath(oldPath) {
  const s = oldPath.split('.')
  let newPath = ''
  for (let i = 0; i < s.length; i++) {
    const v = s.slice(0, i + 1).join('.')
    newPath = RENAME[v] ?? (newPath ? `${newPath}.${s[i]}` : s[i])
  }
  return newPath
}

for (const [oldPath, newPath] of Object.entries(RENAME)) {
  if (!PATHS.has(oldPath)) failures.push(`table: "${oldPath}" is not a key of en.ts`)
  const parent = oldPath.split('.').slice(0, -1).join('.')
  const expected = parent ? `${renamedPath(parent)}.` : ''
  if (!newPath.startsWith(expected) || newPath.slice(expected.length).includes('.'))
    failures.push(`table: "${oldPath}" -> "${newPath}": the parent must be "${expected.slice(0, -1) || '(root)'}" and the last segment one name`)
  if (!/^[A-Za-z_$][\w$]*$/.test(newPath.split('.').at(-1))) failures.push(`table: "${newPath}": the last segment is not a valid name`)
  if (newPath === oldPath) failures.push(`table: "${oldPath}" renames to itself`)
}
for (const r of Object.keys(STAY_BEHIND)) {
  if (!PATHS.has(r)) failures.push(`table: stayBehind "${r}" is not a key of en.ts`)
  if (r in RENAME) failures.push(`table: "${r}" is both renamed and kept`)
}
const newPaths = new Map()
for (const r of PATHS) {
  const n = renamedPath(r)
  if (newPaths.has(n)) failures.push(`table: "${r}" and "${newPaths.get(n)}" both become "${n}"`)
  else newPaths.set(n, r)
}
if (esKeys.size !== enKeys.size || [...enKeys.keys()].some((r) => !esKeys.has(r)))
  failures.push('es.ts does not have exactly the keys of en.ts: fix that first')
const remaining = [...PATHS].filter((r) => !(r in RENAME))
const remainingSpanish = remaining.filter((r) => r in STAY_BEHIND)
console.log(`table: ${Object.keys(RENAME).length} keys renamed, ${remaining.length} stay (${remainingSpanish.length} of them Spanish identifiers of the code, in "stayBehind")`)
if (failures.length) finish()

// ------------------------------------------------------------------ 2. code, with the language service

const config = ts.getParsedCommandLineOfConfigFile(join(UI, 'tsconfig.test.json'), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n')) } })
const readFiles = new Map()
const read = (f) => {
  if (!readFiles.has(f)) readFiles.set(f, ts.sys.readFile(f))
  return readFiles.get(f)
}
const host = {
  getScriptFileNames: () => config.fileNames,
  getScriptVersion: () => '0',
  getScriptSnapshot: (f) => (ts.sys.fileExists(f) ? ts.ScriptSnapshot.fromString(read(f)) : undefined),
  getCurrentDirectory: () => UI,
  getCompilationSettings: () => config.options,
  getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o),
  fileExists: ts.sys.fileExists,
  readFile: read,
  readDirectory: ts.sys.readDirectory,
  directoryExists: ts.sys.directoryExists,
  getDirectories: ts.sys.getDirectories,
}
const ls = ts.createLanguageService(host, ts.createDocumentRegistry())
const normalize = (f) => f.split('/').join(sep)

/** file -> start -> { end, text, from } */
const edits = new Map()
function edit(file, start, end, text, from) {
  const f = normalize(file)
  if (!edits.has(f)) edits.set(f, new Map())
  const m = edits.get(f)
  const existing = m.get(start)
  if (existing) {
    if (existing.end !== end || existing.text !== text) failures.push(`${rel(f)}@${start}: "${existing.from}" wants "${existing.text}" and "${from}" wants "${text}"`)
    return
  }
  m.set(start, { end, text, from })
}

let uses = 0
const byFile = new Map()
for (const [oldPath, newPath] of Object.entries(RENAME)) {
  const oldName = oldPath.split('.').at(-1)
  const newName = newPath.split('.').at(-1)
  for (const [sf, map] of [[enSource, enKeys], [esSource, esKeys]]) {
    const node = map.get(oldPath)
    const locs = ls.findRenameLocations(normalize(sf.fileName), node.getStart(sf), false, false, { providePrefixAndSuffixTextForRename: true })
    if (!locs) {
      failures.push(`${oldPath}: the language service can't rename it from ${rel(sf.fileName)}`)
      continue
    }
    for (const l of locs) {
      const text = read(normalize(l.fileName))
      const span = text.slice(l.textSpan.start, l.textSpan.start + l.textSpan.length)
      if (span !== oldName) {
        failures.push(`${rel(l.fileName)}@${l.textSpan.start}: expected "${oldName}" for ${oldPath}, found "${span}"`)
        continue
      }
      edit(l.fileName, l.textSpan.start, l.textSpan.start + l.textSpan.length, `${l.prefixText ?? ''}${newName}${l.suffixText ?? ''}`, oldPath)
    }
  }
}
// 2b. String literals whose type is the set of keys of a catalog object (`{ key: 'sorboSuave' }` with
// `key: keyof Texts['tabla']['filas']`): the language service does not rename them from the property. The checker
// says which ones: their contextual type is exactly the keys of an object of the catalog with renamed keys.
const checker = ls.getProgram().getTypeChecker()
const byChildren = new Map()
for (const r of PATHS) {
  const children = [...PATHS].filter((h) => h.startsWith(`${r}.`) && !h.slice(r.length + 1).includes('.'))
  if (!children.some((h) => h in RENAME)) continue
  const key = children.map((h) => h.split('.').at(-1)).sort().join('|')
  const change = Object.fromEntries(children.map((h) => [h.split('.').at(-1), (RENAME[h] ?? h).split('.').at(-1)]))
  const existing = byChildren.get(key)
  if (existing && JSON.stringify(existing) !== JSON.stringify(change)) byChildren.set(key, null)
  else byChildren.set(key, change)
}
const literals = []
for (const sf of ls.getProgram().getSourceFiles()) {
  if (sf.isDeclarationFile || !normalize(sf.fileName).startsWith(join(UI, 'src'))) continue
  const visit = (n) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      const kind = checker.getContextualType(n)
      const members = kind ? (kind.isUnion() ? kind.types : [kind]).filter((x) => !(x.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null))) : []
      if (members.length > 0 && members.every((x) => x.isStringLiteral())) {
        const key = members.map((x) => x.value).sort().join('|')
        const change = byChildren.get(key)
        if (change === null) failures.push(`${rel(sf.fileName)}@${n.getStart(sf)}: '${n.text}' is a key of two catalog objects that rename it differently`)
        else if (change && change[n.text] && change[n.text] !== n.text) {
          edit(sf.fileName, n.getStart(sf) + 1, n.getEnd() - 1, change[n.text], `keyof literal '${n.text}'`)
          literals.push(`${rel(sf.fileName)}:${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1} '${n.text}' -> '${change[n.text]}'`)
        }
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
}
console.log(`string literals typed as catalog keys: ${literals.length}`)
for (const l of literals) console.log(`  ${l}`)

for (const [f, m] of edits) {
  byFile.set(f, m.size)
  uses += m.size
}

// ------------------------------------------------------------------ 3. paths inside strings and comments

const FIRST = new Set([...PATHS].map((r) => r.split('.')[0]))
const CATALOG = new Set(['es', 'en', 't'])
/** The changes for one text (a string or a comment): [start, end, new] relative to it. */
function pathsInText(text) {
  const output = []
  for (const m of text.matchAll(/[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+/g)) {
    const seg = m[0].split('.')
    const from = [0]
    for (let i = 1; i < seg.length; i++) from.push(from[i - 1] + seg[i - 1].length + 1)
    for (let j = 0; j < seg.length; j++) {
      if (!FIRST.has(seg[j])) continue
      let k = j
      while (k + 1 < seg.length && PATHS.has(seg.slice(j, k + 2).join('.'))) k++
      const afterwards = j > 0 && CATALOG.has(seg[j - 1])
      if (k === j && !afterwards) continue
      const oldPath = seg.slice(j, k + 1).join('.')
      if (!PATHS.has(oldPath)) continue
      const newPath = renamedPath(oldPath)
      if (newPath !== oldPath) output.push([m.index + from[j], m.index + from[j] + oldPath.length, newPath])
      j = k
    }
  }
  return output
}

function files(folder) {
  return readdirSync(folder).flatMap((n) => {
    const r = join(folder, n)
    if (statSync(r).isDirectory()) return n === 'node_modules' || n === 'generated' ? [] : files(r)
    return /\.(ts|tsx|mjs|js)$/.test(n) ? [r] : []
  })
}
const inTexts = []
for (const f of [...files(join(UI, 'src')), ...files(join(UI, 'tools'))]) {
  if (f === fileURLToPath(import.meta.url)) continue
  const code = read(f)
  const sf = ts.createSourceFile(f, code, ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : undefined)
  const chunks = []
  const visit = (n) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n))
      chunks.push([n.getStart(sf), n.getEnd(), 'string'])
    ts.forEachChild(n, visit)
  }
  visit(sf)
  // The comments are the trivia before each token (`getChildren` goes down to the tokens, `{` and `}` of JSX included).
  const seen = new Set()
  const visitTokens = (n) => {
    const children = n.getChildren(sf)
    if (children.length === 0 && n.kind !== ts.SyntaxKind.JsxText) {
      for (const r of ts.getLeadingCommentRanges(code, n.pos) ?? []) {
        if (seen.has(r.pos)) continue
        seen.add(r.pos)
        chunks.push([r.pos, r.end, 'comment'])
      }
    }
    for (const h of children) visitTokens(h)
  }
  visitTokens(sf)
  for (const [a, b, kind] of chunks) {
    for (const [i, j, newPath] of pathsInText(code.slice(a, b))) {
      edit(f, a + i, a + j, newPath, `${kind}: ${code.slice(a + i, a + j)}`)
      inTexts.push(`${rel(f)}:${code.slice(0, a + i).split('\n').length} ${kind}: ${code.slice(a + i, a + j)} -> ${newPath}`)
    }
  }
}

// ------------------------------------------------------------------ 4. the origin records (keys are paths)

const CATALOGS = join(UI, 'src', 'i18n', 'catalogs')
const origins = new Map()
for (const n of readdirSync(CATALOGS).filter((n) => n.endsWith('.source.json'))) {
  const f = join(CATALOGS, n)
  const oldName = JSON.parse(read(f))
  const newName = {}
  for (const [k, v] of Object.entries(oldName)) {
    // A leaf of an array carries its index (`funciones.params.pulse.0`): rename the path before it.
    const m = /^(.*?)((?:\.\d+)*)$/.exec(k)
    if (!PATHS.has(m[1])) failures.push(`${n}: "${k}" is not a path of en.ts`)
    const nk = renamedPath(m[1]) + m[2]
    if (nk in newName) failures.push(`${n}: two keys become "${nk}"`)
    newName[nk] = v
  }
  const sorted = Object.fromEntries(Object.entries(newName).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  const values = (o) => JSON.stringify(Object.values(o).map((v) => JSON.stringify(v)).sort())
  if (values(oldName) !== values(sorted)) failures.push(`${n}: the values changed`)
  origins.set(f, `${JSON.stringify(sorted, null, 2)}\n`)
}

// ------------------------------------------------------------------ write

console.log(`code: ${uses} places in ${edits.size} files (language service, strings and comments)`)
for (const l of inTexts) console.log(`  ${l}`)
if (failures.length) finish()
const changes = []
for (const [f, m] of edits) {
  const before = read(f)
  if (readFileSync(f, 'utf8') !== before) failures.push(`${rel(f)} changed while this ran: run it again`)
  let after = before
  let limit = Infinity
  for (const [start, { end, text, from }] of [...m].sort(([a], [b]) => b - a)) {
    if (end > limit) failures.push(`${rel(f)}@${start}: "${from}" overlaps another change`)
    limit = start
    after = after.slice(0, start) + text + after.slice(end)
  }
  if (after !== before) changes.push([f, after])
}
for (const [f, text] of origins) {
  if (readFileSync(f, 'utf8') !== read(f)) failures.push(`${rel(f)} changed while this ran: run it again`)
  if (text !== read(f)) changes.push([f, text])
}
if (failures.length) finish()
console.log(`${changes.length} files ${APPLY ? 'written' : 'would change (run with --apply)'}`)
for (const [f] of changes) console.log(`  ${rel(f)}`)
if (APPLY) for (const [f, text] of changes) writeFileSync(f, text)
// `--out DIR`: writes the changed files under DIR (same relative paths) instead, to review them.
const output = process.argv.indexOf('--out')
if (output > 0)
  for (const [f, text] of changes) {
    const target = join(process.argv[output + 1], rel(f))
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, text)
  }

function finish() {
  console.error(`\n${failures.length} problems, nothing written:`)
  for (const f of failures) console.error(`  ${f}`)
  process.exit(1)
}
