// Writes the README section that explains every behavior (the «Function» column of a row), from the same texts and
// drawings as the app's guide (the «?» next to the «Behavior» selector, `src/components/BehaviorGuide.tsx`): the texts come
// from the catalog (`functions.guide` of `src/i18n/catalogs/<lang>.ts`) and the drawings from what the firmware engine did
// (`src/data/behavior-timelines.json`, through `src/logic/behavior-guide.ts`). The app's texts are the source; the README
// is never edited by hand between its markers.
//
//   node tools/behaviors-doc.mjs --lang <language> --readme <README file> --svg <drawings folder> [--check]
//
// Here the guide is in the English README at the root of the repository, with its drawings in `docs/behaviors/`.
//
// It replaces what is between `<!-- behaviors:start -->` and `<!-- behaviors:end -->` in the README, and writes one SVG per
// behavior into the `--svg` folder, linked from the README by a relative path. With `--check` it writes nothing and exits
// with 1 if the README section or any drawing would change (and says which), so a test can catch a stale README.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'
import { loadCatalogs } from './catalogs.mjs'

const LANGS = ['es', 'en', 'ca']
const START = '<!-- behaviors:start -->'
const END = '<!-- behaviors:end -->'
const LOGIC = fileURLToPath(new URL('../src/logic/', import.meta.url))

/** The arguments: `--lang`, `--readme`, `--svg` and `--check`. Throws with a usage line if something is missing. */
export function parseArgs(argv) {
  const args = { lang: '', readme: '', svg: '', check: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--check') args.check = true
    else if (a === '--lang' || a === '--readme' || a === '--svg') args[a.slice(2)] = argv[++i] ?? ''
    else throw new Error(`unknown argument: ${a}`)
  }
  if (!LANGS.includes(args.lang) || !args.readme || !args.svg)
    throw new Error(`usage: node tools/behaviors-doc.mjs --lang ${LANGS.join('|')} --readme <file> --svg <folder> [--check]`)
  return args
}

/** The guide's logic (`behavior-guide.ts`) and the table of functions (`behaviors.ts`), bundled for Node like the catalogs. */
async function loadLogic() {
  const out = mkdtempSync(join(tmpdir(), 'behaviors-doc-'))
  try {
    const result = {}
    for (const name of ['behavior-guide', 'behaviors']) {
      const bundle = await rolldown({ input: join(LOGIC, `${name}.ts`), logLevel: 'silent' })
      await bundle.write({ dir: join(out, name), format: 'esm', entryFileNames: 'module.mjs' })
      await bundle.close()
      Object.assign(result, await import(pathToFileURL(join(out, name, 'module.mjs')).href))
    }
    return result
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const num = (n) => String(Math.round(n * 100) / 100)

// The drawing's geometry, in pixels: a column of labels, then the tracks, as wide as the README usually shows an image.
const W = 640
const PAD = 8
const X0 = 128
const X1 = W - PAD
const ROW = 14
const RAMP = 28

/**
 * One behavior's drawing as a standalone SVG: the same rows as the app's (`BehaviorTimeline.tsx`), with its labels as text
 * and its colors from the app's palette, light or dark as the reader's system.
 */
export function svgOf(fn, t, logic) {
  const { timelineOf, stretches, isRamp, rampPoints, SECONDS, LENGTH_MS } = logic
  const timeline = timelineOf(fn)
  const name = t.functions.names[fn]
  const alt = t.functions.guideTimeline(name, t.functions.guide[fn].drawing)
  const level = fn === 'greater_than' || fn === 'less_than' ? (timeline.params[0] ?? undefined) : undefined
  const body = []
  let y = PAD

  const track = (row, cls, withLevel) => {
    const ramp = isRamp(row)
    const h = ramp ? RAMP : ROW
    const sx = (X1 - X0) / row.length
    if (ramp) {
      const points = rampPoints(row, h)
        .split(' ')
        .map((p) => {
          const [px, py] = p.split(',').map(Number)
          return `${num(X0 + px * sx)},${num(y + py)}`
        })
        .join(' ')
      body.push(`<polygon class="${cls} ramp" points="${points}"/>`)
      if (withLevel !== undefined) {
        const ly = num(y + h - (withLevel / 100) * h)
        body.push(`<line class="line" x1="${X0}" y1="${ly}" x2="${X1}" y2="${ly}" stroke-dasharray="4 3"/>`)
      }
    } else {
      for (const [a, b] of stretches(row))
        body.push(`<rect class="${cls}" x="${num(X0 + a * sx)}" y="${y}" width="${num((b - a) * sx)}" height="${h}"/>`)
    }
    body.push(`<line class="line" x1="${X0}" y1="${y + h}" x2="${X1}" y2="${y + h}"/>`)
    return h
  }
  const row = (label, strong, values, cls, withLevel) => {
    const h = isRamp(values) ? RAMP : ROW
    body.push(`<text class="${strong ? 'text strong' : 'text muted'}" x="${PAD}" y="${num(y + h / 2 + 4)}">${xml(label)}</text>`)
    y += track(values, cls, withLevel) + 6
  }

  timeline.scenarios.forEach((s, i) => {
    if (i > 0) y += 6
    body.push(`<text class="text strong" x="${PAD}" y="${y + 12}">${xml(t.functions.guideScenarios[s.name])}</text>`)
    y += 18
    row(t.functions.guideGesture, false, s.gesture, 'gesture', level)
    if (fn === 'force_off') row(t.functions.guideOthers, false, s.output.map(() => 1), 'gesture')
    row(t.functions.guideOutput, true, s.output, 'output')
  })
  for (const sec of SECONDS) {
    const x = X0 + ((sec * 1000) / LENGTH_MS) * (X1 - X0)
    const anchor = sec === 0 ? 'start' : x >= X1 ? 'end' : 'middle'
    body.push(`<line class="line" x1="${num(x)}" y1="${y - 2}" x2="${num(x)}" y2="${y + 2}"/>`)
    body.push(`<text class="text muted" x="${num(x)}" y="${y + 15}" text-anchor="${anchor}">${xml(t.functions.guideSeconds(sec))}</text>`)
  }
  y += 18 + PAD

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${y}" viewBox="0 0 ${W} ${y}" role="img" aria-labelledby="title">`,
    `<title id="title">${xml(alt)}</title>`,
    '<style>',
    '.text { font: 12px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; fill: #1b1c1e; }',
    '.muted { fill: #53575e; }',
    '.strong { font-weight: 600; }',
    '.gesture { fill: #53575e; }',
    '.ramp { fill-opacity: 0.6; }',
    '.output { fill: #0d6b62; }',
    '.line { stroke: #1b1c1e; stroke-width: 1; }',
    '@media (prefers-color-scheme: dark) {',
    '  .text { fill: #ebe9e4; }',
    '  .muted, .gesture { fill: #a9adb4; }',
    '  .output { fill: #4fc3b4; }',
    '  .line { stroke: #ebe9e4; }',
    '}',
    '</style>',
    ...body,
    '</svg>',
    '',
  ].join('\n')
}

/** The README section, between its markers (included), in the README's own line endings. */
export function sectionOf(t, logic, imageDir) {
  const { FUNCTIONS, unitsOf } = logic
  const f = t.functions
  const lines = [START, '<!-- Generated by app/ui/tools/behaviors-doc.mjs from the app texts (functions.guide): do not edit by hand. -->', '']
  lines.push(`## ${f.guideTitle}`, '', f.guideIntro, '')
  for (const def of FUNCTIONS) {
    const fn = def.name
    const entry = f.guide[fn]
    lines.push(`### ${f.names[fn]}`, '', entry.what, '')
    if (fn === 'toggle') lines.push(f.toggleTwice, '')
    lines.push(`**${f.guideWhen}:** ${entry.when}`, '', `**${f.guideExample}:** ${entry.example}`, '')
    if (def.params === 0) lines.push(`**${f.guideSettings}:** ${f.guideNoSettings}`, '')
    else {
      lines.push(`**${f.guideSettings}:**`, '')
      for (let i = 0; i < def.params; i++) {
        const unit = unitsOf(fn)[i] ?? ''
        const unitText = unit === '' ? '' : (t.sensitivity.units[unit] ?? '')
        lines.push(`- **${f.params[fn][i]}:** ${entry.params[i]} ${f.guideDefault(String(def.defaults[i]), unitText)}`)
      }
      lines.push('')
    }
    lines.push(`![${f.guideTimeline(f.names[fn], entry.drawing)}](${imageDir}/${fn}.svg)`, '')
  }
  lines.push(END)
  return lines.join('\n')
}

/** What the run would leave: the README's new text and each drawing, with what differs from what is there now. */
export async function plan({ lang, readme, svg }) {
  const [catalogs, logic] = await Promise.all([loadCatalogs([lang]), loadLogic()])
  const t = catalogs[lang]
  const readmePath = resolve(readme)
  const svgDir = resolve(svg)
  const before = readFileSync(readmePath, 'utf8')
  const start = before.indexOf(START)
  const end = before.indexOf(END)
  if (start < 0 || end < start) throw new Error(`${readme}: the markers ${START} and ${END} are missing or out of order`)
  const eol = before.includes('\r\n') ? '\r\n' : '\n'
  const imageDir = relative(dirname(readmePath), svgDir).split('\\').join('/') || '.'
  const section = sectionOf(t, logic, imageDir).split('\n').join(eol)
  const after = before.slice(0, start) + section + before.slice(end + END.length)
  const files = [{ path: readmePath, text: after, current: before }]
  for (const def of logic.FUNCTIONS) {
    const path = join(svgDir, `${def.name}.svg`)
    files.push({ path, text: svgOf(def.name, t, logic), current: existsSync(path) ? readFileSync(path, 'utf8') : null })
  }
  return files
}

async function main() {
  let args
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (e) {
    console.error(e.message)
    process.exit(2)
  }
  let files
  try {
    files = await plan(args)
  } catch (e) {
    console.error(e.message)
    process.exit(2)
  }
  const stale = files.filter((f) => f.text !== f.current)
  if (args.check) {
    for (const f of stale) console.error(`out of date: ${f.path}`)
    if (stale.length > 0) console.error(`run: node tools/behaviors-doc.mjs --lang ${args.lang} --readme ${args.readme} --svg ${args.svg}`)
    process.exit(stale.length > 0 ? 1 : 0)
  }
  for (const f of stale) {
    mkdirSync(dirname(f.path), { recursive: true })
    writeFileSync(f.path, f.text)
    console.log(`written: ${f.path}`)
  }
  if (stale.length === 0) console.log('nothing to change')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
