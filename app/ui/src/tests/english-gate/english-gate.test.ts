// @vitest-environment node
//
// The English gate: the app's code (Rust, TypeScript, CSS, scripts, config, file names under `app/`) is written in
// English, and Spanish may only appear where `exceptions.json` says, each entry with its reason. It fails on:
// - an identifier with a Spanish word (`guardarPerfil`, `nombre_juego`), split at camelCase and `_`;
// - a comment line in Spanish prose (Spanish letters, or enough Spanish words), after leaving out what it quotes («…», `…`, "…");
// - a string literal with Spanish letters or Spanish words, unless it is a fixture name, an `es`-locale assertion of an
//   interface test or tool (all its Spanish words are in `es.ts`: self-maintaining), or an exception;
// - a file or folder name with a Spanish word.
// `.md` files are out of scope (docs are not translated yet), and so are `node_modules`, `target`, `dist` and generated code.
// How it judges is in `scanner.ts`; the vocabulary in `spanish-words.txt`. The Rust-only twin is
// `crates/core/tests/english_in_rust.rs` (Spanish letters in production literals), which stays.
//
// To allow a new piece of Spanish: add an entry to `exceptions.json` in the narrowest list that fits, with its `reason`
// and `category`. An entry that no longer waives anything fails the test, so the list cannot rot.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { literalWords, scanSource, scanTree, spanishComment, spanishIdentifier, spanishString, type Context, type Exceptions, type Finding } from './scanner'

const HERE = dirname(fileURLToPath(import.meta.url))
const APP = join(HERE, '..', '..', '..', '..')

const exceptions = JSON.parse(readFileSync(join(HERE, 'exceptions.json'), 'utf8')) as Exceptions
const spanish = new Set(
  readFileSync(join(HERE, 'spanish-words.txt'), 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#')),
)
const lexicon = { spanish, english: new Set(exceptions.englishWords.map((e) => e.word)) }
const catalogWords = literalWords('es.ts', readFileSync(join(APP, 'ui', 'src', 'i18n', 'catalogs', 'es.ts'), 'utf8'))
const ctx: Context = { lexicon, exceptions, catalogWords }

const show = (fs: Finding[]) => fs.map((f) => `${f.file}:${f.line} [${f.kind}] ${f.text} — ${f.why}`).join('\n')

describe('the app tree', () => {
  const report = scanTree(APP, ctx)

  it('really reads the code', () => {
    expect(report.filesRead).toBeGreaterThan(300)
    expect(catalogWords.size).toBeGreaterThan(500)
    expect(spanish.size).toBeGreaterThan(1000)
  })

  it('has no Spanish outside the exceptions', () => {
    expect(
      report.findings,
      `Spanish in the code: translate it, or add an entry with its reason to src/tests/english-gate/exceptions.json\n${show(report.findings)}`,
    ).toEqual([])
  })

  it('needs every exception it lists', () => {
    expect(report.unused, 'exceptions that waive nothing any more: remove them from exceptions.json').toEqual([])
  })
})

describe('the exception list', () => {
  const entries = [
    ...exceptions.excluded,
    ...exceptions.dataFiles,
    ...exceptions.spanishStringFiles,
    ...exceptions.fileNames,
    ...exceptions.strings,
    ...exceptions.comments,
    ...exceptions.identifiers,
  ]

  it('gives a reason and a known category for every entry', () => {
    const categories = new Set([
      'third-party',
      'generated',
      'gate',
      'design',
      'es-locale',
      'fixture',
      'spanish-catalog',
      'encoding',
      'legacy-disk-name',
      'compatibility',
      'firmware',
      'migration-tool',
      'kept-for-now',
    ])
    expect(entries.filter((e) => !e.reason || e.reason.length < 10)).toEqual([])
    expect(entries.filter((e) => !categories.has(e.category)).map((e) => e.category)).toEqual([])
    expect(exceptions.englishWords.filter((e) => !e.reason)).toEqual([])
    expect(exceptions.fixtureWords.filter((e) => !e.reason)).toEqual([])
  })

  it('only lists as English words that are in the Spanish list (otherwise the entry does nothing)', () => {
    expect(exceptions.englishWords.filter((e) => !spanish.has(e.word)).map((e) => e.word)).toEqual([])
  })
})

describe('the rules', () => {
  it('see Spanish identifiers, comments and strings', () => {
    expect(spanishIdentifier('guardarPerfil', lexicon)).not.toBeNull()
    expect(spanishIdentifier('nombre_del_juego', lexicon)).not.toBeNull()
    expect(spanishIdentifier('FANTASMA', lexicon)).not.toBeNull()
    expect(spanishIdentifier('esDemasiadoGrande', lexicon)).not.toBeNull()
    expect(spanishIdentifier('configuración', lexicon)).not.toBeNull()
    expect(spanishComment(' Guarda el perfil en la carpeta del usuario', lexicon)).not.toBeNull()
    expect(spanishComment(' Esto no se puede hacer aquí', lexicon)).not.toBeNull()
    expect(spanishString('No se pudo abrir el fichero', lexicon)).not.toBeNull()
    expect(spanishString('Configuración', lexicon)).not.toBeNull()
    expect(spanishString('ajustes', lexicon)).not.toBeNull()
  })

  it('do not take English words, language codes and code names for Spanish', () => {
    const english = [
      'serde', 'de', 'en', 'es', 'el', 'lo', 'hi', 'era', 'via', 'con', 'sin', 'no', 'real', 'final', 'base', 'error', 'describe',
      'isEs', 'langEn', 'excelEs', 'loHi', 'ErrorBoundary', 'char_indices', 'resolver', 'central', 'lateral', 'actual', 'media',
      'decide', 'provisional', 'dice', 'son', 'sale', 'solo', 'invertY', 'x', 'y',
    ]
    expect(english.filter((id) => spanishIdentifier(id, lexicon) !== null)).toEqual([])
    const comments = [
      ' The `es` catalog and the en locale; the y axis goes from lo to hi.',
      ' Deserialize with serde::de, then sort by era; via USB, no error.',
      ' A Windows device name such as CON is not a file. «Guardar» is quoted.',
      ' Actual vs expected: decide here, the provisional reply is final.',
    ]
    expect(comments.filter((c) => spanishComment(c, lexicon) !== null)).toEqual([])
    const strings = ['es', 'en-US', 'CON', 'con.csv', 'error', 'no', 'x and y', 'Okami HD', 'via USB', 'the central tube', 'describe']
    expect(strings.filter((s) => spanishString(s, lexicon) !== null)).toEqual([])
  })
})

describe('the gate on a planted tree', () => {
  const root = mkdtempSync(join(tmpdir(), 'english-gate-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const plant = (path: string, text: string) => {
    mkdirSync(join(root, dirname(path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  plant(
    'crates/x/src/lib.rs',
    [
      '// Guarda el perfil en la carpeta del usuario.',
      'fn guardar_perfil() -> &\'static str {',
      '    let e = r#"ok"#; // an English comment',
      '    "No se pudo abrir el fichero"',
      '}',
      'fn english(x: u8, y: u8) -> bool { let _ = serde::de::IgnoredAny; x < y }',
    ].join('\n'),
  )
  plant(
    'ui/src/thing.tsx',
    [
      '/* Esto es un comentario en castellano */',
      'export const nombreDelJuego = 1',
      "export const label = 'Configuración'",
      'export const P = () => <p>Guardar cambios</p>',
      "export const lang = { es: 'es', en: 'en' } // the language codes",
    ].join('\n'),
  )
  plant('ui/src/ajustes.ts', 'export const settings = 1\n')
  plant('ui/src/pantallas/index.ts', 'export const screens = 1\n')
  plant('ui/src/style.css', '/* the buttons */\n.boton-guardar { color: red; }\n')
  plant('Cargo.toml', '# carpeta de perfiles del usuario\n[workspace]\nresolver = "2"\n')
  plant(
    'ui/src/tests/thing.test.ts',
    [
      "expect(screen.getByText('Guardar cambios')).toBeTruthy() // an es-locale assertion: the catalog has these words",
      "const name = 'Fantasma enorme' // not in the catalog: a leftover",
    ].join('\n'),
  )
  // A tool that queries the window: a Spanish label of the interface is accepted, but not a selector or a class with catalog words.
  plant(
    'ui/tools/drive.mjs',
    [
      "await click('Guardar cambios') // an es-locale label: the catalog has these words",
      "const box = document.querySelector('#guardar-cambios') // a selector: a name in the code",
    ].join('\n'),
  )
  plant('ui/src/notes.md', 'Este documento está en castellano.\n')
  plant('ui/node_modules/pkg/index.js', 'const guardar = 1\n')

  const plantedCtx: Context = {
    lexicon,
    catalogWords: new Set(['guardar', 'cambios']),
    exceptions: {
      ...exceptions,
      excluded: [],
      dataFiles: [],
      spanishStringFiles: [],
      fileNames: [],
      strings: [],
      comments: [],
      identifiers: [],
    },
  }
  const { findings } = scanTree(root, plantedCtx)
  const found = (file: string, kind: Finding['kind'], text: string) =>
    findings.some((f) => f.file === file && f.kind === kind && f.text.includes(text))

  it('catches the Spanish identifier, comment and string in Rust', () => {
    expect(found('crates/x/src/lib.rs', 'identifier', 'guardar_perfil'), show(findings)).toBe(true)
    expect(found('crates/x/src/lib.rs', 'comment', 'Guarda el perfil'), show(findings)).toBe(true)
    expect(found('crates/x/src/lib.rs', 'string', 'No se pudo abrir'), show(findings)).toBe(true)
  })

  it('catches them in TypeScript, JSX, CSS and TOML', () => {
    expect(found('ui/src/thing.tsx', 'identifier', 'nombreDelJuego'), show(findings)).toBe(true)
    expect(found('ui/src/thing.tsx', 'comment', 'Esto es un comentario'), show(findings)).toBe(true)
    expect(found('ui/src/thing.tsx', 'string', 'Configuración'), show(findings)).toBe(true)
    expect(found('ui/src/thing.tsx', 'string', 'Guardar cambios'), show(findings)).toBe(true)
    expect(found('ui/src/style.css', 'identifier', 'boton-guardar'), show(findings)).toBe(true)
    expect(found('Cargo.toml', 'comment', 'carpeta de perfiles'), show(findings)).toBe(true)
  })

  it('catches Spanish file and folder names', () => {
    expect(found('ui/src/ajustes.ts', 'file-name', 'ajustes.ts'), show(findings)).toBe(true)
    expect(found('ui/src/pantallas', 'file-name', 'pantallas'), show(findings)).toBe(true)
  })

  it('accepts an es-locale assertion in a test, but not Spanish the catalog does not have', () => {
    expect(found('ui/src/tests/thing.test.ts', 'string', 'Guardar cambios')).toBe(false)
    expect(found('ui/src/tests/thing.test.ts', 'string', 'Fantasma enorme'), show(findings)).toBe(true)
  })

  it('accepts a Spanish label in a tool, but not a selector or a class made of catalog words', () => {
    expect(found('ui/tools/drive.mjs', 'string', 'Guardar cambios')).toBe(false)
    expect(found('ui/tools/drive.mjs', 'string', '#guardar-cambios'), show(findings)).toBe(true)
  })

  it('leaves out docs and dependencies, and does not flag the English lines', () => {
    expect(findings.filter((f) => f.file.endsWith('.md') || f.file.includes('node_modules'))).toEqual([])
    const english = findings.filter((f) => /serde|English comment|language codes|the buttons|resolver|lang|english/.test(f.text))
    expect(english, show(english)).toEqual([])
  })

  it('is what an exception waives, and says when one goes stale', () => {
    const withException: Context = {
      ...plantedCtx,
      exceptions: {
        ...plantedCtx.exceptions,
        identifiers: [{ file: 'crates/x/src/lib.rs', text: 'guardar_perfil', category: 'kept-for-now', reason: 'a planted example' }],
        strings: [{ file: 'ui/src/nowhere.ts', text: 'x', category: 'kept-for-now', reason: 'a planted stale entry' }],
      },
    }
    const r = scanTree(root, withException)
    expect(r.findings.some((f) => f.text === 'guardar_perfil')).toBe(false)
    expect(r.unused).toEqual(['strings: ui/src/nowhere.ts «x»'])
  })

  it('reads a single source the same way', () => {
    expect(scanSource('a.rs', 'fn ok() {}\n// fine\n', lexicon)).toEqual([])
  })
})
