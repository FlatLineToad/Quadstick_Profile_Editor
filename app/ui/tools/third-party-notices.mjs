// Writes `src/generated/third-party-notices.json`: the license notices of the third-party libraries inside the .exe, Rust
// and JavaScript, which «Credits and licenses» shows. MIT, BSD, ISC, Zlib, Unicode, Apache and MPL ask for their notice in
// every copy of the program, and the .exe is one. `npm run build` runs it first, so every .exe carries the notices of what
// it carries; if the file changes, it goes in the commit.
//
//   node tools/third-party-notices.mjs           writes the file
//   node tools/third-party-notices.mjs --check   only compares: exit code 1 if the file is out of date
//
// What goes in:
//   · the Rust crates compiled into the Windows .exe: `cargo tree` of the Tauri crate, normal dependencies only (build
//     scripts and proc-macros run while compiling and are not in the .exe);
//   · the npm packages that end up in the bundle: a release build in memory, whose modules say which ones, plus the code
//     that Vite and Rolldown add to it and the base styles that Tailwind writes into the CSS;
//   · apart, the controller firmware that `src-tauri/build.rs` embeds from `app/firmware/`: a program of its own, under
//     the GPL (`firmware/LICENSE` of the repository), with the versions read from the images themselves, and the
//     libraries linked into it (`FIRMWARE`). If the app carries no image, there is no firmware part.
// The crates of this workspace are not third-party, and the original's code (`vendor/qcm-config`) has its own notice above
// the list. The app itself goes first, with its license (`app`: since 2026-12-11 the GPL, version 3 or later, as
// `Cargo.toml` declares it), its name and version as the .exe says them, and the text of `app/LICENSE`.
//
// Each library gives the text of the license it is used under, from its own files. Where it offers a choice («MIT OR
// Apache-2.0»), the first one of `PREFERENCE` it has a text for. Apache-2.0 and MPL-2.0 are the same text for every
// library, so they go once, from `tools/licenses/`; MPL-2.0 also asks to say where its source code is. A library whose text
// is not found stops the script: nothing is invented.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const UI = resolve(fileURLToPath(new URL('..', import.meta.url)))
const WORKSPACE = resolve(UI, '..')
/** The crate that becomes the .exe, and the platform it is built for. */
const TAURI_CRATE = 'configurator'
const TARGET = 'x86_64-pc-windows-msvc'
const OUT = join(UI, 'src', 'generated', 'third-party-notices.json')
const CANONICAL = join(UI, 'tools', 'licenses')

/** The licenses the program can be used under, best first: the ones that give credit, and the shortest, go first. */
const PREFERENCE = ['MIT', 'Apache-2.0', 'BSD-3-Clause', 'BSD-2-Clause', 'ISC', 'Zlib', 'Unicode-3.0', 'MPL-2.0', '0BSD', 'MIT-0', 'CC0-1.0', 'Unlicense']
/** Licenses whose text is the same for every library: it goes once, from `tools/licenses/<id>.txt`. */
const FROM_CANONICAL = new Set(['Apache-2.0', 'MPL-2.0'])
/** Licenses that ask for nothing: the library is listed, with its text if it has one. */
const NO_NOTICE = new Set(['0BSD', 'MIT-0', 'CC0-1.0', 'Unlicense'])
/** Licenses that ask to say where the source code is (MPL-2.0 §3.2). */
const NEEDS_SOURCE = new Set(['MPL-2.0'])

/**
 * How each license's text is recognised in a library's files, on the text with its line breaks and runs of spaces made one
 * space (every file wraps it its own way). The order matters: BSD-3 before BSD-2, 0BSD before ISC.
 */
const DETECT = [
  ['Apache-2.0', /Apache License,? Version 2\.0,? January 2004/i],
  ['MIT', /Permission is hereby granted, free of charge, to any person obtaining a copy of this software/i],
  ['BSD-3-Clause', /Redistribution and use in source and binary forms.*(Neither the name|names of (its|the) contributors)/i],
  ['BSD-2-Clause', /Redistribution and use in source and binary forms/i],
  ['0BSD', /Permission to use, copy, modify, and\/or distribute this software for any purpose with or without fee is hereby granted\. THE SOFTWARE/i],
  ['ISC', /Permission to use, copy, modify, and\/?or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice/i],
  ['Zlib', /This software is provided ['‘’"]as-is['‘’"], without any express or implied/i],
  ['Unicode-3.0', /UNICODE LICENSE V3/i],
  ['MPL-2.0', /Mozilla Public License,? (Version|v\.) ?2\.0/i],
  ['Unlicense', /This is free and unencumbered software released into the public domain/i],
  ['CC0-1.0', /CC0 1\.0 Universal/i],
  // newlib's COPYING.NEWLIB: the licenses of all its sources in one file, with no SPDX identifier of its own.
  ['LicenseRef-newlib', /The newlib subdirectory is a collection of software from several sources/i],
]
const LICENSE_FILE = /^(licen[cs]e|copying|unlicense|notice)([-._].*)?$/i

/**
 * Libraries whose text is not in their own package, or says something else than their license field; `tools/licenses/
 * README.md` says where each file of that folder comes from. `library`: the files of another library of the same repository;
 * `file`: a file of `tools/licenses/`; `expression`: the license its text really is.
 */
const TEXT_FROM = {
  // Published without the file; alloc-no-stdlib, from the same repository, carries it.
  'alloc-stdlib': { library: 'alloc-no-stdlib' },
  // Its Cargo.toml says BSD-3-Clause, but the LICENSE it ships is BSD-2-Clause, word for word: it goes as what it is.
  deunicode: { expression: 'BSD-2-Clause' },
  // Published without the file: their repository's.
  'ts-rs': { file: 'repository/ts-rs.txt' },
  'webview2-com': { file: 'repository/webview2-rs.txt' },
  'webview2-com-sys': { file: 'repository/webview2-rs.txt' },
  'react-remove-scroll-bar': { file: 'repository/react-remove-scroll-bar.txt' },
  // Its LICENSE.md goes on with the licenses of the libraries inside Vite's own tools (97 KB); only Vite's code reaches the
  // bundle (the modulepreload polyfill), so only its first section.
  vite: { until: '# Licenses of bundled dependencies' },
  // One file with both licenses; it is used under MIT, so the Apache text that follows is left out (it goes once anyway).
  chrono: { until: '[2]: <http://www.apache.org/licenses/LICENSE-2.0>' },
}

/**
 * Code that a library puts into the .exe and that is not its own, by `name@version` of the library. A new version of it
 * stops the script, so that what it carries is looked at again.
 */
const CARRIED_BY = {
  // On Windows, `webview2-com-sys` links Microsoft's WebView2 loader into the .exe (`WebView2LoaderStatic.lib`, from the
  // WebView2 SDK 1.0.3650.58, says its CHANGELOG.md), whose license asks for its notice with the binary.
  'webview2-com-sys': {
    version: '0.39.1',
    carries: { name: 'Microsoft WebView2 SDK (WebView2LoaderStatic)', version: '1.0.3650.58', expression: 'BSD-3-Clause', file: 'repository/microsoft-webview2-sdk.txt' },
  },
}

/** The firmware images `src-tauri/build.rs` puts into the .exe; the firmware's license, and its README, whose «License»
 *  section holds the notice, in its first fenced block. */
const FIRMWARE_DIR = join(WORKSPACE, 'firmware')
const FIRMWARE_LICENSE = join(WORKSPACE, '..', 'firmware', 'LICENSE')
const FIRMWARE_README = join(WORKSPACE, '..', 'firmware', 'README.md')

/**
 * The controller firmware. `source`, where its source code is: empty while the repository is private (`app/CREDITS.md`).
 * `libraries`: what each image links besides
 * its own code, read from the linker map of firmware B 0.3.3 (rev05b) on 2026-12-11: the pico-sdk, TinyUSB (inside the
 * pico-sdk), the pico-sdk's printf, which is Marco Paland's, and the C library of the compiler, newlib 4.4.0 (Arm GNU
 * Toolchain 14.2.Rel1); libgcc goes without a notice (GCC Runtime Library Exception). Their texts, in
 * `tools/licenses/firmware/` (`tools/licenses/README.md`). The images say which pico-sdk built them: another one than
 * `picoSdk` stops the script, so that what they carry is looked at again.
 */
const FIRMWARE = {
  license: 'GPL-3.0-or-later',
  source: '',
  picoSdk: '2.1.1',
  libraries: [
    { name: 'pico-sdk', version: '2.1.1', expression: 'BSD-3-Clause', file: 'firmware/pico-sdk.txt' },
    { name: 'TinyUSB', version: '0.18.0', expression: 'MIT', file: 'firmware/tinyusb.txt' },
    { name: 'printf by Marco Paland, in pico-sdk', version: '2.1.1', expression: 'MIT', file: 'firmware/pico-printf.txt' },
    { name: 'newlib', version: '4.4.0', expression: 'LicenseRef-newlib', file: 'firmware/newlib.txt' },
  ],
}

const problems = []

// ---------------------------------------------------------------------------------------------------------- the libraries

function cargo(args) {
  return execFileSync('cargo', args, { cwd: WORKSPACE, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] })
}

/** The crates.io crates compiled into the .exe. */
function rustLibraries() {
  const tree = cargo(['tree', '--locked', '-p', TAURI_CRATE, '--target', TARGET, '-e', 'normal,no-proc-macro', '--prefix', 'none', '--format', '{p}'])
  const wanted = new Set()
  for (const line of tree.split(/\r?\n/)) {
    const p = line.replace(/ \(\*\)$/, '').trim()
    // Empty, or a crate of this workspace: those carry their path in brackets.
    if (!p || p.includes('(')) continue
    const m = p.match(/^(\S+) v(\S+)$/)
    if (!m) throw new Error(`cargo tree: a line it does not understand: «${line}»`)
    wanted.add(`${m[1]}@${m[2]}`)
  }
  const meta = JSON.parse(cargo(['metadata', '--locked', '--format-version', '1', '--filter-platform', TARGET]))
  const crates = meta.packages
    .filter((p) => p.source && wanted.has(`${p.name}@${p.version}`))
    .map((p) => {
      const dir = dirname(p.manifest_path)
      return {
        name: p.name,
        version: p.version,
        expression: p.license ?? '',
        dir,
        extraFile: p.license_file ? resolve(dir, p.license_file) : null,
        source: `crates.io/crates/${p.name}/${p.version}`,
      }
    })
  if (crates.length !== wanted.size) {
    const found = new Set(crates.map((c) => `${c.name}@${c.version}`))
    throw new Error(`cargo metadata does not have: ${[...wanted].filter((w) => !found.has(w)).join(', ')}`)
  }
  return crates
}

/** Where an npm package is installed: in `ui/node_modules`, or inside Vite's own folder. */
function packageDir(name) {
  for (const base of [join(UI, 'node_modules'), join(UI, 'node_modules', 'vite', 'node_modules')]) {
    const dir = join(base, ...name.split('/'))
    if (existsSync(join(dir, 'package.json'))) return dir
  }
  throw new Error(`npm package «${name}» is not installed (npm ci)`)
}

/** Modules of the bundle that are no file, and the package whose code they are. */
const VIRTUAL = { rolldown: 'rolldown', vite: 'vite' }

/** The npm packages whose code ends up in the bundle, from a release build in memory. */
async function npmLibraries() {
  const { build } = await import('vite')
  // The notices themselves are not built: the build has to work before the file exists.
  const STUB = '\0third-party-notices'
  const result = await build({
    root: UI,
    mode: 'release',
    logLevel: 'silent',
    build: { write: false },
    plugins: [
      {
        name: 'third-party-notices:stub',
        enforce: 'pre',
        resolveId: (source) => (source.includes('third-party-notices.json') ? STUB : null),
        load: (id) => (id === STUB ? 'export default "{\\"groups\\":[]}"' : null),
      },
    ],
  })
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => r.output)
  const dirs = new Set()
  const inside = WORKSPACE.split('\\').join('/').toLowerCase() + '/'
  for (const out of outputs) {
    if (out.type === 'chunk') {
      for (const raw of out.moduleIds) {
        const id = raw.split('\\').join('/')
        if (id === STUB) continue
        if (id.startsWith('\0')) {
          const name = VIRTUAL[id.slice(1).split('/')[0]]
          if (!name) throw new Error(`the bundle has a module that is no file, «${id.slice(1)}»: add to VIRTUAL which package it comes from`)
          dirs.add(packageDir(name))
          continue
        }
        const m = id.match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//)
        if (m) dirs.add(resolve(m[1]))
        else if (!id.toLowerCase().startsWith(inside)) throw new Error(`the bundle has a module outside the app: «${raw}»`)
      }
    } else if (out.fileName.endsWith('.css')) {
      // Tailwind writes its base styles into the CSS, and its notice with them; any other notice in the CSS is new.
      for (const [, banner] of String(out.source).matchAll(/\/\*!\s*([\s\S]*?)\*\//g)) {
        if (/^tailwindcss v/.test(banner)) dirs.add(packageDir('tailwindcss'))
        else throw new Error(`the CSS carries a notice nobody has looked at: «${banner.trim()}»`)
      }
    }
  }
  return [...dirs].map((dir) => {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    const expression =
      typeof pkg.license === 'string'
        ? pkg.license
        : (pkg.license?.type ?? (pkg.licenses ?? []).map((l) => l.type ?? l).join(' OR '))
    return { name: pkg.name, version: pkg.version, expression, dir, extraFile: null, source: `npmjs.com/package/${pkg.name}/v/${pkg.version}` }
  })
}

// ------------------------------------------------------------------------------------------------------------ the licenses

/** A license expression («MIT OR Apache-2.0», «(A OR B) AND C»; the old «MIT/Apache-2.0» too) as a tree. */
function parseExpression(expression) {
  const tokens = expression
    .replace(/\//g, ' OR ')
    .replace(/([()])/g, ' $1 ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  let i = 0
  const fail = (what) => {
    throw new Error(`license «${expression}»: ${what}`)
  }
  const atom = () => {
    const t = tokens[i++]
    if (t === '(') {
      const e = or()
      if (tokens[i++] !== ')') fail('a bracket is not closed')
      return e
    }
    if (!t || ['AND', 'OR', 'WITH', ')'].includes(t)) fail(`«${t ?? 'nothing'}» where a license should be`)
    if (tokens[i] === 'WITH') fail('exceptions (WITH) are not handled yet')
    return t
  }
  const and = () => {
    const all = [atom()]
    while (tokens[i] === 'AND') i++, all.push(atom())
    return all.length === 1 ? all[0] : { and: all }
  }
  const or = () => {
    const alternatives = [and()]
    while (tokens[i] === 'OR') i++, alternatives.push(and())
    return alternatives.length === 1 ? alternatives[0] : { or: alternatives }
  }
  if (!tokens.length) fail('empty')
  const tree = or()
  if (i !== tokens.length) fail(`«${tokens[i]}» left over`)
  return tree
}

const rank = (ids) => Math.max(...ids.map((id) => (PREFERENCE.includes(id) ? PREFERENCE.indexOf(id) : 99)))

/** The licenses the library is used under: every one of an AND, the best one of an OR that `usable` accepts. */
function choose(node, usable) {
  if (typeof node === 'string') return usable(node) ? [node] : null
  if (node.and) {
    const parts = node.and.map((n) => choose(n, usable))
    return parts.some((p) => !p) ? null : [...new Set(parts.flat())]
  }
  const options = node.or.map((n) => choose(n, usable)).filter(Boolean)
  return options.sort((a, b) => rank(a) - rank(b))[0] ?? null
}

/** A text as it is shown: without the byte-order mark, the CR, the spaces at the end of a line and the blank lines around. */
const clean = (text) =>
  text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .trim()

/** The license files in a folder. */
const licenseFilesIn = (dir) =>
  readdirSync(dir)
    .filter((n) => LICENSE_FILE.test(n) && statSync(join(dir, n)).isFile())
    .map((n) => join(dir, n))

/** The license files of a library, with the licenses each one holds. */
function filesOf(library, all) {
  const from = TEXT_FROM[library.name] ?? {}
  const paths = library.dir ? licenseFilesIn(library.dir) : []
  if (library.extraFile && existsSync(library.extraFile) && !paths.includes(library.extraFile)) paths.push(library.extraFile)
  if (from.library) {
    const other = all.find((l) => l.name === from.library)
    if (!other) throw new Error(`TEXT_FROM: ${library.name} takes its text from ${from.library}, which is not among the libraries`)
    paths.push(...licenseFilesIn(other.dir))
  }
  if (from.file) paths.push(join(CANONICAL, from.file))
  return paths.sort().map((path) => {
    let text = clean(readFileSync(path, 'utf8'))
    if (from.until && path.startsWith(library.dir ?? '\0')) {
      const end = text.indexOf(from.until)
      if (end < 0) throw new Error(`TEXT_FROM: «${from.until}» is no longer in ${path}: look at the file again`)
      text = clean(text.slice(0, end))
    }
    const flat = text.replace(/\s+/g, ' ')
    const found = []
    for (const [id, regex] of DETECT) {
      if (!regex.test(flat)) continue
      // A BSD-3 text also matches BSD-2's words, and 0BSD's ISC's beginning: the first one found wins.
      if ((id === 'BSD-2-Clause' && found.includes('BSD-3-Clause')) || (id === 'ISC' && found.includes('0BSD'))) continue
      found.push(id)
    }
    return { path, name: path.split(/[\\/]/).pop(), text, licenses: found, notice: /^notice/i.test(path.split(/[\\/]/).pop()) }
  })
}

const canonical = new Map()
function canonicalText(id) {
  if (!canonical.has(id)) canonical.set(id, clean(readFileSync(join(CANONICAL, `${id}.txt`), 'utf8')))
  return canonical.get(id)
}

// ----------------------------------------------------------------------------------------------------------- the firmware

/** UF2 (github.com/microsoft/uf2): 512-byte blocks, each with its target address and up to 476 bytes of it. */
const UF2 = { start0: 0x0a324655, start1: 0x9e5d5157, end: 0x0ab16f30, notMainFlash: 0x1 }
/** The binary info of a pico-sdk image (`pico/binary_info/defs.h` and `structure.h`, pico-sdk 2.1.1): the program name
 *  and the pico-sdk that built it. */
const BI = { start: 0x7188ebf2, end: 0xe71aa390, idAndString: 6, tagRP: 0x5052, name: 0x02031c86, sdk: 0x5360b3ab }
/** picobin (`boot/picobin.h` of the pico-sdk): the block markers and the `VERSION` and `LAST` items. */
const PICOBIN = { start: 0xffffded3, end: 0xab123579, version: 0x48, last: 0xff }

/** The images the .exe carries, as `build.rs` chooses them (`src-tauri/firmware_files.rs`): of each board, A and B, only
 *  when its table, A and B are all there. The table carries no program. */
function firmwareImages() {
  if (!existsSync(FIRMWARE_DIR)) return []
  const kinds = new Map()
  for (const name of readdirSync(FIRMWARE_DIR)) {
    const m = name.match(/^quad_(pt|a|b)_([A-Za-z0-9]+)\.uf2$/)
    if (!m) continue
    if (!kinds.has(m[2])) kinds.set(m[2], new Set())
    kinds.get(m[2]).add(m[1])
  }
  return [...kinds]
    .filter(([, have]) => have.size === 3)
    .flatMap(([board]) => ['a', 'b'].map((kind) => join(FIRMWARE_DIR, `quad_${kind}_${board}.uf2`)))
}

/**
 * What an image says of itself: its program name and the pico-sdk that built it (binary info), and its version (the
 * `VERSION` item of its `IMAGE_DEF` block, `MAJOR.(MINOR * 100 + PATCH)`), read as the app reads it
 * (`crates/protocol/src/uf2.rs`).
 */
function imageInfo(path) {
  const file = readFileSync(path)
  const where = path.slice(WORKSPACE.length + 1).replaceAll('\\', '/')
  if (!file.length || file.length % 512) throw new Error(`${where}: not a UF2 file`)
  const pieces = []
  for (let at = 0; at < file.length; at += 512) {
    if (file.readUInt32LE(at) !== UF2.start0 || file.readUInt32LE(at + 4) !== UF2.start1 || file.readUInt32LE(at + 508) !== UF2.end) {
      throw new Error(`${where}: block ${at / 512} is not a UF2 block`)
    }
    if (file.readUInt32LE(at + 8) & UF2.notMainFlash) continue
    pieces.push({ addr: file.readUInt32LE(at + 12), data: file.subarray(at + 32, at + 32 + file.readUInt32LE(at + 16)) })
  }
  // The image as it goes into flash, from the address of its first block; a gap stays erased.
  pieces.sort((a, b) => a.addr - b.addr)
  const base = pieces[0].addr
  const image = Buffer.alloc(pieces.at(-1).addr + pieces.at(-1).data.length - base, 0xff)
  for (const p of pieces) p.data.copy(image, p.addr - base)
  const u32 = (at) => (at >= 0 && at + 4 <= image.length ? image.readUInt32LE(at) : null)

  // Binary info. Its pointers hold runtime addresses; what is copied to RAM at start-up is found in the image through the
  // header's address mapping table.
  let header = -1
  for (let at = 0; header < 0 && at + 20 <= image.length; at += 4) if (u32(at) === BI.start && u32(at + 16) === BI.end) header = at
  if (header < 0) throw new Error(`${where}: it has no binary info`)
  const mapping = []
  for (let at = u32(header + 12) - base; u32(at); at += 12) mapping.push({ source: u32(at), from: u32(at + 4), to: u32(at + 8) })
  const offset = (addr) => {
    const m = mapping.find((x) => addr >= x.from && addr < x.to)
    const at = (m ? m.source + (addr - m.from) : addr) - base
    if (at < 0 || at >= image.length) throw new Error(`${where}: its binary info points outside the image (0x${addr.toString(16)})`)
    return at
  }
  const info = {}
  for (let at = offset(u32(header + 4)); at < offset(u32(header + 8)); at += 4) {
    const entry = offset(u32(at))
    if (image.readUInt16LE(entry) !== BI.idAndString || image.readUInt16LE(entry + 2) !== BI.tagRP) continue
    const key = { [BI.name]: 'name', [BI.sdk]: 'sdk' }[u32(entry + 4)]
    if (key) {
      const text = offset(u32(entry + 8))
      info[key] = image.toString('latin1', text, image.indexOf(0, text))
    }
  }

  // The version: the first picobin block that ends as it should (its `LAST` item, the link word and the end marker).
  const blockVersion = (start) => {
    let version = null
    for (let at = start, n = 0; n < 64 && at + 4 <= image.length; n++) {
      const kind = image[at]
      const words = kind & 0x80 ? image.readUInt16LE(at + 1) : image[at + 1]
      if (kind === PICOBIN.last) return u32(at + 8) === PICOBIN.end ? version : null
      if (!words) return null
      if (kind === PICOBIN.version && words >= 2) {
        const word = u32(at + 4)
        version = `${word >>> 16}.${Math.floor((word & 0xffff) / 100)}.${(word & 0xffff) % 100}`
      }
      at += 4 * words
    }
    return null
  }
  for (let at = 0; !info.version && at + 4 <= image.length; at += 4) if (u32(at) === PICOBIN.start) info.version = blockVersion(at + 4)

  for (const key of ['name', 'sdk', 'version']) if (!info[key]) throw new Error(`${where}: it does not say its ${key}`)
  return { where, ...info }
}

// ------------------------------------------------------------------------------------------------------------ the notices

/** Adds a library to `groups`: one entry per distinct license text, with the libraries that use it. */
function addToGroup(groups, license, text, library) {
  const key = `${license}\n${text.replace(/\s+/g, ' ')}`
  if (!groups.has(key)) groups.set(key, { license, text, packages: [] })
  const entry = { name: library.name, version: library.version }
  if (NEEDS_SOURCE.has(license)) entry.source = library.source
  const list = groups.get(key).packages
  if (!list.some((p) => p.name === entry.name && p.version === entry.version)) list.push(entry)
}

function noticesOf(library, all, groups) {
  const files = filesOf(library, all)
  let tree
  try {
    tree = parseExpression(TEXT_FROM[library.name]?.expression ?? library.expression)
  } catch (e) {
    problems.push(`${library.name} ${library.version}: ${e.message}`)
    return
  }
  const textFor = (id) => {
    // The file with only this license first (LICENSE-MIT before a LICENSE with two), then by name.
    const own = files.filter((f) => f.licenses.includes(id)).sort((a, b) => a.licenses.length - b.licenses.length)
    return own[0]?.text ?? null
  }
  const usable = (id) => FROM_CANONICAL.has(id) || NO_NOTICE.has(id) || textFor(id) !== null
  const chosen = choose(tree, usable)
  if (!chosen) {
    const seen = files.map((f) => `${f.name} (${f.licenses.join(', ') || 'not recognised'})`).join('; ') || 'no license file'
    problems.push(`${library.name} ${library.version} («${library.expression}»): no text for it; files: ${seen}`)
    return
  }
  for (const id of chosen) {
    if (FROM_CANONICAL.has(id)) addToGroup(groups, id, canonicalText(id), library)
    else addToGroup(groups, id, textFor(id) ?? '', library)
  }
  // Apache-2.0 §4(d): the NOTICE file goes with the program. The others' too: it costs nothing.
  for (const f of files) if (f.notice && f.text) addToGroup(groups, 'NOTICE', f.text, library)
}

const order = (license) => (license === 'NOTICE' ? 98 : PREFERENCE.includes(license) ? PREFERENCE.indexOf(license) : 97)
const byName = (a, b) => a.name.localeCompare(b.name, 'en') || a.version.localeCompare(b.version, 'en')
/** The groups in the order the dialog shows them: by license as `PREFERENCE` ranks them, then by their first library. */
const sortGroups = (groups) =>
  [...groups.values()]
    .map((g) => ({ ...g, packages: g.packages.sort(byName) }))
    .sort((a, b) => order(a.license) - order(b.license) || a.license.localeCompare(b.license, 'en') || a.packages[0].name.localeCompare(b.packages[0].name, 'en'))
    .map(({ license, packages, text }) => ({ license, packages, text }))

/** The notice of the firmware: the first ```text block of the «License» section of `firmware/README.md`. */
function firmwareNotice() {
  const readme = readFileSync(FIRMWARE_README, 'utf8').replace(/\r\n?/g, '\n')
  const block = readme
    .split(/^## /m)
    .find((section) => section.startsWith('License\n'))
    ?.match(/^```text\n([\s\S]*?)\n```$/m)
  if (!block) throw new Error('firmware/README.md: its «License» section has no ```text block with the notice')
  return clean(block[1])
}

/** The app itself: its license as `Cargo.toml` declares it for the workspace, its name and version as the .exe says
 *  them (`src-tauri/tauri.conf.json`), and the text of `app/LICENSE`. The GPL asks a program with a user interface to
 *  show its notice and how to see the license: «Credits and licenses» shows both first. */
function appPart() {
  // The `license` line of the `[workspace.package]` table: no other table starts before it.
  const license = readFileSync(join(WORKSPACE, 'Cargo.toml'), 'utf8')
    .replace(/\r\n?/g, '\n')
    .match(/^\[workspace\.package\]\n(?:(?!\[).*\n)*?license = "([^"]+)"$/m)?.[1]
  if (!license) throw new Error('Cargo.toml: [workspace.package] declares no license')
  const tauri = JSON.parse(readFileSync(join(WORKSPACE, 'src-tauri', 'tauri.conf.json'), 'utf8'))
  return { license, name: tauri.productName, version: tauri.version, text: clean(readFileSync(join(WORKSPACE, 'LICENSE'), 'utf8')) }
}

/** The firmware part: its notice, its license, the programs the images say they are and the notices of what they link. */
function firmwarePart() {
  const images = firmwareImages().map(imageInfo)
  if (!images.length) return null
  for (const image of images) {
    if (image.sdk !== FIRMWARE.picoSdk) {
      problems.push(`${image.where} was built with pico-sdk ${image.sdk} (FIRMWARE knows ${FIRMWARE.picoSdk}): check what it links and update FIRMWARE and tools/licenses/firmware/`)
    }
  }
  const programs = [...new Map(images.map((i) => [`${i.name}@${i.version}`, { name: i.name, version: i.version }])).values()]
    .sort(byName)
    .map((p) => (FIRMWARE.source ? { ...p, source: FIRMWARE.source } : p))
  const linked = FIRMWARE.libraries.map((l) => ({ ...l, dir: null, extraFile: join(CANONICAL, l.file), source: '' }))
  const groups = new Map()
  for (const library of linked) noticesOf(library, linked, groups)
  return {
    license: FIRMWARE.license,
    notice: firmwareNotice(),
    programs,
    text: clean(readFileSync(FIRMWARE_LICENSE, 'utf8')),
    libraries: linked.length,
    groups: sortGroups(groups),
  }
}

const libraries = [...rustLibraries(), ...(await npmLibraries())]
for (const library of [...libraries]) {
  const carried = CARRIED_BY[library.name]
  if (!carried) continue
  if (carried.version !== library.version) {
    problems.push(`${library.name} is now ${library.version} (CARRIED_BY knows ${carried.version}): check what it puts into the .exe and update CARRIED_BY and tools/licenses/`)
    continue
  }
  const c = carried.carries
  libraries.push({ name: c.name, version: c.version, expression: c.expression, dir: null, extraFile: join(CANONICAL, c.file), source: '' })
}
const groups = new Map()
for (const library of libraries) noticesOf(library, libraries, groups)
const firmware = firmwarePart()
const app = appPart()
if (problems.length) {
  console.error(`Third-party notices: ${problems.length} problems:\n  ${problems.join('\n  ')}`)
  process.exit(1)
}

const data = {
  generatedBy: 'tools/third-party-notices.mjs: do not edit by hand',
  app,
  libraries: new Set(libraries.map((l) => `${l.name}@${l.version}`)).size,
  groups: sortGroups(groups),
  firmware,
}
const json = `${JSON.stringify(data, null, 2)}\n`

const relative = OUT.slice(UI.length + 1).split('\\').join('/')
const before = existsSync(OUT) ? readFileSync(OUT, 'utf8') : ''
if (process.argv.includes('--check')) {
  if (before !== json) {
    console.error(`Third-party notices: ${relative} is out of date. Run: node tools/third-party-notices.mjs`)
    process.exit(1)
  }
  console.log(`Third-party notices: ${relative} is up to date (${data.libraries} libraries).`)
} else {
  mkdirSync(dirname(OUT), { recursive: true })
  writeFileSync(OUT, json)
  const changed = before === json ? 'unchanged' : 'CHANGED: it goes in the commit'
  const fw = firmware ? `; firmware ${firmware.programs.map((p) => `${p.name} ${p.version}`).join(', ')} with ${firmware.libraries} libraries` : '; no firmware'
  console.log(`Third-party notices: ${data.libraries} libraries, ${data.groups.length} texts${fw}, ${Math.round(json.length / 1024)} KiB; ${relative} ${changed}.`)
}
