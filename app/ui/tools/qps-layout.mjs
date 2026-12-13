// The layout with the pseudo-language (translations plan §4.6, task V4): measures, with a REAL browser's layout engine, that
// nothing overlaps, is cut off or spills out of its card when every text is 40 % longer (`qps`), and compares with English and Spanish.
//
//   node tools/qps-layout.mjs [--languages es,en,qps] [--out <folder>] [--browser <path to msedge.exe or chrome.exe>]
//
// WHY NOT THE .EXE: the app build does not contain the pseudo-language (`VITE_NO_DEMO`: `src/i18n/pseudo-language.ts` is not in
// it), so the real-window matrix of `smoke.mjs` and `size-matrix.mjs` can only run `es` and `en`. This script runs the same
// check (`layout.mjs`, the one the smoke test sends to the window) in Edge or Chrome, over the mock-up served by Vite, where
// `?language=qps` turns the pseudo-language on. The engine is Chromium, like WebView2, but it is NOT the real window: it has
// no Tauri, no real fonts of the app's own CSP and no Windows text scale. A cell that fails here is worth looking at in the
// real window with `en` (the real size of the language is what counts); one that passes here is not a proof for the .exe.
//
// What it measures: the five screens at 5 widths × 3 scales (as `layout` of the smoke test), and the editor at 900-1600 px with
// the root font scaled (as `mapLayout`). A cell is bad as in the smoke test: something overlaps, is cut off or spills out of its
// card, the whole screen scrolls sideways, or (from 900 px, the window's minimum) something scrolls sideways inside its card.
// Exits with code 1 if a cell from 900 px up is bad in any language. Below 900 px it is information only: the window does not go there.
//
// It starts its own Vite server (port 5199) and its own browser (free debugging port, temporary profile) and kills both at the end.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { reviewLayout } from './layout.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const UI = join(HERE, '..')
const VITE_PORT = 5199
const WIDTHS = [600, 700, 900, 1100, 1400]
const SCALES = [1, 1.25, 1.5]
const EDITOR_WIDTHS = [900, 1000, 1100, 1150, 1200, 1280, 1400, 1600]
const MIN_WIDTH = 900
const HEIGHT = 720
const BROWSERS = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe']

function args(argv) {
  const a = { languages: ['es', 'en', 'qps'], out: join(tmpdir(), 'qps-layout'), browser: BROWSERS.find((n) => existsSync(n)) ?? null }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--languages') a.languages = argv[++i].split(',')
    else if (argv[i] === '--out') a.out = resolve(argv[++i])
    else if (argv[i] === '--browser') a.browser = resolve(argv[++i])
    else {
      console.error(`unknown argument: ${argv[i]}`)
      process.exit(2)
    }
  }
  return a
}
const ARGS = args(process.argv.slice(2))
if (!ARGS.browser) {
  console.error('neither Edge nor Chrome found: give it with --browser')
  process.exit(2)
}
mkdirSync(ARGS.out, { recursive: true })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

const freePort = () =>
  new Promise((res, rej) => {
    const s = createServer()
    s.on('error', rej)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => res(port))
    })
  })

const children = []
const temporaries = []
function killAll() {
  for (const h of children) {
    try {
      execFileSync('taskkill', ['/PID', String(h.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 15000 })
    } catch {}
  }
  for (const t of temporaries) {
    try {
      rmSync(t, { recursive: true, force: true })
    } catch {}
  }
}
process.on('SIGINT', () => {
  killAll()
  process.exit(130)
})

async function waitForUrl(url, ms = 30000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      const r = await fetch(url)
      if (r.ok) return r
    } catch {}
    await wait(200)
  }
  throw new Error(`does not answer: ${url}`)
}

/** A minimal DevTools client over WebSocket. */
async function connect(port) {
  const list = await (await waitForUrl(`http://127.0.0.1:${port}/json`)).json()
  const page = list.find((p) => p.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((res, rej) => {
    ws.onopen = res
    ws.onerror = () => rej(new Error('the WebSocket could not be opened'))
  })
  let id = 0
  const pending = new Map()
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data)
    if (d.id && pending.has(d.id)) {
      const { res, rej } = pending.get(d.id)
      pending.delete(d.id)
      if (d.error) rej(new Error(`${d.error.message}`))
      else res(d.result)
    }
  }
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const n = ++id
      pending.set(n, { res, rej })
      ws.send(JSON.stringify({ id: n, method, params }))
    })
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}\n  en: ${expr.slice(0, 200)}`)
    return r.result.value
  }
  const inPage = (fn, ...args) => evaluate(`(${fn.toString()})(...${JSON.stringify(args)})`)
  const until = async (fn, ...args) => {
    const end = Date.now() + 20000
    while (Date.now() < end) {
      if (await inPage(fn, ...args)) return
      await wait(100)
    }
    throw new Error(`did not arrive: ${fn.toString().replace(/\s+/g, ' ').slice(0, 120)}`)
  }
  return { send, evaluate, inPage, until, close: () => ws.close() }
}

async function startEnvironment() {
  const vite = spawn(process.execPath, [join(UI, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', String(VITE_PORT), '--strictPort', '--host', '127.0.0.1'], { cwd: UI, stdio: 'ignore', windowsHide: true })
  children.push(vite)
  await waitForUrl(`http://127.0.0.1:${VITE_PORT}/`)
  const profile = mkdtempSync(join(tmpdir(), 'qps-browser-'))
  temporaries.push(profile)
  const port = await freePort()
  const browser = spawn(ARGS.browser, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars=false', 'about:blank'], { stdio: 'ignore', windowsHide: true })
  children.push(browser)
  return connect(port)
}

// ------------------------------------------------------------------------------------------------ measuring

const isBad = (f) => f.overlaps + f.overflows + f.outside > 0 || f.scrollH || (f.width >= MIN_WIDTH && f.scrolling > 0)

async function measure(c) {
  const m = { boxes: 0, overlaps: 0, overflows: 0, outside: 0, scrolling: 0, scrollH: false, detail: new Set() }
  for (let i = 0; i < 2; i++) {
    const r = await c.inPage(reviewLayout, null)
    m.boxes = Math.max(m.boxes, r.boxes)
    m.overlaps = Math.max(m.overlaps, r.nOverlaps)
    m.overflows = Math.max(m.overflows, r.nOverflows)
    m.outside = Math.max(m.outside, r.nOutside)
    m.scrolling = Math.max(m.scrolling, r.nScrolling)
    m.scrollH ||= r.page.doc || r.page.main
    for (const s of r.overlaps) m.detail.add(`overlap «${s.a.text}» / «${s.b.text}»`)
    for (const d of r.overflows) m.detail.add(`does not fit «${d.text}» (${d.content} > ${d.box} px)`)
    for (const f of r.outside) m.detail.add(`outside its card «${f.text}»`)
    for (const d of r.scrolling) m.detail.add(`scrolls sideways in «${d.card}»`)
    if (i < 1) await wait(200)
  }
  return { ...m, detail: [...m.detail] }
}

async function size(c, width, scale, fontSize = null) {
  await c.send('Emulation.setDeviceMetricsOverride', { width: width, height: HEIGHT, deviceScaleFactor: scale, mobile: false })
  await c.inPage((v) => {
    const root = document.documentElement
    if (v === null) root.style.removeProperty('font-size')
    else root.style.fontSize = v
    window.dispatchEvent(new Event('resize'))
  }, fontSize)
  await wait(300)
}

/** The five screens, in the order of the sidebar. The editor and «Advanced» need a profile: the first game is opened. */
async function goTo(c, i) {
  await c.inPage((n) => document.querySelectorAll('nav button')[n].click(), i)
  await wait(400)
}

async function walk(code) {
  const c = await startEnvironment().catch((e) => {
    throw e
  })
  return { c, code }
}

async function measureLanguage(c, code) {
  await c.send('Page.enable')
  await c.send('Page.navigate', { url: `http://127.0.0.1:${VITE_PORT}/?lang=${code}` })
  await c.until(() => !!document.querySelector('nav button'))
  await wait(800)
  // Open the first game: it gives the editor and the advanced settings a profile.
  await goTo(c, 2)
  await c.until(() => document.querySelectorAll('ul[aria-label] li button').length > 0)
  await c.inPage(() => document.querySelector('ul[aria-label] li button').click())
  await c.until(() => !!document.querySelector('[data-output="Y"]'))
  const lang = await c.inPage(() => document.documentElement.lang)
  console.log(`  ${code}: <html lang> ${lang}`)
  const screens = [['Controller', 0], ['Profiles', 1], ['Games', 2], ['Editor', 3], ['Advanced', 4]]
  const result = { lang, screens: {}, editor: [] }
  for (const [name, i] of screens) {
    await goTo(c, i)
    if (name === 'Advanced') await c.inPage(() => document.querySelectorAll('details').forEach((d) => (d.open = true)))
    const rows = []
    for (const width of WIDTHS) {
      for (const scale of SCALES) {
        await size(c, width, scale)
        const t0 = Date.now()
        rows.push({ width, scale, ...(await measure(c)) })
        if (process.env.QPS_VERBOSE) console.log(`    ${code} ${name} ${width}×${scale}: ${Date.now() - t0} ms`)
      }
    }
    result.screens[name] = rows
  }
  // The editor at 900-1600 with the text scaled (what a person with a bigger font setting gets).
  await goTo(c, 3)
  for (const width of EDITOR_WIDTHS) {
    for (const scale of SCALES) {
      await size(c, width, scale, scale === 1 ? null : `${16 * scale}px`)
      result.editor.push({ width, scale, ...(await measure(c)) })
    }
  }
  await size(c, 1400, 1)
  await c.send('Emulation.clearDeviceMetricsOverride')
  return result
}

// ------------------------------------------------------------------------------------------------ run

let exitCode = 0
try {
  const { c } = await walk()
  const everything = {}
  for (const code of ARGS.languages) {
    console.log(`\n=== ${code}`)
    everything[code] = await measureLanguage(c, code)
    const expected = { qps: 'en-XA', en: 'en-US', es: 'es-ES' }[code]
    if (expected && everything[code].lang !== expected) {
      console.log(`  FAIL: <html lang> is «${everything[code].lang}», expected «${expected}»`)
      exitCode = 1
    }
    for (const [name, rows] of [...Object.entries(everything[code].screens), ['Editor (900-1600, text scaled)', everything[code].editor]]) {
      const bad = rows.filter(isBad)
      const serious = bad.filter((f) => f.width >= MIN_WIDTH)
      const measured = Math.min(...rows.map((f) => f.boxes))
      console.log(`  ${name.padEnd(30)} ${rows.length - bad.length}/${rows.length} cells ok; ${serious.length} bad from ${MIN_WIDTH} px; ${bad.length - serious.length} below (information); texts measured: ${measured}+`)
      for (const f of serious.slice(0, 4)) console.log(`      ${f.width}×${f.scale}: ${f.detail.slice(0, 3).join('; ')}`)
      if (serious.length) exitCode = 1
      if (measured < 10) {
        console.log('      FAIL: almost no text was measured (the screen did not load)')
        exitCode = 1
      }
    }
  }
  writeFileSync(join(ARGS.out, 'qps-layout.json'), JSON.stringify(everything, null, 2))
  console.log(`\nresult in ${join(ARGS.out, 'qps-layout.json')}; ${exitCode === 0 ? 'all ok' : 'THERE ARE FAILURES'}`)
  c.close()
} catch (e) {
  console.error(e?.stack ?? e)
  exitCode = 1
} finally {
  killAll()
}
process.exit(exitCode)
