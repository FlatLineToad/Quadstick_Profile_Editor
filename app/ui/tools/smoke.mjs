// Smoke test of the real window: starts `qpe.exe`, drives it through the DevTools protocol
// (WebView2 accepts `--remote-debugging-port` in the environment variable
// WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS) and walks through the essentials with real mouse clicks.
//
//   node tools/smoke.mjs [--exe <path>] [--real] [--games <n>] [--captures <folder>]
//                              [--port <n>] [--only dialogs|layout|map|keyboard|folder|notices|silent|block|advanced|sensitivity|slots|details|english|rev05b|modes|review|firmware|migration|restore|sheet] [--keep]
//
// - Without `--real`, it starts the exe with `--simulated` (simulated controller + demo signal) and walks through
//   the whole flow: screens, Steam games on this PC, opening a game (the editor opens on the mouthpiece drawing; each step
//   that needs the Xbox controller drawing asks for it), choosing a gesture, saving
//   (with the confirmation if the controller already had another profile), the log with 60 lines, the system
//   dialogs, the layout at all widths and scales, the warning on closing with changes and the clean
//   exit. Then it starts it again to test changing the profiles folder, two more times
//   to see what the folder section says about a saved choice that cannot be used (damaged settings,
//   or covered by `--profiles`), one more to check that the window does not stay waiting for
//   a device that does not answer (see `silentControllerTest`), another for the block at the top of the editor that
//   says where the profile stands relative to the controller, with a very long game name (`onControllerBlockTest`), and
//   another for the "Avanzado" screen, which belongs to the open profile (`advancedTest`): the empty state with no profile, the header
//   and the first group in view, typing with the keyboard (and holding an arrow: a single command), the "unsaved" state, a command
//   error, focus, saving with a half-typed number, the broken PC copy, another profile, reset, the rows that are not valid
//   and the import report (with the real core); and, with the mute controller, the save-without-controller dialog. Also, the
//   Editor between 900 and 1600 px (`editorLayout`) and everything at 5 widths × 3 scales.
//   The simulator in all those walkthroughs is that of the PREVIOUS firmware (`--no-slots`: a single profile), which is the flow they
//   check. That of the current firmware, with the 5 profile slots, has its own walkthrough (`slotsTest`): the gesture card
//   in "Mando", the 5 slots with their profile menu in the "En el mando" row of "Juegos", the slot in the Editor header and
//   saving two profiles without a prompt (each to the first free slot). Another for a profile's details (`profileDetailsTest`, also
//   with the slots): «Perfil nuevo» with a name, a platform and a cover (two PNG written at run time in a temporary folder), the
//   corners on its card, slot 3, a rename and a new cover from the pencil, and the dialog and the card at narrow widths and with
//   large text. And another for the simulated rev05b
//   (`--board rev05b`, `rev05bTest`): the four tubes and the lip mounted on the test bench, and the demo signal moving them.
//   Another for the review of the open profile (`reviewTest`): the counter of a new game's profile, the findings an added
//   mode brings, «Ir», a gesture's note, and the note on disk and after a restart.
//   And three for the firmware: the updates of B (and its «Fecha actualización») and of A, and saving the controller's log, on the simulated controller whose flash
//   has the layout of the loader A (`firmwareTest`); the move of a controller of the 0.2.x layout to it, with its store kept
//   (`--old-layout`, `migrationTest`); and the same move with the store come back empty, where the app gives the profiles back from
//   its backup (`--old-layout=empty`, `restoreTest`).
//   And one for the «Hoja CSV» view of the Editor (`sheetTest`): a cell changed in the sheet is seen in the drawing and the other
//   way round, Ctrl+Z from both views, «+ Otra salida», a «Solo en este modo» setting, an `ir_play` row and a `bluetooth` mode
//   marked as what this controller doesn't run, and copy and paste with the real keys and the Windows clipboard.
// - With `--real`, it starts the exe WITHOUT `--simulated` (with the board plugged in) and only looks: that the app
//   finds the controller and says what firmware it has, and that the editor works without writing anything to it. The
//   app, by itself, only sends `hello` and `ping`; the test saves and exports nothing. If the warning
//   that appears is not the test firmware's, it stops before touching anything (with another firmware, editing
//   would try the changes on the real controller).
//
// ISOLATION: the app is ALWAYS started with `--profiles <new folder> --data <new folder>`
// (two temporary folders that are deleted at the end; `--keep` keeps them): it never writes to
// `Documentos\configurator` (or the old `Documentos\configurador`) or `%APPDATA%\io.gitlab.kermitlab.configurator`. And the test checks it: before and after it reads those two
// user folders (read-only: list, sizes and dates)
// and fails if anything changed, or if they did not exist and now do.
//
// Exits with code 0 if all goes well and 1 if anything fails; prints one line per check. Console
// errors, CSP violations and network requests to sites other than the app itself
// count as failures. For development only: it is not part of the app nor used by it, and needs
// no dependencies (Node 22 or later: `fetch` and `WebSocket` are built in).
//
// The window runs with its own WebView2 folder (the system one is left as it is) and with a free
// debugging port chosen at random; before driving it, it is checked that the page is that of
// the app (`tauri.localhost`).
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'
import { loadCatalogs } from './catalogs.mjs'
import { measureMapZones, reviewLayout } from './layout.mjs'
import { outputControl } from './output-control.mjs'
import { comparePhoto } from './photo-does-not-shrink.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))

// ---------------------------------------------------------------------------- arguments

function readArguments(argv) {
  const a = {
    exe: join(HERE, '..', '..', 'target', 'release', 'qpe.exe'),
    real: false,
    captures: null,
    port: null,
    keep: false,
    games: null,
    only: null,
  }
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i]
    if (v === '--exe') a.exe = resolve(argv[++i])
    else if (v === '--real') a.real = true
    else if (v === '--captures') a.captures = resolve(argv[++i])
    else if (v === '--port') a.port = Number(argv[++i])
    else if (v === '--games') a.games = Number(argv[++i])
    else if (v === '--only') a.only = argv[++i]
    else if (v === '--keep') a.keep = true
    else {
      console.error(`unknown argument: ${v}`)
      process.exit(2)
    }
  }
  a.captures ??= join(tmpdir(), 'smoke-captures')
  return a
}

const ARGS = readArguments(process.argv.slice(2))
if (!existsSync(ARGS.exe)) {
  console.error(`${ARGS.exe} does not exist: build it with «npm run exe» (in app/ui)`)
  process.exit(2)
}
mkdirSync(ARGS.captures, { recursive: true })

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** A free TCP port (the system gives one when asked for 0). */
function freePort() {
  return new Promise((res, rej) => {
    const s = createServer()
    s.on('error', rej)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => res(port))
    })
  })
}

/** How long each step takes (in ms): shown at the end. */
const timings = []

/** The files of the import and export test. */
const DIALOGS_FOLDER = () => join(ARGS.captures, 'dialogs')
/** Real public QuadStick profiles: a third-party corpus, kept outside git in `%LOCALAPPDATA%\quad-build\perfiles-terceros`. */
const THIRD_PARTY = join(process.env.LOCALAPPDATA ?? '', 'quad-build', 'perfiles-terceros', 'tests', 'QuadStick.Format.Tests', 'corpus')

// ---------------------------------------------------------------------------- results

const results = []
/** A button the new profile's template leaves without a gesture, for the walkthroughs that give it one. */
const FREE_BUTTON = 'dpad_N'

let failures = 0
/**
 * What the smoke test repeated for a check to pass (`{ where, detail }`, with the detail of the first failure). It is not a
 * failure and does not count in "ok" / "bad", but it is not hidden: it appears in standard output (`NOTE`), in the final count and in
 * `result.json`, so that whoever reads the results sees that a press needed more than one attempt.
 */
const retries = []

function check(description, ok, detail = '') {
  results.push({ description, ok: Boolean(ok), detail })
  if (!ok) failures++
  console.log(`${ok ? 'OK    ' : 'FAIL  '} ${description}${detail ? ` — ${detail}` : ''}`)
}

function retry(where, detail) {
  retries.push({ where, detail })
  console.log(`NOTE   ${where} — ${detail}`)
}

function info(text) {
  console.log(`      ${text}`)
}

// ---------------------------------------------------------------------------- user folders

function documents() {
  try {
    const r = execFileSync('powershell', ['-NoProfile', '-Command', '[Environment]::GetFolderPath("MyDocuments")'], {
      encoding: 'utf8',
      timeout: 30000,
      windowsHide: true,
    }).trim()
    if (r) return r
  } catch {}
  return join(homedir(), 'Documents')
}

/** The two user folders that the test must never touch. */
const REAL_FOLDERS = {
  'Documents\\configurator': join(documents(), 'configurator'),
  'Documents\\configurador': join(documents(), 'configurador'),
  'app data (%APPDATA%)': join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'io.gitlab.kermitlab.configurator'),
}

/** Everything under `dir` (path, size and modification date), or `null` if it does not exist. Read-only. */
function snapshot(dir) {
  if (!existsSync(dir)) return null
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .map((e) => {
      const path = join(e.parentPath, e.name)
      const s = statSync(path)
      return `${relative(dir, path)}|${e.isDirectory() ? 'folder' : s.size}|${s.mtimeMs}`
    })
    .sort()
}

const REAL_FOLDERS_BEFORE = Object.fromEntries(Object.entries(REAL_FOLDERS).map(([name, dir]) => [name, snapshot(dir)]))

/** After closing the app: the user folders are as they were. */
function checkReal() {
  for (const [name, dir] of Object.entries(REAL_FOLDERS)) {
    const before = REAL_FOLDERS_BEFORE[name]
    const after = snapshot(dir)
    let ok
    let detail
    if (before === null) {
      ok = after === null
      detail = ok ? 'did not exist and still does not' : `did not exist and now it does: ${dir}`
    } else {
      const added = after === null ? ['(the folder has disappeared)'] : after.filter((l) => !before.includes(l))
      const missing = after === null ? [] : before.filter((l) => !after.includes(l))
      ok = added.length === 0 && missing.length === 0
      detail = ok ? `${before.length} items, same sizes and dates` : `changed: ${[...added, ...missing.map((f) => `(missing) ${f}`)].slice(0, 5).join(' | ')}`
    }
    check(`the user's folder «${name}» was not touched`, ok, detail)
  }
}

// ---------------------------------------------------------------------------- DevTools

/** What happens to a DevTools command that was waiting when the window closed. */
const WINDOW_CLOSED = 'the window closed'

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    this.listeners = new Map()
    ws.addEventListener('close', () => {
      for (const { rej } of this.pending.values()) rej(new Error(WINDOW_CLOSED))
      this.pending.clear()
    })
    ws.addEventListener('message', (m) => {
      const d = JSON.parse(m.data)
      if (d.id && this.pending.has(d.id)) {
        const { res, rej } = this.pending.get(d.id)
        this.pending.delete(d.id)
        if (d.error) rej(new Error(`${d.error.message}`))
        else res(d.result)
      } else if (d.method) {
        for (const fn of this.listeners.get(d.method) ?? []) fn(d.params)
      }
    })
  }
  send(method, params = {}) {
    return new Promise((res, rej) => {
      const n = ++this.id
      this.pending.set(n, { res, rej })
      this.ws.send(JSON.stringify({ id: n, method, params }))
    })
  }
  onReceive(method, fn) {
    this.listeners.set(method, [...(this.listeners.get(method) ?? []), fn])
  }
}

async function connect(port, ms = 30000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
      const page = list.find((t) => t.type === 'page' && !t.url.startsWith('about:'))
      if (page) {
        // Only the app's page is driven: anything else listening on that port is not the window.
        const host = new URL(page.url).hostname
        if (host !== 'tauri.localhost') throw new Error(`the page on port ${port} is not the app's (${page.url})`)
        const ws = new WebSocket(page.webSocketDebuggerUrl)
        await new Promise((res, rej) => {
          ws.addEventListener('open', res, { once: true })
          ws.addEventListener('error', () => rej(new Error('the WebSocket could not be opened')), { once: true })
        })
        return { cdp: new Cdp(ws), page }
      }
    } catch (e) {
      if (String(e?.message).includes("is not the app's")) throw e
    }
    await wait(250)
  }
  throw new Error(`the window does not offer DevTools on port ${port}`)
}

// ---------------------------------------------------------------------------- the app

/** The run in progress: filled in by `start`. */
let child = null
let output = null
let exited = null
let appPort = 0
let webviewFolder = ''
/** The temporary things of the runs (profiles and data folders): deleted at the end. */
const temporaries = []

/** A new temporary folder. */
function newFolder(prefix) {
  const d = mkdtempSync(join(tmpdir(), `${prefix}-`))
  temporaries.push(d)
  return d
}

/**
 * Starts the exe with ITS profiles folder and ITS data folder (`--profiles`, `--data`), and the
 * window with a free debugging port. `withoutProfiles` is only for the folder test: without
 * `--profiles`, the chosen one is read from the settings that test has already written in the data folder.
 * `environment` are extra environment variables for that run.
 */
async function start({ simulated, profiles, data, withoutProfiles = false, environment = {}, slots = false, language = 'es', board = null, oldLayout = false }) {
  appPort = ARGS.port ?? (await freePort())
  webviewFolder = newFolder('webview2-smoke')
  // The simulator is that of the previous firmware (`--no-slots`) unless the slots are requested: it is the flow of almost all walkthroughs.
  // `board`: the simulated controller of another board (`--board rev05b`); without it, the rev04b. `oldLayout`: its flash has the layout
  // of the 0.2.x images (`--old-layout`: no loader A), which the app moves to the new one, keeping its store; `'empty'`, the same with a
  // store that comes back empty from the move (`--old-layout=empty`); without it, the loader A's.
  const layout = oldLayout === 'empty' ? ['--old-layout=empty'] : oldLayout ? ['--old-layout'] : []
  const simulation = simulated ? ['--simulated', ...(slots ? [] : ['--no-slots']), ...(board ? ['--board', board] : []), ...layout] : []
  // `--language es`: the walkthroughs check the Spanish texts (translations plan §4.1); without it the app would start in the
  // system's language (§3.1), which on another PC may not be Spanish. Only the English walkthrough (`englishTest`) asks for another.
  const args = [...simulation, ...(withoutProfiles ? [] : ['--profiles', profiles]), '--data', data, '--language', language]
  info(`start: qpe.exe ${args.join(' ')} (debugging on port ${appPort})`)
  output = null
  // Without `windowsHide`: it would also hide the app's window, which is what is being tested.
  child = spawn(ARGS.exe, args, {
    env: {
      ...process.env,
      // Never the network: a «Perfil nuevo» with no image would ask the Steam store for its cover (`app/README.md`, «La red»).
      CONFIGURATOR_NO_NETWORK: '1',
      ...environment,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${appPort}`,
      WEBVIEW2_USER_DATA_FOLDER: webviewFolder,
    },
    stdio: 'ignore',
  })
  exited = new Promise((res) => child.on('exit', (code, signal) => res((output = { code, signal }))))
}

/** Waits for the exe to finish: its output, or `null` if it is still alive after `ms`. */
function waitForExit(ms) {
  return Promise.race([exited, wait(ms).then(() => null)])
}

/** What must be done no matter what: do not leave the exe alive. */
async function kill() {
  if (!child || output) return
  try {
    execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 15000 })
  } catch {}
  await waitForExit(5000)
}
process.on('SIGINT', () => void kill().then(() => process.exit(130)))

/**
 * The WebView2 processes that remain with the data folder of that run (the exe's children do not
 * always die with it): only those that carry it in their command line, which is unique to each run.
 *
 * The PowerShell doing the search itself carries the folder name in ITS command line (it is inside the
 * `-Command`), so `$_.ProcessId -ne $PID` leaves it out: otherwise it found itself and
 * stopped halfway through the list, before reaching the WebView2 ones.
 */
function killWebview(name = basename(webviewFolder)) {
  if (!name || !/^[\w.-]+$/.test(name)) return
  try {
    execFileSync(
      'powershell',
      ['-NoProfile', '-Command', `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*${name}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`],
      { stdio: 'ignore', windowsHide: true, timeout: 30000 },
    )
  } catch {}
}

/** Deletes the temporary things without ever failing (with `--keep` it keeps them and says where). */
function cleanTemporaries() {
  for (const d of temporaries.splice(0)) {
    if (ARGS.keep) {
      info(`kept: ${d}`)
      continue
    }
    // The WebView2 folders of THIS test (`webview2-smoke-*`, the ones `start` created): if any
    // of its processes is still alive, it holds the folder and it could not be deleted.
    if (basename(d).startsWith('webview2-smoke-')) killWebview(basename(d))
    try {
      rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
    } catch (e) {
      info(`could not delete ${d}: ${e?.message ?? e}`)
    }
  }
}

/** What every walkthrough leaves in `result.json`, no matter what. */
function writeResult() {
  try {
    writeFileSync(join(ARGS.captures, 'result.json'), JSON.stringify({ args: ARGS, results, retries }, null, 2))
  } catch (e) {
    console.error(`could not write result.json: ${e?.message ?? e}`)
  }
}

/** A complete run of the app: start it, run `walkthrough` and leave it closed. Never throws. */
async function execution(name, options, walkthrough) {
  info(`=== ${name}`)
  try {
    await start(options)
    await walkthrough()
  } catch (e) {
    check(`${name}: the test reached the end`, false, e instanceof Error ? e.stack : String(e))
  } finally {
    try {
      await kill()
      killWebview()
      await wait(500)
    } catch {}
  }
}

async function run() {
  const mainProfiles = newFolder('smoke-profiles')
  const mainData = newFolder('smoke-data')
  mainRun.profiles = mainProfiles
  mainRun.data = mainData
  // `--only dialogs` opens a profile without a game, and the interface no longer creates them: it is left in the (temporary) folder before starting the app.
  if (ARGS.only === 'dialogs') writeFileSync(join(mainProfiles, standaloneFile('Perfil 1')), standaloneProfile('Perfil 1'))
  try {
    if (ARGS.only === null || ARGS.only === 'dialogs' || ARGS.only === 'layout' || ARGS.only === 'map' || ARGS.only === 'keyboard') {
      await execution('main walkthrough', { simulated: !ARGS.real, profiles: mainProfiles, data: mainData }, () => main())
      // The app was started with `--profiles`: the folder is fixed and the screen does not change it, so
      // there is nothing to remember.
      check('with --profiles the app saves no settings (settings.json does not exist)', !existsSync(join(mainData, 'settings.json')))
    }
    if (!ARGS.real && (ARGS.only === null || ARGS.only === 'folder')) await folderTest()
    if (!ARGS.real && (ARGS.only === null || ARGS.only === 'notices')) await folderNoticesTest()
    if (!ARGS.real && (ARGS.only === null || ARGS.only === 'silent')) await silentControllerTest()
    if (!ARGS.real && (ARGS.only === null || ARGS.only === 'block')) await onControllerBlockTest()
    if (!ARGS.real && (ARGS.only === null || ARGS.only === 'advanced')) await advancedTest()
    if (!ARGS.real && (ARGS.only === null || ARGS.only === 'sensitivity')) await sensitivityTest()
    if (!ARGS.real && (ARGS.only === null || ARGS.only === 'slots')) await slotsTest()
    if (!ARGS.real && (ARGS.only === null || ARGS.only === 'details')) await profileDetailsTest()
    if (!ARGS.real && (ARGS.only === null || ARGS.only === 'english')) await englishTest()
    if (!ARGS.real && (ARGS.only === null || ARGS.only === 'rev05b')) await rev05bTest()
    if (!ARGS.real && (ARGS.only === null || ARGS.only === 'modes')) await modesTest()
    if (!ARGS.real && (ARGS.only === null || ARGS.only === 'review')) await reviewTest()
    if (!ARGS.real && (ARGS.only === null || ARGS.only === 'firmware')) await firmwareTest()
    if (!ARGS.real && (ARGS.only === null || ARGS.only === 'migration')) await migrationTest()
    if (!ARGS.real && (ARGS.only === null || ARGS.only === 'restore')) await restoreTest()
    if (!ARGS.real && (ARGS.only === null || ARGS.only === 'sheet')) await sheetTest()
  } catch (e) {
    check('the test reached the end', false, e instanceof Error ? e.stack : String(e))
  } finally {
    try {
      await kill()
    } catch {}
    try {
      checkReal()
    } catch (e) {
      check("the user's folders could be checked", false, e?.message ?? String(e))
    }
    cleanTemporaries()
    console.log(`\n${results.length - failures} ok, ${failures} bad, ${retries.length} ${retries.length === 1 ? 'retry' : 'retries'}`)
    writeResult()
    process.exit(failures ? 1 : 0)
  }
}

// ---------------------------------------------------------------------------- the test

/** Connects to the window, listens for what goes wrong and leaves at hand the utilities to drive it. */
async function prepare() {
  const { cdp, page } = await connect(appPort)
  info(`window: «${page.title}» — ${page.url}`)

  // What goes wrong, wherever it comes from.
  const errors = []
  const warnings = []
  const origins = new Set()
  cdp.onReceive('Runtime.consoleAPICalled', (p) => {
    const text = p.args.map((a) => a.value ?? a.description ?? '').join(' ')
    if (p.type === 'error' || p.type === 'assert') errors.push(`console.${p.type}: ${text}`)
    else if (p.type === 'warning') warnings.push(`console.warning: ${text}`)
  })
  cdp.onReceive('Runtime.exceptionThrown', (p) => errors.push(`exception: ${p.exceptionDetails.exception?.description ?? p.exceptionDetails.text}`))
  cdp.onReceive('Log.entryAdded', (p) => {
    const e = p.entry
    if (e.level === 'error') errors.push(`log ${e.source}: ${e.text} ${e.url ?? ''}`)
    else if (e.level === 'warning') warnings.push(`log ${e.source}: ${e.text}`)
  })
  const ipcCommands = []
  cdp.onReceive('Network.requestWillBeSent', (p) => {
    const url = new URL(p.request.url)
    origins.add(url.origin)
    // CORS preflight requests (OPTIONS) are not commands: the browser sends them every few seconds before the real command.
    if (url.origin === 'http://ipc.localhost' && p.request.method !== 'OPTIONS') ipcCommands.push(url.pathname.slice(1))
  })
  cdp.onReceive('Network.loadingFailed', (p) => {
    if (!p.canceled) errors.push(`network: a load failed (${p.errorText})`)
  })

  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Log.enable')
  await cdp.send('Network.enable')
  // CSP violations are also noted in the page, to see them even if they do not appear in the log.
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      window.__violations = []
      document.addEventListener('securitypolicyviolation', (e) => window.__violations.push(e.violatedDirective + ' ' + e.blockedURI))
      // The instant of the last click (to measure how long the screen takes to react).
      window.__click = 0
      addEventListener('click', () => { window.__click = performance.now() }, true)
      // How long each "busy" state of the screen lasts (Guardando…, Abriendo…): if any exceeds
      // a couple of seconds with the simulator, something has been left waiting.
      window.__busy = {}
      const texts = ['Guardando…', 'Descartando…', 'Abriendo…', 'Importando…', 'Buscando los juegos de Steam…']
      const since = {}
      setInterval(() => {
        const t = document.body ? document.body.textContent : ''
        const now = performance.now()
        for (const x of texts) {
          const present = t.includes(x)
          if (present && since[x] === undefined) since[x] = now
          else if (!present && since[x] !== undefined) {
            window.__busy[x] = Math.max(window.__busy[x] ?? 0, Math.round(now - since[x]))
            delete since[x]
          }
        }
        window.__busyNow = Object.fromEntries(Object.entries(since).map(([k, v]) => [k, Math.round(now - v)]))
      }, 20)
    `,
  })

  // ------------------------------------------------------------------ page utilities

  async function evaluate(expr) {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}\n  en: ${expr.slice(0, 300)}`)
    return r.result.value
  }

  /** Runs `fn` INSIDE the page with `args` (it has to stand alone: it sees nothing from this file). */
  const inPage = (fn, ...args) => evaluate(`(${fn.toString()})(...${JSON.stringify(args)})`)

  async function until(fn, ...args) {
    const description = fn.toString().replace(/\s+/g, ' ').slice(0, 140)
    const end = Date.now() + 15000
    while (Date.now() < end) {
      if (await inPage(fn, ...args)) return
      await wait(100)
    }
    // What the screen shows when giving up, so that a failure says where it got stuck.
    let screen = ''
    try {
      screen = await evaluate(`JSON.stringify({ h1: document.querySelector('h1')?.textContent ?? null, url: location.href, listo: document.readyState })`)
    } catch {}
    throw new Error(`did not arrive: ${description} ${JSON.stringify(args)} — on screen: ${screen}`)
  }

  /**
   * Measures how long the screen takes to react to a click: arms, INSIDE the page, a
   * stopwatch that starts with the `click` event and stops as soon as `fn(...args)` is true
   * (polling every 1 ms); then it makes the click (`action`) and waits for the result. That way the noise
   * of this tool does not come in (the wait after each click, the polling of `to`). It records the time.
   */
  async function measureClick(name, action, fn, ...args) {
    await evaluate(
      `(() => { const f = (${fn.toString()}); const a = ${JSON.stringify(args)}; const m = (window.__measurement = { ms: null, t0: null }); addEventListener('click', () => { m.t0 = performance.now() }, { capture: true, once: true }); const id = setInterval(() => { if (m.t0 !== null && f(...a)) { m.ms = Math.round((performance.now() - m.t0) * 10) / 10; clearInterval(id) } else if (m.t0 !== null && performance.now() - m.t0 > 20000) { m.ms = -1; clearInterval(id) } }, 1) })()`,
    )
    await action()
    await until(() => window.__measurement.ms !== null)
    const ms = await evaluate('window.__measurement.ms')
    if (ms < 0) throw new Error(`timed out: ${name}`)
    timings.push({ name, ms })
    info(`time — ${name}: ${ms} ms`)
    return ms
  }

  /** Real mouse click (press and release) at the centre of the element that `find(...args)` returns. */
  async function click(find, ...args) {
    const description = `${find.toString().replace(/\s+/g, ' ').slice(0, 140)} ${JSON.stringify(args)}`
    const end = Date.now() + 8000
    let center = null
    while (!center && Date.now() < end) {
      center = await evaluate(
        `(() => { const el = (${find.toString()})(...${JSON.stringify(args)}); if (!el) return null; el.scrollIntoView({block:'center'}); const b = el.getBoundingClientRect(); return [b.x + b.width/2, b.y + b.height/2] })()`,
      )
      if (!center) await wait(100)
    }
    if (!center) throw new Error(`not found: ${description}`)
    const [x, y] = center
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
    await wait(150)
  }

  async function capture(name, clip) {
    await evaluate(`document.activeElement && document.activeElement.blur && document.activeElement.blur()`)
    await wait(300)
    const r = await cdp.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) })
    writeFileSync(join(ARGS.captures, `${name}.png`), Buffer.from(r.data, 'base64'))
    info(`capture ${name}.png`)
  }

  // Finders (they run in the page).
  const button = (t, scope) =>
    [...(scope ? document.querySelector(scope) : document).querySelectorAll('button')].find(
      (b) => b.textContent.trim() === t || b.getAttribute('aria-label') === t,
    ) ?? null
  const buttonThatStartsWith = (t, scope) =>
    [...(scope ? document.querySelector(scope) : document).querySelectorAll('button')].find((b) =>
      (b.getAttribute('aria-label') ?? b.textContent).trim().startsWith(t),
    ) ?? null
  // A gesture in the «Which gesture triggers it?» dialog, by its whole name («Soft puff · center tube»): the button shows
  // the gesture and what it does now, and carries the rest of the name (« · center tube») apart, for screen readers only.
  const gestureButton = (name, scope) => {
    const [gesture, tube] = name.split(' · ')
    return [...document.querySelector(scope).querySelectorAll('button')].find(
      (b) => b.querySelector('span')?.textContent === gesture && b.querySelector('span.sr-only')?.textContent === '· ' + tube,
    ) ?? null
  }
  // In a window where the whole list does not fit, that dialog is compact: the tube is chosen first. Call it before
  // clicking the gesture.
  const showGesture = async (name) => {
    if (!(await inPage(() => !!document.querySelector('[role=dialog] [data-compact]')))) return
    const tube = name.split(' · ')[1]
    await click(button, tube[0].toUpperCase() + tube.slice(1), '[role=dialog]')
  }
  const drawingOutput = (s) => document.querySelector(`[data-output="${s}"]`)
  const gameCard = (name) =>
    [...document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li[data-game] button')].find((b) => b.textContent.includes(name)) ?? null

  const textPage = () => evaluate('document.body.innerText')
  const gamesNames = () =>
    inPage(() => [...document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li[data-game]')].map((li) => li.querySelector('[id$="-name"]')?.textContent.trim() ?? ''))
  const profileState = () => inPage(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.replace(/\s+/g, ' ').trim() ?? '')
  const logLines = () =>
    inPage(() => [...document.querySelectorAll('#log-list li')].map((li) => li.innerText.replace(/\s+/g, ' ').trim()))
  const gauge = (n) =>
    inPage((i) => {
      // The accessible name is "Tubo izquierdo (PS1)" (first the tube, then the board's sensor).
      const m = document.querySelector(`[role=meter][aria-label$="(PS${i})"]`)
      return m ? { now: Number(m.getAttribute('aria-valuenow')), text: m.getAttribute('aria-valuetext') } : null
    }, n)
  const doc = () =>
    inPage(() => {
      const s = document.scrollingElement
      return { height: s.scrollHeight, visible: s.clientHeight, win: window.innerHeight }
    })
  const hasDialog = () => inPage(() => document.querySelector('[role=dialog],[role=alertdialog]')?.innerText ?? null)
  /** What the block at the top of the editor says (where the profile stands relative to the controller) and its button, if it has one. */
  const onControllerBlock = () =>
    inPage(() => {
      const r = document.querySelector('[data-region="profile-on-controller"]')
      const b = r?.querySelector('button')
      return { text: r ? r.innerText.replace(/\s+/g, ' ').trim() : null, button: b ? b.textContent.trim() : null, disabled: b ? b.disabled : null }
    })
  const win = (...extra) =>
    execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(HERE, 'window.ps1'), '-ProcessId', String(child.pid), ...extra], {
      encoding: 'utf8',
      timeout: 40000,
      windowsHide: true,
    }).trim()
  const tauriTitle = () => win()
  /** What a click on the window's X would do (WM_CLOSE through UI Automation). */
  const closeWindow = () => win('-Close')

  // The page may still be loading (we connect as soon as it appears, and sometimes it is still the empty
  // document with the title "about:blank"): we wait until it is the app's before reloading it, or the
  // reload cuts the load in progress and the window is left blank.
  await until(() => location.hostname === 'tauri.localhost' && document.readyState === 'complete' && document.title === 'Quadstick Profile Editor' && !!document.querySelector('nav'))
  // The page was already loaded when we connected: it is reloaded to hear it from the beginning.
  // A mark on the OLD document: `Page.reload` returns before the reload starts, and under load the
  // wait below could see the old page's `nav`, click on it and have the new page (which starts on «Juegos»)
  // arrive afterwards, undoing the click. Only the new document lacks the mark.
  await evaluate('window.__beforeReload = true')
  await cdp.send('Page.reload')
  await until(() => !window.__beforeReload && document.readyState === 'complete' && !!document.querySelector('nav'))
  await wait(800)

  const util = {
    cdp, evaluate, inPage, until, measureClick, click, capture, button, buttonThatStartsWith, gestureButton, showGesture, drawingOutput, gameCard, textPage,
    gamesNames, profileState, logLines, gauge, doc, hasDialog, onControllerBlock, tauriTitle, closeWindow,
    /** The commands the page has sent to the core since it was last emptied (`clearCommands`). */
    commands: () => [...ipcCommands],
    clearCommands: () => void (ipcCommands.length = 0),
  }

  return { util, errors, warnings, origins }
}

async function main() {
  const ctx = await prepare()
  const util = ctx.util

  // Both walkthroughs end with unsaved changes in the editor.
  try {
    if (ARGS.real) await boardTest(util)
    else if (ARGS.only === 'dialogs') await onlyDialogs(util)
    else if (ARGS.only === 'layout') await onlyLayout(util)
    else if (ARGS.only === 'map') await onlyMap(util)
    else if (ARGS.only === 'keyboard') await onlyKeyboard(util)
    else await simulatedTest(util)
  } catch (e) {
    // Even so, the times are counted and the console and the CSP are checked for what was walked.
    check('the walkthrough reached the end', false, e instanceof Error ? e.stack : String(e))
  }

  // ---------------------------------------------------------- times and "busy" states
  await timingReport(util)

  // ---------------------------------------------------------- what must not have happened
  // (before closing: with the window closed the page can no longer be asked)
  await checkCleanup(ctx)

  // ---------------------------------------------------------- (e) exit with unsaved changes
  if (ARGS.only === 'layout' || ARGS.only === 'map' || ARGS.only === 'keyboard') {
    // Without unsaved changes the window closes by itself, without asking.
    util.closeWindow()
    const end = await waitForExit(10000)
    check('closing the window without changes ends the app cleanly (code 0)', end !== null && end.code === 0, end ? `code ${end.code}` : 'still alive after 10 s')
  } else {
    await reallyExit(util)
  }
}

/** Not a single console error, CSP violation or request to another site. */
async function checkCleanup({ util, errors, warnings, origins }) {
  const violations = await util.evaluate('window.__violations ?? null').catch(() => null)
  check('not a single console or load error', errors.length === 0, errors.slice(0, 5).join(' | '))
  check('no CSP violation', Array.isArray(violations) && violations.length === 0, JSON.stringify(violations))
  const allowed = new Set(['http://tauri.localhost', 'http://ipc.localhost', 'null'])
  const foreign = [...origins].filter((o) => !allowed.has(o))
  check('no request to a site other than the app itself', foreign.length === 0, `origins seen: ${[...origins].join(', ')}`)
  if (warnings.length) info(`console warnings (they do not count; ${warnings.length}): ${[...new Set(warnings.map((a) => a.split(/\r?\n/)[0]))].slice(0, 3).join(' | ')}`)
}

// ---------------------------------------------------------------------------- times

/** How long each step took, how long each "Guardando…" lasted and how long the commands over the real IPC take. */
async function timingReport(u) {
  const { inPage } = u
  const busy = await inPage(() => ({ maximums: window.__busy ?? {}, now: window.__busyNow ?? {} }))
  info('--- timings (measured inside the page, from the click)')
  for (const t of timings) info(`${String(t.ms).padStart(6)} ms  ${t.name}`)
  const maximums = Object.entries(busy.maximums)
  info(`«busy» states seen (maximum duration): ${maximums.length ? maximums.map(([k, v]) => `${k} ${v} ms`).join(' · ') : 'none'}`)
  const stuck = Object.entries(busy.now)
  check('no «Guardando…», «Abriendo…», «Descartando…», «Importando…» or «Buscando los juegos…» lasts more than 2 s', maximums.every(([, v]) => v <= 2000) && stuck.length === 0, JSON.stringify(busy))
  const slow = timings.filter((t) => t.ms > 2000)
  check('no step of the test takes more than 2 s to react', slow.length === 0, slow.map((t) => `${t.name}: ${t.ms} ms`).join(' | '))

  // The commands over the real IPC, with polling, telemetry and the signal running.
  const latencies = await inPage(async () => {
    const invoke = (command, args) => window.__TAURI_INTERNALS__.invoke(command, args)
    const measure = async (command, args, times) => {
      const ts = []
      for (let i = 0; i < times; i++) {
        const t = performance.now()
        await invoke(command, args)
        ts.push(performance.now() - t)
      }
      return { max: Math.round(Math.max(...ts)), mean: Math.round(ts.reduce((a, b) => a + b, 0) / ts.length) }
    }
    const output = {}
    for (const command of ['controller_state', 'has_changes', 'open_profile', 'standalone_profiles', 'view', 'games']) output[command] = await measure(command, {}, 15)
    output.recent_log = await measure('recent_log', { max: 50 }, 15)
    const games = await invoke('games', {})
    const t = performance.now()
    for (const j of games) await invoke('cover', { appid: j.appid })
    const total = performance.now() - t
    output[`cover × ${games.length} games (in total)`] = { max: Math.round(total), mean: Math.round(total / Math.max(1, games.length)) }
    return output
  })
  if (ARGS.real) {
    // With the test firmware, polling tries the controller again every 5 s (opens the port, `hello`,
    // `ping`) with the core's lock held: if that blocked the interface commands, it would show here.
    const sampling = await inPage(async () => {
      const ts = []
      const end = performance.now() + 16000
      while (performance.now() < end) {
        const t = performance.now()
        await window.__TAURI_INTERNALS__.invoke('has_changes', {})
        ts.push(performance.now() - t)
        await new Promise((r) => setTimeout(r, 20))
      }
      ts.sort((a, b) => a - b)
      return { n: ts.length, max: Math.round(Math.max(...ts)), p99: Math.round(ts[Math.floor(ts.length * 0.99)]), median: Math.round(ts[Math.floor(ts.length / 2)]), slow: ts.filter((x) => x > 100).length }
    })
    info(`--- 16 s of \`has_changes\` in a row with the bench board (polling retries every 5 s): ${JSON.stringify(sampling)}`)
    check('with the bench firmware, no query waits for the polling to retry connecting (all < 250 ms)', sampling.max < 250, JSON.stringify(sampling))
  }
  info('--- commands through the real IPC (15 calls in a row each; ms)')
  for (const [command, v] of Object.entries(latencies)) info(`${command.padEnd(40)} max ${String(v.max).padStart(4)}  mean ${String(v.mean).padStart(4)}`)
  const worst = Math.max(...Object.entries(latencies).filter(([k]) => !k.startsWith('cover')).map(([, v]) => v.max))
  check('no query command takes more than 1 s over the IPC (with polling and telemetry running)', worst <= 1000, `the worst, ${worst} ms`)
}

// ---------------------------------------------------------------------------- the editor's two drawings

/**
 * The editor draws either the mouthpiece (a photo with a card per part; where it opens the first time) or the Xbox controller
 * the game sees, and remembers the last one chosen. Every step that needs one of them asks for it with `showDrawing`, instead of
 * counting on where an earlier step left the toggle.
 *
 * The toggle's buttons are found by position (the first is the mouthpiece, the second the Xbox controller), so the same
 * helper works with the window in English.
 */
const drawingToggle = (i) => document.querySelectorAll('#controller-title ~ [role=group] button')[i] ?? null
const DRAWINGS = { mouthpiece: 0, xbox: 1 }

/** Which drawing is on screen: 'mouthpiece', 'xbox' or null (not in the editor). */
const drawingOnScreen = (u) =>
  u.inPage(() => {
    const pressed = [...document.querySelectorAll('#controller-title ~ [role=group] button')].findIndex((b) => b.getAttribute('aria-pressed') === 'true')
    return pressed === 0 ? 'mouthpiece' : pressed === 1 ? 'xbox' : null
  })

/** Shows the drawing `which` ('mouthpiece' or 'xbox') if it is not on screen, and waits until it is painted. */
async function showDrawing(u, which) {
  await u.until(() => !!document.querySelector('#controller-title ~ [role=group] button'))
  if ((await drawingOnScreen(u)) !== which) await u.click(drawingToggle, DRAWINGS[which])
  if (which === 'xbox') await u.until(() => !!document.querySelector('[data-output="Y"]'))
  else await u.until(() => document.querySelectorAll('[data-region="device-map"] [data-part]').length > 0)
}

/** The editor is on screen for the profile `name`, with its drawing painted (either of the two). For the waits after opening a profile. */
const editorOf = (name) =>
  document.querySelector('h1')?.textContent === name && !!document.querySelector('#controller-title') && !!document.querySelector('[data-region="device-map"] [data-part], [data-output="Y"]')

/** What a gesture's row on its mouthpiece card says it does («B», «LT (apuntar)» or «libre»), or null if the row is not there. */
const gestureOnCard = (u, name) =>
  u.inPage(
    (n) =>
      document.querySelector(`[data-region="device-map"] button[data-gesture-name="${n}"] span.ml-auto`)?.innerText.replace(/\s+/g, ' ').trim() ?? null,
    name,
  )

/** The button with what a gesture does in the panel of its part (the one that opens «¿Qué hace …?»). */
const panelOutput = (name) => document.querySelector(`section[aria-labelledby="part-detail"] li[data-input-name="${name}"] button`)

/**
 * Opens the panel of the part a gesture belongs to (a click on its row in the mouthpiece card) and waits until the gesture is
 * listed in it. Shows the mouthpiece first.
 */
async function openGesturePanel(u, name) {
  await showDrawing(u, 'mouthpiece')
  if (!(await u.inPage((n) => !!document.querySelector(`section[aria-labelledby="part-detail"] li[data-input-name="${n}"]`), name)))
    await u.click((n) => document.querySelector(`[data-region="device-map"] button[data-gesture-name="${n}"]`), name)
  await u.until((n) => !!document.querySelector(`section[aria-labelledby="part-detail"] li[data-input-name="${n}"]`), name)
}

// ---------------------------------------------------------------------------- with the simulated controller

async function simulatedTest(u) {
  const { inPage, until, click, capture, button, gestureButton, showGesture, drawingOutput, gameCard } = u

  // --- (a) the window. The interface writes the title once it knows the controller mode (translations plan R7): give it a moment.
  for (const end = Date.now() + 5000; Date.now() < end && u.tauriTitle() !== 'Quadstick Profile Editor (mando simulado)'; ) await new Promise((r) => setTimeout(r, 100))
  check('the window title says the controller is simulated', u.tauriTitle() === 'Quadstick Profile Editor (mando simulado)', u.tauriTitle())
  const nav = await inPage(() => [...document.querySelectorAll('nav button')].map((b) => b.textContent.trim()))
  check('the sidebar has the four sections', JSON.stringify(nav) === JSON.stringify(['Juegos', 'Editor', 'Avanzado', 'Mando']), nav.join(' | '))
  const withoutDemo = await inPage(() => ({
    panel: !!document.querySelector('#demo-panel'),
    button: [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Demo'),
    query: location.search,
    // Mock names: none may appear in the real window.
    madeUp: ['Zigurat', 'Árbol de Cristal', 'Ōkami no Mori', 'Pequeña Nave', 'Crónicas del Reino Olvidado'].filter((n) => document.body.innerText.includes(n)),
  }))
  check('no mock-up panel or handle, and no made-up games', !withoutDemo.panel && !withoutDemo.button && withoutDemo.query === '' && withoutDemo.madeUp.length === 0, JSON.stringify(withoutDemo))
  check('the body asks for the arrows as text (font-variant-emoji: text)', (await inPage(() => getComputedStyle(document.body).fontVariantEmoji)) === 'text', await inPage(() => getComputedStyle(document.body).fontVariantEmoji))

  // --- the controller
  await click(button, 'Mando', 'nav')
  await until(() => document.querySelector('h1')?.textContent === 'Mando')
  const controller = await u.textPage()
  check('Mando says «Mando conectado» and the simulator board and firmware', controller.includes('Mando conectado') && /rev04b/.test(controller) && /sim/.test(controller), controller.match(/rev04b[^\n]*/)?.[0] ?? '')
  // The demo signal: a puff through the centre tube and a sip through the left one, in view.
  const ps2 = await watch(u, 2, (m) => m.now >= 50, 'a puff of at least 50 % on PS2')
  const ps1 = await watch(u, 1, (m) => m.now <= -20, 'a sip of at least 20 % on PS1')
  check('live pressure moves: puff on PS2 (demo signal)', ps2 !== null, ps2?.text ?? 'did not arrive')
  check('live pressure moves: sip on PS1', ps1 !== null, ps1?.text ?? 'did not arrive')
  await capture('02-controller-live')

  // --- the profiles folder: fixed by --profiles (a temporary folder), seen whole and not changed
  await lockedFolder(u)

  // --- (c) the Steam games on this PC
  await u.measureClick('Steam games list (click on Games → cards painted)', () => click(button, 'Juegos', 'nav'), () => document.querySelector('h1')?.textContent === 'Juegos' && document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li[data-game]').length > 0)
  const games = await u.gamesNames()
  check(
    ARGS.games ? `Juegos lists the ${ARGS.games} Steam games of this PC` : 'Juegos lists Steam games of this PC',
    ARGS.games ? games.length === ARGS.games : games.length > 0,
    games.join(' · '),
  )
  await until(() => [...document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li[data-game] img')].some((i) => i.complete && i.naturalWidth > 0))
  const withCover = await inPage(() => [...document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li[data-game] img')].filter((i) => i.complete && i.naturalWidth > 0).length)
  check('the covers from the Steam cache arrive as data: and are painted (CSP img-src data:)', withCover > 0, `${withCover} de ${games.length}`)
  await capture('01-games')
  // The «En el mando» row is always there. This simulator's firmware keeps a single profile, with no slots: the row shows the
  // five places off, the sentence that says why, and nothing to press.
  const slotsOff = await untilOptional(
    u,
    () => {
      const s = document.querySelector('section[aria-labelledby="controller-slots"]')
      const text = s?.querySelector('p')?.textContent ?? null
      return s && text ? { off: s.hasAttribute('data-slots-off'), places: s.querySelectorAll('li[data-slot-off]').length, text, buttons: s.querySelectorAll('button').length } : null
    },
    5000,
  )
  check(
    '«Juegos» shows the «En el mando» row with a firmware that has no slots: the 5 places off, the reason, and no button',
    !!slotsOff?.off && slotsOff.places === 5 && slotsOff.text === 'El firmware de este mando guarda un solo perfil, sin ranuras.' && slotsOff.buttons === 0,
    JSON.stringify(slotsOff),
  )

  // --- opening a game: the editor
  const first = games[0]
  const second = games[1]
  await u.measureClick('opening a game (click on the card → editor with the controller drawn)', () => click(gameCard, first), editorOf, first)
  // With the flash empty, the header does not say "Todo guardado" (the controller does not have this profile): it says so without a green mark.
  check(`opening «${first}» shows the editor with its new profile, saved on the PC and without «Todo guardado» (the controller does not have it)`, (await u.profileState()).includes('Guardado en el PC') && (await u.profileState()).includes('El mando no tiene ningún perfil guardado') && !(await u.profileState()).includes('Todo guardado'), await u.profileState())
  // With the flash empty the controller uses the factory profile: the block at the top of the editor says so and offers to try this profile.
  const empty = await u.onControllerBlock()
  check(
    'with the flash empty the editor says the controller uses the factory profile and offers «Probar este perfil en el mando»',
    !!empty.text?.includes('El mando no tiene ningún perfil guardado y usa el de fábrica') && empty.button === 'Probar este perfil en el mando',
    JSON.stringify(empty),
  )
  // The editor opens on the mouthpiece (nothing chosen yet: this execution's WebView starts with an empty localStorage), with the
  // live pressure beside it; the gesture table it had until 2026-12-03 is gone, and the Xbox buttons are only in the Xbox drawing.
  const opened = await inPage(() => ({
    title: document.querySelector('#controller-title')?.textContent ?? null,
    toggle: [...document.querySelectorAll('#controller-title ~ [role=group] button')].map((b) => `${b.textContent.trim()}=${b.getAttribute('aria-pressed')}`),
    xboxButtons: document.querySelectorAll('[data-output]').length,
    gestureTable: !!document.querySelector('section[aria-labelledby="gesture-table"], #gesture-table') || document.querySelectorAll('table').length,
    live: document.body.innerText.includes('Presión en vivo'),
  }))
  check(
    'the editor opens on the mouthpiece drawing («Boquilla» pressed, no Xbox buttons), with the live pressure and no «Gestos» table',
    opened.title === 'Asignación de botones' &&
      JSON.stringify(opened.toggle) === JSON.stringify(['Boquilla=true', 'Mando de Xbox=false']) &&
      opened.xboxButtons === 0 &&
      !opened.gestureTable &&
      opened.live,
    JSON.stringify(opened),
  )

  // --- the mouthpiece view: the photo, a card per part, a line to each part that shows, and then to the Xbox controller
  await showDrawing(u, 'mouthpiece')
  await until(() => document.querySelector('[data-region="device-map"] img')?.naturalWidth > 0)
  await wait(400)
  const device = await inPage(() => {
    const map = document.querySelector('[data-region="device-map"]')
    const photo = map.querySelector('img').getBoundingClientRect()
    return {
      cards: map.querySelectorAll('[data-part]').length,
      parts: [...map.querySelectorAll('[data-part]')].map((c) => c.getAttribute('data-part')).join(','),
      combinations: map.querySelector('[data-part="combinations"] button')?.textContent.trim() ?? null,
      lines: map.querySelectorAll('svg line').length,
      photo: Math.round(photo.width),
      sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      // No card on top of the photo.
      covered: [...map.querySelectorAll('[data-part]')].filter((c) => {
        const b = c.getBoundingClientRect()
        return b.left < photo.right && b.right > photo.left && b.top < photo.bottom && b.bottom > photo.top
      }).length,
    }
  })
  check(
    '«Boquilla» shows the photo with its eight cards (the tube combinations the last), none on top of it, and no sideways scroll',
    device.cards === 8 &&
      device.parts === 'left,center,right,side,joystick,lip,inJack,combinations' &&
      device.combinations === 'Combinaciones de tubos' &&
      device.photo >= 200 &&
      device.covered === 0 &&
      !device.sideways,
    JSON.stringify(device),
  )
  await capture('02b-mouthpiece-view')
  await click(button, 'Tubo central', '[data-part="center"]')
  await until(() => !!document.querySelector('section[aria-labelledby="part-detail"]'))
  check('a card opens the panel of its part', await inPage(() => document.querySelector('#part-detail').textContent === 'Tubo central'))
  // What a button does in the game, written here: the card shows it after the button's name; emptied, it goes away (the
  // profile is left as it was).
  const actionField = 'section[aria-labelledby="part-detail"] input[type="text"]'
  const actionRow = () => {
    const input = document.querySelector('section[aria-labelledby="part-detail"] input[type="text"]')
    const label = document.querySelector(`label[for="${input?.id}"]`)?.textContent ?? ''
    const rows = [...document.querySelectorAll('[data-part="center"] button[data-input]')].map((b) => b.textContent)
    return { label, withAction: rows.filter((r) => r.includes('(smoke)')).length, platform: document.querySelector('[data-region="device-map"]').textContent.includes('PlayStation') }
  }
  const typeAction = async (text) => {
    await click((c) => document.querySelector(c), actionField)
    await inPage((c) => document.querySelector(c).select(), actionField)
    if (text === '') await u.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 })
    else await u.cdp.send('Input.insertText', { text })
    await key(u, 'Enter')
  }
  await typeAction('smoke')
  await until(() => [...document.querySelectorAll('[data-part="center"] button[data-input]')].some((b) => b.textContent.includes('(smoke)')))
  const written = await inPage(actionRow)
  check(
    'the panel of a part writes what a button does in the game, and its card shows it; no output is called PlayStation',
    /^Qué hace .+ en el juego$/.test(written.label) && written.withAction >= 1 && !written.platform,
    JSON.stringify(written),
  )
  await capture('02c-mouthpiece-panel')
  // The longest action there can be (40 characters): the row grows downwards, nothing is cut and nothing sticks out.
  const LONG = 'smoke test of the longest action allowed'
  await typeAction(LONG)
  await until((l) => [...document.querySelectorAll('[data-part="center"] button[data-input]')].some((b) => b.textContent.includes(l)), LONG)
  const long = await inPage((l) => {
    const row = [...document.querySelectorAll('[data-part="center"] button[data-input]')].find((b) => b.textContent.includes(l))
    const card = row.closest('[data-part]').getBoundingClientRect()
    const photo = document.querySelector('[data-region="device-map"] img').getBoundingClientRect()
    const inside = [...row.querySelectorAll('span')].every((s) => s.getBoundingClientRect().right <= row.getBoundingClientRect().right + 0.5)
    row.scrollIntoView({ block: 'center' })
    return {
      inside,
      rowFits: row.scrollWidth <= row.clientWidth,
      coversPhoto: card.left < photo.right && card.right > photo.left && card.top < photo.bottom && card.bottom > photo.top,
      sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }
  }, LONG)
  check('a 40-character action stays whole inside its row: no cut, no overflow, the card off the photo', long.inside && long.rowFits && !long.coversPhoto && !long.sideways, JSON.stringify(long))
  await wait(300)
  await capture('02d-mouthpiece-long-action')
  await typeAction('')
  await until(() => ![...document.querySelectorAll('[data-part="center"] button[data-input]')].some((b) => b.textContent.includes('(smoke)')))
  await showDrawing(u, 'xbox')
  // One title for both drawings, and no help over the map: the controller's title and help are the map's name and
  // description for screen readers (the owner, 2026-12-11).
  const xboxHeader = await inPage(() => {
    const map = document.querySelector('[role=group][data-controller]')
    const help = document.getElementById(map?.getAttribute('aria-describedby') ?? '')
    return {
      title: document.querySelector('#controller-title')?.textContent ?? null,
      name: map?.getAttribute('aria-label') ?? null,
      helpHidden: !!help && help.classList.contains('sr-only') && help.getBoundingClientRect().width <= 1,
      helpOnScreen: [...document.querySelectorAll('#controller-title ~ p')].map((p) => p.textContent),
    }
  })
  check(
    '«Mando de Xbox» keeps the card’s title «Asignación de botones», with no help over the map; the map is named «El mando de Xbox que ve el juego» and its help is only for screen readers',
    xboxHeader.title === 'Asignación de botones' && xboxHeader.name === 'El mando de Xbox que ve el juego' && xboxHeader.helpHidden && xboxHeader.helpOnScreen.length === 0,
    JSON.stringify(xboxHeader),
  )

  // --- a gesture for a button. The new profile's template leaves the D-pad without a gesture.
  await click(drawingOutput, FREE_BUTTON)
  await until(() => document.body.innerText.includes('Ningún gesto activa este botón todavía.'))
  await click(button, 'Elegir un gesto')
  await until(() => document.querySelector('[role=dialog]')?.innerText.includes('¿Qué gesto activa Cruceta arriba?'))
  await showGesture('Soplo suave · tubo central')
  await u.measureClick('first edit (click on the gesture → «Cambios sin guardar», already tried on the controller)', () => click(gestureButton, 'Soplo suave · tubo central', '[role=dialog]'), () => !document.querySelector('[role=dialog]') && document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Cambios sin guardar'))
  check(`choosing a gesture for ${FREE_BUTTON} leaves «Cambios sin guardar» and ${FREE_BUTTON} assigned`, (await inPage((o) => document.querySelector(`[data-output="${o}"]`).getAttribute('data-status'), FREE_BUTTON)) !== 'free', await inPage((o) => document.querySelector(`[data-output="${o}"]`).getAttribute('data-status'), FREE_BUTTON))
  const beingTried = await u.onControllerBlock()
  check(
    'the first edit tries it on the controller: the block says «se está probando» and no longer offers the button',
    !!beingTried.text?.includes('Este perfil se está probando en el mando (sin guardar).') && beingTried.button === null,
    JSON.stringify(beingTried),
  )
  await capture('03-editor-with-new-gesture')

  // --- Save (the simulator does not have a profile yet: it does not ask to confirm)
  await u.measureClick('Guardar (clic → «Todo guardado»)', () => click(button, 'Guardar'), () => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Todo guardado'))
  const afterwards = await u.profileState()
  check('«Guardar» leaves «Todo guardado» on the controller, without asking for confirmation (it had no other profile)', afterwards.includes('Todo guardado') && !(await u.hasDialog()), afterwards)
  const alreadySaved = await u.onControllerBlock()
  check('and the block says the profile is saved on the controller, without a button', !!alreadySaved.text?.includes('Este perfil está guardado en el mando.') && alreadySaved.button === null, JSON.stringify(alreadySaved))

  // With the profile already in the controller, the pressure of the demo signal lights buttons in the drawing
  // (the default profile: centre hard puff -> B, left hard sip -> LB...; and the gesture
  // just given to the free button). Before saving or changing anything, the controller has no profile and nothing lights up.
  const lit = await untilOptional(u, () => [...document.querySelectorAll('[data-output][data-status="lit"]')].map((g) => g.getAttribute('data-output')), 25000)
  check('the controller drawing lights a button with the pressure (data-status=lit)', lit !== null, lit ? `lit: ${lit.join(', ')}` : 'none in 25 s')
  if (lit) await capture('03b-button-lit')

  // --- the controller map: the photo, the labels, the lines, the light, the mouse and the keyboard (without touching the profile)
  await mapTest(u)
  await highContrastTest(u)

  // --- another game: the controller already has a profile, so it asks to confirm the replacement
  if (second) {
    await click(button, 'Juegos', 'nav')
    await until(() => document.querySelector('h1')?.textContent === 'Juegos')
    await u.measureClick('abrir el segundo juego (con un perfil ya guardado)', () => click(gameCard, second), editorOf, second)
    // --- where the profile is: the controller holds that of ANOTHER game (the first); opening has not tried anything
    const otherProfile = await u.onControllerBlock()
    check(
      `opening the second game: the editor says the controller uses the profile of «${first}» (the game name) and offers to try this one`,
      !!otherProfile.text?.includes(`El mando está usando el perfil «${first}» (el que tiene guardado), no este.`) && otherProfile.button === 'Probar este perfil en el mando',
      JSON.stringify(otherProfile),
    )
    check('and opening has tried nothing: the bar says neither «Cambios sin guardar» nor «Todo guardado» (the controller has another profile)', (await u.profileState()).includes('Guardado en el PC') && !(await u.profileState()).includes('Cambios sin guardar') && !(await u.profileState()).includes('Todo guardado'), await u.profileState())
    await capture('04a-block-other-profile')
    // "Probar este perfil en el mando": it ends up being tried, with unsaved changes, without anything being edited.
    await u.measureClick(
      'Probar este perfil en el mando (clic → «se está probando»)',
      () => click(button, 'Probar este perfil en el mando'),
      () => document.querySelector('[data-region="profile-on-controller"]')?.innerText.includes('Este perfil se está probando en el mando (sin guardar).'),
    )
    const tried = await u.onControllerBlock()
    const barAfterTry = await u.profileState()
    check(
      'trying it leaves «Cambios sin guardar · ya se están probando en el mando» and the button goes away',
      barAfterTry.includes('Cambios sin guardar') && barAfterTry.includes('Ya se están probando en el mando') && tried.button === null,
      `${barAfterTry} | ${JSON.stringify(tried)}`,
    )
    await capture('04b-block-trying')
    // "Descartar": the controller goes back to what it had and the block offers to try it again.
    await click(button, 'Descartar')
    // "Descartar" asks before throwing anything away; it is confirmed with "Descartar los cambios".
    await until(() => document.querySelector('[role=alertdialog]')?.innerText.includes('¿Descartar los cambios sin guardar?'))
    await click(button, 'Descartar los cambios', '[role=alertdialog]')
    const cameBack = await untilOptional(u, (n) => document.querySelector('[data-region="profile-on-controller"]')?.innerText.includes(`El mando está usando el perfil «${n}»`) || null, 5000, first)
    const afterDiscard = await u.profileState()
    check('«Descartar» takes the block back to «el mando usa otro perfil» and the bar to «Guardado en el PC» (no «Todo guardado»: the controller has another profile)', cameBack !== null && afterDiscard.includes('Guardado en el PC') && !afterDiscard.includes('Todo guardado'), `${JSON.stringify(await u.onControllerBlock())} | ${afterDiscard}`)

    await showDrawing(u, 'xbox')
    await click(drawingOutput, FREE_BUTTON)
    await click(button, 'Elegir un gesto')
    await until(() => !!document.querySelector('[role=dialog]'))
    await showGesture('Soplo suave · tubo central')
    await click(gestureButton, 'Soplo suave · tubo central', '[role=dialog]')
    await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Cambios sin guardar'))
    await u.measureClick('Guardar con otro perfil en el mando (clic → aviso «¿Sustituir…?»)', () => click(button, 'Guardar'), () => document.querySelector('[role=alertdialog]')?.innerText.includes('¿Sustituir el perfil del mando?'))
    const notice = await u.hasDialog()
    check('saving another game asks to confirm that the profile on the controller is replaced', notice.includes('El mando ya tiene el perfil'), notice.replace(/\s+/g, ' '))
    await capture('04-replace-dialog')
    await u.measureClick('Sustituir (clic → «Todo guardado»)', () => click(button, 'Sustituir', '[role=alertdialog]'), () => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Todo guardado'))
    const afterReplace = await u.profileState()
    check('on confirming, «Guardar» finishes and the bar says «Todo guardado»', afterReplace.includes('Todo guardado') && !(await u.hasDialog()), afterReplace)
    const replaced = await u.onControllerBlock()
    check('and the block says this profile is saved on the controller', !!replaced.text?.includes('Este perfil está guardado en el mando.') && replaced.button === null, JSON.stringify(replaced))
  }

  // --- keyboard only: the choose dialogs return focus (final review)
  await keyboardInEditor(u)
  // --- the dialog fits with the text at 200 % (final review)
  await dialogAndChipSizes(u)

  // --- what the app saved is in the test's temporary folders, not in the user's
  const inProfiles = readdirSync(mainRun.profiles)
  const inBackups = existsSync(join(mainRun.data, 'backups')) ? readdirSync(join(mainRun.data, 'backups')) : []
  check(
    'the profiles and the index were saved in the temporary --profiles folder',
    inProfiles.filter((f) => f.endsWith('.csv')).length >= 2 && inProfiles.includes('index.json'),
    inProfiles.join(', '),
  )
  check('and the backups, in the temporary --data folder', inBackups.length >= 1, inBackups.join(', '))

  // --- the log: what the simulator and the app noted
  await click(button, 'Ver el registro')
  await until(() => !!document.querySelector('#log-list'))
  const lines = await u.logLines()
  info(`log (${lines.length} lines):`)
  for (const l of lines) info(`  ${l}`)
  check('the log tells that the profiles were opened and that it saved', lines.some((l) => /opened profile/.test(l)) && lines.some((l) => /saved/i.test(l)), '')

  // --- (e) the log with 60 more lines does not lengthen the document
  const beforeDoc = await u.doc()
  await inPage(async () => {
    for (let i = 0; i < 60; i++) await window.__TAURI_INTERNALS__.invoke('zero')
  })
  await until(() => document.querySelectorAll('#log-list li').length >= 60)
  await wait(300)
  const afterDoc = await u.doc()
  const list = await inPage(() => {
    const ol = document.querySelector('#log-list')
    return { lines: ol.querySelectorAll('li').length, height: ol.scrollHeight, visible: ol.clientHeight, position: getComputedStyle(ol).position }
  })
  check('with the log open and 60 more lines the list scrolls inside its box', list.height > list.visible && list.position === 'relative', JSON.stringify(list))
  check(
    'and the document does not grow: scrollHeight == clientHeight before and after',
    beforeDoc.height <= beforeDoc.visible && afterDoc.height <= afterDoc.visible && afterDoc.height === beforeDoc.height,
    `before ${JSON.stringify(beforeDoc)} · after ${JSON.stringify(afterDoc)}`,
  )
  await capture('05-log-60-lines')

  // The proof of the failure: without the `relative` classes (as it was before) the document did grow.
  const withoutRelative = await inPage(() => {
    const removed = []
    for (const el of [document.querySelector('#log-list'), document.querySelector('main'), document.querySelector('aside')?.parentElement]) {
      if (el?.classList.contains('relative')) {
        el.classList.remove('relative')
        removed.push(el)
      }
    }
    window.__removed = removed
    const s = document.scrollingElement
    return { removed: removed.length, height: s.scrollHeight, visible: s.clientHeight }
  })
  check('(control) without `relative` on the list, the central zone and the window, the document grows: the bug was real', withoutRelative.removed === 3 && withoutRelative.height > withoutRelative.visible, JSON.stringify(withoutRelative))
  const withRelative = await inPage(() => {
    for (const el of window.__removed) el.classList.add('relative')
    const s = document.scrollingElement
    return { height: s.scrollHeight, visible: s.clientHeight }
  })
  check('(control) on giving them back, the document again measures what the window does', withRelative.height <= withRelative.visible, JSON.stringify(withRelative))

  // --- the dark theme and the arrows
  await u.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
  await wait(400)
  await click(button, 'Ocultar el registro')
  await capture('06-editor-dark')
  await u.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: '' }] })
  await wait(300)
  await showDrawing(u, 'xbox')
  const arrows = await inPage(() => {
    const el = [...document.querySelectorAll('svg text, svg tspan, button')].find((n) => n.textContent.trim().startsWith('↑ Joystick') || n.textContent.trim() === 'Cruceta ↑')
    if (!el) return null
    el.scrollIntoView({ block: 'center' })
    const b = el.getBoundingClientRect()
    return { x: b.x, y: b.y, width: b.width, height: b.height }
  })
  if (arrows) await capture('08-arrows', { ...arrows, scale: 4 })

  // --- exit with unsaved changes: it asks; "Volver" stays (closing everything, at the end)
  await showDrawing(u, 'xbox')
  await click(drawingOutput, 'X')
  await click(button, 'Añadir otro gesto')
  await until(() => !!document.querySelector('[role=dialog]'))
  await showGesture('Soplo suave · tubo central')
  await click(gestureButton, 'Soplo suave · tubo central', '[role=dialog]')
  await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Cambios sin guardar'))
  u.closeWindow()
  await until(() => document.querySelector('[role=alertdialog]')?.innerText.includes('¿Cerrar sin guardar?'))
  const question = ((await u.hasDialog()) ?? '').replace(/\s+/g, ' ')
  check('closing the window with unsaved changes asks (event close_requested) and the app stays open', question.includes('Hay cambios sin guardar') && output === null, question)
  await capture('07-close-notice')
  await click(button, 'Volver', '[role=alertdialog]')
  await until(() => !document.querySelector('[role=alertdialog]'))
  check('«Volver» leaves the app open and the changes unsaved', output === null && (await u.profileState()).includes('Cambios sin guardar'), await u.profileState())

  // --- the native open and save file dialogs, and import and export with them
  await nativeDialogs(u)

  // --- that no text overlaps, is cut off or spills out of its card, at any width and scale
  await layout(u)
}

/** `--only layout`: opens a game and only measures the layout. */
async function onlyLayout(u) {
  await u.click(u.button, 'Juegos', 'nav')
  await u.until(() => document.querySelector('h1')?.textContent === 'Juegos' && document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li[data-game]').length > 0)
  const games = await u.gamesNames()
  await u.click(u.gameCard, games[0])
  await u.until(editorOf, games[0])
  await layout(u)
}

/** `--only keyboard`: opens a game and tests only what the final interface review covered (ends with no unsaved changes). */
async function onlyKeyboard(u) {
  await u.click(u.button, 'Juegos', 'nav')
  await u.until(() => document.querySelector('h1')?.textContent === 'Juegos' && document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li[data-game]').length > 0)
  const games = await u.gamesNames()
  await u.click(u.gameCard, games[0])
  await u.until(editorOf, games[0])
  await keyboardInEditor(u)
  await dialogAndChipSizes(u)
}

/**
 * In the real window (jsdom does not measure):
 * - with the window at 1400 × 900 and the text at 200 % (root font at 32 px), "¿Qué hace…?" fits in the window (it used to measure
 *   1004 px and the title spilled out at the top) and what does not fit scrolls inside the dialog, down to "Cancelar".
 */
async function dialogAndChipSizes(u) {
  const { inPage, until } = u
  // The dialog opens from a gesture's output in the panel of its part (the mouthpiece drawing): the centre tube's.
  await showDrawing(u, 'mouthpiece')
  if (!(await inPage(() => document.querySelector('#part-detail')?.textContent === 'Tubo central'))) await u.click(u.button, 'Tubo central', '[data-part="center"]')
  await until(() => !!document.querySelector('section[aria-labelledby="part-detail"] li[data-input-name] button'))
  await setSize(u, 1400, 1, 900, '32px')
  try {
    await u.click(() => document.querySelector('section[aria-labelledby="part-detail"] li[data-input-name] button'))
    await until(() => !!document.querySelector('[role=dialog]'))
    await wait(300)
    const measurement = await inPage(() => {
      const d = document.querySelector('[role=dialog]')
      const r = d.getBoundingClientRect()
      const before = { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height), content: d.scrollHeight, visible: d.clientHeight }
      d.scrollTop = d.scrollHeight
      const cancel = [...d.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Cancelar').getBoundingClientRect()
      return { ...before, win: innerHeight, cancelBottom: Math.round(cancel.bottom), cancelTop: Math.round(cancel.top) }
    })
    check(
      '«¿Qué hace…?» fits in a 1400 × 900 window with the text at 200 %: it does not spill out and what is left over scrolls inside, down to «Cancelar»',
      measurement.top >= 0 && measurement.bottom <= measurement.win && measurement.cancelTop >= measurement.top && measurement.cancelBottom <= measurement.bottom,
      JSON.stringify(measurement),
    )
    await key(u, 'Escape')
    await until(() => !document.querySelector('[role=dialog]'))
  } finally {
    await removeSize(u)
    await setRootFontSize(u, null)
    await wait(300)
  }
}

/** A real key, without the long wait of `press` (to walk the page with Tab). */
async function key(u, name) {
  const codes = { Tab: 9, Enter: 13, Escape: 27, ArrowLeft: 37, ArrowRight: 39 }
  const base = { key: name, code: name, windowsVirtualKeyCode: codes[name] }
  await u.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(name === 'Enter' ? { text: '\r' } : {}) })
  await u.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
  await wait(60)
}

/**
 * Who has focus: the gesture (`cell`) if it is the button with what a gesture does in the panel of a part, its text and whether
 * it is seen inside the window.
 */
const focusOf = (u) =>
  u.inPage(() => {
    const a = document.activeElement
    const r = a && a !== document.body ? a.getBoundingClientRect() : null
    const gesture = a?.closest?.('section[aria-labelledby="part-detail"] li[data-input-name]')
    return {
      label: a?.tagName ?? null,
      cell: gesture && gesture.querySelector('button') === a ? gesture.getAttribute('data-input-name') : null,
      text: (a?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 70),
      inBar: !!a?.closest?.('section[aria-label="Estado del perfil"]'),
      inWindow: !!r && r.width > 0 && r.height > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth,
    }
  })

/** From the start of the page, Tab until focus meets `cond` (at most `max` times): the presses, or `null`. */
async function tabUntil(u, max, cond, ...args) {
  // Removing focus is not enough: the browser keeps counting Tab from where it was. The starting point is brought to the beginning
  // of the document (a loose element at the start that receives focus and leaves) and it starts from there, as when opening the page.
  await u.inPage(() => {
    const start = document.createElement('span')
    start.tabIndex = -1
    document.body.prepend(start)
    start.focus()
    start.remove()
  })
  for (let i = 1; i <= max; i++) {
    await key(u, 'Tab')
    if (await u.inPage(cond, ...args)) return i
  }
  return null
}

/** From where focus is now, Tab until it meets `cond` (at most `max` times): the presses, or `null`. */
async function tabOnUntil(u, max, cond, ...args) {
  for (let i = 1; i <= max; i++) {
    await key(u, 'Tab')
    if (await u.inPage(cond, ...args)) return i
  }
  return null
}

/**
 * Keyboard only, in the open editor with no changes (on the mouthpiece drawing):
 * - Enter on a gesture's row in a part's card opens the panel of that part; Tab goes on into it.
 * - "¿Qué hace…?", opened with Enter from a gesture's output in that panel, returns focus to that button when closed with Escape
 *   and on choosing an output with Enter (before, it left it on `body` and the next Tab started from the top of the page).
 * - after "Guardar" and "Descartar" with Enter focus stays on the bar's state, inside the window.
 * - with the save notice on screen, two fingers (`noticeWithTwoFingers`).
 * It ends as it started: with no unsaved changes (what is saved is the change made here with the keyboard).
 */
async function keyboardInEditor(u) {
  const { inPage, until } = u
  const hasDialog = () => inPage(() => !!document.querySelector('[role=dialog]'))
  await showDrawing(u, 'mouthpiece')
  // A gesture's row on a card, with an output (with "Nada" the dialog opens on "Nada", with no other outputs at hand): Enter opens
  // the panel of its part, and focus stays on the row.
  const toRow = await tabUntil(u, 120, () => {
    const a = document.activeElement
    return !!a?.matches('[data-region="device-map"] button[data-gesture-name]') && !a.querySelector('span.ml-auto.italic')
  })
  const row = await inPage(() => document.activeElement?.getAttribute('data-gesture-name') ?? null)
  await key(u, 'Enter')
  const opened = await untilOptional(u, (n) => !!document.querySelector(`section[aria-labelledby="part-detail"] li[data-input-name="${n}"]`) || null, 5000, row)
  // On into the panel, to the button with what that gesture does ("Y — Cambiar lo que hace «…»").
  const steps =
    opened === null
      ? null
      : await tabOnUntil(u, 120, (n) => document.activeElement === document.querySelector(`section[aria-labelledby="part-detail"] li[data-input-name="${n}"] button`), row)
  const { cell } = await focusOf(u)
  check(
    "with Tab from the start and Enter on a gesture of a card its part's panel opens, and Tab goes on to that gesture's output in it",
    toRow !== null && opened !== null && steps !== null && cell === row,
    `${toRow} Tab to «${row}», Enter, ${steps} Tab to «${cell}»`,
  )
  if (steps === null || cell === null) return

  await key(u, 'Enter')
  await until(() => !!document.querySelector('[role=dialog]'))
  await key(u, 'Escape')
  await until(() => !document.querySelector('[role=dialog]'))
  await wait(200)
  const afterEscape = await focusOf(u)
  check('Enter opens «¿Qué hace…?» and Escape closes it with focus back on the same cell (not at the start of the page)', afterEscape.cell === cell, JSON.stringify(afterEscape))
  // If it did not come back, it is set by hand so that what follows can be tested anyway (the failure is already recorded).
  if (afterEscape.cell !== cell) await inPage((n) => document.querySelector(`section[aria-labelledby="part-detail"] li[data-input-name="${n}"] button`)?.focus(), cell)

  await key(u, 'Enter')
  await until(() => !!document.querySelector('[role=dialog]'))
  // Tab inside the dialog to an output that is not the one it already has.
  let inOutput = false
  for (let i = 0; i < 25 && !inOutput; i++) {
    await key(u, 'Tab')
    inOutput = await inPage(() => {
      const a = document.activeElement
      return !!a?.closest('[role=dialog] [role=group][aria-label="Salida"]') && !a.textContent.includes('Ahora')
    })
  }
  const beforeChoose = (await focusOf(u)).text
  await key(u, 'Enter')
  const closed = await until(() => !document.querySelector('[role=dialog]')).then(() => true, () => false)
  await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Cambios sin guardar')).catch(() => {})
  await wait(300)
  const afterChoose = await focusOf(u)
  check(
    'choosing an output with Enter closes the dialog and focus goes back to the same cell, with the new output',
    inOutput && closed && !(await hasDialog()) && afterChoose.cell === cell,
    `chosen «${beforeChoose}»; after: ${JSON.stringify(afterChoose)}`,
  )

  // --- "Guardar" with Enter (and "Sustituir" with Enter, if the controller has another profile): when done, the button is disabled and
  // focus stays on something visible, the state of the top bar (before, it went to the screen title, outside the window).
  const toSave = await tabUntil(u, 40, () => document.activeElement?.textContent.trim() === 'Guardar')
  await key(u, 'Enter')
  const replace = await confirmWithKeyboard(u, 'Sustituir')
  await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Todo guardado'))
  await wait(300)
  const afterSave = await focusOf(u)
  check(
    '«Guardar» with Enter: when done, focus stays in view on the bar status (not on a title outside the window)',
    toSave !== null && afterSave.inBar && afterSave.inWindow,
    `${toSave} Tab to «Guardar»${replace ? ' and Enter on «Sustituir»' : ''}; after: ${JSON.stringify(afterSave)}`,
  )

  // "Guardar" leaves the notice that it has been saved (it goes away by itself after 8 s): with it, the two fingers.
  await noticeWithTwoFingers(u)

  // --- the same with "Descartar": another change with the keyboard and "Descartar" with Enter (leaves everything as it was, no changes)
  // (saving leaves the part's panel open; if it ever did not, it is opened again with the mouse: this step is about «Descartar»)
  await openGesturePanel(u, cell)
  await tabUntil(u, 200, (n) => document.activeElement === document.querySelector(`section[aria-labelledby="part-detail"] li[data-input-name="${n}"] button`), cell)
  await key(u, 'Enter')
  await until(() => !!document.querySelector('[role=dialog]'))
  for (let i = 0; i < 25; i++) {
    await key(u, 'Tab')
    if (await inPage(() => !!document.activeElement?.closest('[role=dialog] [role=group][aria-label="Salida"]') && !document.activeElement.textContent.includes('Ahora'))) break
  }
  await key(u, 'Enter')
  await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Cambios sin guardar'))
  const toDiscard = await tabUntil(u, 40, () => document.activeElement?.textContent.trim() === 'Descartar')
  await key(u, 'Enter')
  // the question puts focus on "Volver" (a second Enter throws nothing away); with Tab you reach "Descartar los cambios".
  await until(() => document.querySelector('[role=alertdialog]')?.contains(document.activeElement) && document.activeElement.textContent.trim() === 'Volver')
  await key(u, 'Tab')
  await key(u, 'Enter')
  await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.match(/Todo guardado|Guardado en el/))
  await wait(300)
  const afterDiscard = await focusOf(u)
  check(
    '«Descartar» with Enter: when done, focus stays in view on the bar status',
    toDiscard !== null && afterDiscard.inBar && afterDiscard.inWindow,
    `${toDiscard} Tab to «Descartar»; after: ${JSON.stringify(afterDiscard)}`,
  )
}

/** If "Guardar" opens an alert dialog, Tab to `button` and Enter (all with the keyboard). Says whether there was one. */
async function confirmWithKeyboard(u, button) {
  const happened = await u
    .until(() => !!document.querySelector('[role=alertdialog]') || !!document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Todo guardado'))
    .then(
      () => u.inPage(() => !!document.querySelector('[role=alertdialog]')),
      async () => {
        // Neither asks nor saves: it says what is on screen (the bar, the notices and who has focus) instead of a mute "did not arrive".
        const now = await u.inPage(() => ({
          bar: document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.replace(/\s+/g, ' '),
          warnings: [...document.querySelectorAll('[data-region="notices"], [data-region="errors"]')].map((r) => r.innerText.replace(/\s+/g, ' ')).join(' | '),
          focus: document.activeElement?.outerHTML.slice(0, 120),
        }))
        throw new Error(`after «Guardar» with Enter, neither dialog nor «Todo guardado»: ${JSON.stringify(now)}`)
      },
    )
  if (!happened) return false
  for (let i = 0; i < 6 && (await u.inPage(() => document.activeElement?.textContent.trim())) !== button; i++) await key(u, 'Tab')
  await key(u, 'Enter')
  return true
}

/**
 * With two fingers on the screen, lifting one does not let the notice that is up go away by itself (the other keeps
 * pressing, and the page would jump under it); on lifting the second, it does. Real touches through DevTools (`Input.dispatchTouchEvent`,
 * with touch emulation on only for this) on the profile name in the top bar, which does nothing when touched.
 * The `pointerdown`/`pointerup` seen by the window are recorded, to know that two fingers arrived and one was lifted.
 */
async function noticeWithTwoFingers(u) {
  const { inPage, until, cdp } = u
  const hasNotice = () => inPage(() => !!document.querySelector('[data-region="notices"] p'))
  if (!(await hasNotice())) {
    check('with two fingers on the screen, lifting one does not let the notice go', false, 'there was no notice on screen to test it')
    return
  }
  const from = Date.now()
  const [x, y] = await inPage(() => {
    const r = document.querySelector('section[aria-label="Estado del perfil"] p').getBoundingClientRect()
    return [r.x + 6, r.y + r.height / 2]
  })
  await inPage(() => {
    window.__pointers = []
    for (const t of ['pointerdown', 'pointerup', 'pointercancel']) addEventListener(t, (e) => window.__pointers.push(`${t} ${e.pointerId} ${e.pointerType}`), true)
  })
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  try {
    const one = { x, y, id: 1 }
    const two = { x: x + 30, y, id: 2 }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [one] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [one, two] })
    await wait(200)
    // The second one is lifted (a `touchEnd` naming only it; a `touchMove` without it does not release it) and the first stays down.
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [two] })
    const missing = 9500 - (Date.now() - from)
    if (missing > 0) await wait(missing)
    const still = await hasNotice()
    const seen = await inPage(() => window.__pointers.slice())
    check(
      'with two fingers on the screen, lifting one does not let the notice go after 8 s (the other is still pressing)',
      still && seen.filter((v) => v.startsWith('pointerdown')).length === 2 && seen.filter((v) => /^pointer(up|cancel)/.test(v)).length === 1,
      `after ${Date.now() - from} ms ${still ? 'still there' : 'already gone'}; the window saw: ${seen.join(', ')}`,
    )
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } finally {
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  }
  const released = Date.now()
  const gone = await until(() => !document.querySelector('[data-region="notices"] p')).then(() => true, () => false)
  check('and when the second finger is lifted the notice goes by itself', gone, gone ? `went after ${Date.now() - released} ms` : 'still there after 15 s')
}

/** `--only dialogs`: skips the long walkthrough and tests only import and export with the system dialogs. */
async function onlyDialogs(u) {
  // The interface no longer creates profiles without a game: `run` left "Perfil 1" in the profiles folder and it is opened from «Juegos».
  await openStandaloneProfile(u, 'Perfil 1')
  // `nativeDialogs` starts, as in the long walkthrough, from a profile with unsaved changes: trying it on the controller leaves them.
  await u.click(u.button, 'Probar este perfil en el mando')
  await u.until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Cambios sin guardar'))
  await nativeDialogs(u)
}

/** Drives a native dialog of the app's process through UI Automation (`dialog.ps1`). */
function nativeDialog(title, action) {
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(HERE, 'dialog.ps1'), '-ProcessId', String(child.pid), '-Title', title, ...action]
  return new Promise((res) => {
    const p = spawn('powershell', args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let out = ''
    let err = ''
    let timedOut = false
    // A dialog that does not appear or a hung script does not hang the test: after the deadline it is killed.
    const timeout = setTimeout(() => {
      timedOut = true
      try {
        execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 15000 })
      } catch {}
    }, 45000)
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (err += d))
    p.on('exit', (code) => {
      clearTimeout(timeout)
      let seen = null
      try {
        seen = JSON.parse(out.trim().split(/\r?\n/).at(-1))
      } catch {}
      res({ code: timedOut ? -1 : code, seen, error: timedOut ? `timed out (45 s) with «${title}»` : err.trim() })
    })
  })
}

async function nativeDialogs(u) {
  const { until, click, button, inPage, capture } = u
  const dir = DIALOGS_FOLDER()
  mkdirSync(dir, { recursive: true })
  for (const f of ['exported.csv', 'exported.xlsx', 'edited-excel.csv']) rmSync(join(dir, f), { force: true })
  const textVisible = (t) => inPage((x) => document.body.innerText.includes(x), t)

  await click(button, 'Descartar')
  await click(button, 'Descartar los cambios', '[role=alertdialog]')
  await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.match(/Todo guardado|Guardado en el/))
  await goToImportAndExport(u)

  // Cancelling the save dialog does nothing: no file, no notice, no error.
  await click(button, 'Exportar CSV')
  const canceled = await nativeDialog('Exportar el perfil a CSV', ['-Cancel'])
  check(
    'the save dialog is the system one, with the app title and a proposed name with its extension',
    canceled.code === 0 && /\.csv$/i.test(canceled.seen?.proposed ?? ''),
    JSON.stringify(canceled.seen ?? canceled.error),
  )
  await wait(500)
  check('cancelling the dialog does nothing (no exported notice and no error)', !(await textVisible('Perfil exportado en')) && !(await textVisible('Algo ha fallado')), '')

  // Export to CSV and to Excel.
  const csv = join(dir, 'exported.csv')
  const xlsx = join(dir, 'exported.xlsx')
  await click(button, 'Exportar CSV')
  const g1 = await nativeDialog('Exportar el perfil a CSV', ['-Path', csv])
  if (g1.code !== 0) info(`dialog.ps1 exited with ${g1.code}: ${g1.error}`)
  await until(() => document.body.innerText.includes('Perfil exportado en'))
  const text = existsSync(csv) ? readFileSync(csv, 'utf8') : ''
  check(
    'export to CSV writes the profile where it was chosen',
    g1.code === 0 && text.includes('mp_center_puff') && /XBox Outputs/i.test(text),
    `${text.length} bytes; dialog.ps1: code ${g1.code} ${g1.error}`,
  )
  await click(button, 'Exportar para Excel (.xlsx)')
  const g2 = await nativeDialog('Exportar el perfil para Excel', ['-Path', xlsx])
  await until(() => document.body.innerText.includes('exported.xlsx'))
  const header = existsSync(xlsx) ? readFileSync(xlsx).subarray(0, 2).toString('latin1') : ''
  check('export for Excel writes a real .xlsx (a zip: «PK»)', g2.code === 0 && header === 'PK', `header «${header}», ${existsSync(xlsx) ? statSync(xlsx).size : 0} bytes`)

  // The round trip through Excel: a cell in column A is changed and saved as "CSV (delimitado por
  // punto y coma)", which is what Excel does in Spanish. Here it is imitated with the same text.
  const edited = join(dir, 'edited-excel.csv')
  const lines = text.split(/\r?\n/)
  const changed = lines.map((l) => (/^B,[^,]*,mp_center_puff/.test(l) ? `Y${l.slice(1)}` : l))
  const hadChange = changed.some((l, i) => l !== lines[i])
  writeFileSync(edited, changed.map((l) => l.replaceAll(',', ';')).join('\r\n'))
  check('(preparation) the exported CSV has the row «B … mp_center_puff» to change its column A', hadChange, '')
  await click(button, 'Elegir fichero…')
  const g3 = await nativeDialog('Importar un perfil', ['-Path', edited])
  check('the open dialog is the system one and lets the file be chosen', g3.code === 0, JSON.stringify(g3.seen ?? g3.error))
  await until(() => document.body.innerText.includes('Informe de la importación'))
  // The report as the screen shows it: the summary line and each mode's heading («Modo 2 · Conducción — 5 de 9»).
  const readReport = () =>
    inPage(() => {
      const s = document.querySelector('section[aria-labelledby="report"]')
      return {
        summary: s?.querySelector('h2#report + p')?.innerText.trim() ?? '',
        modes: [...(s?.querySelectorAll('h3[id^="mode-"]') ?? [])].map((h) => h.innerText.replace(/\s+/g, ' ').trim()),
      }
    })
  const report1 = await readReport()
  check(
    'importing the edited CSV (with «;») gives the import report: mode 1 first, and the summary adds up the modes the controller loads',
    reportAddsUp(report1) && /^Modo 1\b/.test(report1.modes[0] ?? ''),
    `${report1.summary} · ${report1.modes.join(' | ')}`,
  )
  await capture('09-import-report')
  await click(button, 'Editor', 'nav')
  await showDrawing(u, 'mouthpiece')
  await until(() => !!document.querySelector('[data-region="device-map"] button[data-gesture-name="Soplo fuerte · tubo central"]'))
  // Its row on the centre tube's card says what it does: «Y», or «Y (action)».
  const cell = (await gestureOnCard(u, 'Soplo fuerte · tubo central')) ?? ''
  check('the change made «in Excel» appears in the editor: hard puff centre → Y', /^Y\b/.test(cell), cell)

  // A real public QuadStick profile.
  const realFolders = [
    ['gta-mode1.csv', join(THIRD_PARTY, 'gta-mode1.csv')],
    ['multi-tab.xlsx', join(THIRD_PARTY, 'multi-tab.xlsx')],
  ].filter(([, path]) => existsSync(path))
  if (realFolders.length === 0) info(`(no real profile is tested: there are no files in ${THIRD_PARTY})`)
  for (const [name, path] of realFolders) {
    await click(button, 'Descartar')
    await click(button, 'Descartar los cambios', '[role=alertdialog]')
    await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.match(/Todo guardado|Guardado en el/))
    await goToImportAndExport(u)
    await click(button, 'Elegir fichero…')
    const g = await nativeDialog('Importar un perfil', ['-Path', path])
    // The previous profile's report stays on screen until the new one arrives: a moment is allowed.
    await wait(1200)
    await until(() => document.body.innerText.includes('Informe de la importación') && !document.body.innerText.includes('Importando…'))
    const r = await readReport()
    const saysWhatItDoesNot = (await u.textPage()).includes('Lo que no hace, y por qué')
    check(
      `importing the real public profile «${name}» says, mode by mode, which rows this controller runs and which not, and the summary adds them up`,
      g.code === 0 && reportAddsUp(r) && /^Modo 1\b/.test(r.modes[0] ?? '') && saysWhatItDoesNot,
      `${r.summary} · ${r.modes.join(' | ')} · «Lo que no hace»: ${saysWhatItDoesNot ? 'yes' : 'no'}`,
    )
    await capture(`10-report-${name.replace(/\W+/g, '-')}`)
  }
}

/**
 * Whether the import report's summary («Este mando ejecuta 11 de 20 filas, en 1 modo.») is the sum of the modes the
 * controller loads, which are the headings with a count («Modo 1 · Normal — 11 de 20»); a mode it ignores or misreads
 * has no count in its heading and doesn't add up.
 */
function reportAddsUp({ summary, modes }) {
  const m = summary.match(/^Este mando ejecuta (\d+) de (\d+) filas?, en (\d+) modos?\.$/)
  if (!m) return false
  const counts = modes.map((h) => h.match(/— (\d+) de (\d+)$/)).filter(Boolean)
  const sum = (i) => counts.reduce((n, c) => n + Number(c[i]), 0)
  return counts.length === Number(m[3]) && sum(1) === Number(m[1]) && sum(2) === Number(m[2])
}

/**
 * Closes the window (what a click on the X would do) with unsaved changes, confirms "Descartar y
 * cerrar" and checks that the process ends by itself with code 0.
 */
async function reallyExit(u) {
  const { until, click, button } = u
  u.closeWindow()
  await until(() => document.querySelector('[role=alertdialog]')?.innerText.includes('¿Cerrar sin guardar?'))
  const t0 = Date.now()
  // The app may exit before DevTools answers the click: that is what is expected.
  await click(button, 'Descartar y cerrar', '[role=alertdialog]').catch((e) => {
    if (!String(e?.message).includes(WINDOW_CLOSED)) throw e
  })
  const end = await waitForExit(10000)
  check('«Descartar y cerrar» ends the process cleanly (code 0)', end !== null && end.code === 0, end ? `code ${end.code}, ${Date.now() - t0} ms` : 'still alive after 10 s')
}

/** Waits for sensor `n`'s pressure to meet `cond`; returns the reading, or `null` if it does not arrive. */
async function watch(u, n, cond, _description, ms = 15000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const m = await u.gauge(n)
    if (m && cond(m)) return m
    await wait(40)
  }
  return null
}

/** Like `to`, but returns what `fn(...args)` found (or `null` after the time). */
async function untilOptional(u, fn, ms, ...args) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const r = await u.inPage(fn, ...args)
    if (r && (!Array.isArray(r) || r.length)) return r
    await wait(40)
  }
  return null
}

// ---------------------------------------------------------------------------- with the real board

async function boardTest(u) {
  const { inPage, until, click, capture, button, drawingOutput, gameCard } = u
  check('the window title does NOT say «simulado»', u.tauriTitle() === 'Quadstick Profile Editor', u.tauriTitle())

  // The app finds the board by itself (1 s polling) and reads its firmware.
  const end = Date.now() + 25000
  let lateral = ''
  while (Date.now() < end) {
    lateral = await inPage(() => document.querySelector('aside')?.innerText.replace(/\s+/g, ' ') ?? '')
    if (!/Buscando el mando/.test(lateral)) break
    await wait(250)
  }
  info(`sidebar: ${lateral}`)
  const fullText = await u.textPage()
  const notice = 'Este mando tiene el firmware de pruebas; hay que actualizarlo'
  check('the sidebar says «Hay que actualizar el mando»', lateral.includes('Hay que actualizar el mando'), '')
  check(`the notice at the top says «${notice}»`, fullText.includes(notice), '')
  check('the notice says that until then the app sends and saves nothing to it', fullText.includes('la app no puede enviarle ni guardarle nada'), '')
  await capture('real-01-bench-notice')
  if (!(lateral.includes('Hay que actualizar el mando') && fullText.includes(notice))) {
    // With another firmware (one that understands protocol v1) the app DOES try the changes on the controller.
    throw new Error('the plugged-in controller does not have the bench firmware (the app does not say «Hay que actualizar el mando»): stopping before touching anything')
  }

  // The Mando screen: what is seen of the board.
  await click(button, 'Mando', 'nav')
  await until(() => document.querySelector('h1')?.textContent === 'Mando')
  await wait(500)
  const controller = (await u.textPage()).split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  info(`Mando screen: ${controller.join(' | ')}`)
  const details = await inPage(() => [...document.querySelectorAll('details')].map((d) => d.innerText.replace(/\s+/g, ' ')))
  if (details.length) info(`technical details: ${details.join(' | ')}`)
  await capture('real-02-controller')

  // The editor works without a controller: a game is opened, something is changed and it is seen that it cannot be tried or
  // saved. "Guardar" is not pressed.
  await click(button, 'Juegos', 'nav')
  await until(() => document.querySelector('h1')?.textContent === 'Juegos' && document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li[data-game]').length > 0)
  const games = await u.gamesNames()
  check('Juegos lists the Steam games also with the bench firmware', games.length > 0, `${games.length}`)
  await click(gameCard, games[0])
  await until((n) => document.querySelector('h1')?.textContent === n, games[0])
  await until(editorOf, games[0])
  await showDrawing(u, 'xbox')
  check(
    'the editor opens without a usable controller (and shows the Xbox controller drawing)',
    await inPage((n) => document.querySelector('h1')?.textContent === n && !!document.querySelector('[data-output="Y"]'), games[0]),
    games[0],
  )
  await click(drawingOutput, FREE_BUTTON)
  await click(button, 'Elegir un gesto')
  await until(() => !!document.querySelector('[role=dialog]'))
  await u.showGesture('Soplo suave · tubo central')
  await click(u.gestureButton, 'Soplo suave · tubo central', '[role=dialog]')
  await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Cambios sin guardar'))
  const bar = await u.profileState()
  check('editing without a controller leaves «Cambios sin guardar» and says that without the controller they can be neither tried nor saved', /Sin el mando no se pueden probar ni guardar/.test(bar), bar)
  const saveEnabled = await inPage(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Guardar')
    return b ? !b.disabled : null
  })
  info(`the «Guardar» button is ${saveEnabled ? 'enabled (not pressed)' : 'disabled'}`)
  await capture('real-03-editor-without-controller')

  // The log: everything the app did with the board.
  await click(button, 'Ver el registro')
  await until(() => !!document.querySelector('#log-list'))
  const lines = await u.logLines()
  info(`log (${lines.length} lines):`)
  for (const l of lines) info(`  ${l}`)
  check('the log tells of no profile or preferences sent to the controller', !lines.some((l) => /saved|sent|written|being tested|commit|stage/i.test(l)), '')
}

// ---------------------------------------------------------------------------- the layout

const WIDTHS = [600, 700, 900, 1100, 1400]
const SCALES = [1, 1.25, 1.5]
const TEST_HEIGHT = 720
/** The minimum width the window allows: below it, a table that scrolls sideways inside its card is expected. */
const WINDOW_MIN_WIDTH = 900
const PRESSURE_CARD = 'section[aria-labelledby="live-title"]'

/** The root font for "text at 150 %" (16 px × 1.5): what the browser's or Windows' font size setting changes. */
const LARGE_ROOT_FONT_SIZE = '24px'

/**
 * Sets the root font (`px`, for example '24px') or removes it (`null`: back to the stylesheet's), and signals with a
 * `resize` as the browser does when changing it: that is where `useTextScale` reads the map's text scale from. If there is nothing to
 * remove, it touches nothing and signals nothing.
 */
async function setRootFontSize(u, px) {
  await u.inPage((v) => {
    const root = document.documentElement
    if (v === null && !root.style.fontSize) return
    if (v === null) root.style.removeProperty('font-size')
    else root.style.fontSize = v
    window.dispatchEvent(new Event('resize'))
  }, px)
}

/**
 * Sets the window to a size and a scale (emulated through DevTools) and waits for it to paint. The scale only changes the screen
 * pixels per CSS pixel (`deviceScaleFactor`); what makes the text grow, and with it the map, is the root font, which is
 * requested with `fontSize` (for example `LARGE_ROOT_FONT_SIZE`). Without `fontSize`, the one a previous measurement left is removed.
 */
async function setSize(u, width, scale, height = TEST_HEIGHT, fontSize = null) {
  await u.cdp.send('Emulation.setDeviceMetricsOverride', { width: width, height: height, deviceScaleFactor: scale, mobile: false })
  await setRootFontSize(u, fontSize)
  await wait(450)
}

const removeSize = (u) => u.cdp.send('Emulation.clearDeviceMetricsOverride')

/**
 * Measures the layout of what is on screen (or of `scope`, a selector): three consecutive
 * readings, because the demo signal changes the numbers (and their width) every frame.
 */
async function measureNow(u, scope = null) {
  const m = { boxes: 0, overlaps: 0, overflows: 0, outside: 0, scrolling: 0, scrollH: false, detail: new Set() }
  for (let i = 0; i < 3; i++) {
    const r = await u.inPage(reviewLayout, scope)
    m.boxes = Math.max(m.boxes, r.boxes)
    m.overlaps = Math.max(m.overlaps, r.nOverlaps)
    m.overflows = Math.max(m.overflows, r.nOverflows)
    m.outside = Math.max(m.outside, r.nOutside)
    m.scrolling = Math.max(m.scrolling, r.nScrolling)
    m.scrollH ||= r.page.doc || r.page.main
    for (const s of r.overlaps) m.detail.add(`«${s.a.text}» and «${s.b.text}» overlap (${s.width}×${s.height} px)`)
    for (const d of r.overflows) m.detail.add(`«${d.text}» does not fit (${d.content} > ${d.box} px${d.points ? ', cut off with an ellipsis' : ''})`)
    for (const f of r.outside) m.detail.add(`«${f.text}» spills out of its card`)
    for (const d of r.scrolling) m.detail.add(`scrolls sideways inside «${d.card}» (${d.content} > ${d.box} px in ${d.element})`)
    if (r.page.doc || r.page.main) m.detail.add('the screen scrolls sideways')
    if (i < 2) await wait(300)
  }
  return m
}

/**
 * A layout is bad if something overlaps, is cut off or spills out; if the whole screen scrolls sideways; or, with the window
 * at its minimum width or more, if something scrolls sideways inside its card (a table that does not fit).
 */
const isBad = (f) => f.overlaps + f.overflows + f.outside > 0 || f.scrollH || (f.width >= WINDOW_MIN_WIDTH && f.scrolling > 0)

/** One line per width, with the three scales: overlaps / does not fit / outside the card (↔ if it scrolls sideways; ⇆ if something scrolls inside its card). */
function layoutTable(title, rows) {
  info(`${title} — per scale: overlapped / do not fit / outside their card (↔ = the screen scrolls sideways)`)
  for (const width of WIDTHS) {
    const cells = SCALES.map((e) => {
      const f = rows.find((x) => x.width === width && x.scale === e)
      return `×${e}: ${f.overlaps}/${f.overflows}/${f.outside}${f.scrollH ? '↔' : ''}${f.scrolling > 0 ? '⇆' : ''}`
    })
    info(`  ${String(width).padStart(4)} px   ${cells.join('    ')}`)
  }
}

/** The check has to be able to fail: it sees two texts that overlap and one cut off with an ellipsis. */
async function layoutControl(u) {
  await u.inPage(() => {
    const el = document.createElement('div')
    el.id = 'layout-control'
    el.style.cssText = 'position:absolute;left:40px;top:40px;width:220px;height:70px;font:14px sans-serif;background:white;color:black'
    // Without `innerHTML`: not even in the test tools is raw HTML painted.
    const chunks = [
      ['position:absolute;left:0;top:0', 'sip −100 %'],
      ['position:absolute;left:8px;top:3px', 'puff +100 %'],
      ['position:absolute;left:0;top:40px;width:40px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis', 'a text that does not fit'],
      // A box that scrolls sideways with something wider inside (a table that does not fit).
      ['position:absolute;left:120px;top:40px;width:90px;overflow-x:auto;white-space:nowrap', 'a table much wider than its box'],
    ]
    for (const [style, text] of chunks) {
      const s = document.createElement('span')
      s.style.cssText = style
      s.textContent = text
      el.append(s)
    }
    ;(document.querySelector('main') ?? document.body).append(el)
  })
  const m = await u.inPage(reviewLayout, '#layout-control')
  await u.inPage(() => document.getElementById('layout-control')?.remove())
  check('(control) the check sees two texts that overlap, one cut off with an ellipsis and a box that scrolls sideways', m.nOverlaps >= 1 && m.nOverflows >= 1 && m.nScrolling >= 1, `overlapped ${m.nOverlaps}, do not fit ${m.nOverflows}, scroll ${m.nScrolling}`)

  // The notice of what was done goes ON TOP of the content on purpose: with a solid background it covers what is below without mixing with it and does not count as overlapped;
  // with a transparent background it would mix with what is below, and that does have to count. (Outside `main`: inside, the stylesheet takes that region out of place.)
  await u.inPage(() => {
    const box = document.createElement('div')
    box.id = 'layer-control'
    box.style.cssText = 'position:fixed;left:40px;top:300px;width:260px;height:70px;font:14px sans-serif;background:white;color:black;z-index:50'
    const below = document.createElement('span')
    below.style.cssText = 'position:absolute;left:0;top:0'
    below.textContent = 'text under the notice'
    const layer = document.createElement('div')
    layer.setAttribute('data-region', 'notices')
    layer.style.cssText = 'position:absolute;left:0;top:0;width:260px;height:30px;background:rgb(226, 242, 234)'
    const above = document.createElement('span')
    above.textContent = 'the notice of what was done'
    layer.append(above)
    box.append(below, layer)
    document.body.append(box)
  })
  const solid = await u.inPage(reviewLayout, '#layer-control')
  await u.inPage(() => {
    document.querySelector('#layer-control [data-region="notices"]').style.background = 'transparent'
  })
  const transparent = await u.inPage(reviewLayout, '#layer-control')
  await u.inPage(() => document.getElementById('layer-control')?.remove())
  check('(control) a notice with a solid background over a text does not count as overlapped, and with a transparent background it does', solid.nOverlaps === 0 && transparent.nOverlaps >= 1, `with solid background ${solid.nOverlaps}, with transparent background ${transparent.nOverlaps}`)
}

/**
 * Walks the five screens at 5 widths × 3 scales (the scale is that of the PC screen: 100, 125
 * and 150 %) and measures with `getBoundingClientRect` and `scrollWidth`, not with jsdom, that no text overlaps,
 * is cut off or spills out of its card. Separately, the "Presión en vivo" card of the editor and that of the controller.
 * Leaves the table in `layout.json` in the captures folder.
 */
async function layout(u) {
  info('--- layout at 5 widths × 3 scales (the real window; the minimum width the window allows is 900)')
  await layoutControl(u)
  const full = {}
  // "Importar y exportar" is measured with "Juegos" (it is the block at its end), and so is the "En el mando" row. The Editor is
  // measured with each of its two drawings: the mouthpiece (where it opens) and the Xbox controller.
  const screens = [['Editor', 'mouthpiece'], ['Editor', 'xbox'], ['Avanzado'], ['Juegos'], ['Mando']]
  for (const [section, drawing] of screens) {
    const name = drawing === 'xbox' ? 'Editor (Xbox drawing)' : section
    await u.click(u.button, section, 'nav')
    await wait(500)
    if (drawing) await showDrawing(u, drawing)
    // "Avanzado" is measured with all groups open: what is folded is not seen and there is nothing to measure.
    if (name === 'Avanzado') await openAdvancedGroups(u)
    const rows = []
    for (const width of WIDTHS) {
      for (const scale of SCALES) {
        await setSize(u, width, scale)
        rows.push({ width, scale, ...(await measureNow(u)) })
      }
    }
    // The pressure card, separately (in the editor and on the controller screen).
    if (name === 'Editor' || name === 'Mando') {
      const card = name === 'Editor' ? PRESSURE_CARD : 'section[aria-labelledby="controller-pressure"]'
      const only = []
      for (const width of WIDTHS) {
        for (const scale of SCALES) {
          await setSize(u, width, scale)
          only.push({ width, scale, ...(await measureNow(u, card)) })
        }
      }
      layoutTable(`«Presión en vivo» card of ${name}`, only)
      const bad = only.filter(isBad)
      check(
        `the «Presión en vivo» card of ${name}: no text overlaps, is cut off or spills out of the card (${only.length} sizes)`,
        bad.length === 0 && only.every((f) => f.boxes >= 10),
        bad.slice(0, 3).map((f) => `${f.width}×${f.scale}: ${[...f.detail].slice(0, 3).join('; ')}`).join(' | ') || `${only[0].boxes} texts measured`,
      )
      full[`${name} (pressure card)`] = only.map(({ detail, ...r }) => ({ ...r, detail: [...detail] }))
    }
    await removeSize(u)
    layoutTable(name, rows)
    const bad = rows.filter(isBad)
    check(
      `layout of «${name}»: no text overlaps, is cut off or spills out of its card (${rows.length} sizes)`,
      bad.length === 0,
      bad.slice(0, 3).map((f) => `${f.width}×${f.scale}: ${[...f.detail].slice(0, 3).join('; ')}`).join(' | '),
    )
    full[name] = rows.map(({ detail, ...r }) => ({ ...r, detail: [...detail] }))
  }
  await editorLayout(u, full)
  await mapZonesByWidth(u)
  try {
    writeFileSync(join(ARGS.captures, 'layout.json'), JSON.stringify({ widths: WIDTHS, scales: SCALES, height: TEST_HEIGHT, full }, null, 2))
  } catch (e) {
    info(`could not write layout.json: ${e?.message ?? e}`)
  }
  await editorCaptures(u)
}

/** The window widths of the Editor between the minimum and a large monitor, with the most common desktop ones. */
const EDITOR_WIDTHS = [900, 1000, 1100, 1150, 1200, 1280, 1400, 1600]

/** How many values (rows with their origin) the "Sensibilidad" block shows. */
const BLOCK_VALUES = 11
/**
 * How many of them carry a slider: sip ×3, puff ×3, LED brightness, buzzer volume and the lip's minimum and maximum. The eleventh ("Cambiar el
 * labio por otra entrada") is a choice between two options, with no slider. They were 9 when the block carried the soft-gesture delay and the joystick.
 */
const BLOCK_SLIDERS = 10
/** The "Sensibilidad" block of the Editor. */
const SENSITIVITY_BLOCK = 'section:has([data-sensitivity])'

/**
 * The Editor at 900-1600 px (the `WIDTHS` matrix only has one width between 900 and 1400), on the mouthpiece drawing with the
 * centre tube's panel open (where gestures are edited since the gesture table went away, 2026-12-03): the drawing card does not
 * scroll sideways inside itself and carries no slider; no text overlaps or spills out, and the slider of each of the 10 settings
 * with one in the sensitivity block measures at least 120 px, without the block scrolling sideways. It is measured with the
 * block at rest and with own values (each with its "Restablecer"); the controller's sensitivity one is measured by the
 * `--only sensitivity` walkthrough.
 */
async function editorLayout(u, full = {}) {
  info('--- the Editor at 900-1600 px wide (scale 100 %, 760 px tall), on the mouthpiece drawing with the centre tube panel open')
  await u.click(u.button, 'Editor', 'nav')
  await wait(400)
  await showDrawing(u, 'mouthpiece')
  if (!(await u.inPage(() => document.querySelector('#part-detail')?.textContent === 'Tubo central'))) await u.click(u.button, 'Tubo central', '[data-part="center"]')
  await u.until(() => !!document.querySelector('section[aria-labelledby="part-detail"]'))
  // If the profile starts with no changes, it is left the same: trying values on the controller leaves it "being tried" even if they are removed afterwards.
  const clean = !(await u.profileState()).includes('Cambios sin guardar')
  const states = [
    ['at rest', null],
    ['with own values', 'own'],
  ]
  const all = []
  for (const [state, setIt] of states) {
    if (setIt) await sensitivityPrepareState(u, setIt)
    const rows = []
    for (const width of EDITOR_WIDTHS) {
      await setSize(u, width, 1, 760)
      const m = await measureNow(u)
      const block = await measureNow(u, SENSITIVITY_BLOCK)
      const sizes = await u.inPage(() => {
        const card = document.querySelector('section[aria-labelledby="controller-title"]')
        const block = document.querySelector('[data-sensitivity]')?.closest('section')
        const sliders = [...(block?.querySelectorAll('input[type=range]') ?? [])].map((d) => d.getBoundingClientRect().width)
        const columns = block ? new Set([...block.querySelectorAll('[data-sensitivity]')].map((f) => Math.round(f.getBoundingClientRect().left))).size : 0
        // Where the panel goes: beside the map (side by side) or under it.
        const map = card?.querySelector('[data-region="device-map"]')?.getBoundingClientRect()
        const panel = card?.querySelector('section[aria-labelledby="part-detail"]')?.getBoundingClientRect()
        return {
          sliders: sliders.length,
          minimum: sliders.length ? Math.round(Math.min(...sliders)) : 0,
          inDrawing: card ? card.querySelectorAll('input[type=range]').length : null,
          bar: card ? card.scrollWidth - card.clientWidth : null,
          blockOverflows: block ? block.scrollWidth - block.clientWidth : null,
          columns,
          panel: map && panel ? (panel.left >= map.right - 1 ? 'beside' : 'under') : 'none',
        }
      })
      rows.push({ width, scale: 1, ...m, block: { overlaps: block.overlaps, overflows: block.overflows, outside: block.outside, detail: [...block.detail] }, sizes })
      info(
        `  ${String(width).padStart(4)} px  ${state.padEnd(35)} block in ${sizes.columns} column(s)  slider ≥ ${sizes.minimum} px (${sizes.sliders})  drawing card bar: ${sizes.bar}  block overflows: ${sizes.blockOverflows}  part panel: ${sizes.panel}`,
      )
    }
    all.push([state, rows])
  }
  await removeSize(u)
  await sensitivityPrepareState(u, 'rest')
  if (clean) {
    await u.click(u.button, 'Descartar')
    await u.click(u.button, 'Descartar los cambios', '[role=alertdialog]')
    await u.until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.match(/Todo guardado|Guardado en el/))
    // The "Cambios descartados" notice is removed so that it does not cover what is captured next.
    await u.inPage(() => document.querySelector('button[aria-label="Cerrar el aviso"]')?.click())
    await wait(300)
  }
  const bad = all.flatMap(([state, rows]) =>
    rows
      .filter(
        (f) =>
          isBad(f) ||
          f.block.overlaps + f.block.overflows + f.block.outside > 0 ||
          f.sizes.minimum < 120 ||
          f.sizes.sliders !== BLOCK_SLIDERS ||
          f.sizes.inDrawing !== 0 ||
          f.sizes.bar > 1 ||
          f.sizes.blockOverflows > 1,
      )
      .map((f) => ({ state, ...f })),
  )
  check(
    `the Editor between 900 and 1600 px, at rest and with own values (each with its «Restablecer»), with a part panel open: the drawing card does not scroll sideways or carry sliders, nothing overlaps or spills out, and the ${BLOCK_SLIDERS} sensitivity sliders measure 120 px or more (${all.length * EDITOR_WIDTHS.length} measurements)`,
    bad.length === 0,
    bad.map((f) => `${f.width} (${f.state}): slider ${f.sizes.minimum} px (${f.sizes.sliders}), in the drawing ${f.sizes.inDrawing}, bar ${f.sizes.bar}, block ${f.sizes.blockOverflows}, ${[...f.detail, ...f.block.detail].slice(0, 2).join('; ')}`).join(' | '),
  )
  full['Editor 900-1600'] = all.flatMap(([state, rows]) => rows.map(({ detail, ...r }) => ({ state, ...r, detail: [...detail] })))
  await typedValueError(u, full)
}

/**
 * A value typed in a setting's field and out of range ("999") shows its error. That error used to be painted INSIDE
 * the field's narrow wrapper (373-513 px in a 382 row) and fell on top of the label and the slider of the neighbouring column; the smoke test
 * did not see it because it never provoked that state (`reviewLayout` does see it: 2-3 overlaps). At 900, 1100 and 1400 px, with the error in view: nothing
 * overlaps or spills out of the sensitivity block, the notice fits inside the control's box and that setting's slider measures 120 px or more. Then the previous
 * value is typed again and the error goes away. The profile does not change: an out-of-range value is not applied.
 */
async function typedValueError(u, full = {}) {
  info('--- G-03: the error of a value typed in the field (999), at 900, 1100 and 1400 px wide')
  const PREF = 'sip_threshold_soft'
  const field = `[data-sensitivity="${PREF}"] input:not([type=range])`
  const type = async (text) => {
    await u.click((c) => document.querySelector(c), field)
    await u.inPage((c) => document.querySelector(c).select(), field)
    await u.cdp.send('Input.insertText', { text: text })
    await press(u, 'Enter')
  }
  const rows = []
  for (const width of [900, 1100, 1400]) {
    await setSize(u, width, 1, 760)
    const before = await u.inPage((c) => document.querySelector(c).value, field)
    await type('999')
    await u.until((p) => !!document.querySelector(`[data-sensitivity="${p}"] [role=alert]`), PREF)
    const m = await measureNow(u, SENSITIVITY_BLOCK)
    const box = await u.inPage((p) => {
      const row = document.querySelector(`[data-sensitivity="${p}"]`)
      const alert = row.querySelector('[role=alert]')
      const control = alert.parentElement.getBoundingClientRect()
      const a = alert.getBoundingClientRect()
      return {
        inside: a.left >= control.left - 1 && a.right <= control.right + 1,
        alert: `${Math.round(a.width)}×${Math.round(a.height)}`,
        control: Math.round(control.width),
        slider: Math.round(row.querySelector('input[type=range]').getBoundingClientRect().width),
      }
    }, PREF)
    await type(before)
    await u.until((p) => !document.querySelector(`[data-sensitivity="${p}"] [role=alert]`), PREF)
    rows.push({ width, overlaps: m.overlaps, overflows: m.overflows, outside: m.outside, detail: [...m.detail], ...box })
  }
  const bad = rows.filter((f) => f.overlaps + f.overflows + f.outside > 0 || !f.inside || f.slider < 120)
  check(
    'the error of an out-of-range value typed in the field (999) overlaps nothing, fits in the control box and leaves the slider at 120 px or more, at 900, 1100 and 1400 px (G-03)',
    bad.length === 0,
    bad.map((f) => `${f.width}: alert ${f.alert} in a control of ${f.control}, slider ${f.slider}, overlapped ${f.overlaps}, outside ${f.outside}${f.detail.length ? `, ${f.detail.slice(0, 2).join('; ')}` : ''}`).join(' | '),
  )
  full['Editor typed value error'] = rows
  await removeSize(u)
}

/**
 * Leaves the Editor's sensitivity block in a state to be measured: `rest` (no rows of this game) or `own` (values of this game in
 * a sip row, a puff row, the LED brightness and the lip, each with its "Restablecer"). The block no longer has the "De este juego / Del
 * mando" selector (inside a game the sensitivity is the game's) nor the soft-gesture delay and the joystick, which went to "Avanzado".
 * It types with the keyboard in the fields, as the person would, and to go back to `rest` it presses the "Restablecer" buttons.
 */
async function sensitivityPrepareState(u, state) {
  await u.click(u.button, 'Editor', 'nav')
  await u.until(() => !!document.querySelector('[data-sensitivity]'))
  const field = (pref) => `[data-sensitivity="${pref}"] input:not([type=range])`
  const type = async (pref, text) => {
    await u.click((c) => document.querySelector(c), field(pref))
    await u.inPage((c) => document.querySelector(c).select(), field(pref))
    await u.cdp.send('Input.insertText', { text: text })
    await press(u, 'Enter')
  }
  // Any own values from before are removed, to always start from the same place.
  for (let i = 0; i < 12; i++) {
    const exists = await u.inPage(() => document.querySelector('[data-sensitivity] button[aria-label^="Restablecer"]') !== null)
    if (!exists) break
    await u.click(() => document.querySelector('[data-sensitivity] button[aria-label^="Restablecer"]'))
    await wait(200)
  }
  if (state === 'rest') return
  if (state === 'own') {
    for (const [pref, text] of [['sip_threshold_soft', '10'], ['puff_threshold', '55'], ['brightness', '60'], ['lip_position_minimum', '12']]) {
      await type(pref, text)
      await u.until((p) => !!document.querySelector(`[data-sensitivity="${p}"] button[aria-label^="Restablecer"]`), pref)
    }
  }
}

/** The editor, in light and dark, at the review sizes: at the very top, the drawing (the mouthpiece), the pressure card and below. */
async function editorCaptures(u) {
  await u.click(u.button, 'Editor', 'nav')
  await wait(400)
  await showDrawing(u, 'mouthpiece')
  for (const [width, height] of [
    [900, 600],
    [1100, 760],
    [1150, 760],
    [632, 520],
  ]) {
    await setSize(u, width, 1, height)
    for (const theme of ['light', 'dark']) {
      await u.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme === 'dark' ? 'dark' : '' }] })
      await wait(300)
      await u.inPage(() => document.querySelector('main').scrollTo(0, 0))
      await u.capture(`editor-${width}x${height}-${theme}-top`)
      await u.inPage((t) => document.querySelector(t).scrollIntoView({ block: 'start' }), PRESSURE_CARD)
      await u.capture(`editor-${width}x${height}-${theme}-pressure`)
      await u.inPage((c) => document.querySelector(c).scrollIntoView({ block: 'start' }), MAP_CARD)
      await u.capture(`editor-${width}x${height}-${theme}-drawing`)
      await u.inPage((s) => document.querySelector(s).scrollIntoView({ block: 'start' }), SENSITIVITY_BLOCK)
      await u.capture(`editor-${width}x${height}-${theme}-sensitivity`)
      await u.inPage((s) => document.querySelector(s).nextElementSibling?.scrollIntoView({ block: 'end' }), SENSITIVITY_BLOCK)
      await u.capture(`editor-${width}x${height}-${theme}-bottom`)
    }
  }
  await u.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: '' }] })
  await removeSize(u)
  await wait(300)
}

// ---------------------------------------------------------------------------- the controller map

const MAP_CARD = 'section[aria-labelledby="controller-title"]'

/** Captures the whole map card (without removing focus: the keyboard ring is seen if there is one). */
async function captureMap(u, name, scroll = true) {
  const box = await u.inPage((s, d) => {
    const el = document.querySelector(s)
    if (d) el.scrollIntoView({ block: 'start' })
    const b = el.getBoundingClientRect()
    return { x: b.x, y: b.y, width: b.width, height: b.height, scale: 1 }
  }, MAP_CARD, scroll)
  await wait(250)
  const r = await u.cdp.send('Page.captureScreenshot', { format: 'png', clip: box })
  writeFileSync(join(ARGS.captures, `${name}.png`), Buffer.from(r.data, 'base64'))
  info(`capture ${name}.png`)
}

/** What is seen of the map: how many buttons, labels and lines there are, and whether the photo and the font are the right ones. */
const readMap = (u) =>
  u.inPage(async () => {
    const g = document.querySelector('svg[role=group]')
    const buttons = [...g.querySelectorAll('[role=button][data-output]')]
    const vb = g.viewBox.baseVal
    const box = g.getBoundingClientRect()
    const photo = g.querySelector('image')
    let natural = null
    try {
      const img = new Image()
      img.src = photo.getAttribute('href')
      await img.decode()
      natural = [img.naturalWidth, img.naturalHeight]
    } catch {}
    const fontSizes = [...g.querySelectorAll('text')].map((t) => parseFloat(getComputedStyle(t).fontSize))
    return {
      buttons: buttons.length,
      unnamed: buttons.filter((b) => !b.getAttribute('aria-label')).length,
      labels: g.querySelectorAll('[data-chip]').length,
      lines: g.querySelectorAll('[data-control]').length,
      natural,
      width: Math.round(box.width),
      scale: Math.round((box.width / vb.width) * 1000) / 1000,
      photoWidth: Math.round(photo.getBoundingClientRect().width),
      minFontSize: Math.min(...fontSizes) * (box.width / vb.width),
      legend: !!document.querySelector('section[aria-labelledby="controller-title"] ul'),
    }
  })

/**
 * The map's font in screen pixels (the drawing measures one pixel per unit): that of the label names and that of the smallest
 * text of all. It is what actually reached the map from the text scale (`useTextScale`).
 */
const readMapFontSize = (u) =>
  u.inPage(() => {
    const g = document.querySelector('svg[role=group]')
    const k = g.getBoundingClientRect().width / g.viewBox.baseVal.width
    const px = (selector) => [...g.querySelectorAll(selector)].map((t) => parseFloat(getComputedStyle(t).fontSize) * k)
    return { name: Math.min(...px('.map-name')), minimum: Math.min(...px('text')) }
  })

/** The font of the label names and that of the smallest text with the system text at 16 px (`NAME_FONT_SIZE` and `EXTRA_FONT_SIZE` in `map-geometry.ts`). */
const NORMAL_NAME_FONT_SIZE = 14
const NORMAL_MIN_FONT_SIZE = 11.5

/**
 * Checks that the map applied the text scale: with the root font at `root` px (16 = the usual one), its names measure
 * 14 px × root / 16 and no text goes below 11.5 px × root / 16. Changing the root font without telling the map (without the `resize`
 * that `useTextScale` reads) leaves the scale of the previous measurement: the root font would be the requested one and the map would not have
 * noticed. It waits up to a second for the map to repaint, but a map that did not receive the notice does not update by itself. `root` is what was
 * REQUESTED, not what was read. Returns `null` if all is well, or
 * what is wrong.
 */
async function textScaleDidNotReachMap(u, root) {
  const f = root / 16
  let l = null
  for (let i = 0; i < 6; i++) {
    l = await readMapFontSize(u)
    if (Math.abs(l.name - NORMAL_NAME_FONT_SIZE * f) <= 0.3 && l.minimum >= NORMAL_MIN_FONT_SIZE * f - 0.3) return null
    if (i < 5) await wait(200)
  }
  return `with the root font at ${root} px the names measure ${l.name.toFixed(1)} px (expected ${(NORMAL_NAME_FONT_SIZE * f).toFixed(1)}) and the smallest text ${l.minimum.toFixed(1)} px (expected ${(NORMAL_MIN_FONT_SIZE * f).toFixed(1)} or more)`
}

/**
 * A point, on screen, that belongs to the photo button (the closest to its centre: that of a curved shape, like a
 * bumper, falls outside it), and who is on top: it has to be it.
 */
const buttonCenter = (u, output) =>
  u.inPage((s) => {
    const z = document.querySelector(`[data-output="${s}"]`)
    z.scrollIntoView({ block: 'center' })
    const b = z.getBoundingClientRect()
    const cx = b.x + b.width / 2
    const cy = b.y + b.height / 2
    const es = (x, y) => document.elementFromPoint(x, y)?.closest('[data-output]') === z
    let point = es(cx, cy) ? [cx, cy] : null
    if (!point) {
      let near = Infinity
      for (let i = 0; i <= 24; i++) {
        for (let j = 0; j <= 24; j++) {
          const x = b.x + (b.width * i) / 24
          const y = b.y + (b.height * j) / 24
          const dist = Math.hypot(x - cx, y - cy)
          if (dist < near && es(x, y)) {
            near = dist
            point = [x, y]
          }
        }
      }
    }
    const [x, y] = point ?? [cx, cy]
    return { x, y, above: document.elementFromPoint(x, y)?.closest('[data-output]')?.getAttribute('data-output') ?? null }
  }, output)

/**
 * What is seen of a photo button while it is pressed: its zone (state and light) and the line of ITS control (not that of any that
 * is lit: the simulated telemetry lights others at the same time). `lineColor` and `lightColor` are the computed colours of the lit
 * line and of the light, which is what the high-contrast check looks at.
 */
const readPressedButton = (u, output) =>
  u.inPage(
    (s, id) => {
      const z = document.querySelector(`[data-output="${s}"]`)
      const control = document.querySelector(`svg[role=group] [data-control="${id}"]`)
      const strokeLine = control ? (control.querySelectorAll('polyline')[1] ?? null) : null
      const lit = control?.querySelector('.map-line-lit') ?? null
      const light = z.querySelector('.map-light')
      return {
        zone: z.getAttribute('data-status'),
        glow: !!z.querySelector('.fill-light'),
        control: control ? control.getAttribute('data-status') : null,
        thickness: strokeLine ? Number(strokeLine.getAttribute('stroke-width')) : null,
        lineClass: strokeLine ? strokeLine.getAttribute('class') : null,
        lineColor: lit ? getComputedStyle(lit).stroke : null,
        lightColor: light ? getComputedStyle(light).fill : null,
      }
    },
    output,
    outputControl(output),
  )

/** The photo button that is chosen (the one with `aria-pressed`, the one with its panel open), or `null`. */
const chosenOutput = (u) => u.inPage(() => document.querySelector('svg[role=group] [data-output][aria-pressed="true"]')?.getAttribute('data-output') ?? null)

/**
 * Leaves the map's choice as it was (`before`: a button or `null`). Releasing the mouse over a button is a click and CHOOSES that button
 * (opens its panel; another click deselects it): an attempt that is deemed failed, but did reach the click, cannot leave the
 * choice changed for the next attempt or for the caller.
 */
async function restoreSelection(u, before) {
  const now = await chosenOutput(u)
  if (now === before) return
  if (now !== null) await clickButton(u, now)
  if (before !== null) await clickButton(u, before)
}

/**
 * Holds down the photo button with the real mouse and says how it ends up (`readPressedButton`). It leaves the mouse pressed
 * if it lights up: the caller releases it with `releaseButton`, with the `point` it returns.
 *
 * The centre is measured just before pressing and revalidated after moving the mouse: the simulated telemetry repaints the map
 * several times a second and, if something moved between the measurement and the press, the click lands elsewhere. If it still does not
 * light the button, it is released and repeated ONCE with a new measurement. The retry is transparent: before repeating, the
 * map's choice is left as it was (the release click chooses the button and opens its panel, and the caller's would close it), and it is not
 * hidden: it is recorded in `retries` (standard output, the final count and `result.json`) with the detail of the first
 * failure. `purpose` says which test it is for, for the warning.
 */
async function holdDown(u, output, purpose = 'the map') {
  const chosenBefore = await chosenOutput(u)
  const attempts = []
  let point = null
  let pressed = null
  for (let i = 0; i < 2; i++) {
    point = await buttonCenter(u, output)
    await u.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y })
    const still = await u.inPage((s, x, y) => document.elementFromPoint(x, y)?.closest('[data-output]')?.getAttribute('data-output') === s, output, point.x, point.y)
    if (!still) {
      attempts.push(`the point (${point.x.toFixed(1)}, ${point.y.toFixed(1)}) no longer belonged to «${output}»`)
      continue
    }
    await u.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 })
    await wait(150)
    pressed = await readPressedButton(u, output)
    if (pressed.zone === 'lit') break
    // If the button is no longer under the mouse, it is not that it is slow: the page moved (that is how "guide" was lost, when a notice expired and
    // pushed the content). Say so, so that the retry does not hide the cause.
    const stillBelow = await u.inPage((s, x, y) => document.elementFromPoint(x, y)?.closest('[data-output]')?.getAttribute('data-output') === s, output, point.x, point.y)
    attempts.push(`did not light up (${JSON.stringify(pressed)}${stillBelow ? '' : '; the button was no longer under the mouse: the page moved'})`)
    await releaseButton(u, point)
    await restoreSelection(u, chosenBefore)
  }
  if (attempts.length) retry(`${purpose}: hold down «${output}»`, `${attempts.length} failed attempt(s) before the final one: ${attempts.join('; ')}`)
  return { point, pressed: pressed ?? (await readPressedButton(u, output)), attempts: attempts.length }
}

/** Releases the mouse where it was pressed and lets pass the moment the map takes to notice it. */
async function releaseButton(u, point) {
  await u.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 })
  await wait(150)
}

/** A real click (press and release) at a point of the photo button. */
async function clickButton(u, output) {
  const c = await buttonCenter(u, output)
  await u.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y })
  await u.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: c.x, y: c.y, button: 'left', clickCount: 1 })
  await u.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c.x, y: c.y, button: 'left', clickCount: 1 })
  await wait(200)
}

/** A real click on the button with that text (or accessible name), if it is on screen. */
async function clickByText(u, text) {
  const exists = await u.inPage((t) => [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === t || b.getAttribute('aria-label') === t), text)
  if (exists) await u.click(u.button, text)
}

/**
 * The map, in the real window and with the simulated controller: 25 named buttons, the photo loaded, the font at its
 * size; holding down a button with the mouse lights it (and its line turns green and thick) and releasing it
 * turns it off; the keyboard walks them in reading order, with the focus ring, and Enter chooses; a click on a
 * label chooses. It does not touch the profile.
 */
async function mapTest(u) {
  info('--- the controller map')
  await showDrawing(u, 'xbox')
  const m = await readMap(u)
  check('the map has 25 named buttons, 14 lines, labels and the legend', m.buttons === 25 && m.unnamed === 0 && m.lines === 14 && m.labels > 0 && m.legend, JSON.stringify(m))
  check('the controller photo loads from the app itself (1152 × 768) without violating the CSP', JSON.stringify(m.natural) === '[1152,768]', JSON.stringify(m.natural))
  check('the drawing is painted at its size (one pixel per unit) and the font does not go below 11.5 px', Math.abs(m.scale - 1) < 0.01 && m.minFontSize >= 11.5 - 0.01, `scale ${m.scale}, minimum font ${m.minFontSize.toFixed(1)} px, ${m.width} px wide, photo of ${m.photoWidth} px`)
  await captureMap(u, 'map-light')

  // The real light: what the simulated pressure lights also lights its line.
  const light = await untilOptional(
    u,
    () => {
      const z = document.querySelector('svg[role=group] [data-output][data-status="lit"]')
      const l = document.querySelector('svg[role=group] [data-control][data-status="lit"]')
      return z && l ? { output: z.getAttribute('data-output'), control: l.getAttribute('data-control'), glow: !!z.querySelector('.fill-light'), thickness: Number(l.querySelectorAll('polyline')[1].getAttribute('stroke-width')) } : null
    },
    25000,
  )
  check('the simulated pressure lights a button in the photo (with its light) and the line of its label, green and thick', !!light && light.glow && light.thickness > 3, JSON.stringify(light))
  if (light) await captureMap(u, 'map-lit-by-pressure')

  // Holding down a button with the real mouse: it lights up; on release, it goes off.
  const free = await u.inPage(() => [...document.querySelectorAll('svg[role=group] [data-output][data-status="free"]')].map((z) => z.getAttribute('data-output')).find((s) => s.startsWith('dpad') || s === 'left_stick') ?? null)
  const output = free ?? 'dpad_W'
  const c = await buttonCenter(u, output)
  check(`the centre of the «${output}» button of the photo is its own (what is pressed is what is seen)`, c.above === output, JSON.stringify(c))
  // It is measured again and pressed with revalidation: the centre above only serves for the check that it is its own.
  const { point, pressed } = await holdDown(u, output, 'the map')
  check(
    'holding a button down lights it (green light in the photo) and the line of ITS control turns green and thick',
    pressed.zone === 'lit' && pressed.glow && pressed.control === 'lit' && pressed.thickness > 3 && /stroke-active/.test(pressed.lineClass ?? ''),
    JSON.stringify(pressed),
  )
  await captureMap(u, 'map-pressed-with-mouse', false)
  await releaseButton(u, point)
  const released = await u.inPage((s) => document.querySelector(`[data-output="${s}"]`).getAttribute('data-status'), output)
  // The panel takes a moment to open after the click (once, with the capture in between, it was looked at too early).
  const opened = await untilOptional(u, () => !!document.querySelector('#output-detail') || null, 2500)
  check('on release, it goes off (and the click has chosen it: its panel opens)', released !== 'lit' && opened !== null, released)
  await clickByText(u, 'Cerrar')

  // The smoke table (`output-control.mjs`, which vitest compares with `CONTROLS`) against what the app really paints: each
  // photo zone matches a control line that exists and each line has its zones.
  const matching = await u.inPage(() => ({
    zones: [...document.querySelectorAll('svg[role=group] [data-output]')].map((z) => z.getAttribute('data-output')),
    controls: [...document.querySelectorAll('svg[role=group] [data-control]')].map((c) => c.getAttribute('data-control')),
  }))
  const withoutControl = matching.zones.filter((z) => !matching.controls.includes(outputControl(z)))
  const withoutZones = matching.controls.filter((c) => !matching.zones.some((z) => outputControl(z) === c))
  check(
    'each of the 25 zones of the photo matches a control line that exists, and each line (14) has its zones',
    matching.zones.length === 25 && matching.controls.length === 14 && withoutControl.length === 0 && withoutZones.length === 0,
    `${matching.zones.length} zones, ${matching.controls.length} controls; zones without control: ${withoutControl.join(', ') || 'none'}; controls without zones: ${withoutZones.join(', ') || 'none'}`,
  )

  // One button of each family with the real mouse: each lights its zone and the line of ITS control (the d-pad, the four
  // right-hand buttons, the bumpers, the triggers, a stick and one of its directions, and the three in the centre).
  const FAMILIES = ['dpad_N', 'dpad_E', 'A', 'B', 'X', 'Y', 'left_bumper', 'right_bumper', 'left_trigger', 'right_trigger', 'left_stick', 'right_joy_up', 'back', 'guide', 'start']
  // No "guardado" notice on screen: this test measures the map, not the notices (which the smoke test checks separately, with the mouse pressed).
  // A notice going away halfway would push the page under the pointer. If it does not go away, it carries on anyway.
  await u.until(() => !document.querySelector('[data-region="notices"] p')).catch(() => {})
  const familiesStart = Date.now()
  const wronglyPressed = []
  for (const s of FAMILIES) {
    const { point: p, pressed: r } = await holdDown(u, s, 'the button families')
    if (!(r.zone === 'lit' && r.control === 'lit' && r.thickness > 3)) wronglyPressed.push(`${s} (control ${outputControl(s)}): ${JSON.stringify(r)}`)
    await releaseButton(u, p)
  }
  await clickByText(u, 'Cerrar')
  info(`  ${FAMILIES.length} buttons pressed, one of each family, in ${Date.now() - familiesStart} ms`)
  check(
    `holding down a button of each family (${FAMILIES.join(', ')}) lights its zone and the line of ITS control, green and thick`,
    wronglyPressed.length === 0,
    wronglyPressed.join(' | '),
  )

  // A click on a gesture's label chooses the button.
  const withGesture = await u.inPage(() => document.querySelector('svg[role=group] [data-chip]')?.getAttribute('data-chip') ?? null)
  if (withGesture) {
    await u.click((s) => document.querySelector(`svg[role=group] [data-chip="${s}"]`), withGesture)
    const chosen = await u.inPage((s) => document.querySelector(`[data-output="${s}"]`).getAttribute('aria-pressed'), withGesture)
    check(`a click on the label of «${withGesture}» chooses that button (aria-pressed and its panel)`, chosen === 'true' && (await u.inPage(() => !!document.querySelector('#output-detail'))), chosen)
    await clickByText(u, 'Cerrar')
  }

  // The keyboard: a single Tab stop for the whole map; the arrows walk the buttons in reading order (Home and
  // End, to the first and the last), with its ring; Tab leaves the map; Enter chooses.
  const stops = await u.inPage(() => [...document.querySelectorAll('svg[role=group] [data-output][tabindex="0"]')].map((z) => z.getAttribute('data-output')))
  check('the map has a single Tab stop (roving tabindex), not 25', stops.length === 1, stops.join(', '))
  await u.inPage(() => document.querySelector('[data-output="left_trigger"]').focus())
  const command = []
  for (let i = 0; i < 4; i++) {
    await press(u, i === 3 ? 'ArrowDown' : 'ArrowRight')
    command.push(await u.inPage(() => document.activeElement?.getAttribute('data-output') ?? null))
  }
  check('the arrows walk the buttons in reading order (LT → LB → press → ↑ → ↓ of the left stick)', JSON.stringify(command) === JSON.stringify(['left_bumper', 'left_stick', 'left_joy_up', 'left_joy_down']), command.join(' → '))
  // `:focus-visible` takes a moment to notice that focus arrived by keyboard (once it failed when read immediately).
  let ring = null
  for (let i = 0; i < 5 && (ring === null || ring === 'none'); i++) {
    if (i > 0) await wait(200)
    ring = await u.inPage(() => {
      const r = document.activeElement?.querySelector('.focus-ring')
      return r ? getComputedStyle(r).display : null
    })
  }
  check('the button with keyboard focus carries its ring (it can be seen to be focused)', ring !== null && ring !== 'none', String(ring))
  await captureMap(u, 'map-keyboard-focus')
  await press(u, 'End')
  const atEnd = await u.inPage(() => document.activeElement?.getAttribute('data-output'))
  await press(u, 'Home')
  const atStart = await u.inPage(() => document.activeElement?.getAttribute('data-output'))
  check('End goes to the last button (right stick →) and Home to the first (LT)', atEnd === 'right_joy_right' && atStart === 'left_trigger', `${atEnd} / ${atStart}`)
  await press(u, 'ArrowRight')
  await press(u, 'ArrowRight')
  await press(u, 'Tab')
  const outside = await u.inPage(() => document.activeElement?.closest('svg[role=group]') === null)
  check('Tab takes focus out of the map (it does not walk the 25 buttons)', outside, await u.inPage(() => document.activeElement?.tagName ?? ''))
  await u.inPage(() => document.querySelector('[data-output="left_bumper"]').focus())
  await u.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
  await wait(150)
  const withEnter = await u.inPage(() => ({ state: document.activeElement.getAttribute('data-status'), chosen: document.activeElement.getAttribute('aria-pressed') }))
  await u.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await wait(150)
  const afterEnter = await u.inPage(() => ({ state: document.activeElement.getAttribute('data-status'), chosen: document.activeElement.getAttribute('aria-pressed') }))
  check('Enter chooses it and, while held, lights it; on release it goes off', withEnter.state === 'lit' && afterEnter.state !== 'lit' && afterEnter.chosen === 'true', `${JSON.stringify(withEnter)} → ${JSON.stringify(afterEnter)}`)
  await clickByText(u, 'Cerrar')

  // The press zones, measured with the browser: none goes below 24 × 24 px (WCAG 2.5.8) and the photo measures 300 px or more.
  const z = await u.inPage(measureMapZones)
  check(
    'each of the 25 outputs can be pressed in a zone of 24 × 24 px or more (what really answers the click, measured at half a pixel), and the photo measures 300 px or more',
    z.n === 25 && z.small.length === 0 && (z.mode === 'stacked' || z.photo >= 300),
    `${z.mode}, photo ${z.photo} px in a card of ${z.card}; the smallest: ${z.smallest}${z.small.length ? `; under 24: ${z.small.join(', ')}` : ''}`,
  )
}

/**
 * The window widths, with normal text and with text at 150 %, with the size of the press zones and of the photo.
 *
 * The "text at 150 %" is the root font at 24 px (plus the `resize` that tells the map), as the browser's or Windows' font size
 * setting changes it, and as the vitest tests emulate it; with the screen at 150 % (`deviceScaleFactor`)
 * alone, the map does not even notice (the CSS pixels do not change). Both are emulated at once, and the root font is left as it
 * was at the end of each measurement.
 */
async function mapZonesByWidth(u) {
  info('--- the press zones of the map and the photo, at 900-1600 px with normal text and with text at 150 %')
  await u.click(u.button, 'Editor', 'nav')
  await wait(400)
  await showDrawing(u, 'xbox')
  // `root` is the root font that each text size has to measure, written separately from `LARGE_ROOT_FONT_SIZE` on
  // purpose: it is what is expected, and the constant is what is requested (if someone changes it, the check sees it).
  const TEXTS = [
    { name: 'text 100 %', scale: 1, fontSize: null, root: 16 },
    { name: 'text 150 %', scale: 1.5, fontSize: LARGE_ROOT_FONT_SIZE, root: 24 },
  ]
  const rows = []
  try {
    for (const width of [900, 1100, 1280, 1366, 1440, 1600]) {
      for (const t of TEXTS) {
        try {
          await setSize(u, width, t.scale, 760, t.fontSize)
          const fontSize = await u.inPage(() => getComputedStyle(document.documentElement).fontSize)
          const withoutScale = await textScaleDidNotReachMap(u, t.root)
          const z = await u.inPage(measureMapZones)
          // Whether the sidebar shows only its icons (its names become `sr-only`, 1 px wide) or the icons with their names.
          const sidebar = await u.inPage(() => {
            const name = document.querySelector('aside nav li span.flex-1')
            return name && name.getBoundingClientRect().width > 1 ? 'unfolded' : 'folded'
          })
          // Whether the column of the chosen button's panel is beside the map or below it.
          const panel = await u.inPage(() => {
            const column = document.querySelector('[data-region="output-side"]')
            const map = column.previousElementSibling
            return column.getBoundingClientRect().left >= map.getBoundingClientRect().right - 1 ? 'beside' : 'below'
          })
          rows.push({ width, text: t.name, root: t.root, fontSize, withoutScale, sidebar, panel, ...z })
          info(`  ${String(width).padStart(4)} px, ${t.name} (root font ${fontSize}): ${z.mode}, photo ${z.photo} px (card ${z.card}, sidebar ${sidebar}, panel ${panel}), the smallest zone: ${z.smallest}`)
        } finally {
          await setRootFontSize(u, null)
        }
      }
    }
  } finally {
    await removeSize(u)
  }
  const fontSizeAtEnd = await u.inPage(() => getComputedStyle(document.documentElement).fontSize)
  check('when done, the root font is the usual one again (16 px): the text at 150 % does not stay set for what follows', fontSizeAtEnd === '16px', fontSizeAtEnd)
  const badFontSizes = rows.filter((f) => f.fontSize !== `${f.root}px`)
  check(
    'the smoke test «text at 150 %» really changes the root font (24 px) and the normal text is the usual one (16 px)',
    badFontSizes.length === 0,
    badFontSizes.slice(0, 3).map((f) => `${f.width} px, ${f.text}: ${f.fontSize} (expected ${f.root}px)`).join(' | '),
  )
  // And that the map noticed: the root font alone says nothing about what the map painted with it.
  const withoutScale = rows.filter((f) => f.withoutScale !== null)
  check(
    `in the ${rows.length} measurements, the map applied the text scale: its names measure 14 px × the root font / 16 and its smallest text 11.5 px × the same or more`,
    withoutScale.length === 0,
    withoutScale.slice(0, 3).map((f) => `${f.width} px, ${f.text}: ${f.withoutScale}`).join(' | '),
  )
  // The floor of the photo and the zones holds across the whole range and in both modes (stacked: the photo fills the card; side: with the labels at the sides).
  const bad = rows.filter((f) => f.n !== 25 || f.small.length > 0 || f.photo < 300)
  check(
    `at ${rows.length} window sizes (900 to 1600 px, with normal text and at 150 %), in both modes, the map photo measures 300 px or more and each output has a press zone of 24 × 24 px or more`,
    bad.length === 0,
    bad.slice(0, 3).map((f) => `${f.width}, ${f.text}, ${f.mode}: photo ${f.photo}, ${f.n} zones, under 24: ${f.small.join(', ')}`).join(' | '),
  )
  // The photo does not shrink when the window is widened, and it is measured within each mode (stacked and side) for each text size. The
  // steps left out are stacked to side, the one where the sidebar unfolds and the one where the output panel moves beside the
  // map (the comparison, with its reasons and its vitest tests, is in `photo-does-not-shrink.mjs`); those steps only have to
  // meet the 300 px floor of the check above.
  const { shrunk, excluded } = comparePhoto(rows, TEXTS.map((t) => t.name))
  for (const e of excluded) info(`  step left out of the comparison (stacked to side, the sidebar unfolds, or the output panel moves beside the map): ${e}`)
  const summary = TEXTS.map((t) => `${t.name}: ${rows.filter((f) => f.text === t.name).map((f) => `${f.photo}${f.mode === 'stacked' ? 's' : 'd'}`).join(' → ')}`).join(' | ')
  check('the photo does not shrink when the window is widened from 900 to 1600 px, within each mode and with each text size (the steps from stacked to side, where the sidebar unfolds and where the output panel moves beside the map are left out)', shrunk.length === 0, `${shrunk.join(' | ')}${shrunk.length ? ' || ' : ''}${summary} (s = stacked, d = side)`)
}

/**
 * Windows high contrast, with DevTools emulation (`forced-colors: active`; Chromium does not paint the system colours
 * when emulating it, but it does apply the map's rules): the rules match and compute system colours (the text and its pill do not
 * end up the same colour) and what is pressed becomes `Highlight`. It is done in the Editor with a profile open.
 */
async function highContrastTest(u) {
  info('--- the map with emulated high contrast')
  await showDrawing(u, 'xbox')
  await u.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] })
  await wait(300)
  const color = (css) =>
    u.inPage((c) => {
      const p = document.createElement('i')
      p.style.color = c
      document.body.append(p)
      const v = getComputedStyle(p).color
      p.remove()
      return v
    }, css)
  const [canvas, canvasText, highlight, buttonText] = [await color('Canvas'), await color('CanvasText'), await color('Highlight'), await color('ButtonText')]
  const matches = await u.inPage(() => matchMedia('(forced-colors: active)').matches)
  const pill = await u.inPage(() => {
    const r = document.querySelector('svg[role=group] .map-pill')
    const t = r?.parentElement?.querySelector('.map-pill-text')
    const l = document.querySelector('svg[role=group] .map-line')
    const h = document.querySelector('svg[role=group] .map-halo')
    const n = document.querySelector('svg[role=group] .map-name')
    return r && t && l && h && n
      ? { padding: getComputedStyle(r).fill, edge: getComputedStyle(r).stroke, text: getComputedStyle(t).fill, line: getComputedStyle(l).stroke, halo: getComputedStyle(h).stroke, name: getComputedStyle(n).fill }
      : null
  })
  check('the emulated high contrast matches the map rules', matches && pill !== null, JSON.stringify(pill))
  if (pill) {
    check('the pill is Canvas with a ButtonText border and its text CanvasText: the text and the fill do not end up the same colour', pill.padding === canvas && pill.edge === buttonText && pill.text === canvasText && pill.text !== pill.padding, `${JSON.stringify(pill)} against ${canvas} / ${canvasText} / ${buttonText}`)
    check('the lines are CanvasText with a Canvas border, and the names CanvasText', pill.line === canvasText && pill.halo === canvas && pill.name === canvasText, JSON.stringify(pill))
  }
  // A pressed button: its line becomes Highlight (and stays thicker).
  const free = await u.inPage(() => [...document.querySelectorAll('svg[role=group] [data-output][data-status="free"]')].map((z) => z.getAttribute('data-output'))[0] ?? 'dpad_W')
  // Same care as in `mapTest`: it is measured and pressed with revalidation, and the line of ITS control is read.
  const { point, pressed } = await holdDown(u, free, 'high contrast')
  await captureMap(u, 'map-emulated-high-contrast', false)
  await releaseButton(u, point)
  check(
    'what is pressed turns Highlight (line and light) and its line stays thicker',
    pressed.zone === 'lit' && pressed.lineColor === highlight && pressed.lightColor === highlight && pressed.thickness > 3,
    `${JSON.stringify(pressed)} against ${highlight}`,
  )
  await clickByText(u, 'Cerrar')
  await u.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'none' }] })
  await wait(200)
}

/** The map in the Editor at 900-1600 px and 100/125/150 %, with the new profile and with the empty profile (all gestures are removed and it is discarded at the end). */
async function mapLayout(u) {
  info('--- the map at 900-1600 px × 3 scales (no text overlaps, is cut off or spills out of the card)')
  const measure = async (title) => {
    const rows = []
    for (const width of EDITOR_WIDTHS) {
      for (const scale of SCALES) {
        // With the text at 125 and 150 % the root font also changes (20 and 24 px), not only the screen pixels.
        await setSize(u, width, scale, 760, scale === 1 ? null : `${16 * scale}px`)
        const withoutScale = await textScaleDidNotReachMap(u, 16 * scale)
        const f = { width, scale, withoutScale, ...(await measureNow(u, MAP_CARD)) }
        f.map = await readMap(u)
        rows.push(f)
      }
    }
    await setRootFontSize(u, null)
    await removeSize(u)
    const bad = rows.filter((f) => f.overlaps + f.overflows + f.outside > 0 || f.scrollH || f.boxes < 14 || Math.abs(f.map.scale - 1) > 0.01 || f.withoutScale !== null)
    info(`  ${title}: photo from ${Math.min(...rows.map((f) => f.map.photoWidth))} to ${Math.max(...rows.map((f) => f.map.photoWidth))} px; from ${Math.min(...rows.map((f) => f.boxes))} to ${Math.max(...rows.map((f) => f.boxes))} texts measured`)
    check(
      `the map (${title}) at ${EDITOR_WIDTHS.length} widths × ${SCALES.length} scales: nothing overlaps or spills out of the card, it measures what the card does and applies the text scale (${rows.length} sizes)`,
      bad.length === 0,
      bad.slice(0, 3).map((f) => `${f.width}×${f.scale}: ${[...f.detail, ...(f.withoutScale ? [f.withoutScale] : [])].slice(0, 3).join('; ')} (${f.boxes} texts, scale ${f.map.scale})`).join(' | '),
    )
  }
  await u.click(u.button, 'Editor', 'nav')
  await wait(400)
  await showDrawing(u, 'xbox')
  await measure('new profile')

  // Empty: all the gestures of the open profile are removed (the outputs with a label; the simulated pressure may be
  // lighting one at the same time, which is why it repeats until none is left).
  for (let pass = 0; pass < 4; pass++) {
    const withGesture = await u.inPage(() => [...new Set([...document.querySelectorAll('svg[role=group] [data-chip]')].map((c) => c.getAttribute('data-chip')))])
    if (withGesture.length === 0) break
    for (const s of withGesture) {
      await clickButton(u, s)
      await u.until(() => !!document.querySelector('#output-detail'))
      for (let i = 0; i < 8; i++) {
        const hasRemove = await u.inPage(() => [...document.querySelectorAll('section[aria-labelledby="output-detail"] button')].some((b) => b.textContent.trim() === 'Quitar'))
        if (!hasRemove) break
        await u.click(() => [...document.querySelectorAll('section[aria-labelledby="output-detail"] button')].find((b) => b.textContent.trim() === 'Quitar'))
        await wait(200)
      }
      await clickByText(u, 'Cerrar')
    }
  }
  const remaining = await u.inPage(() => document.querySelectorAll('svg[role=group] [data-output][data-status="assigned"]').length)
  const labels = await u.inPage(() => document.querySelectorAll('svg[role=group] [data-chip]').length)
  check('with all gestures removed, no button of the map stays assigned and no label with a gesture remains', remaining === 0 && labels === 0, `${remaining} assigned, ${labels} labels`)
  await captureMap(u, 'map-empty')
  await measure('empty profile')
  await u.click(u.button, 'Descartar')
  await u.click(u.button, 'Descartar los cambios', '[role=alertdialog]')
  await u.until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.match(/Todo guardado|Guardado en el/))
}

/** `--only map`: opens a game and walks only the map and its layout. */
async function onlyMap(u) {
  await u.click(u.button, 'Juegos', 'nav')
  await u.until(() => document.querySelector('h1')?.textContent === 'Juegos' && document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li[data-game]').length > 0)
  const games = await u.gamesNames()
  await u.click(u.gameCard, games[0])
  await u.until(editorOf, games[0])
  await mapTest(u)
  await mapLayout(u)
  await mapZonesByWidth(u)
  await highContrastTest(u)
  // In light and dark, at the two extremes of the window.
  for (const [width, height] of [
    [1100, 760],
    [900, 600],
    [1600, 900],
  ]) {
    await setSize(u, width, 1, height)
    for (const theme of ['light', 'dark']) {
      await u.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme === 'dark' ? 'dark' : '' }] })
      await wait(300)
      await captureMap(u, `map-${width}x${height}-${theme}`)
    }
  }
  await u.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: '' }] })
  await removeSize(u)
}

// ---------------------------------------------------------------------------- the profiles folder

/** The folders of the main run (the app is started with `--profiles` and `--data`). */
const mainRun = { profiles: '', data: '' }

/**
 * "Importar y exportar" is no longer a screen of the sidebar: it is the block at the end of "Juegos" (its `h2`), with the import and
 * export cards, the import report and the "Carpeta de perfiles" section inside.
 */
async function goToImportAndExport(u) {
  await u.click(u.button, 'Juegos', 'nav')
  await u.until(() => document.querySelector('h1')?.textContent === 'Juegos' && [...document.querySelectorAll('main h2')].some((h) => h.textContent === 'Importar y exportar'))
}

/**
 * A loose profile like the ones the "Perfil sin juego" button used to create (the interface no longer creates them: 20b8d1a): the minimum the
 * core reads, with the centre hard puff on "B", as in a new profile. The walkthroughs write it in their temporary profiles folder BEFORE
 * starting the app and open it from «Juegos» (`openStandaloneProfile`). `name` is what the app shows: the file name without `.csv` and with spaces.
 */
const standaloneFile = (name) => `${name.replaceAll(' ', '_')}.csv`
const standaloneProfile = (name) => `QuadStick Configuration,Version 1.5,,${name}
Profile Name,,Modo uno
${standaloneFile(name)}
XBox Outputs,Function,usb
B,normal,mp_center_puff
`

/** The card of a profile without a game in the «Juegos» list (after the games), by the name it shows. */
const standaloneCard = (name) =>
  [...document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li:not([data-game]):not([data-new-profile]) button')].find((b) =>
    [...b.querySelectorAll('span')].some((s) => s.textContent.trim() === name),
  ) ?? null

/**
 * Opens, with real clicks, a profile without a game: they are listed in «Juegos», after the games (since 2026-12-03 the Editor no
 * longer lists them).
 */
async function openStandaloneProfile(u, name) {
  await u.click(u.button, 'Juegos', 'nav')
  await u.until(
    (n) =>
      document.querySelector('h1')?.textContent === 'Juegos' &&
      [...document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li:not([data-game]):not([data-new-profile]) button')].some((b) => [...b.querySelectorAll('span')].some((s) => s.textContent.trim() === n)),
    name,
  )
  await u.click(standaloneCard, name)
  await u.until(editorOf, name)
}

/** The "Carpeta de perfiles" section as seen: the path, the origin, the button and its reason. */
const readFolderSection = (u) =>
  u.inPage(() => {
    const s = document.querySelector('section[aria-labelledby="profiles-folder"]')
    if (!s) return null
    const b = [...s.querySelectorAll('button')].find((x) => x.textContent.includes('Cambiar carpeta'))
    return {
      texts: [...s.querySelectorAll('p')].map((p) => p.innerText.replace(/\s+/g, ' ').trim()),
      button: b ? { disabled: b.disabled, text: b.textContent.trim() } : null,
      selectable: s.querySelector('p.select-text') ? getComputedStyle(s.querySelector('p.select-text')).userSelect : null,
    }
  })

/** In the main run the folder is fixed with `--profiles`: it is seen, and cannot be changed. */
async function lockedFolder(u) {
  await goToImportAndExport(u)
  await u.until(() => !!document.querySelector('section[aria-labelledby="profiles-folder"] p.select-text'))
  const s = await readFolderSection(u)
  check('the «Carpeta de perfiles» section shows the temporary --profiles folder, whole', s.texts.includes(mainRun.profiles), `expected ${mainRun.profiles}; seen ${s.texts[1]}`)
  check('and says it is fixed by the way the app was opened, and the «Cambiar carpeta…» button is disabled with its reason', s.texts.some((t) => t.startsWith('Fijada al abrir la app por quien la instaló')) && s.button?.disabled === true && s.texts.some((t) => t.startsWith('No se puede cambiar desde aquí')), JSON.stringify(s))
  check('the path is text that can be selected (user-select is not none)', s.selectable !== null && s.selectable !== 'none', String(s.selectable))
  await u.inPage(() => document.querySelector('section[aria-labelledby="profiles-folder"]').scrollIntoView({ block: 'center' }))
  await u.capture('import-folder-locked-light')
  await u.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
  await wait(300)
  await u.capture('import-folder-locked-dark')
  await u.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: '' }] })
  await wait(200)
}

/**
 * Another run of the app, without `--profiles` (the starting folder is in `settings.json`, as if the
 * user had chosen it earlier): it changes the folder with the system folder dialog and
 * checks that `settings.json` remembers it, that the profiles in the old folder stay where
 * they were and that the games list refreshes.
 */
async function folderTest() {
  const data = newFolder('smoke-data-folder')
  const initial = newFolder('smoke-profiles-initial')
  // A long path (~125 characters) and without a single space, like the user's folder (OneDrive, Documentos, Claude, Quad,
  // Perfiles) but longer: it is the one that appears in the "Los perfiles se guardarán en …" notice, which must not push
  // the close button out.
  const other = join(newFolder('smoke-profiles-other'), 'Documents', 'Claude', 'Quad', 'MouthOperatedGameControllerForPlay', 'Profiles')
  mkdirSync(other, { recursive: true })
  const settings = join(data, 'settings.json')
  writeFileSync(settings, `${JSON.stringify({ version: 1, profiles_folder: initial }, null, 2)}\n`)
  // Without this the app would use the user's Documentos folder: it is checked before starting it.
  if (JSON.parse(readFileSync(settings, 'utf8')).profiles_folder !== initial) throw new Error('could not prepare settings.json')

  await execution('changing the profiles folder', { simulated: true, data, withoutProfiles: true }, async () => {
    const ctx = await prepare()
    const u = ctx.util
    const { click, button, until, inPage, capture, gameCard } = u
    const gameWithProfile = () => inPage(() => document.body.innerText.includes('Tiene perfil'))

    await goToImportAndExport(u)
    await until(() => !!document.querySelector('section[aria-labelledby="profiles-folder"] p.select-text'))
    let s = await readFolderSection(u)
    // Before touching anything: if it is not the temporary folder, it stops (it would be Documentos).
    if (!s.texts.includes(initial)) throw new Error(`the app does not use the settings.json folder but ${s.texts[1]}: stopping without touching anything`)
    check('the starting folder is the one in settings.json, «Elegida en la app», and the «Cambiar carpeta…» button is enabled', s.texts.some((t) => t === 'Elegida en la app') && s.button?.disabled === false, JSON.stringify(s))

    // A profile in the starting folder: opening a game creates it.
    await click(button, 'Juegos', 'nav')
    await until(() => document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li[data-game]').length > 0)
    const games = await u.gamesNames()
    await click(gameCard, games[0])
    await until(editorOf, games[0])
    const initialFiles = readdirSync(initial)
    check('opening a game creates its profile and the index in the starting folder', initialFiles.some((f) => f.endsWith('.csv')) && initialFiles.includes('index.json'), initialFiles.join(', '))
    await click(button, 'Juegos', 'nav')
    await until(() => document.body.innerText.includes('Tiene perfil'))

    // Change with the system folder dialog; first, cancel it.
    await goToImportAndExport(u)
    await until(() => !!document.querySelector('section[aria-labelledby="profiles-folder"] p.select-text'))
    const beforeCancel = readFileSync(settings, 'utf8')
    await click(button, 'Cambiar carpeta…')
    const canceled = await nativeDialog('Elegir la carpeta de perfiles', ['-Cancel'])
    check('the folder dialog being cancelled is the system one and changes nothing', canceled.code === 0, JSON.stringify(canceled.seen ?? canceled.error))
    await wait(500)
    s = await readFolderSection(u)
    check('after cancelling, the folder and settings.json are as before and there are no notices', s.texts.includes(initial) && readFileSync(settings, 'utf8') === beforeCancel && !(await u.textPage()).includes('Los perfiles se guardarán en'), s.texts[1])

    await click(button, 'Cambiar carpeta…')
    const chosen = await nativeDialog('Elegir la carpeta de perfiles', ['-Path', other])
    if (chosen.code !== 0) info(`dialog.ps1 exited with ${chosen.code}: ${chosen.error}`)
    await until((path) => [...document.querySelectorAll('section[aria-labelledby="profiles-folder"] p')].some((p) => p.innerText.trim() === path), other).catch(() => {})
    // The "carpeta cambiada" notice (8 s) with a long path and no spaces: first thing, before it goes away.
    await noticeSizes(u, other)
    s = await readFolderSection(u)
    check('choosing the new folder with the system dialog shows it whole, «Elegida en la app»', chosen.code === 0 && s.texts.includes(other) && s.texts.includes('Elegida en la app'), JSON.stringify(s?.texts))
    check('and the note says where the profiles of the previous folder stay', s.texts.some((t) => t === `Los perfiles de la carpeta anterior se quedan donde estaban: ${initial}`), JSON.stringify(s?.texts))
    let saved = null
    try {
      saved = JSON.parse(readFileSync(settings, 'utf8'))
    } catch {}
    check('settings.json in the temporary data folder remembers the new folder', saved?.version === 1 && saved?.profiles_folder === other, JSON.stringify(saved))
    const stillThere = readdirSync(initial)
    check('the profiles of the old folder have been neither moved nor deleted', stillThere.some((f) => f.endsWith('.csv')) && stillThere.includes('index.json'), stillThere.join(', '))
    await u.inPage(() => document.querySelector('section[aria-labelledby="profiles-folder"]').scrollIntoView({ block: 'center' }))
    await capture('import-folder-chosen-light')
    await u.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
    await wait(300)
    await capture('import-folder-chosen-dark')
    await u.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: '' }] })

    // The games list is that of the new folder: none has a profile yet. And the editor, no profile.
    await click(button, 'Juegos', 'nav')
    await until(() => document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li[data-game]').length > 0)
    await wait(300)
    check('the games list refreshes: with the new folder no game «Tiene perfil»', !(await gameWithProfile()), '')
    await click(button, 'Editor', 'nav')
    // The Editor says "Ningún perfil abierto" (it used to say "No hay ningún perfil abierto"), like the header and Avanzado: it is looked at inside main, the Editor.
    check('the open profile was closed on changing folder', await untilOptional(u, () => document.querySelector('main')?.innerText.includes('Ningún perfil abierto') || null, 5000) !== null, '')

    await checkCleanup(ctx)
    // Without unsaved changes the window closes by itself, without asking.
    u.closeWindow()
    const end = await waitForExit(10000)
    check('closing the window without changes ends the app cleanly (code 0)', end !== null && end.code === 0, end ? `code ${end.code}` : 'still alive after 10 s')
  })
}

/**
 * What the "Carpeta de perfiles" section says about a saved choice that cannot be used. Two runs
 * of the app, both WITH `--profiles <temporary folder>` (so the folder in use is always a temporary one and there is
 * no way to land on Documents) and with an `settings.json` that the test leaves written in its temporary data
 * folder: one damaged, and one that is valid but `--profiles` covers. It checks the text, that the file
 * has not been touched and that the notice fits at the five widths.
 */
async function folderNoticesTest() {
  const choice = join(newFolder('smoke-choice-overridden'), 'Documents', 'Claude', 'Quad', 'Profiles')
  const cases = [
    {
      name: 'damaged settings.json',
      content: '{ this is not json',
      expected: (s) => s.texts.find((t) => t.startsWith('No se pudo leer la elección de carpeta guardada (fichero de ajustes dañado')),
      // With --profiles the factory folder is not used: the text must not say so.
      mustNotSay: 'de fábrica',
    },
    {
      name: 'saved choice overridden by --profiles',
      content: `${JSON.stringify({ version: 1, profiles_folder: choice }, null, 2)}\n`,
      expected: (s) => s.texts.find((t) => t === `La elección guardada es ${choice}; no se usa ahora porque quien instaló la app fijó otra carpeta.`),
      mustNotSay: null,
    },
  ]
  for (const testCase of cases) {
    const profiles = newFolder('smoke-profiles-notice')
    const data = newFolder('smoke-data-notice')
    const settings = join(data, 'settings.json')
    writeFileSync(settings, testCase.content)
    await execution(`the folder section with ${testCase.name}`, { simulated: true, profiles, data }, async () => {
      const ctx = await prepare()
      const u = ctx.util
      await goToImportAndExport(u)
      await u.until(() => !!document.querySelector('section[aria-labelledby="profiles-folder"] p.select-text'))
      const s = await readFolderSection(u)
      const notice = testCase.expected(s)
      check(`with ${testCase.name}, the section says so in view`, Boolean(notice) && (testCase.mustNotSay === null || !notice.includes(testCase.mustNotSay)), JSON.stringify(s.texts))
      check('and the folder in use is the temporary --profiles one, fixed, with the button disabled', s.texts.includes(profiles) && s.button?.disabled === true, JSON.stringify(s))
      check('and the app has not touched settings.json', readFileSync(settings, 'utf8') === testCase.content, readFileSync(settings, 'utf8').slice(0, 80))
      // The log (even if the panel is folded) also records it.
      const log = (await u.inPage(() => window.__TAURI_INTERNALS__.invoke('recent_log', { max: 200 }))).map((e) => e.text).join(' | ')
      check(
        'and the log records it too',
        testCase.name.startsWith('settings') ? /\(settings\.json\) cannot be used and are ignored/.test(log) : log.includes('profiles folder:'),
        log.slice(0, 240),
      )
      await u.inPage(() => document.querySelector('section[aria-labelledby="profiles-folder"]').scrollIntoView({ block: 'center' }))
      await u.capture(`import-folder-notice-${cases.indexOf(testCase) + 1}`)
      // The notice fits at the five widths, with a long path without spaces inside.
      const bad = []
      for (const width of WIDTHS) {
        await setSize(u, width, 1)
        const m = await measureNow(u, 'section[aria-labelledby="profiles-folder"]')
        if (m.overlaps + m.overflows + m.outside > 0 || m.scrollH) bad.push(`${width}: ${[...m.detail].slice(0, 2).join('; ')}`)
      }
      await removeSize(u)
      check(`the section with that notice fits at the 5 widths: nothing overlaps, is cut off or spills out of the card`, bad.length === 0, bad.join(' | '))
      await checkCleanup(ctx)
      u.closeWindow()
      const end = await waitForExit(10000)
      check('closing the window without changes ends the app cleanly (code 0)', end !== null && end.code === 0, end ? `code ${end.code}` : 'still alive after 10 s')
    })
  }
}

/**
 * The "Los perfiles se guardarán en <path>" notice with a long path without spaces, at the five widths (and at
 * scale 1.25, that of a normal laptop): the text is split where needed, the notice fits in the window and
 * the close button is fully seen and reachable (32 px). The notice goes away by itself after 8 s, so it is measured
 * with a single reading per size. If the path is not split, the button used to go out on the right.
 */
async function noticeSizes(u, path) {
  await u.until(() => !!document.querySelector('[data-region="notices"] p'))
  const sentence = await u.inPage(() => document.querySelector('[data-region="notices"]')?.innerText.replace(/\s+/g, ' ').trim() ?? '')
  check('the changed-folder notice says the whole path, without a full stop stuck to the end', sentence.endsWith(path) && !sentence.endsWith(`${path}.`), sentence)
  // The mouse is pressed on the title and held for everything that follows: while a button is pressed the notice does not go away by itself.
  // If it went (after 8 s), the page would jump its height under a mouse that is pressing something else, and the button would be released by accident
  // (which is what turned off "guide" in the families walkthrough).
  const [px, py] = await u.inPage(() => {
    const r = document.querySelector('main h1').getBoundingClientRect()
    return [r.x + 4, r.y + r.height / 2]
  })
  const from = Date.now()
  await u.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py })
  await u.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: px, y: py, button: 'left', clickCount: 1 })
  const bad = []
  const rows = []
  for (const width of WIDTHS) {
    await setSize(u, width, 1.25)
    const m = await u.inPage(() => {
      const region = document.querySelector('[data-region="notices"]')
      const card = region?.firstElementChild
      const close = card?.querySelector('button')
      const text = card?.querySelector('p')
      if (!card || !close || !text) return null
      const box = (el) => {
        const b = el.getBoundingClientRect()
        return { x0: b.left, x1: b.right, y0: b.top, y1: b.bottom }
      }
      return { win: document.documentElement.clientWidth, card: box(card), close: box(close), text: box(text), scrollX: document.documentElement.scrollWidth > document.documentElement.clientWidth }
    })
    if (!m) {
      bad.push(`${width}: the notice was gone`)
      continue
    }
    const { win, card, close, text } = m
    const inside = (c) => c.x0 >= -0.5 && c.x1 <= win + 0.5
    const problems = []
    if (!inside(card)) problems.push(`the notice spills out of the window (${Math.round(card.x0)}–${Math.round(card.x1)} of ${win})`)
    if (!inside(close)) problems.push(`the close button ends up outside (${Math.round(close.x0)}–${Math.round(close.x1)} of ${win})`)
    if (close.x1 - close.x0 < 31.5 || close.y1 - close.y0 < 31.5) problems.push(`the close button is smaller than 32 px (${Math.round(close.x1 - close.x0)}×${Math.round(close.y1 - close.y0)})`)
    if (text.x1 > close.x0 + 0.5) problems.push('the text overlaps the close button')
    if (m.scrollX) problems.push('the page scrolls sideways')
    // A single reading (the demo signal moves nothing here and the notice lasts 8 s).
    const disp = await u.inPage(reviewLayout, '[data-region="notices"]')
    if (disp.nOverlaps + disp.nOverflows + disp.nOutside > 0) {
      problems.push([...disp.overlaps.map((x) => `«${x.a.text}» and «${x.b.text}» overlap`), ...disp.overflows.map((x) => `«${x.text}» does not fit`), ...disp.outside.map((x) => `«${x.text}» spills out`)].slice(0, 2).join('; '))
    }
    rows.push(`${width} px: ${problems.length ? problems.join('; ') : 'ok'}`)
    if (problems.length) bad.push(`${width}: ${problems.join('; ')}`)
  }
  await removeSize(u)
  for (const f of rows) info(`  notice with a long path — ${f}`)
  check(`the notice with a long path and no spaces fits at the 5 widths: the text wraps and the close button is seen (${path.length} characters)`, bad.length === 0 && rows.length === WIDTHS.length, bad.join(' | '))

  // After its 8 s expiry with the mouse still pressed, the notice stays; on release it starts counting again and goes away by itself.
  const missing = 9500 - (Date.now() - from)
  if (missing > 0) await wait(missing)
  const stillWithMouseDown = await u.inPage(() => !!document.querySelector('[data-region="notices"] p'))
  await u.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: px, y: py, button: 'left', clickCount: 1 })
  check('with a mouse button pressed the notice does not go by itself after 8 s (the page does not jump under the pointer)', stillWithMouseDown, `looked at it ${Date.now() - from} ms after pressing${stillWithMouseDown ? '' : ' and it was already gone'}`)
  const released = Date.now()
  const gone = await u.until(() => !document.querySelector('[data-region="notices"] p')).then(() => true, () => false)
  check('and on releasing the mouse the notice goes by itself, as always', gone, gone ? `went ${Date.now() - released} ms after releasing` : 'still there 15 s after releasing')
}

// ---------------------------------------------------------------------------- where the profile is

const BLOCK = '[data-region="profile-on-controller"]'

/** A game that is not on Steam, with a very long name and a huge word without spaces, for the test's index. */
const LONG_GAME = {
  appid: 4242001,
  name:
    'Crónicas del Reino Olvidado: Edición Definitiva del Aniversario con Todos los Contenidos Descargables SupercalifragilisticoespialidosoPalabraLargaSinEspacios',
  file: 'Juego_de_nombre_largo.csv',
}
/** Its profile: the minimum the core reads, with the centre hard puff on "A" (the new profile has it on "B"). */
const LONG_PROFILE = `QuadStick Configuration,Version 1.5,,Largo
Profile Name,,Modo uno
${LONG_GAME.file}
XBox Outputs,Function,usb
A,normal,mp_center_puff
`

/**
 * What the block measures, INSIDE the page: whether the button (if any) fits entirely in the block's card and
 * in the window, and whether the card scrolls sideways. It stands alone (`inPage` sends it).
 */
function measureBlockBox(selector) {
  const b = document.querySelector(selector)
  const box = b?.querySelector('section')
  const button = box?.querySelector('button')
  if (!box) return { exists: false }
  const r = box.getBoundingClientRect()
  const rb = button?.getBoundingClientRect()
  return {
    exists: true,
    hasButton: !!button,
    buttonInside: !rb || (rb.left >= r.left - 0.5 && rb.right <= r.right + 0.5 && rb.right <= window.innerWidth + 0.5),
    withoutScroll: box.scrollWidth - box.clientWidth <= 1,
  }
}

/**
 * The block's layout at 5 widths × 3 scales with whatever is on screen now (long names
 * included): no text in the block or in the window overlaps, is cut off or spills out of its card, and the button
 * fits entirely inside the block and the window. With `measureNow` (three readings) for the block and one for the window.
 */
async function blockLayout(u, title) {
  const rows = []
  for (const width of WIDTHS) {
    for (const scale of SCALES) {
      await setSize(u, width, scale)
      const block = await measureNow(u, BLOCK)
      const win = await u.inPage(reviewLayout, null)
      const box = await u.inPage(measureBlockBox, BLOCK)
      const detail = new Set(block.detail)
      for (const x of win.overlaps) detail.add(`in the window «${x.a.text}» and «${x.b.text}» overlap`)
      for (const x of win.overflows) detail.add(`in the window «${x.text}» does not fit`)
      for (const x of win.outside) detail.add(`in the window «${x.text}» spills out of its card`)
      if (box.exists && !(box.buttonInside && box.withoutScroll)) detail.add(`the button or the text does not fit in the block (${JSON.stringify(box)})`)
      rows.push({
        width,
        scale,
        overlaps: Math.max(block.overlaps, win.nOverlaps),
        overflows: Math.max(block.overflows, win.nOverflows),
        outside: Math.max(block.outside, win.nOutside),
        scrollH: block.scrollH || win.page.doc || win.page.main || (box.exists && !(box.buttonInside && box.withoutScroll)),
        boxes: block.boxes,
        detail,
      })
    }
  }
  await removeSize(u)
  layoutTable(`«where the profile is» block (${title})`, rows)
  const bad = rows.filter(isBad)
  check(
    `the «where the profile is» block, ${title}: no text overlaps, is cut off or spills out, and the button fits whole (${rows.length} sizes)`,
    bad.length === 0 && rows.every((f) => f.boxes >= 1),
    bad.slice(0, 3).map((f) => `${f.width}×${f.scale}: ${[...f.detail].slice(0, 3).join('; ')}`).join(' | ') || `${rows[0].boxes} texts measured`,
  )
}

/** The Xbox drawing's buttons that light up during `ms`: the union of what was seen (the demo pressure goes up and down). */
async function litDuring(u, ms) {
  await showDrawing(u, 'xbox')
  const seen = new Set()
  const end = Date.now() + ms
  while (Date.now() < end) {
    const now = await u.inPage(() => [...document.querySelectorAll('[data-output][data-status="lit"]')].map((g) => g.getAttribute('data-output')))
    for (const s of now) seen.add(s)
    await wait(60)
  }
  return [...seen].sort()
}

/**
 * Another run of the app, with the simulated controller and a PREPARED temporary profiles folder: its `index.json`
 * already has a game (not on Steam) with a very long name, with its profile. That profile is saved to the controller
 * (with `invoke` from the page, as the test does with `zero`) and another profile is opened with real clicks: the
 * block at the top of the editor has to say that the controller uses that game's profile, with its whole name
 * (the index's, not the file's), and not spill out at any width or scale.
 *
 * And what the block originated from: the controller drawing lights up with what the CONTROLLER executes. Before trying, the
 * "A" lights up (the centre puff of the long game's profile) even though this profile puts it on "B"; after "Probar
 * este perfil en el mando", the "B" lights up and the "A" no longer does.
 */
async function onControllerBlockTest() {
  const profiles = newFolder('smoke-profiles-block')
  const data = newFolder('smoke-data-block')
  writeFileSync(join(profiles, LONG_GAME.file), LONG_PROFILE)
  writeFileSync(join(profiles, 'index.json'), `${JSON.stringify({ version: 1, games: [LONG_GAME] }, null, 2)}\n`)
  for (const name of ['Perfil 1', 'Perfil 2']) writeFileSync(join(profiles, standaloneFile(name)), standaloneProfile(name))

  await execution('where the profile is relative to the controller', { simulated: true, profiles, data }, async () => {
    const ctx = await prepare()
    const u = ctx.util
    const { click, button, until, inPage, capture } = u
    const dark = async (theme) => {
      await u.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] })
      await wait(300)
    }
    const withThemes = async (name) => {
      await capture(`${name}-light`)
      await dark('dark')
      await capture(`${name}-dark`)
      await dark('')
    }
    // The interface no longer creates profiles without a game: "Perfil 1" and "Perfil 2" are already in the folder and are opened from «Juegos».
    const newStandaloneProfile = (name) => openStandaloneProfile(u, name)

    // (a) The flash is empty: the controller uses the factory one (the longest text of the block).
    await newStandaloneProfile('Perfil 1')
    const none = await u.onControllerBlock()
    check(
      'with the flash empty the block says the controller uses the factory profile, with its button',
      !!none.text?.includes('El mando no tiene ningún perfil guardado y usa el de fábrica. Lo que se enciende en el dibujo no es este perfil.') &&
        none.button === 'Probar este perfil en el mando' &&
        none.disabled === false,
      JSON.stringify(none),
    )
    await withThemes('block-none')
    await blockLayout(u, 'the controller has no profile')

    // (b) The controller saves the profile of a game with a very long name: done from the page, without going through the screen.
    const saved = await inPage(async (appid) => {
      const { invoke } = window.__TAURI_INTERNALS__
      await invoke('open_game', { appid })
      return invoke('save', { confirmReplace: true })
    }, LONG_GAME.appid)
    check('the profile of the long-named game (from the prepared index) is saved on the controller', saved?.kind === 'done', JSON.stringify(saved))
    check('and the temporary profiles folder has it', readdirSync(profiles).includes(LONG_GAME.file))

    // (c) Another profile is opened with real clicks: the controller uses the long game's, with the game's name.
    await newStandaloneProfile('Perfil 2')
    const other = await u.onControllerBlock()
    check(
      'opening another profile: the block says the controller uses the long-named game one, with the game name (apostrophes and all, not the file one)',
      !!other.text?.includes(`El mando está usando el perfil «${LONG_GAME.name}» (el que tiene guardado), no este.`) && other.button === 'Probar este perfil en el mando',
      JSON.stringify(other),
    )
    check('and opening has tried nothing: «Guardado en el PC», without «Cambios sin guardar» (the controller has another profile)', (await u.profileState()).includes('Guardado en el PC') && !(await u.profileState()).includes('Cambios sin guardar'), await u.profileState())
    await withThemes('block-other-long-name')
    await blockLayout(u, 'another profile, with a very long name')

    // (d) The drawing lights up with what the CONTROLLER executes, not with what is seen.
    const before = await litDuring(u, 9000)
    check('before trying, the drawing lights the «A» of the profile the controller runs, not the «B» of this one', before.includes('A') && !before.includes('B'), `lit: ${before.join(', ') || 'none'}`)
    await u.measureClick(
      'Probar este perfil en el mando (clic → «se está probando»)',
      () => click(button, 'Probar este perfil en el mando'),
      () => document.querySelector('[data-region="profile-on-controller"]')?.innerText.includes('Este perfil se está probando en el mando (sin guardar).'),
    )
    const bar = await u.profileState()
    check('trying it leaves «Cambios sin guardar» and the button goes away', bar.includes('Cambios sin guardar') && (await u.onControllerBlock()).button === null, bar)
    await withThemes('block-trying')
    const after = await litDuring(u, 9000)
    check('while being tried, the drawing lights the «B» of this profile and no longer the «A»: what lights up matches what is seen', after.includes('B') && !after.includes('A'), `lit: ${after.join(', ') || 'none'}`)
    await blockLayout(u, 'being tried')

    // (e) "Descartar" returns the controller to what it had; trying again and saving leaves it saved.
    await click(button, 'Descartar')
    // "Descartar" asks before throwing anything away; it is confirmed with "Descartar los cambios".
    await until(() => document.querySelector('[role=alertdialog]')?.innerText.includes('¿Descartar los cambios sin guardar?'))
    await click(button, 'Descartar los cambios', '[role=alertdialog]')
    const cameBack = await untilOptional(u, () => document.querySelector('[data-region="profile-on-controller"]')?.innerText.includes('(el que tiene guardado), no este.') || null, 5000)
    check('«Descartar» takes the block back to «el mando usa otro perfil» and the bar to «Guardado en el PC» (without «Cambios sin guardar»)', cameBack !== null && (await u.profileState()).includes('Guardado en el PC') && !(await u.profileState()).includes('Cambios sin guardar'), await u.profileState())
    await click(button, 'Probar este perfil en el mando')
    await until(() => document.querySelector('[data-region="profile-on-controller"]')?.innerText.includes('Este perfil se está probando en el mando (sin guardar).'))
    await click(button, 'Guardar')
    await until(() => document.querySelector('[role=alertdialog]')?.innerText.includes('¿Sustituir el perfil del mando?'))
    const notice = ((await u.hasDialog()) ?? '').replace(/\s+/g, ' ')
    check('saving with the long game profile on the controller asks to confirm, with the game name (the index one, not the file one)', notice.includes(LONG_GAME.name), notice)
    await click(button, 'Sustituir', '[role=alertdialog]')
    await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Todo guardado'))
    const end = await u.onControllerBlock()
    check('and the block says the profile is saved on the controller, without a button', !!end.text?.includes('Este perfil está guardado en el mando.') && end.button === null, JSON.stringify(end))
    await withThemes('block-saved')
    await blockLayout(u, 'saved on the controller')

    await checkCleanup(ctx)
    // Without unsaved changes the window closes by itself, without asking.
    u.closeWindow()
    const finalOutput = await waitForExit(10000)
    check('closing the window without changes ends the app cleanly (code 0)', finalOutput !== null && finalOutput.code === 0, finalOutput ? `code ${finalOutput.code}` : 'still alive after 10 s')
  })
}

// ---------------------------------------------------------------------------- the profile slots

/**
 * The current firmware's simulator, with the 5 profile slots and the flash empty: with no slot holding a profile the active-slot bar does not appear; a
 * new profile says "Sin ranura" in the Editor header and, when saved, goes to slot 1 without asking; a
 * second one, to slot 2. "Mando" shows the two cards (the 5 slots and the side-tube gesture) and "Probar" moves the controller to another
 * slot; "Juegos", the "En el mando" row with the 5 slots and the small menu of the profile each one carries. The "Ranura activa del mando" bar only appears with no profile open,
 * and in the real window there is no way to close it: the interface tests check that one (`editor-slot-bar.test.tsx`).
 */
async function slotsTest() {
  const profiles = newFolder('smoke-profiles-slots')
  const data = newFolder('smoke-data-slots')
  for (const name of ['Perfil 1', 'Perfil 2']) writeFileSync(join(profiles, standaloneFile(name)), standaloneProfile(name))
  await execution('the profile slots of the controller', { simulated: true, profiles, data, slots: true }, async () => {
    const ctx = await prepare()
    const u = ctx.util
    const { click, button, until, inPage, capture } = u
    const editorSlot = () => inPage(() => document.querySelector('[data-region="editor-slot"]')?.innerText.replace(/\s+/g, ' ').trim() ?? null)
    const activeBar = () => inPage(() => document.querySelector('section[aria-label="Ranura activa del mando"]')?.innerText.replace(/\s+/g, ' ').trim() ?? null)
    // The interface no longer creates profiles without a game: "Perfil 1" and "Perfil 2" are already in the folder and are opened from «Juegos».
    const newStandaloneProfile = (name) => openStandaloneProfile(u, name)

    // (a) With no slot holding a profile there is no active slot: its bar does not appear (nor the changes one: no profile is open).
    await click(button, 'Juegos', 'nav')
    await until(() => document.querySelector('h1')?.textContent === 'Juegos')
    check('with the flash empty the «Ranura activa del mando» bar does not appear', (await activeBar()) === null, String(await activeBar()))

    // (b) A new profile is in no slot: the header says "Sin ranura" and the block explains what happens on saving.
    await newStandaloneProfile('Perfil 1')
    await until(() => !!document.querySelector('[data-region="editor-slot"]'))
    check('a new profile says «Sin ranura» in the Editor header', (await editorSlot())?.includes('Sin ranura') === true, String(await editorSlot()))
    const withoutSlot = await u.onControllerBlock()
    check('and the block says it is in no slot and that when saved it goes to the first free one', !!withoutSlot.text?.includes('no está en ninguna ranura del mando'), JSON.stringify(withoutSlot))
    await capture('slots-01-editor-without-slot')

    // (c) Saving does not ask: it goes to slot 1. A new untouched profile has nothing to save: it is first tried on the controller.
    await click(button, 'Probar este perfil en el mando')
    await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Cambios sin guardar'))
    await u.measureClick('Guardar un perfil sin ranura (clic → «Ranura 1»)', () => click(button, 'Guardar'), () => document.querySelector('[data-region="editor-slot"]')?.innerText.includes('Ranura 1'))
    check('saving it asks nothing and puts it in slot 1', !(await u.hasDialog()) && (await editorSlot())?.includes('Ranura 1') === true, String(await editorSlot()))
    check('and the block says it is saved on the controller', !!(await u.onControllerBlock()).text?.includes('Este perfil está guardado en el mando.'), JSON.stringify(await u.onControllerBlock()))
    await capture('slots-02-editor-slot-1')

    // (d) A second profile goes to slot 2, also without asking.
    await newStandaloneProfile('Perfil 2')
    await until(() => document.querySelector('[data-region="editor-slot"]')?.innerText.includes('Sin ranura'))
    await click(button, 'Probar este perfil en el mando')
    await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Cambios sin guardar'))
    await click(button, 'Guardar')
    await until(() => document.querySelector('[data-region="editor-slot"]')?.innerText.includes('Ranura 2'))
    check('a second profile is saved in slot 2, without asking', !(await u.hasDialog()), String(await u.hasDialog()))

    // (e) "Mando": the side-tube gesture (the 5 slots are not here, but in "Juegos").
    await click(button, 'Mando', 'nav')
    await until(() => document.querySelector('h1')?.textContent === 'Mando' && !!document.querySelector('section[aria-labelledby="controller-gesture"]'))
    check('«Mando» does not carry the «En el mando» row', (await inPage(() => document.querySelectorAll('[data-slot-number]').length)) === 0)
    const gesture = await inPage(() => document.querySelector('section[aria-labelledby="controller-gesture"]')?.innerText.replace(/\s+/g, ' ') ?? null)
    const marked = await inPage(() => document.querySelector('section[aria-labelledby="controller-gesture"] input[type="radio"]:checked')?.closest('label')?.innerText ?? '')
    check('and the «Cambio de perfil con el tubo lateral» card appears, with the initial puff', !!gesture?.includes('Cambio de perfil con el tubo lateral') && marked.includes('Soplo'), `${gesture ?? 'not there'} | marked: ${marked}`)
    await capture('slots-03-controller')

    // (f) "Juegos": the "En el mando" row (the 5 slots, all yellow, with no colour chosen); each tile opens a small menu with its profile.
    await click(button, 'Juegos', 'nav')
    await until(() => document.querySelector('h1')?.textContent === 'Juegos' && document.querySelectorAll('[data-slot-number]').length === 5)
    // What is saved on the controller arrives with its state (`status`): it is given a few seconds for slot 2 to match (no «Sin guardar»).
    const tileText = (n) => document.querySelector(`[data-slot-number="${n}"]`)?.innerText.replace(/\s+/g, ' ') ?? ''
    const matches = await untilOptional(u, (n) => document.querySelector(`[data-slot-number="${n}"]`)?.innerText.includes('Perfil 2') && !document.querySelector(`[data-slot-number="${n}"]`)?.innerText.includes('Sin guardar') || null, 8000, 2)
    check('after saving, slot 2 matches what the controller stores (not «Sin guardar»)', matches !== null, await inPage(tileText, 2))
    const rows = await inPage(() =>
      [...document.querySelectorAll('[data-slot-number]')].map((f) => ({ n: f.getAttribute('data-slot-number'), text: f.innerText.replace(/\s+/g, ' '), active: f.getAttribute('aria-current') === 'true' })),
    )
    check(
      '«En el mando» has 5 tiles: «Perfil 1» in 1, «Perfil 2» in 2 and the rest free',
      !!rows[0]?.text.includes('Perfil 1') && !!rows[1]?.text.includes('Perfil 2') && rows.slice(2).every((f) => f.text.includes('Libre')),
      JSON.stringify(rows),
    )
    const withoutColor = await inPage(() => ({
      groups: [...document.querySelectorAll('[role="group"]')].filter((g) => (g.getAttribute('aria-label') ?? '').startsWith('Color de la ranura')).length,
      fields: [...document.querySelectorAll('input')].filter((i) => /color/i.test(i.getAttribute('aria-label') ?? '')).length,
    }))
    check('there is no colour selector and no «Otro color» field', withoutColor.groups === 0 && withoutColor.fields === 0, JSON.stringify(withoutColor))
    const active = rows.find((f) => f.active)
    check('one of the two with a profile is the active one («En uso»)', !!active && Number(active.n) <= 2 && active.text.includes('En uso'), JSON.stringify(active))
    const slotButton = (n) => document.querySelector(`[data-slot-number="${n}"] button`)
    // The games (and profiles with no game) in a slot carry its yellow number over the cover.
    const onCards = await inPage(() =>
      [...document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li button')]
        .filter((b) => b.querySelector('[data-corner="slot"]'))
        .map((b) => b.innerText.replace(/\s+/g, ' ').trim()),
    )
    check('the cards of «Perfil 1» and «Perfil 2» carry their slot number on the cover', onCards.some((c) => c.includes('Perfil 1')) && onCards.some((c) => c.includes('Perfil 2')), JSON.stringify(onCards))
    // "Probar en el mando", in the menu of the other slot with a profile, moves the controller to it (the real `slot` command, to the simulator).
    const other = active?.n === '1' ? 2 : 1
    await click(slotButton, other)
    await until(() => !!document.querySelector('[role="dialog"]'))
    await u.measureClick(
      `Probar en el mando, ranura ${other} (clic → «En uso»)`,
      () => click(button, 'Probar en el mando', '[role="dialog"]'),
      (n) => document.querySelector(`[data-slot-number="${n}"]`)?.getAttribute('aria-current') === 'true',
      other,
    )
    check(`«Probar en el mando» in slot ${other} leaves it in use`, true)
    // The menu of slot 1: «Perfil 1» is the chosen option and «Perfil 2» says it is now in slot 2. Esc closes it.
    await click(slotButton, 1)
    await until(() => !!document.querySelector('[role="dialog"] [role="group"]'))
    const menu = await inPage(() => {
      const d = document.querySelector('[role="dialog"]')
      return {
        name: d?.getAttribute('aria-label') ?? null,
        options: [...(d?.querySelectorAll('[role="group"] button') ?? [])].map((b) => ({ text: b.innerText.replace(/\s+/g, ' ').trim(), pressed: b.getAttribute('aria-pressed') === 'true' })),
      }
    })
    check(
      'the menu of slot 1 has «Perfil 1» chosen and «Perfil 2» «ahora en la 2»',
      menu.name === 'Ranura 1' &&
        menu.options.some((o) => o.text === 'Perfil 1' && o.pressed) &&
        menu.options.some((o) => o.text.startsWith('Perfil 2') && o.text.includes('ahora en la 2') && !o.pressed),
      JSON.stringify(menu),
    )
    await capture('slots-04-games')
    await press(u, 'Escape')
    const closed = await untilOptional(u, () => (!document.querySelector('[role="dialog"]') && document.activeElement === document.querySelector('[data-slot-number="1"] button')) || null, 3000)
    check('Esc closes the slot menu and the focus goes back to its tile', closed !== null)


    await checkCleanup(ctx)
    // Without unsaved changes the window closes by itself, without asking.
    u.closeWindow()
    const finalOutput = await waitForExit(10000)
    check('closing the window without changes ends the app cleanly (code 0)', finalOutput !== null && finalOutput.code === 0, finalOutput ? `code ${finalOutput.code}` : 'still alive after 10 s')
  })
}

// ---------------------------------------------------------------------------- the profile's details

/**
 * A small valid PNG (RGB, 8 bits) of `width` × `height`: a vertical gradient from `top` to `bottom` (`[r, g, b]`). For the covers
 * of `profileDetailsTest`, written at run time in a temporary folder: no image is kept in the repository.
 */
function pngGradient(width, height, top, bottom) {
  const rows = []
  for (let y = 0; y < height; y++) {
    const k = height > 1 ? y / (height - 1) : 0
    // Each row starts with its filter byte (0: none).
    const row = Buffer.alloc(1 + width * 3)
    for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) row[1 + x * 3 + c] = Math.round(top[c] + (bottom[c] - top[c]) * k)
    rows.push(row)
  }
  // A chunk: its length, its type, its data and the CRC of the type and the data.
  const chunk = (type, body) => {
    const typed = Buffer.concat([Buffer.from(type, 'latin1'), body])
    const out = Buffer.alloc(4 + typed.length + 4)
    out.writeUInt32BE(body.length, 0)
    typed.copy(out, 4)
    out.writeUInt32BE(crc32(typed), 4 + typed.length)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bits per channel
  header[9] = 2 // RGB; compression, filter and interlace stay 0
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return Buffer.concat([signature, chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))])
}

/**
 * The card of a profile with no game in «Juegos», by the name it shows: its two corners, its cover (its size and how light the middle
 * of it is, 0-255, read from the image itself, so a light cover and a dark one tell apart), the pencil next to it and the card's text.
 */
const detailsCard = (u, name) =>
  u.inPage((n) => {
    const b = [...document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li:not([data-game]):not([data-new-profile]) button')].find((x) =>
      [...x.querySelectorAll('span')].some((s) => s.textContent.trim() === n),
    )
    if (!b) return null
    const img = b.querySelector('img[data-cover]')
    let lightness = null
    if (img?.complete && img.naturalWidth > 0) {
      const c = document.createElement('canvas')
      c.width = c.height = 1
      const g = c.getContext('2d')
      g.drawImage(img, img.naturalWidth / 2, img.naturalHeight / 2, 1, 1, 0, 0, 1, 1)
      const [r, gr, bl] = g.getImageData(0, 0, 1, 1).data
      lightness = Math.round(0.2126 * r + 0.7152 * gr + 0.0722 * bl)
    }
    return {
      platform: b.querySelector('[data-corner="platform"]')?.getAttribute('data-platform') ?? null,
      slot: b.querySelector('[data-corner="slot"]')?.textContent.trim() ?? null,
      cover: img ? { width: img.naturalWidth, height: img.naturalHeight, lightness } : null,
      pencil: b.closest('li')?.querySelector('[data-edit-details]')?.getAttribute('aria-label') ?? null,
      text: b.innerText.replace(/\s+/g, ' ').trim(),
    }
  }, name)

/** How light (0-255) the middle of the image `selector` is, or `null` if it is not painted. */
const lightnessOf = (u, selector) =>
  u.inPage((s) => {
    const img = document.querySelector(s)
    if (!img?.complete || !img.naturalWidth) return null
    const c = document.createElement('canvas')
    c.width = c.height = 1
    const g = c.getContext('2d')
    g.drawImage(img, img.naturalWidth / 2, img.naturalHeight / 2, 1, 1, 0, 0, 1, 1)
    const [r, gr, bl] = g.getImageData(0, 0, 1, 1).data
    return Math.round(0.2126 * r + 0.7152 * gr + 0.0722 * bl)
  }, selector)

/**
 * Brings the card of `name` into view, marks its `li` with `data-smoke-card` (for `measureNow`) and says where its pencil is
 * against the cover and the card's text: under the cover, inside the card, beside the first line of the name (its centre
 * within 3 px of that line's), on none of the card's text (one box per line, as the layout check measures it) and 32 px or
 * more on each side (it grows with large text). `clip`, the card with a margin, for a close-up capture.
 */
const cardGeometry = (u, name) =>
  u.inPage((n) => {
    const b = [...document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li:not([data-game]):not([data-new-profile]) button')].find((x) =>
      [...x.querySelectorAll('span')].some((s) => s.textContent.trim() === n),
    )
    const li = b?.closest('li')
    const nameSpan = b && [...b.querySelectorAll('span')].find((s) => s.textContent.trim() === n)
    const slot = b?.querySelector('[data-corner="slot"]')
    const platform = b?.querySelector('[data-corner="platform"]')
    const pencil = li?.querySelector('[data-edit-details]')
    // The corners' box covers the cover (`inset-0`).
    const cover = (slot ?? platform)?.parentElement
    if (!li || !nameSpan || !pencil || !cover) return null
    for (const other of document.querySelectorAll('[data-smoke-card]')) other.removeAttribute('data-smoke-card')
    li.setAttribute('data-smoke-card', '')
    li.scrollIntoView({ block: 'center' })
    const box = (e) => {
      const r = e.getBoundingClientRect()
      return { x0: r.left, y0: r.top, x1: r.right, y1: r.bottom }
    }
    const meet = (a, c) => !!a && !!c && a.x0 < c.x1 - 0.5 && c.x0 < a.x1 - 0.5 && a.y0 < c.y1 - 0.5 && c.y0 < a.y1 - 0.5
    const inside = (a, c) => a.x0 >= c.x0 - 0.5 && a.x1 <= c.x1 + 0.5 && a.y0 >= c.y0 - 0.5 && a.y1 <= c.y1 + 0.5
    const lines = []
    const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT)
    for (let t; (t = walker.nextNode()); ) {
      if (!t.textContent.trim() || !t.parentElement?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue
      const range = document.createRange()
      range.selectNodeContents(t)
      for (const c of range.getClientRects()) if (c.width >= 2 && c.height >= 2) lines.push({ text: t.textContent.trim(), x0: c.left, y0: c.top, x1: c.right, y1: c.bottom })
    }
    const nameRange = document.createRange()
    nameRange.selectNodeContents(nameSpan)
    const firstLine = [...nameRange.getClientRects()].find((c) => c.width >= 2 && c.height >= 2)
    const P = box(pencil)
    const C = box(cover)
    const B = box(b)
    const L0 = box(li)
    const r = (x) => Math.round(x * 10) / 10
    const offCentre = firstLine ? (P.y0 + P.y1) / 2 - (firstLine.top + firstLine.bottom) / 2 : null
    const onText = lines.filter((l) => meet(P, l)).map((l) => l.text)
    return {
      pencilUnderCover: P.y0 >= C.y1 - 0.5,
      pencilInCard: inside(P, B),
      pencilBesideName: offCentre !== null && Math.abs(offCentre) <= 3,
      pencilOnText: onText,
      pencilBigEnough: P.x1 - P.x0 >= 31.5 && P.y1 - P.y0 >= 31.5,
      sizes: `cover ${r(C.x1 - C.x0)}×${r(C.y1 - C.y0)} px, pencil ${r(P.x1 - P.x0)}×${r(P.y1 - P.y0)} px and ${r(P.y0 - C.y1)} px under the cover, its centre ${offCentre === null ? '-' : r(offCentre)} px from the name's first line, on text: ${onText.length ? onText.join(', ') : 'none'}`,
      clip: { x: Math.max(0, L0.x0 - 12 + scrollX), y: Math.max(0, L0.y0 - 12 + scrollY), width: L0.x1 - L0.x0 + 24, height: L0.y1 - L0.y0 + 24 },
    }
  }, name)

/**
 * The «Datos del perfil» dialog at the size it is in: how much it would scroll sideways (it never may: it hides it), the controls and
 * texts that fall outside it, whether it fits in the window, and whether the preview sits beside the fields or under them.
 */
const detailsDialogFits = (u) =>
  u.inPage(() => {
    const d = document.querySelector('[role=dialog]')
    if (!d) return null
    const box = d.getBoundingClientRect()
    const outside = [...d.querySelectorAll('input, button, label, p, h2, img, [data-corner]')]
      .filter((e) => {
        const r = e.getBoundingClientRect()
        return r.width > 0 && (r.left < box.left - 0.5 || r.right > box.right + 0.5)
      })
      .map((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 40) || e.tagName)
    const field = d.querySelector('input[type=text]')?.getBoundingClientRect()
    const preview = d.querySelector('[data-corner]')?.parentElement?.getBoundingClientRect()
    return {
      sideways: d.scrollWidth - d.clientWidth,
      outside,
      inWindow: box.left >= 0 && box.right <= innerWidth + 0.5,
      width: Math.round(box.width),
      scrollsDown: d.scrollHeight > d.clientHeight + 1,
      beside: !!field && !!preview && preview.left >= field.right,
    }
  })

/**
 * A profile's details (spec 2026-12-04, with the current firmware's slots): «Perfil nuevo» on «Juegos» with a name, Switch and a
 * light PNG chosen in the system's open dialog; its card with `[data-platform="switch"]` and that cover; slot 3 from the «En el
 * mando» row (`[data-corner="slot"]` reads 3) and the profile saved there; renaming it from the pencil, after which the slots row and
 * the Editor's title carry the new name and the slots bar shows no pending change (the file and `slots.csv` do not change); a dark
 * PNG from the pencil, painted at once; the next «Perfil nuevo» starting on Switch. And the dialog and the card with its corners and
 * its pencil, over the light and the dark cover, at 1100 and 900 px and with large text, with their captures (`details-*`).
 */
async function profileDetailsTest() {
  const profiles = newFolder('smoke-profiles-details')
  const data = newFolder('smoke-data-details')
  // The two covers, written now in a temporary folder (deleted at the end): a light one and a dark one, 2:3.
  const images = newFolder('smoke-covers')
  const light = join(images, 'light-cover.png')
  const dark = join(images, 'dark-cover.png')
  writeFileSync(light, pngGradient(120, 180, [255, 255, 255], [226, 222, 212]))
  writeFileSync(dark, pngGradient(120, 180, [12, 14, 20], [34, 40, 54]))
  const NAME = 'Mario Kart 8 Deluxe'
  const RENAMED = 'Mario Kart 8 DX'
  /** The profiles of `index.json` as they are on disk (version 2 lists them all), and the one with no game. */
  const index = () => {
    try {
      const i = JSON.parse(readFileSync(join(profiles, 'index.json'), 'utf8'))
      return { version: i.version, count: i.profiles?.length ?? 0, ...(i.profiles?.find((p) => p.appid === null) ?? {}) }
    } catch (e) {
      return { error: e?.message ?? String(e) }
    }
  }
  const sameBytes = (path, source) => existsSync(path) && readFileSync(path).equals(readFileSync(source))

  await execution("a profile's details: name, platform and cover", { simulated: true, profiles, data, slots: true }, async () => {
    const ctx = await prepare()
    const u = ctx.util
    const { click, button, until, inPage, capture } = u
    const DIALOG = '[role=dialog]'
    const nameField = () => document.querySelector('[role=dialog] input[type=text]')
    const radio = (p) => document.querySelector(`[role=dialog] input[type=radio][value="${p}"]`)
    const pencil = (label) => document.querySelector(`button[aria-label="${label}"]`)
    const checkedPlatform = () => inPage(() => document.querySelector('[role=dialog] input[type=radio]:checked')?.value ?? null)
    const slotTile = (n) => inPage((k) => document.querySelector(`[data-slot-number="${k}"]`)?.innerText.replace(/\s+/g, ' ').trim() ?? null, n)
    const slotsPending = () => inPage(() => !!document.querySelector('[data-region="unsaved-slots"] section'))
    const editorSlot = () => inPage(() => document.querySelector('[data-region="editor-slot"]')?.innerText.replace(/\s+/g, ' ').trim() ?? null)
    const savedState = () => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.match(/Todo guardado|Guardado en el/)
    /** «Juegos», with the 5 slots and the card of `name`. */
    const toGames = async (name) => {
      await click(button, 'Juegos', 'nav')
      await until(
        (n) =>
          document.querySelector('h1')?.textContent === 'Juegos' &&
          document.querySelectorAll('[data-slot-number]').length === 5 &&
          [...document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li:not([data-game]):not([data-new-profile]) button')].some((b) => [...b.querySelectorAll('span')].some((s) => s.textContent.trim() === n)),
        name,
      )
    }
    /** Waits (with the card in view, so that its cover is asked for) until the card meets `cond`; with what it last showed. */
    const cardUntil = async (name, cond, ms = 8000) => {
      const end = Date.now() + ms
      let last = null
      while (Date.now() < end) {
        await cardGeometry(u, name)
        last = await detailsCard(u, name)
        if (last && cond(last)) return { ok: true, card: last }
        await wait(100)
      }
      return { ok: false, card: last }
    }
    /** Opens the open-image dialog from «Datos del perfil», chooses `path` in it and waits for the preview. */
    const chooseCover = async (path) => {
      await click(button, 'Elegir imagen…', DIALOG)
      const r = await nativeDialog('Elegir una imagen de portada', ['-Path', path])
      if (r.code !== 0) info(`dialog.ps1 exited with ${r.code}: ${r.error}`)
      await until(() => !!document.querySelector('[role=dialog] img[data-preview]')?.complete)
      return r
    }
    const SIZES = [
      { width: 1100, font: null, tag: '1100' },
      { width: WINDOW_MIN_WIDTH, font: null, tag: '900' },
      { width: WINDOW_MIN_WIDTH, font: LARGE_ROOT_FONT_SIZE, tag: '900-large-text' },
    ]
    /** The card at the three sizes: the pencil under the cover beside the name and on no text, nothing in the card overlapped or cut, and captures. */
    const cardAtSizes = async (name, cover, n) => {
      // The notice of the last save is pinned at the top for 8 s and would cover the corners in the captures: it is closed first.
      while (await inPage(() => !!document.querySelector('[data-region="notices"] button[aria-label="Cerrar el aviso"]'))) {
        await click(button, 'Cerrar el aviso', '[data-region="notices"]')
        await wait(150)
      }
      for (const s of SIZES) {
        await setSize(u, s.width, 1, TEST_HEIGHT, s.font)
        await cardGeometry(u, name)
        await wait(300)
        const g = await cardGeometry(u, name)
        const m = await measureNow(u, '[data-smoke-card]')
        check(
          `at ${s.tag} px, with the ${cover} cover, the pencil sits under the cover and inside the card, beside the first line of the name and on none of the card's text, 32 px or more, and nothing in the card overlaps or is cut off`,
          !!g && g.pencilUnderCover && g.pencilInCard && g.pencilBesideName && g.pencilBigEnough && g.pencilOnText.length === 0 && m.overlaps + m.overflows + m.outside === 0,
          `${g ? g.sizes : 'card not found'}${m.detail.size ? ` | ${[...m.detail].slice(0, 4).join(' | ')}` : ''}`,
        )
        await capture(`details-${n}-card-${cover}-${s.tag}`)
        if (g) await capture(`details-${n}-card-${cover}-${s.tag}-close`, { ...g.clip, scale: 2 })
      }
      await removeSize(u)
      await setRootFontSize(u, null)
    }

    // (a) «Perfil nuevo» on «Juegos»: «Datos del perfil», with the name empty and focused and a platform already chosen.
    await click(button, 'Juegos', 'nav')
    await until(() => document.querySelector('h1')?.textContent === 'Juegos' && document.querySelectorAll('[data-slot-number]').length === 5)
    await click(button, 'Perfil nuevo')
    await until(() => !!document.querySelector('[role=dialog] input[type=text]'))
    await untilOptional(u, () => document.activeElement === document.querySelector('[role=dialog] input[type=text]') || null, 3000)
    const opened = await inPage(() => ({
      title: document.querySelector('[role=dialog] h2')?.textContent ?? null,
      name: document.querySelector('[role=dialog] input[type=text]')?.value ?? null,
      focus: document.activeElement === document.querySelector('[role=dialog] input[type=text]'),
      platform: document.querySelector('[role=dialog] input[type=radio]:checked')?.value ?? null,
    }))
    check(
      '«Perfil nuevo» opens «Datos del perfil» with the name empty and focused, and a platform already chosen',
      opened.title === 'Datos del perfil' && opened.name === '' && opened.focus && opened.platform !== null,
      JSON.stringify(opened),
    )

    // (b) The name, typed; Switch; and the light PNG through the system's open dialog: the preview shows all three before creating.
    await click(nameField)
    await u.cdp.send('Input.insertText', { text: NAME })
    await click(radio, 'switch')
    const chosen = await chooseCover(light)
    check(
      '«Elegir imagen…» opens the system dialog with its title and its image filter, and the PNG can be chosen',
      // The filter by its extensions: the accent of «Imágenes» comes back mangled from PowerShell's output.
      chosen.code === 0 && (chosen.seen?.filter ?? []).some((f) => f.includes('(.png, .jpg)') && f.includes('*.jpeg')),
      JSON.stringify(chosen.seen ?? chosen.error),
    )
    const preview = await inPage(() => {
      const d = document.querySelector('[role=dialog]')
      return {
        image: d.querySelector('img[data-preview]')?.naturalWidth ?? 0,
        platform: d.querySelector('[data-corner="platform"]')?.getAttribute('data-platform') ?? null,
        slot: d.querySelector('[data-corner="slot"]') !== null,
        text: d.innerText.replace(/\s+/g, ' '),
      }
    })
    check(
      'the preview shows the chosen image, the Switch corner and no slot corner, with the name under it',
      preview.image === 120 && preview.platform === 'switch' && !preview.slot && preview.text.includes(NAME),
      JSON.stringify({ ...preview, text: preview.text.slice(0, 200) }),
    )
    await capture('details-01-new-profile')

    // (c) «Crear perfil»: the Editor opens on it, titled with its name and in no slot yet; the index keeps all three.
    await u.measureClick(
      'Crear un perfil con sus datos (clic → Editor)',
      () => click(button, 'Crear perfil', DIALOG),
      (n) => document.querySelector('h1')?.textContent === n && !document.querySelector('[role=dialog]'),
      NAME,
    )
    await until(editorOf, NAME)
    check('«Crear perfil» closes the dialog and opens the new profile in the Editor, in no slot', (await editorSlot())?.includes('Sin ranura') === true, String(await editorSlot()))
    const created = index()
    check(
      'index.json (version 2) keeps its name, «switch» and its own cover, a copy of the PNG in covers/',
      created.version === 2 && created.count === 1 && created.name === NAME && created.platform === 'switch' && /^covers\/[^/]+\.png$/.test(created.cover ?? '') && sameBytes(join(profiles, created.cover ?? '-'), light),
      JSON.stringify(created),
    )

    // (d) «Juegos»: its card carries the Switch corner and its own cover (the light PNG), writes «Switch» and has its pencil.
    await toGames(NAME)
    const first = await cardUntil(NAME, (c) => c.cover?.lightness > 200)
    check(
      'the card in «Juegos» has [data-platform="switch"] and its own cover (the light PNG), with no slot corner yet',
      first.ok && first.card.platform === 'switch' && first.card.slot === null && first.card.cover?.width === 120 && first.card.cover?.height === 180,
      JSON.stringify(first.card),
    )
    check(
      'and it writes the platform under the name, and its pencil is named after the profile',
      !!first.card?.text.includes('Switch') && first.card?.pencil === `Editar los datos de «${NAME}»`,
      JSON.stringify(first.card),
    )

    // (e) Slot 3, from the «En el mando» row: [data-corner="slot"] reads 3, and slot 3 is unsaved until the profile is on the controller.
    await click((k) => document.querySelector(`[data-slot-number="${k}"] button`), 3)
    await until(() => !!document.querySelector('[role="dialog"] [role="group"]'))
    await click((n) => [...document.querySelectorAll('[role="dialog"] [role="group"] button')].find((b) => b.innerText.trim().startsWith(n)) ?? null, NAME)
    await until((n) => !document.querySelector('[role="dialog"]') && !!document.querySelector('[data-slot-number="3"]')?.innerText.includes(n), NAME)
    const inSlot = await cardUntil(NAME, (c) => c.slot === '3')
    check('putting it in slot 3: [data-corner="slot"] on its cover reads 3', inSlot.ok && inSlot.card.platform === 'switch', JSON.stringify(inSlot.card))
    check(
      'and slot 3 says it is unsaved, with the slots bar showing the pending change',
      ((await slotTile(3)) ?? '').includes('Sin guardar') && (await slotsPending()),
      `${await slotTile(3)} | pending: ${await slotsPending()}`,
    )
    await capture('details-02-slot-3-unsaved')

    // (f) Saving the profile takes it to the controller in its slot, 3, with `slots.csv` in the same commit: nothing is left pending.
    await click(button, 'Editor', 'nav')
    await until(editorOf, NAME)
    check('the Editor header says «Ranura 3» before saving', (await editorSlot())?.includes('Ranura 3') === true, String(await editorSlot()))
    await click(button, 'Probar este perfil en el mando')
    await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Cambios sin guardar'))
    await click(button, 'Guardar')
    await until(savedState)
    check('saving it asks nothing', !(await u.hasDialog()), String(await u.hasDialog()))
    await toGames(NAME)
    const saved = await untilOptional(
      u,
      (n) => {
        const t = document.querySelector('[data-slot-number="3"]')?.innerText ?? ''
        return (t.includes(n) && !t.includes('Sin guardar') && !document.querySelector('[data-region="unsaved-slots"] section')) || null
      },
      8000,
      NAME,
    )
    check('once saved, slot 3 holds it on the controller and the slots bar shows no pending change', saved !== null, `${await slotTile(3)} | pending: ${await slotsPending()}`)

    // (g) The card over the light cover, at 1100 and 900 px and with large text.
    await cardAtSizes(NAME, 'light', '03')

    // (h) Renaming it from the pencil: the dialog comes with what it has (the name, Switch, and its cover with the corners 3 and Switch).
    await click(pencil, `Editar los datos de «${NAME}»`)
    await until((n) => document.querySelector('[role=dialog] input[type=text]')?.value === n && !!document.querySelector('[role=dialog] img[data-cover]')?.complete, NAME)
    const editing = await inPage(() => {
      const d = document.querySelector('[role=dialog]')
      return {
        platform: d.querySelector('input[type=radio]:checked')?.value ?? null,
        slot: d.querySelector('[data-corner="slot"]')?.textContent.trim() ?? null,
        corner: d.querySelector('[data-corner="platform"]')?.getAttribute('data-platform') ?? null,
        primary: d.querySelector('button[type=submit]')?.textContent.trim() ?? null,
      }
    })
    check(
      'the pencil opens «Datos del perfil» with its name and Switch, and the preview carries its cover with the corners 3 and Switch',
      editing.platform === 'switch' && editing.slot === '3' && editing.corner === 'switch' && editing.primary === 'Guardar',
      JSON.stringify(editing),
    )
    // The dialog at the three sizes: nothing wider than it (it never scrolls sideways), nothing outside it, nothing overlapped or cut off.
    for (const s of SIZES) {
      await setSize(u, s.width, 1, TEST_HEIGHT, s.font)
      const f = await detailsDialogFits(u)
      const m = await measureNow(u, DIALOG)
      check(
        `the dialog at ${s.tag} px: nothing wider than it or outside it, nothing overlapped or cut off`,
        !!f && f.sideways <= 1 && f.outside.length === 0 && f.inWindow && m.overlaps + m.overflows + m.outside === 0,
        `${JSON.stringify(f)}${m.detail.size ? ` | ${[...m.detail].slice(0, 4).join(' | ')}` : ''}`,
      )
      info(`the dialog at ${s.tag} px: ${f?.width} px wide, the preview ${f?.beside ? 'beside' : 'under'} the fields${f?.scrollsDown ? ', it scrolls down' : ''}`)
      await capture(`details-04-edit-dialog-${s.tag}`)
    }
    await removeSize(u)
    await setRootFontSize(u, null)
    await click(nameField)
    await inPage(() => document.querySelector('[role=dialog] input[type=text]').select())
    await u.cdp.send('Input.insertText', { text: RENAMED })
    await u.measureClick(
      'Guardar los datos del perfil (clic → nombre nuevo en la ranura 3)',
      () => click(button, 'Guardar', DIALOG),
      (n) => !document.querySelector('[role=dialog]') && !!document.querySelector('[data-slot-number="3"]')?.innerText.includes(n),
      RENAMED,
    )
    const focus = await inPage(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName ?? null)
    check('closing the dialog gives the focus back to the pencil, now named after the new name', focus === `Editar los datos de «${RENAMED}»`, String(focus))
    const tile = await slotTile(3)
    check('after renaming, the slots row shows the new name in slot 3', !!tile?.includes(RENAMED) && !tile.includes(NAME), String(tile))
    // A moment for anything late (the controller's state, the slots) before saying nothing is pending.
    await wait(1500)
    check(
      'and the slots bar shows no pending change: the name changes neither the file nor slots.csv',
      !(await slotsPending()) && !((await slotTile(3)) ?? '').includes('Sin guardar'),
      `${await slotTile(3)} | pending: ${await slotsPending()}`,
    )
    const renamedCard = await cardUntil(RENAMED, (c) => c.cover?.lightness > 200)
    check(
      'the card shows the new name and keeps Switch, slot 3 and its cover',
      renamedCard.ok && renamedCard.card.platform === 'switch' && renamedCard.card.slot === '3',
      JSON.stringify(renamedCard.card),
    )
    const renamed = index()
    check(
      'index.json has the new name with the same file, platform and cover, and the CSV keeps its file name',
      renamed.name === RENAMED && renamed.file === created.file && renamed.platform === 'switch' && renamed.cover === created.cover && folderProfiles(profiles).join() === created.file,
      `${JSON.stringify(renamed)} | ${folderProfiles(profiles).join(', ')}`,
    )
    await click(button, 'Editor', 'nav')
    const title = await untilOptional(u, (n) => (document.querySelector('h1')?.textContent === n && !!document.querySelector('#controller-title')) || null, 5000, RENAMED)
    check(
      'the Editor title shows the new name, in slot 3 and with nothing unsaved',
      title !== null && (await editorSlot())?.includes('Ranura 3') === true && !(await u.profileState()).includes('Cambios sin guardar'),
      `«${await inPage(() => document.querySelector('h1')?.textContent ?? '')}» | ${await editorSlot()} | ${await u.profileState()}`,
    )

    // (i) A new cover from the pencil, the dark PNG: the card and the small cover of slot 3 repaint it without reopening anything.
    await toGames(RENAMED)
    await click(pencil, `Editar los datos de «${RENAMED}»`)
    await until((n) => document.querySelector('[role=dialog] input[type=text]')?.value === n, RENAMED)
    const chosenDark = await chooseCover(dark)
    await click(button, 'Guardar', DIALOG)
    await until(() => !document.querySelector('[role=dialog]'))
    const darkCard = await cardUntil(RENAMED, (c) => c.cover?.lightness != null && c.cover.lightness < 60)
    check('a new cover chosen from the pencil (the dark PNG) is painted on the card at once', chosenDark.code === 0 && darkCard.ok, JSON.stringify(darkCard.card))
    let tileLightness = null
    const end = Date.now() + 8000
    while (Date.now() < end) {
      // The small cover is asked for again only in view (like every cover): the row is at the top, the card far below it.
      await inPage(() => document.querySelector('[data-slot-number="3"]')?.scrollIntoView({ block: 'center' }))
      tileLightness = await lightnessOf(u, '[data-slot-number="3"] img[data-cover]')
      if (tileLightness !== null && tileLightness < 60) break
      await wait(100)
    }
    check('and on the small cover of slot 3', tileLightness !== null && tileLightness < 60, `lightness ${tileLightness}`)
    const darkIndex = index()
    check(
      'index.json keeps the same cover path, now a copy of the dark PNG',
      darkIndex.cover === created.cover && sameBytes(join(profiles, darkIndex.cover ?? '-'), dark),
      JSON.stringify(darkIndex),
    )
    await cardAtSizes(RENAMED, 'dark', '05')

    // (j) The next «Perfil nuevo» starts on Switch, the platform chosen last; Esc closes it without creating anything.
    await click(button, 'Perfil nuevo')
    await until(() => !!document.querySelector('[role=dialog] input[type=text]'))
    check('the next «Perfil nuevo» starts on Switch, the platform chosen last', (await checkedPlatform()) === 'switch', String(await checkedPlatform()))
    await press(u, 'Escape')
    const closed = await untilOptional(u, () => (!document.querySelector('[role=dialog]') && document.activeElement?.textContent.trim() === 'Perfil nuevo') || null, 3000)
    check('Esc closes it, gives the focus back to «Perfil nuevo» and creates nothing', closed !== null && index().count === 1 && folderProfiles(profiles).length === 1, `${index().count} in the index`)

    // (k) «Borrar perfil»: it asks first, naming the slot; once confirmed, the card, the file and the cover go, and copies stay.
    const csv = readFileSync(join(profiles, created.file))
    const cover = readFileSync(join(profiles, created.cover))
    await toGames(RENAMED)
    await click(pencil, `Editar los datos de «${RENAMED}»`)
    await until((n) => document.querySelector('[role=dialog] input[type=text]')?.value === n, RENAMED)
    await click(button, 'Borrar perfil', DIALOG)
    await until(() => !!document.querySelector('[role=alertdialog]'))
    const question = await inPage(() => document.querySelector('[role=alertdialog]').innerText.replace(/\s+/g, ' '))
    check(
      '«Borrar perfil» asks first, naming the profile and the slot where the controller keeps it',
      question.includes(`¿Borrar «${RENAMED}»?`) && question.includes('ranura 3') && existsSync(join(profiles, created.file)),
      question,
    )
    await capture('details-06-delete-question')
    await click(button, 'Borrar perfil', '[role=alertdialog]')
    const gone = await untilOptional(
      u,
      (n) => (!document.querySelector('[role=dialog], [role=alertdialog]') && ![...document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li span')].some((s) => s.textContent.trim() === n)) || null,
      8000,
      RENAMED,
    )
    check(
      'once confirmed, the card, the CSV, its entry and its cover are gone',
      gone !== null && folderProfiles(profiles).length === 0 && index().count === 0 && !existsSync(join(profiles, created.cover)),
      `${folderProfiles(profiles).join(', ')} | ${JSON.stringify(index())}`,
    )
    const copies = (existsSync(join(data, 'backups')) ? readdirSync(join(data, 'backups')) : []).filter((f) => f.includes('.deleted.'))
    const copyOf = (ending, bytes) => copies.some((f) => f.endsWith(ending) && readFileSync(join(data, 'backups', f)).equals(bytes))
    check('and the backups folder has the copy of the CSV and of the cover, byte by byte', copies.length === 2 && copyOf('.csv', csv) && copyOf('.png', cover), copies.join(', '))
    check('the slots bar shows nothing pending: the controller keeps its own', !(await slotsPending()), String(await slotTile(3)))

    await checkCleanup(ctx)
    // Without unsaved changes the window closes by itself, without asking.
    u.closeWindow()
    const finalOutput = await waitForExit(10000)
    check('closing the window without changes ends the app cleanly (code 0)', finalOutput !== null && finalOutput.code === 0, finalOutput ? `code ${finalOutput.code}` : 'still alive after 10 s')
  })
}

// ---------------------------------------------------------------------------- the simulated rev05b

/**
 * The simulated rev05b (`--board rev05b`, with the current firmware's slots): «Mando» says the board, its test bench has
 * the four tubes and the lip mounted, and the demo signal, which on this board also moves the right tube (a soft sip),
 * the side tube (a soft puff) and the lip, lights them up. Until 2026-11-14 the simulator was only the rev04b, with two
 * tubes and no lip.
 */
async function rev05bTest() {
  const profiles = newFolder('smoke-profiles-rev05b')
  const data = newFolder('smoke-data-rev05b')
  await execution('the simulated rev05b', { simulated: true, profiles, data, slots: true, board: 'rev05b' }, async () => {
    const ctx = await prepare()
    const u = ctx.util
    const { click, button, until, inPage, capture } = u
    await click(button, 'Mando', 'nav')
    await until(() => document.querySelector('h1')?.textContent === 'Mando' && !!document.querySelector('section[aria-labelledby="controller-sensors"] ul li'))
    const status = await inPage(() => document.querySelector('section[aria-labelledby="controller-status"]')?.innerText.replace(/\s+/g, ' ') ?? '')
    check('«Mando» says the board is the rev05b', status.includes('rev05b'), status)
    const parts = await inPage(() =>
      [...document.querySelectorAll('section[aria-labelledby="controller-sensors"] ul li')].map((li) => li.innerText.replace(/\s+/g, ' ').trim()),
    )
    const tubes = parts.filter((p) => /\bPS[1-4]\b/.test(p))
    check('the test bench has the four tubes mounted (PS1 to PS4)', tubes.length === 4 && tubes.every((p) => !p.includes('No montado')), JSON.stringify(parts))
    const lip = parts.find((p) => p.startsWith('Labio'))
    check('and the lip, mounted', !!lip && !lip.includes('No montado'), String(lip))
    // The demo signal: within a 7 s cycle the lip goes to 60 % of its travel (pressed from 50 % on the bench) and the right
    // tube sips; the side tube puffs once every 14 s.
    const part = (name, state) =>
      [...document.querySelectorAll('section[aria-labelledby="controller-sensors"] ul li')]
        .map((li) => li.innerText.replace(/\s+/g, ' ').trim())
        .find((t) => t.includes(name) && t.includes(state)) ?? null
    const lipPressed = await untilOptional(u, part, 9000, 'Labio', 'Pulsado')
    check('the demo signal presses the lip', lipPressed !== null, String(lipPressed))
    await capture('rev05b-01-lip')
    const rightSips = await untilOptional(u, part, 9000, 'PS3', 'Sorbiendo')
    check('and the right tube (PS3) sips', rightSips !== null, String(rightSips))
    const sidePuffs = await untilOptional(u, part, 16000, 'PS4', 'Soplando')
    check('and the side tube (PS4) puffs', sidePuffs !== null, String(sidePuffs))
    await capture('rev05b-02-side')

    await checkCleanup(ctx)
    u.closeWindow()
    const finalOutput = await waitForExit(10000)
    check('closing the window without changes ends the app cleanly (code 0)', finalOutput !== null && finalOutput.code === 0, finalOutput ? `code ${finalOutput.code}` : 'still alive after 10 s')
  })
}

// ---------------------------------------------------------------------------- the firmware update

/** The rows of the «Estado» card of «Mando» (`Placa`, `Firmware en uso`, `Firmware de rescate`…), label → value. */
const statusRows = (u) =>
  u.inPage(() =>
    Object.fromEntries(
      [...(document.querySelector('section[aria-labelledby="controller-status"] dl')?.querySelectorAll('dt') ?? [])].map((dt) => [
        dt.innerText.trim(),
        dt.nextElementSibling?.innerText.replace(/\s+/g, ' ').trim() ?? '',
      ]),
    ),
  )

/** The text of the first button that starts with `prefix`, or `null`. */
const buttonText = (u, prefix) =>
  u.inPage((p) => [...document.querySelectorAll('button')].map((b) => b.textContent.trim()).find((t) => t.startsWith(p)) ?? null, prefix)

/** Waits up to `ms` until a value of the «Estado» card is `value` (the controller connects again on the next polling pass). */
const untilStatusValue = (u, value, ms = 5000) =>
  untilOptional(
    u,
    (v) => [...(document.querySelector('section[aria-labelledby="controller-status"] dl')?.querySelectorAll('dd') ?? [])].some((dd) => dd.innerText.trim() === v) || null,
    ms,
    value,
  )

/** The steps of an update as the firmware live region says them. */
const UPDATE_STEPS = [
  'Copiando al PC los ficheros del mando',
  'Reiniciando el mando',
  'Preparando la memoria del mando',
  'Copiando el firmware de rescate',
  'Copiando el firmware',
  'Comprobando que el firmware nuevo arranca',
]

/**
 * Waits, after the click that starts an update, until the firmware live region says `title` (how it ended), noting the steps it
 * showed on the way. Gives the region's text at the end (`null` after `ms`) and the steps seen.
 */
async function followUpdate(u, title, ms) {
  const steps = new Set()
  const end = Date.now() + ms
  while (Date.now() < end) {
    const now = await u.inPage(() => document.querySelector('[data-region="firmware"]')?.innerText.replace(/\s+/g, ' ') ?? '')
    // «Copiando el firmware» is also the start of «Copiando el firmware de rescate»: that one is not taken for it.
    for (const step of UPDATE_STEPS) {
      const other = step === 'Copiando el firmware' && now.replaceAll('Copiando el firmware de rescate', '').indexOf(step) < 0
      if (now.includes(step) && !other) steps.add(step)
    }
    if (now.includes(title)) return { done: now, steps }
    await wait(50)
  }
  return { done: null, steps }
}

/** The app's log lines, joined, once one of them includes `text` (or after `ms`): the lines arrive with the core's polling. */
async function logWith(u, text, ms = 6000) {
  await u.click(u.button, 'Ver el registro')
  await untilOptional(u, (t) => [...document.querySelectorAll('#log-list li')].some((li) => li.innerText.includes(t)) || null, ms, text)
  const log = (await u.logLines()).join(' | ')
  await u.click(u.button, 'Ocultar el registro')
  return log
}

/**
 * `--only firmware`: the firmware update without buttons, against the simulated controller of `--simulated`, whose flash has the
 * layout of the loader A (`A | log | B | Bdata`, `crates/simulator/src/loader.rs`) with A 0.1.0 and the firmware B «sim». «Mando»
 * says the firmware in use (B) and the rescue firmware (A), and offers the B the `.exe` carries (newer than «sim»): the update copies
 * the controller's files to the backups folder, goes through its steps and ends with the new B in use, which is then no longer
 * offered. Then the update of A, offered apart (the `.exe` carries a newer one) and asked first, which ends with the new rescue
 * firmware; and «Guardar el registro del mando», which writes the controller's event log to a text file. Without the images in the
 * `.exe` (built without `app/firmware/`) it says so and fails: the update cannot be tried.
 */
/**
 * A copy of `app/` without its firmware images (the public one): the .exe carries no firmware, so there is no update, move to
 * the loader A's layout or giving the profiles back to offer. Says so and returns true; the walkthrough is skipped.
 */
function withoutFirmware(what) {
  if (existsSync(join(HERE, '..', '..', 'firmware'))) return false
  info(`without app/firmware/ the .exe carries no firmware: ${what} is not tried`)
  return true
}

async function firmwareTest() {
  if (withoutFirmware('the update without buttons')) return
  const profiles = newFolder('smoke-profiles-firmware')
  const data = newFolder('smoke-data-firmware')
  await execution('the firmware update', { simulated: true, profiles, data, slots: true }, async () => {
    const ctx = await prepare()
    const u = ctx.util
    const { click, button, buttonThatStartsWith, until, capture } = u
    await click(button, 'Mando', 'nav')
    await until(() => document.querySelector('h1')?.textContent === 'Mando' && !!document.querySelector('section[aria-labelledby="controller-status"] dl'))
    const before = await statusRows(u)
    check(
      '«Mando» says the firmware in use (B, «sim») and the rescue firmware (A 0.1.0)',
      before['Firmware en uso'] === 'B · sim' && before['Firmware de rescate'] === '0.1.0',
      JSON.stringify(before),
    )
    const offer = await buttonText(u, 'Actualizar el firmware a ')
    check('it offers the firmware B the .exe carries (built with app/firmware/)', offer !== null, JSON.stringify(before))
    if (offer === null) return
    const version = offer.replace('Actualizar el firmware a ', '')
    await capture('firmware-01-offer')

    // (a) The firmware B. It asks first (a slipped click must not leave the controller out of the game for a minute); then the
    // update of the simulated controller takes a few seconds (its 6 s check included).
    await click(button, offer)
    await until(() => !!document.querySelector('[role=alertdialog]'))
    const askedB = await u.hasDialog()
    check(
      'it asks before starting: how it goes and that the controller is out of the games meanwhile',
      !!askedB?.includes(`¿Actualizar el firmware a ${version}?`) && askedB.includes('Mientras se actualiza, el mando no funciona en los juegos.'),
      String(askedB),
    )
    await click(button, offer, '[role=alertdialog]')
    const b = await followUpdate(u, 'Firmware actualizado', 40000)
    check('the update of B ends with «Firmware actualizado»', b.done !== null, b.done ?? JSON.stringify(await statusRows(u)))
    // With the simulated controller every step but the check takes milliseconds: the check (6 s) is the one that is always seen.
    check('and its steps were shown on the way (at least the check that the new firmware starts)', b.steps.has('Comprobando que el firmware nuevo arranca'), [...b.steps].join(' · '))
    check(
      'and none of the move to the new layout: a controller with A only gets B',
      !b.steps.has('Preparando la memoria del mando') && !b.steps.has('Copiando el firmware de rescate'),
      [...b.steps].join(' · '),
    )
    await capture('firmware-02-done')
    await untilStatusValue(u, `B · ${version}`)
    const afterB = await statusRows(u)
    check(
      `«Firmware en uso» is now B with the new version (B · ${version}), and the rescue firmware is the same`,
      afterB['Firmware en uso'] === `B · ${version}` && afterB['Firmware de rescate'] === '0.1.0',
      JSON.stringify(afterB),
    )
    check('and the update of B is no longer offered', (await buttonText(u, 'Actualizar el firmware a ')) === null, JSON.stringify(afterB))
    // «Fecha actualización»: when this B was installed, read from the controller's own log (its `B_UPDATED`, dated with the
    // `clock` the app sends on connecting), in local time as `dd/MM/yyyy - HH:mm`. «Leyendo…» meanwhile; never the build date.
    const updated = await untilOptional(
      u,
      () => {
        const dt = [...(document.querySelector('section[aria-labelledby="controller-status"] dl')?.querySelectorAll('dt') ?? [])].find(
          (d) => d.innerText.trim() === 'Fecha actualización',
        )
        const v = dt?.nextElementSibling?.innerText.trim() ?? ''
        return /^\d{2}\/\d{2}\/\d{4} - \d{2}:\d{2}$/.test(v) ? v : null
      },
      15000,
    )
    const [, dd, mm, yyyy, hh, min] = /^(\d{2})\/(\d{2})\/(\d{4}) - (\d{2}):(\d{2})$/.exec(updated ?? '') ?? []
    const minutesAgo = updated === null ? NaN : (Date.now() - new Date(+yyyy, +mm - 1, +dd, +hh, +min).getTime()) / 60000
    check(
      '«Fecha actualización» says when this B was installed: just now, in local time (dd/MM/yyyy - HH:mm)',
      updated !== null && minutesAgo > -2 && minutesAgo < 10,
      `${updated ?? JSON.stringify(await statusRows(u))} (${minutesAgo.toFixed(1)} min ago)`,
    )
    // The log says it in order: the backup first (a fresh simulated controller stores no files: nothing to copy), the image, and
    // that it stayed.
    const logB = await logWith(u, 'the new firmware stayed')
    const at = (text) => logB.indexOf(text)
    const backedUp = at('the controller has no files to back up') >= 0 ? at('the controller has no files to back up') : at('were copied to the backups folder')
    check(
      'the log tells the update in order: the backup, the image copied, the new firmware stayed',
      backedUp >= 0 && at('copied to the rev04b') > backedUp && at('the new firmware stayed') > at('copied to the rev04b'),
      logB.slice(-600),
    )
    await click(buttonThatStartsWith, 'Cerrar', '[data-region="firmware"]')
    await until(() => !document.querySelector('[data-region="firmware"]')?.textContent.includes('Firmware actualizado'))

    // (b) The loader A: offered apart, and asked first.
    const loaderOffer = await buttonText(u, 'Actualizar el firmware de rescate a ')
    check(
      'the update of the rescue firmware (A) is offered apart, with the version the .exe carries',
      loaderOffer !== null && /^Actualizar el firmware de rescate a \d+\.\d+\.\d+$/.test(loaderOffer),
      String(loaderOffer),
    )
    if (loaderOffer !== null) {
      const loaderVersion = loaderOffer.replace('Actualizar el firmware de rescate a ', '')
      await click(button, loaderOffer)
      await until(() => !!document.querySelector('[role=alertdialog]'))
      const asked = await u.hasDialog()
      check(
        'it asks before starting, and says the profiles are kept',
        !!asked?.includes(`¿Actualizar el firmware de rescate a ${loaderVersion}?`) && asked.includes('Los perfiles del mando se conservan.'),
        String(asked),
      )
      await capture('firmware-03-loader-asked')
      await click(button, 'Actualizar el firmware de rescate', '[role=alertdialog]')
      const a = await followUpdate(u, 'Firmware de rescate actualizado', 40000)
      check('the update of A ends with «Firmware de rescate actualizado»', a.done !== null, a.done ?? JSON.stringify(await statusRows(u)))
      // As with B, the copy takes milliseconds and the step is seldom seen: the log says what was copied.
      const logA = await logWith(u, `loader A ${loaderVersion} copied to the rev04b`)
      const sinceA = logA.slice(Math.max(0, logA.indexOf(`updating the rev04b's loader A to ${loaderVersion}`)))
      check(
        'and the log says it copied the rescue firmware alone, not B',
        logA.includes(`updating the rev04b's loader A to ${loaderVersion}`) &&
          sinceA.includes(`loader A ${loaderVersion} copied to the rev04b`) &&
          sinceA.split(' copied to the rev04b').length === 2 &&
          !a.steps.has('Copiando el firmware'),
        sinceA.slice(0, 600),
      )
      await untilStatusValue(u, loaderVersion)
      const afterA = await statusRows(u)
      check(
        `«Firmware de rescate» is now ${loaderVersion}, and B · ${version} is still in use`,
        afterA['Firmware de rescate'] === loaderVersion && afterA['Firmware en uso'] === `B · ${version}`,
        JSON.stringify(afterA),
      )
      check(
        'and neither update is offered any more',
        (await buttonText(u, 'Actualizar el firmware de rescate a ')) === null && (await buttonText(u, 'Actualizar el firmware a ')) === null,
        JSON.stringify(afterA),
      )
      await capture('firmware-04-loader-done')
      await click(buttonThatStartsWith, 'Cerrar', '[data-region="firmware"]')
      await until(() => !document.querySelector('[data-region="firmware"]')?.textContent.includes('Firmware de rescate actualizado'))
    }

    // (c) «Guardar el registro del mando»: the controller's event log, to a text file chosen in the system's save dialog.
    const dir = DIALOGS_FOLDER()
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'controller-log.txt')
    rmSync(file, { force: true })
    await click(button, 'Guardar el registro del mando')
    const saved = await nativeDialog('Guardar el registro del mando', ['-Path', file])
    check(
      'the save dialog of the log is the system one, with a proposed .txt name',
      saved.code === 0 && /\.txt$/i.test(saved.seen?.proposed ?? ''),
      JSON.stringify(saved.seen ?? saved.error),
    )
    const notice = await untilOptional(u, () => [...document.querySelectorAll('[role=status],[role=alert]')].map((e) => e.innerText).find((t) => t.includes('Registro del mando guardado en')) ?? null, 15000)
    const text = existsSync(file) ? readFileSync(file, 'utf8') : ''
    const entries = text.split(/\r?\n/).filter((l) => l && !l.startsWith('#'))
    const count = Number(notice?.match(/\((\d+) sucesos?\)/)?.[1] ?? -1)
    check(
      'the log is written where it was chosen: a header, then one line per entry, as many as the notice says',
      text.startsWith('# Controller event log') && entries.length > 0 && entries.length === count,
      `${entries.length} entries; notice: ${notice ?? 'none'}`,
    )
    check(
      'and it has the boots and the new B launched by A',
      entries.some((l) => / BOOT\b/.test(l)) && entries.some((l) => / B_UPDATED\b/.test(l)) && entries.some((l) => / LAUNCH_B\b/.test(l) && l.includes(version)),
      entries.slice(-8).join(' | '),
    )

    await checkCleanup(ctx)
    u.closeWindow()
    const finalOutput = await waitForExit(10000)
    check('closing the window after the updates ends the app cleanly (code 0)', finalOutput !== null && finalOutput.code === 0, finalOutput ? `code ${finalOutput.code}` : 'still alive after 10 s')
  })
}

/**
 * A profile on the controller, so that the backup made before a move has something: «Perfil 1» (already in the profiles folder)
 * tried and saved, which puts it in slot 1, as in the slots walkthrough.
 */
async function saveInSlot1(u) {
  await openStandaloneProfile(u, 'Perfil 1')
  await u.click(u.button, 'Probar este perfil en el mando')
  await u.until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Cambios sin guardar'))
  await u.click(u.button, 'Guardar')
  await u.until(() => document.querySelector('[data-region="editor-slot"]')?.innerText.includes('Ranura 1'))
}

/** The files of the backup made before the move, in the data folder of the run: its folder name and its files, in order. */
function moveBackup(data) {
  const backups = join(data, 'backups')
  const folder = existsSync(backups) ? readdirSync(backups).find((n) => n.startsWith('before-firmware-update.')) : undefined
  return { folder, files: folder ? readdirSync(join(backups, folder)).sort() : [] }
}

/**
 * `--only migration`: a simulated controller with the flash of the 0.2.x images (`--old-layout`: the A/B pair, no loader A, the
 * firmware 0.2.3) and a profile saved in its slot 1. «Mando» says it has no rescue firmware yet and offers the B the `.exe` carries,
 * saying that the update adds the rescue firmware; the update copies the controller's files to the backups folder first, then the
 * partition table, A and B, and ends with B launched by A: «Firmware en uso» and «Firmware de rescate» then show B and A. The
 * simulated store survives the move (as the rev05b's did on 2026-11-28: `crates/simulator/src/boot.rs`), so the profile is still in
 * its slot and nothing is offered back.
 */
async function migrationTest() {
  if (withoutFirmware('the move to the layout of the loader A')) return
  const profiles = newFolder('smoke-profiles-migration')
  const data = newFolder('smoke-data-migration')
  writeFileSync(join(profiles, standaloneFile('Perfil 1')), standaloneProfile('Perfil 1'))
  await execution('the move to the layout of the loader A', { simulated: true, profiles, data, slots: true, oldLayout: true }, async () => {
    const ctx = await prepare()
    const u = ctx.util
    const { click, button, buttonThatStartsWith, until, inPage, capture } = u

    await saveInSlot1(u)
    await click(button, 'Mando', 'nav')
    await until(() => document.querySelector('h1')?.textContent === 'Mando' && !!document.querySelector('section[aria-labelledby="controller-status"] dl'))
    const before = await statusRows(u)
    check(
      'a controller of the 0.2.x layout: «Firmware en uso» 0.2.3, and no rescue firmware yet',
      before['Firmware en uso'] === 'B · 0.2.3' && before['Firmware de rescate'] === 'Todavía ninguno: se añade al actualizar el firmware',
      JSON.stringify(before),
    )
    check('and no «Guardar el registro del mando»: the 0.2.x firmware keeps no event log', (await buttonText(u, 'Guardar el registro del mando')) === null)
    const offer = await buttonText(u, 'Actualizar el firmware a ')
    const help = await inPage(() => document.querySelector('#firmware-update-help')?.innerText.replace(/\s+/g, ' ') ?? '')
    check(
      'it offers the firmware B the .exe carries, saying that it also adds the rescue firmware and copies the profiles first',
      offer !== null && help.includes('La actualización también añade el firmware de rescate.'),
      `${offer} · ${help}`,
    )
    check('and not the update of A alone: there is no A to update', (await buttonText(u, 'Actualizar el firmware de rescate a ')) === null)
    if (offer === null) return
    const version = offer.replace('Actualizar el firmware a ', '')
    await capture('migration-01-offer')

    await click(button, offer)
    await until(() => !!document.querySelector('[role=alertdialog]'))
    await click(button, offer, '[role=alertdialog]')
    const m = await followUpdate(u, 'Firmware actualizado', 90000)
    check(
      'the move ends with «Firmware actualizado», with the new firmware and the rescue one',
      m.done !== null && m.done.includes(`El mando tiene ahora el firmware ${version} y el de rescate.`),
      m.done ?? JSON.stringify(await statusRows(u)),
    )
    check('and its steps were shown on the way (at least the check that the new firmware starts)', m.steps.has('Comprobando que el firmware nuevo arranca'), [...m.steps].join(' · '))
    await capture('migration-02-done')
    await untilStatusValue(u, `B · ${version}`)
    const after = await statusRows(u)
    check(
      `«Firmware en uso» is now B · ${version} and «Firmware de rescate» the A the .exe carries`,
      after['Firmware en uso'] === `B · ${version}` && /^\d+\.\d+\.\d+$/.test(after['Firmware de rescate'] ?? ''),
      JSON.stringify(after),
    )
    check(
      'and nothing is offered any more: B and A are those of the .exe',
      (await buttonText(u, 'Actualizar el firmware a ')) === null && (await buttonText(u, 'Actualizar el firmware de rescate a ')) === null,
      JSON.stringify(after),
    )
    check('and now it keeps an event log («Guardar el registro del mando»)', (await buttonText(u, 'Guardar el registro del mando')) !== null)

    // The log tells the move in order: the backup with the controller's files, then the table, A and B, and that it stayed.
    const log = await logWith(u, 'the new firmware stayed')
    const at = (text) => log.indexOf(text)
    const copied = (what) => at(`${what} copied to the rev04b`)
    check(
      'the log tells the move in order: the backup of its files, the table, A, B, and the new firmware stayed',
      at('were copied to the backups folder') >= 0 &&
        copied('partition table') > at('were copied to the backups folder') &&
        copied(`loader A ${after['Firmware de rescate']}`) > copied('partition table') &&
        copied(`firmware ${version}`) > copied(`loader A ${after['Firmware de rescate']}`) &&
        at('the new firmware stayed') > copied(`firmware ${version}`),
      log.slice(-900),
    )
    // The backup is on the PC, in the data folder, with the profile and the slots.
    const { folder, files } = moveBackup(data)
    check(
      "the backup made before the move holds the controller's profile and its slots",
      files.includes('slots.csv') && files.some((f) => /\.csv$/i.test(f) && !['slots.csv', 'prefs.csv'].includes(f.toLowerCase())),
      `${folder}: ${files.join(', ')}`,
    )

    // The simulated store came through the move: nothing is offered back, and the profile is still in slot 1.
    check('with the profiles still on the controller, nothing is offered back', !(await inPage(() => !!document.querySelector('#firmware-restore'))))
    await click(buttonThatStartsWith, 'Cerrar', '[data-region="firmware"]')
    await click(button, 'Juegos', 'nav')
    await until(() => document.querySelector('h1')?.textContent === 'Juegos' && document.querySelectorAll('[data-slot-number]').length === 5)
    const slot1 = await untilOptional(u, () => (document.querySelector('[data-slot-number="1"]')?.innerText.includes('Perfil 1') && !document.querySelector('[data-slot-number="1"]')?.innerText.includes('Sin guardar')) || null, 8000)
    check(
      'and slot 1 still holds «Perfil 1», as the controller stores it',
      slot1 !== null,
      await inPage(() => document.querySelector('[data-slot-number="1"]')?.innerText.replace(/\s+/g, ' ') ?? ''),
    )
    await capture('migration-03-profiles')

    await checkCleanup(ctx)
    u.closeWindow()
    const finalOutput = await waitForExit(10000)
    check('closing the window after the move ends the app cleanly (code 0)', finalOutput !== null && finalOutput.code === 0, finalOutput ? `code ${finalOutput.code}` : 'still alive after 10 s')
  })
}

/**
 * `--only restore`: the move of `migrationTest`, on a simulated controller whose store comes back empty from it
 * (`--old-layout=empty`, `SimConfig::store_lost_in_move`). The app offers the backup it made before the move, with its date and its
 * files, and sends nothing until asked; «Devolver los perfiles» sends them, the controller holds them again (slot 1 matches «Perfil
 * 1») and the offer is gone.
 */
async function restoreTest() {
  if (withoutFirmware('giving the profiles back after the move')) return
  const profiles = newFolder('smoke-profiles-restore')
  const data = newFolder('smoke-data-restore')
  writeFileSync(join(profiles, standaloneFile('Perfil 1')), standaloneProfile('Perfil 1'))
  await execution('giving the profiles back after the move', { simulated: true, profiles, data, slots: true, oldLayout: 'empty' }, async () => {
    const ctx = await prepare()
    const u = ctx.util
    const { click, button, until, inPage, capture } = u

    await saveInSlot1(u)
    await click(button, 'Mando', 'nav')
    await until(() => document.querySelector('h1')?.textContent === 'Mando' && !!document.querySelector('section[aria-labelledby="controller-status"] dl'))
    const before = await statusRows(u)
    const offer = await buttonText(u, 'Actualizar el firmware a ')
    check(
      'a controller of the 0.2.x layout with its profile saved: the move is offered',
      offer !== null && before['Firmware de rescate'] === 'Todavía ninguno: se añade al actualizar el firmware',
      `${offer} · ${JSON.stringify(before)}`,
    )
    if (offer === null) return
    const version = offer.replace('Actualizar el firmware a ', '')

    // (a) The move ends as usual.
    await click(button, offer)
    await until(() => !!document.querySelector('[role=alertdialog]'))
    await click(button, offer, '[role=alertdialog]')
    const m = await followUpdate(u, 'Firmware actualizado', 90000)
    check(
      'the move ends with «Firmware actualizado», with the new firmware and the rescue one',
      m.done !== null && m.done.includes(`El mando tiene ahora el firmware ${version} y el de rescate.`),
      m.done ?? JSON.stringify(await statusRows(u)),
    )
    await untilStatusValue(u, `B · ${version}`)
    const after = await statusRows(u)
    check(`and the controller runs B · ${version}, launched by its rescue firmware`, after['Firmware en uso'] === `B · ${version}` && /^\d+\.\d+\.\d+$/.test(after['Firmware de rescate'] ?? ''), JSON.stringify(after))

    // (b) Its store came back empty: the app offers the backup, with its date and its files, and sends nothing by itself.
    const { folder, files } = moveBackup(data)
    const shown = await untilOptional(u, () => document.querySelector('#firmware-restore')?.closest('section')?.innerText.replace(/\s+/g, ' ') ?? null, 8000)
    const listed = await inPage(() => [...document.querySelectorAll('ul[aria-labelledby="firmware-restore-files"] li')].map((li) => li.innerText.trim()))
    check(
      'the store came back empty: the app offers to give the profiles back',
      !!shown?.includes('¿Devolver los perfiles al mando?') && shown.includes('La memoria del mando está vacía'),
      String(shown),
    )
    check(
      'with the date of its backup and its files, those of the backup folder on the PC',
      !!shown?.includes('Copia hecha el ') && shown.includes(`Tiene ${files.length} ficheros:`) && files.length >= 3 && JSON.stringify(listed) === JSON.stringify(files),
      `${folder}: ${files.join(', ')} · listed: ${listed.join(', ')} · ${shown}`,
    )
    const logBefore = await logWith(u, 'can be restored')
    check(
      'the app log says it can be restored, and nothing was sent yet',
      logBefore.includes('can be restored') && !logBefore.includes('were saved on the controller again'),
      logBefore.slice(-600),
    )
    await capture('restore-01-offer')

    // (c) «Devolver los perfiles» sends them: the notice, the offer gone, and the log.
    await click(button, 'Devolver los perfiles')
    const notice = await untilOptional(
      u,
      (n) => [...document.querySelectorAll('[role=status],[role=alert]')].map((e) => e.innerText).find((t) => t.includes(`El mando tiene de nuevo sus ${n} ficheros.`)) ?? null,
      15000,
      files.length,
    )
    check(`«Devolver los perfiles» sends them: «El mando tiene de nuevo sus ${files.length} ficheros.»`, notice !== null, String(notice))
    const gone = await untilOptional(u, () => !document.querySelector('#firmware-restore') || null, 8000)
    check('and the offer is gone', gone !== null)
    const logAfter = await logWith(u, 'were saved on the controller again')
    check('the app log says the backup was saved on the controller again', logAfter.includes(`were saved on the controller again`) && logAfter.includes(folder ?? '?'), logAfter.slice(-600))
    await capture('restore-02-sent')

    // (d) The profiles are back on the controller: slot 1 holds «Perfil 1» again, as the controller stores it.
    await click(button, 'Juegos', 'nav')
    await until(() => document.querySelector('h1')?.textContent === 'Juegos' && document.querySelectorAll('[data-slot-number]').length === 5)
    const slot1 = await untilOptional(u, () => (document.querySelector('[data-slot-number="1"]')?.innerText.includes('Perfil 1') && !document.querySelector('[data-slot-number="1"]')?.innerText.includes('Sin guardar')) || null, 8000)
    const slot1Text = await inPage(() => document.querySelector('[data-slot-number="1"]')?.innerText.replace(/\s+/g, ' ') ?? '')
    check('the profiles are back on the controller: slot 1 holds «Perfil 1» and matches it', slot1 !== null && slot1Text.includes('Perfil 1'), slot1Text)
    await capture('restore-03-profiles')

    await checkCleanup(ctx)
    u.closeWindow()
    const finalOutput = await waitForExit(10000)
    check('closing the window after giving the profiles back ends the app cleanly (code 0)', finalOutput !== null && finalOutput.code === 0, finalOutput ? `code ${finalOutput.code}` : 'still alive after 10 s')
  })
}

// ---------------------------------------------------------------------------- the "Avanzado" screen

/** The groups of "Avanzado" with a profile open: the four tubes, the joystick, the autozero and "Minijack" (the digital outputs of the jack, new). */
const ADVANCED_GROUPS = 7

/** Expands all the "Avanzado" groups (those already open stay open). */
async function openAdvancedGroups(u) {
  await u.until((n) => document.querySelectorAll('main details').length === n, ADVANCED_GROUPS)
  const howMany = await u.inPage(() => document.querySelectorAll('main details:not([open]) > summary').length)
  for (let i = 0; i < howMany; i++) await u.click(() => document.querySelector('main details:not([open]) > summary'))
  await u.until(() => document.querySelectorAll('main details:not([open])').length === 0)
}

/**
 * The "Juegos" screen without a title in view (the h1 only exists for screen readers) and the covers
 * cropped to the centre: those Steam only has as capsule, header or hero (landscape) fill the vertical card without
 * distortion. It uses the Steam games of THIS PC (read-only); without Steam there is nothing to look at and it says so.
 */
async function gamesWithoutTitleAndWithCovers(u) {
  const { click, button, until, inPage, capture } = u
  await click(button, 'Juegos', 'nav')
  await until(() => document.querySelector('h1')?.textContent === 'Juegos')
  const h1 = await inPage(() => {
    const t = document.querySelector('h1')
    const e = getComputedStyle(t)
    const r = t.getBoundingClientRect()
    return { hidden: e.position === 'absolute' && r.width <= 1 && r.height <= 1, text: t.textContent }
  })
  check('«Juegos» does not show its title: the h1 is only for screen readers', h1.hidden && h1.text === 'Juegos', JSON.stringify(h1))
  const hasGames = await untilOptional(u, () => document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li[data-game]').length || null, 8000)
  if (!hasGames) {
    info('no Steam games on this PC: there are no covers to look at')
    return
  }
  // The covers are requested two at a time and only those that are seen: it waits for them to stop arriving.
  let before = -1
  for (let i = 0; i < 30; i++) {
    const n = await inPage(() => document.querySelectorAll('img[data-cover]').length)
    if (n === before) break
    before = n
    await wait(500)
  }
  const images = await inPage(() =>
    [...document.querySelectorAll('img[data-cover]')].map((i) => ({
      landscape: i.naturalWidth > i.naturalHeight,
      setting: getComputedStyle(i).objectFit,
      position: getComputedStyle(i).objectPosition,
      fills: Math.abs(i.getBoundingClientRect().width - i.parentElement.getBoundingClientRect().width) < 1 && Math.abs(i.getBoundingClientRect().height - i.parentElement.getBoundingClientRect().height) < 1,
    })),
  )
  const landscapeOnes = images.filter((i) => i.landscape)
  info(`${hasGames} games, ${images.length} with cover (${landscapeOnes.length} landscape: capsule, header or hero)`)
  check(
    'the covers (the landscape ones too) fill the vertical card cropped to the centre, without distortion',
    images.length > 0 && images.every((i) => i.setting === 'cover' && i.position === '50% 50%' && i.fills),
    JSON.stringify(images.slice(0, 3)),
  )
  await capture('games-without-title')
  // The card of a game that only has a capsule in Steam's cache ("Beware of the Cartographer! Demo" on the owner's PC),
  // or that of the first landscape cover if it is not there: close up, to see the crop.
  const box = await inPage(() => {
    const cards = [...document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li[data-game] button')]
    const t = cards.find((b) => b.textContent.includes('Beware of the Cartographer')) ?? cards.find((b) => b.querySelector('img[data-cover]')?.naturalWidth > b.querySelector('img[data-cover]')?.naturalHeight)
    if (!t) return null
    t.scrollIntoView({ block: 'center' })
    return true
  })
  if (box) {
    await wait(300)
    const clip = await inPage(() => {
      const cards = [...document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li[data-game] button')]
      const t = cards.find((b) => b.textContent.includes('Beware of the Cartographer')) ?? cards.find((b) => b.querySelector('img[data-cover]')?.naturalWidth > b.querySelector('img[data-cover]')?.naturalHeight)
      const r = t.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height, scale: 2 }
    })
    await u.capture('capsule-cover', clip)
  }
}

/** A real key (press and release) on the element that has focus. */
async function press(u, key) {
  const codes = { Enter: 13, Escape: 27, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, Tab: 9 }
  const base = { key: key, code: key, windowsVirtualKeyCode: codes[key] }
  await u.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(key === 'Enter' ? { text: '\r' } : {}) })
  await u.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
  await wait(250)
}

/** Types `text` into the field with the keyboard (a click to focus it, select what is there and type over it). */
async function typeInField(u, name, text, key = 'Enter') {
  await u.click((n) => document.querySelector(`input[aria-label="${n}"]`), name)
  await u.inPage((n) => document.querySelector(`input[aria-label="${n}"]`).select(), name)
  await u.cdp.send('Input.insertText', { text: text })
  if (key) await press(u, key)
}

/** What a row of a field of "Avanzado" says: its value, its marks, its error and the row's text. */
const fieldRow = (u, name) =>
  u.inPage((n) => {
    const field = document.querySelector(`input[aria-label="${n}"]`)
    const row = field?.closest('li')
    return {
      value: field?.value ?? null,
      invalid: field?.getAttribute('aria-invalid') === 'true',
      text: row ? row.innerText.replace(/\s+/g, ' ').trim() : null,
      describedBy: (field?.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.innerText ?? '').join(' | '),
    }
  }, name)

/** A HELD real key: `times` consecutive presses (the system repeats) and releasing it. */
async function hold(u, key, times) {
  const codes = { ArrowUp: 38, ArrowDown: 40 }
  const base = { key: key, code: key, windowsVirtualKeyCode: codes[key] }
  for (let i = 0; i < times; i++) {
    await u.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, autoRepeat: i > 0 })
    await wait(30)
  }
  await u.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
  await wait(400)
}

/** Who has focus now: its accessible name or its text, and whether it is a summary, a field or a button. */
const whoHasFocus = (u) =>
  u.inPage(() => {
    const a = document.activeElement
    return {
      label: a?.tagName ?? null,
      name: (a?.getAttribute('aria-label') ?? a?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80),
      inSummary: !!a?.closest?.('summary'),
    }
  })

/** How many value "Restablecer" buttons there are on screen (not counting the group ones or "Restablecer todo"). */
const valueButtons = (u) =>
  u.inPage(() => [...document.querySelectorAll('main button')].filter((b) => /^Restablecer /.test(b.getAttribute('aria-label') ?? '') && !/^Restablecer este grupo/.test(b.getAttribute('aria-label'))).length)

/** Opens the "Avanzado" group with that title (if it is closed). */
async function openAdvancedGroup(u, title) {
  const opened = await u.inPage((t) => [...document.querySelectorAll('main details')].find((d) => d.querySelector('summary h2')?.textContent === t)?.open, title)
  if (!opened) await u.click((t) => [...document.querySelectorAll('main summary')].find((x) => x.querySelector('h2')?.textContent === t), title)
  await u.until((t) => [...document.querySelectorAll('main details')].find((d) => d.querySelector('summary h2')?.textContent === t)?.open === true, title)
}

/** The profiles in the folder (`.csv`, without `prefs.csv`), sorted. */
const folderProfiles = (folder) =>
  readdirSync(folder)
    .filter((f) => f.toLowerCase().endsWith('.csv') && f !== 'prefs.csv')
    .sort()

/** A loose profile with advanced settings in its `Preferences` sheet: three good or fixable ones and two that are not valid. */
const PROFILE_WITH_BAD_ROWS = `QuadStick Configuration,Version 1.5,,BadRows
Profile Name,,Modo uno
BadRows.csv
XBox Outputs,Function,usb
A,normal,mp_center_puff

Preferences

Preference,Value,Units,Description
ps1.puff.soft,12
joy.dz,"0,35"
ps2.puff.hard,120
ps2.puff.delay,"1,000"
`

/** What it brings to import: a form that is not the canonical one and its own sensitivity (one of the QuadStick's 12 preferences). */
const PROFILE_TO_IMPORT = `QuadStick Configuration,Version 1.5,,Entra
Profile Name,,Modo uno
Entra.csv
XBox Outputs,Function,usb
A,normal,mp_center_puff

Preferences

Preference,Value,Units,Description
sip_puff_threshold_soft,15,,
joy.dz,"0,4"
ps1.puff.soft,12 %
`

/**
 * Another run of the app, with the simulated controller and temporary folders: the real "Avanzado" screen, with the new
 * model (the settings belong to the open profile, rows of the `Preferences` sheet of its CSV).
 *
 * - With no profile open: an empty state that leads to "Juegos"; with a new one: the header with its name, the first group in
 *   view at 1000 px tall and no value "Restablecer".
 * - With real keyboard and mouse: open a group, type a value, see "De este juego" and "Sin guardar" and its "Restablecer",
 *   the arrows (and holding them: a SINGLE command), a command error, and the focus of "Restablecer".
 * - Saving with a number typed and not applied (the click applies it); the profile's CSV carries the rows; the broken PC
 *   copy (a FOLDER sits where the profile file goes) and its notice; another profile, other values.
 * - Reset (it stays "Sin guardar"), "Descartar", "Restablecer todo" and where focus ends up.
 * - A profile with rows that are not valid: the clear notice, the marked rows and how they are removed.
 * - The screen's layout with everything open and an error in view, at 5 widths × 3 scales.
 */
async function advancedTest() {
  const profiles = newFolder('smoke-profiles-advanced')
  const data = newFolder('smoke-data-advanced')
  const incoming = newFolder('smoke-import-advanced')
  writeFileSync(join(profiles, 'BadRows.csv'), PROFILE_WITH_BAD_ROWS)
  for (const name of ['Perfil 1', 'Perfil 2']) writeFileSync(join(profiles, standaloneFile(name)), standaloneProfile(name))
  writeFileSync(join(incoming, 'Entra.csv'), PROFILE_TO_IMPORT)
  await execution('advanced settings', { simulated: true, profiles, data }, async () => {
    const ctx = await prepare()
    const u = ctx.util
    const { click, button, until, inPage, capture } = u
    const dark = async (theme) => {
      await u.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] })
      await wait(300)
    }
    const SOFT = 'Umbral suave del soplo del tubo izquierdo: valor'
    const profileBar = () => u.profileState()
    const goToAdvanced = async (name) => {
      await click(button, 'Avanzado', 'nav')
      await until((n, groups) => document.querySelector('h1')?.textContent === `Ajustes avanzados de «${n}»` && document.querySelectorAll('main details').length === groups, name, ADVANCED_GROUPS)
    }
    // The interface no longer creates profiles without a game: "Perfil 1" and "Perfil 2" are already in the folder and are opened from «Juegos».
    const newStandaloneProfile = (name) => openStandaloneProfile(u, name)
    const openLooseProfile = (name) => openStandaloneProfile(u, name)

    // ---------------------------------------------------------------- with no profile open

    // The simulated controller starts with the flash empty: it runs the factory profile, and the "Mando" screen says so.
    await click(button, 'Mando', 'nav')
    await until(() => document.querySelector('h1')?.textContent === 'Mando')
    const factory = await untilOptional(u, () => document.querySelector('[data-region="factory"]')?.innerText.replace(/\s+/g, ' ').trim() || null, 8000)
    check(
      'the «Mando» screen, with no profile open and the flash empty, says «El mando está usando el perfil de fábrica» and why it matters',
      !!factory?.includes('El mando está usando el perfil de fábrica') && factory.includes('al editar el perfil de un juego, la prueba en vivo no refleja los cambios'),
      factory ?? 'does not appear',
    )
    await capture('controller-factory-notice')
    await gamesWithoutTitleAndWithCovers(u)

    await click(button, 'Avanzado', 'nav')
    await until(() => document.querySelector('h1')?.textContent === 'Avanzado' && !!document.querySelector('#no-profile'))
    const empty = await inPage(() => ({
      text: document.querySelector('main').innerText.replace(/\s+/g, ' '),
      alerts: [...document.querySelectorAll('main [role=alert]')].filter((a) => a.innerText.trim()).length,
      groups: document.querySelectorAll('main details').length,
      button: [...document.querySelectorAll('main button')].map((b) => b.textContent.trim()),
    }))
    check(
      // the title ("Ningún perfil abierto") and the advice ("Elige un juego, crea un perfil sin juego o importa uno.") are the same as the Editor's and the header's; Avanzado's own note goes below.
      '«Avanzado» with no profile open is an empty state: it says there is no open profile and what to do, has no alerts or groups and offers «Ir a Juegos»',
      empty.text.includes('Ningún perfil abierto') && empty.text.includes('Elige un juego, crea un perfil sin juego o importa uno.') && empty.text.includes('Cada juego tiene los suyos') && empty.alerts === 0 && empty.groups === 0 && empty.button.includes('Ir a Juegos'),
      JSON.stringify(empty),
    )
    await capture('advanced-no-profile')
    await click(button, 'Ir a Juegos')
    await until(() => document.querySelector('h1')?.textContent === 'Juegos')

    // ---------------------------------------------------------------- a new profile: the header and the keyboard

    await newStandaloneProfile('Perfil 1')
    await goToAdvanced('Perfil 1')
    const titles = await inPage(() => [...document.querySelectorAll('main summary h2')].map((h) => h.textContent))
    check('«Avanzado» has seven collapsed groups: the four tubes, the joystick, the autozero and the minijack', JSON.stringify(titles) === JSON.stringify(['Tubo izquierdo', 'Tubo central', 'Tubo derecho', 'Tubo lateral', 'Joystick', 'Autocero', 'Minijack']), titles.join(' | '))
    check('and they start closed', (await inPage(() => document.querySelectorAll('main details[open]').length)) === 0)
    const header = await inPage(() => document.querySelector('main').innerText.replace(/\s+/g, ' '))
    // The header is now only the title: the introduction ("cada juego tiene los suyos…"), the origin legend and the keyboard note were removed in 20b8d1a.
    check('the header says which profile the settings belong to', header.includes('Ajustes avanzados de «Perfil 1»'), header.slice(0, 220))
    check('and the pressure groups say their tube and, after it, their board sensor', header.includes('Tubo izquierdo (PS1)') && header.includes('Tubo lateral (PS4)'), header.slice(0, 400))
    check('with no own value there is not a single value «Restablecer» on screen', (await valueButtons(u)) === 0)

    // Density: at 1000 px tall the first group is seen whole without scrolling. (The origin legend of the header no longer exists.)
    await setSize(u, 1280, 1, 1000)
    const dense = await inPage(() => {
      const summary = document.querySelector('main summary').getBoundingClientRect()
      return { bottom: Math.round(summary.bottom), height: window.innerHeight }
    })
    check('at 1000 px tall the first group is seen whole without scrolling', dense.bottom <= dense.height - 40, JSON.stringify(dense))
    await setSize(u, 900, 1, 600)
    const small = await inPage(() => ({ bottom: Math.round(document.querySelector('main summary').getBoundingClientRect().bottom), height: window.innerHeight }))
    check('and in the smallest window (900 × 600) the first group is seen too', small.bottom <= small.height, JSON.stringify(small))
    await removeSize(u)
    await capture('advanced-collapsed')

    // Keyboard only: a group's summary takes focus and Enter expands and folds it.
    await inPage(() => document.querySelector('main summary').focus())
    await press(u, 'Enter')
    const openedWithEnter = await inPage(() => document.querySelector('main details').open)
    await press(u, 'Enter')
    const closedWithEnter = await inPage(() => !document.querySelector('main details').open)
    check('with the keyboard, Enter on the summary of a group expands it and another Enter collapses it', openedWithEnter && closedWithEnter, JSON.stringify({ openedWithEnter, closedWithEnter }))

    // Open the left tube's group with a real click.
    await openAdvancedGroup(u, 'Tubo izquierdo')
    const initial = await fieldRow(u, SOFT)
    check('the soft puff threshold of the left tube starts at 8 %, from the sensitivity or factory, with its kPa and its range in view', initial.value === '8' && /De la sensibilidad|De fábrica/.test(initial.text) && initial.text.includes('≈ 0,16 kPa') && initial.text.includes('De 0 a 100 %'), initial.text ?? 'not there')
    await capture('advanced-one-group-open')

    // Type with the keyboard.
    await typeInField(u, SOFT, '12', 'Enter')
    await until((n) => document.querySelector(`input[aria-label="${n}"]`)?.closest('li')?.innerText.includes('Sin guardar'), SOFT)
    const typed = await fieldRow(u, SOFT)
    check('typing 12 and pressing Enter applies it: it stays «De este juego», «Sin guardar» and 0,24 kPa', typed.value === '12' && typed.text.includes('De este juego') && typed.text.includes('Sin guardar') && typed.text.includes('≈ 0,24 kPa'), typed.text ?? '')
    const bar = await profileBar()
    check('the bar says «Perfil 1», «Cambios sin guardar» and «incluye ajustes avanzados»', bar.includes('Perfil 1') && bar.includes('Cambios sin guardar') && bar.includes('incluye ajustes avanzados'), bar)
    check('«Guardar» and «Descartar» become enabled', await inPage(() => [...document.querySelectorAll('section[aria-label="Estado del perfil"] button')].every((b) => !b.disabled)))
    check('now that value, and only it, has its «Restablecer»', (await valueButtons(u)) === 1 && (await inPage((n) => !!document.querySelector(`input[aria-label="${n}"]`)?.closest('li')?.querySelector('button[aria-label^="Restablecer"]'), SOFT)))
    const point = await inPage(() => [...document.querySelectorAll('nav button')].filter((b) => b.querySelector('.pending-stripe')).map((b) => b.textContent.trim()))
    check('the sidebar marks «Editor» and «Avanzado» as having unsaved changes', JSON.stringify(point) === JSON.stringify(['Editor', 'Avanzado']), point.join(' | '))

    // A comma as decimal separator and the arrows.
    await typeInField(u, 'Presión máxima del tubo izquierdo: valor', '1,5', 'Enter')
    await until(() => document.querySelector('input[aria-label="Presión máxima del tubo izquierdo: valor"]')?.value === '1,5')
    const kpa = await fieldRow(u, SOFT)
    check('with a decimal comma: the full scale 1,5 kPa changes the kPa of the threshold (12 % → 0,18 kPa)', kpa.text.includes('≈ 0,18 kPa'), kpa.text ?? '')
    await click((n) => document.querySelector(`input[aria-label="${n}"]`), 'Presión máxima del tubo izquierdo: valor')
    await press(u, 'ArrowUp')
    await until(() => document.querySelector('input[aria-label="Presión máxima del tubo izquierdo: valor"]')?.value === '1,6')
    check('the ↑ arrow goes up one step (1,5 → 1,6) and applies it', (await fieldRow(u, 'Presión máxima del tubo izquierdo: valor')).value === '1,6')

    // Holding an arrow sends a SINGLE command, with the final value. The commands to `set_advanced` are counted.
    const DELAY = 'Retardo del suave del soplo del tubo izquierdo: valor'
    u.clearCommands()
    await click((n) => document.querySelector(`input[aria-label="${n}"]`), DELAY)
    await hold(u, 'ArrowUp', 8)
    await until((n) => document.querySelector(`input[aria-label="${n}"]`)?.value === '1700', DELAY)
    const commands = u.commands().filter((o) => o === 'set_advanced').length
    check('holding ↑ down (8 repeats, from 1300 to 1700 ms) sends ONE single command to the core, with the final value', commands === 1, `${commands} commands: ${u.commands().join(', ')}`)

    // A command error next to the field.
    await typeInField(u, SOFT, '50', 'Enter')
    await until((n) => document.querySelector(`input[aria-label="${n}"]`)?.getAttribute('aria-invalid') === 'true', SOFT)
    const error = await fieldRow(u, SOFT)
    check('a soft of 50 % (the hard is at 40) gives the core message next to the field, linked, and what was typed stays', error.invalid && error.value === '50' && error.text.includes('tiene que quedar al menos 1 punto por debajo del umbral fuerte') && error.describedBy.includes('tiene que quedar'), error.text ?? '')
    await capture('advanced-command-error')
    await dark('dark')
    await capture('advanced-command-error-dark')
    await dark('')
    await click((n) => document.querySelector(`input[aria-label="${n}"]`), SOFT)
    await press(u, 'Escape')
    await until((n) => document.querySelector(`input[aria-label="${n}"]`)?.value === '12', SOFT)
    check('Escape gives back the previous value (12) and removes the error', (await fieldRow(u, SOFT)).invalid === false)

    // ---------------------------------------------------------------- the layout with everything open and an error

    await openAdvancedGroups(u)
    await typeInField(u, SOFT, '50', 'Enter')
    await until((n) => document.querySelector(`input[aria-label="${n}"]`)?.getAttribute('aria-invalid') === 'true', SOFT)
    const rows = []
    for (const width of WIDTHS) {
      for (const scale of SCALES) {
        await setSize(u, width, scale)
        rows.push({ width, scale, ...(await measureNow(u)) })
      }
    }
    await removeSize(u)
    layoutTable('Advanced, with everything open and a command error in view', rows)
    const bad = rows.filter(isBad)
    check(
      `«Avanzado», all groups open and an error in view: no text or field overlaps, is cut off or spills out of its card (${rows.length} sizes)`,
      bad.length === 0 && rows.every((f) => f.boxes >= 40),
      bad.slice(0, 3).map((f) => `${f.width}×${f.scale}: ${[...f.detail].slice(0, 3).join('; ')}`).join(' | ') || `${rows[0].boxes} texts measured`,
    )
    // Really everything open (the seven groups), with the command error in view.
    const openCount = await inPage(() => document.querySelectorAll('main details[open]').length)
    check('the «all open» capture has the seven groups open', openCount === ADVANCED_GROUPS, `${openCount} open`)
    // The window is made as tall as the content: the image shows the seven groups at once, without scrolling.
    await inPage(() => document.querySelector('main').scrollTo(0, 0))
    const height = await inPage(() => document.querySelector('main').scrollHeight)
    await setSize(u, 1280, 1, height + 420)
    const inView = await inPage(() => {
      const mainRun = document.querySelector('main').getBoundingClientRect()
      return [...document.querySelectorAll('main details > summary')].map((r) => {
        const box = r.closest('details').getBoundingClientRect()
        return box.top >= mainRun.top - 1 && box.bottom <= mainRun.bottom + 1
      })
    })
    check('and the image shows the seven groups whole at once (the window grows to the height of the content)', inView.length === ADVANCED_GROUPS && inView.every(Boolean), JSON.stringify({ height, inView }))
    await capture('advanced-all-open')
    await removeSize(u)
    await click((n) => document.querySelector(`input[aria-label="${n}"]`), SOFT)
    await press(u, 'Escape')
    await until((n) => document.querySelector(`input[aria-label="${n}"]`)?.getAttribute('aria-invalid') !== 'true', SOFT)

    // ---------------------------------------------------------------- saving with a number typed and not applied

    await typeInField(u, 'Zona muerta: valor', '0,45', null)
    const inZone = await inPage(() => document.querySelector('input[aria-label="Zona muerta: valor"]')?.value)
    check('0,45 stays typed in the joystick dead zone, not applied (Enter has not been pressed)', inZone === '0,45', String(inZone))
    check('and even so «Guardar» is enabled', await inPage(() => ![...document.querySelectorAll('section[aria-label="Estado del perfil"] button')].find((b) => b.textContent.includes('Guardar')).disabled))
    await u.measureClick('Saving with a typed, unapplied number (click → all saved)', () => click(button, 'Guardar'), () => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Todo guardado'))
    const zone = await fieldRow(u, 'Zona muerta: valor')
    check('the click on «Guardar» applied what was typed and saved it: the dead zone is 0,45, «De este juego» and without «Sin guardar»', zone.value === '0,45' && zone.text.includes('De este juego') && !zone.text.includes('Sin guardar'), zone.text ?? '')
    await capture('advanced-saved')

    // The profile's CSV carries the rows in its Preferences sheet.
    const files = folderProfiles(profiles)
    const csv = files.includes('Perfil_1.csv') ? readFileSync(join(profiles, 'Perfil_1.csv'), 'utf8') : ''
    check(
      'the profile CSV (in the profiles folder) carries a Preferences sheet with the own rows that were written',
      csv.includes('Preferences') && /ps1\.puff\.soft,12\b/.test(csv) && /joy\.dz,0\.45\b/.test(csv) && /ps1\.fs,1\.6\b/.test(csv) && /ps1\.puff\.delay,1700\b/.test(csv),
      `${files.join(', ')} :: ${csv.slice(-260).replace(/\r?\n/g, ' ⏎ ')}`,
    )

    // ---------------------------------------------------------------- the broken PC copy: a FOLDER sits where the file goes

    const pcCopy = join(profiles, 'Perfil_1.csv')
    rmSync(pcCopy)
    mkdirSync(pcCopy)
    await typeInField(u, 'Margen del gesto del tubo izquierdo: valor', '3', 'Enter')
    await until(() => document.querySelector('input[aria-label="Margen del gesto del tubo izquierdo: valor"]')?.closest('li')?.innerText.includes('Sin guardar'))
    const region = () => document.querySelector('[data-region="pc-copy"]')?.innerText.replace(/\s+/g, ' ').trim() || null
    await click(button, 'Guardar')
    const copyNotice = await untilOptional(u, region, 8000)
    check(
      'with the PC broken, «Guardado en el mando, falta la copia del PC» stays in view, with the reason and without the user path',
      !!copyNotice?.includes('Guardado en el mando, falta la copia del PC') && copyNotice.includes('Motivo:') && !/[A-Za-z]:[\\/]/.test(copyNotice) && !copyNotice.includes('Users'),
      copyNotice ?? 'does not appear',
    )
    const top = await untilOptional(u, () => [...document.querySelectorAll('[data-region="errors"] p')].map((p) => p.innerText).find((t) => /copia/i.test(t)) || null, 3000)
    check('the first time no other notice at the top repeats the title of the persistent one', top === null, top ?? 'none')
    check('and the «Reintentar la copia» button is there (there are no unsaved changes)', (await inPage(() => [...document.querySelectorAll('[data-region="pc-copy"] button')].map((b) => b.textContent.trim()))).includes('Reintentar la copia'))
    const atomicRegion = await inPage(() => document.querySelector('[data-region="pc-copy"]').getAttribute('aria-atomic'))
    check('the live region of the notice is not atomic (it is not read again whole when something inside changes)', atomicRegion === 'false', String(atomicRegion))
    await capture('pc-copy-notice')
    await dark('dark')
    await capture('pc-copy-notice-dark')
    await dark('')
    // After the 8 s of the notice above, the PC copy one is still there.
    await wait(9000)
    check('after 9 s the notice at the top has gone and the PC copy one is still in view', (await inPage(region)) !== null)
    await click(button, 'Reintentar la copia')
    const still = await untilOptional(u, () => [...document.querySelectorAll('[data-region="errors"] p')].map((p) => p.innerText).find((t) => t.includes('Sigue sin poderse copiar en el PC')) || null, 6000)
    check('retrying with the disk still broken says so (it still cannot be copied) and the notice stays', !!still && (await inPage(region)) !== null, still ?? 'no message')
    // The disk is fixed (the folder is removed) and it is retried.
    rmSync(pcCopy, { recursive: true })
    await click(button, 'Reintentar la copia')
    await until(() => !document.querySelector('[data-region="pc-copy"]')?.innerText.trim())
    const upToDate = existsSync(pcCopy) && statSync(pcCopy).isFile()
    check('with the disk fixed, the retry brings the copy up to date, the notice disappears and the profile is again a file with its rows', upToDate && /ps1\.hyst,3\b/.test(readFileSync(pcCopy, 'utf8')), folderProfiles(profiles).join(', '))
    // The log lines arrive with the core's polling (up to a second later).
    await click(button, 'Ver el registro')
    await untilOptional(u, () => [...document.querySelectorAll('#log-list li')].some((li) => li.innerText.includes('is up to date with the controller again')) || null, 6000)
    const log = (await u.logLines()).join(' | ')
    check('the log tells it: the PC failed and the copy is up to date again, without the user path', log.includes('is up to date with the controller again') && !/[A-Za-z]:[\\/]/.test(log.replace(/Perfiles \(carpeta[^)]*\)/g, '')), log.slice(-400))
    await click(button, 'Ocultar el registro')

    // ---------------------------------------------------------------- another profile, other values

    await newStandaloneProfile('Perfil 2')
    await goToAdvanced('Perfil 2')
    await openAdvancedGroup(u, 'Tubo izquierdo')
    const other = await fieldRow(u, SOFT)
    check('in another profile the settings are different: the soft of the left tube goes back to 8 %, without «De este juego»', other.value === '8' && !other.text.includes('De este juego') && /De la sensibilidad|De fábrica/.test(other.text), other.text ?? '')
    await openLooseProfile('Perfil 1')
    await goToAdvanced('Perfil 1')
    await openAdvancedGroup(u, 'Tubo izquierdo')
    const restored = await fieldRow(u, SOFT)
    check('and on going back to the first it keeps its own: 12 %, «De este juego», saved', restored.value === '12' && restored.text.includes('De este juego') && !restored.text.includes('Sin guardar'), restored.text ?? '')

    // ---------------------------------------------------------------- reset, discard and focus

    await inPage((s) => document.querySelector(s).closest('li').querySelector('button[aria-label^="Restablecer"]').focus(), `input[aria-label="${SOFT}"]`)
    await press(u, 'Enter')
    await until((n) => document.querySelector(`input[aria-label="${n}"]`)?.value === '8', SOFT)
    const reset = await fieldRow(u, SOFT)
    check('«Restablecer» (with Enter) takes the threshold back to 8 %, and since it was saved it says «Sin guardar»', /De la sensibilidad|De fábrica/.test(reset.text) && reset.text.includes('Sin guardar') && !reset.text.includes('De este juego'), reset.text ?? '')
    const resetFocus = await whoHasFocus(u)
    check('and the button goes away with focus on it: focus moves to the field of that row', resetFocus.label === 'INPUT' && resetFocus.name === SOFT, JSON.stringify(resetFocus))
    await click(button, 'Descartar')
    await click(button, 'Descartar los cambios', '[role=alertdialog]')
    await until((n) => document.querySelector(`input[aria-label="${n}"]`)?.value === '12', SOFT)
    const discarded = await fieldRow(u, SOFT)
    check('«Descartar» takes it back to what was saved: 12 %, «De este juego» and without «Sin guardar»', discarded.value === '12' && discarded.text.includes('De este juego') && !discarded.text.includes('Sin guardar'), discarded.text ?? '')

    // The triggers preset would overwrite the left tube's 12 % soft: it asks first. With the keyboard: Enter opens it, focus
    // starts on "Cancelar", Escape closes without changing anything and returns focus to the button; Enter, Tab and Enter applies it.
    await inPage(() => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Tubo izquierdo como gatillo proporcional').focus())
    await press(u, 'Enter')
    await until(() => document.querySelector('[role=alertdialog]') !== null)
    const questionPreset = ((await u.hasDialog()) ?? '').replace(/\s+/g, ' ')
    check('the trigger preset over an already edited threshold asks first, and says what changes', questionPreset.includes('¿Cambiar los umbrales del tubo izquierdo por el preajuste?') && questionPreset.includes('suelta 3, suave 6, fuerte 12 y máximo 60 %') && questionPreset.includes('«Descartar» lo deshace'), questionPreset)
    const presetFocus = await whoHasFocus(u)
    check('focus starts on «Cancelar»', presetFocus.name === 'Cancelar', JSON.stringify(presetFocus))
    const withoutApplyingPreset = await fieldRow(u, SOFT)
    check('and while it asks nothing has been touched: the soft is still at 12 %', withoutApplyingPreset.value === '12' && !withoutApplyingPreset.text.includes('Sin guardar'), withoutApplyingPreset.text ?? '')
    await capture('advanced-preset-dialog')
    await press(u, 'Escape')
    await until(() => document.querySelector('[role=alertdialog]') === null)
    await wait(300)
    const afterEscapePreset = await whoHasFocus(u)
    check('Escape closes without applying anything and focus goes back to the preset button', afterEscapePreset.name === 'Tubo izquierdo como gatillo proporcional' && (await fieldRow(u, SOFT)).value === '12', JSON.stringify(afterEscapePreset))
    await press(u, 'Enter')
    await until(() => document.querySelector('[role=alertdialog]') !== null)
    await press(u, 'Tab')
    const applyFocus = await whoHasFocus(u)
    check('Tab takes focus to «Poner el preajuste»', applyFocus.name === 'Poner el preajuste', JSON.stringify(applyFocus))
    await press(u, 'Enter')
    await until(() => document.querySelector('[role=alertdialog]') === null)
    await until((n) => document.querySelector(`input[aria-label="${n}"]`)?.value === '6', SOFT)
    const withPreset = await fieldRow(u, SOFT)
    check('Enter on «Poner el preajuste» applies it: the soft goes to 6 % and stays «Sin guardar»', withPreset.value === '6' && withPreset.text.includes('Sin guardar'), withPreset.text ?? '')
    await inPage(() => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Tubo izquierdo como gatillo proporcional').focus())
    await press(u, 'Enter')
    await wait(300)
    check('with the preset already set, pressing it again does not ask', (await inPage(() => document.querySelector('[role=alertdialog]') === null)) === true)
    await click(button, 'Descartar')
    await click(button, 'Descartar los cambios', '[role=alertdialog]')
    await until((n) => document.querySelector(`input[aria-label="${n}"]`)?.value === '12', SOFT)
    const afterDiscardPreset = await fieldRow(u, SOFT)
    check('«Descartar» gives back the previous 12 %, «De este juego» and without «Sin guardar»', afterDiscardPreset.value === '12' && afterDiscardPreset.text.includes('De este juego') && !afterDiscardPreset.text.includes('Sin guardar'), afterDiscardPreset.text ?? '')

    // "Restablecer todo" asks first; on cancelling focus returns to the button; on confirming it goes to the title.
    await inPage(() => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Restablecer todo').focus())
    await press(u, 'Enter')
    await until(() => document.querySelector('[role=alertdialog]') !== null)
    const dialog = ((await u.hasDialog()) ?? '').replace(/\s+/g, ' ')
    check('«Restablecer todo» with values of this game asks first, and says how many are lost', dialog.includes('¿Restablecer todos los ajustes avanzados?') && /Se pierden \d+ valores de este juego/.test(dialog), dialog)
    await capture('advanced-reset-dialog')
    await click(button, 'Cancelar', '[role=alertdialog]')
    await until(() => document.querySelector('[role=alertdialog]') === null)
    await wait(300)
    const afterCancel = await whoHasFocus(u)
    check('on cancelling, focus goes back to «Restablecer todo» (Radix did not do it without a Trigger)', afterCancel.name === 'Restablecer todo', JSON.stringify(afterCancel))
    await press(u, 'Enter')
    await until(() => document.querySelector('[role=alertdialog]') !== null)
    await click(button, 'Restablecer', '[role=alertdialog]')
    await until(() => document.querySelector('[role=alertdialog]') === null)
    await until((n) => document.querySelector(`input[aria-label="${n}"]`)?.value === '8', SOFT)
    await wait(300)
    const afterConfirm = await whoHasFocus(u)
    check('on confirming, the button is disabled and focus goes to the screen title', afterConfirm.label === 'H1', JSON.stringify(afterConfirm))
    // A value typed WITHOUT Enter, and the click on the triggers preset: the click takes focus away from the field and its command goes out
    // at the same time as the button's action. With no own values in the earlier view, the preset must still take the
    // freshly typed value into account and ask, not overwrite it without warning.
    await typeInField(u, SOFT, '10', null)
    await click(button, 'Tubo izquierdo como gatillo proporcional')
    const questionWithoutEnter = await untilOptional(u, () => document.querySelector('[role=alertdialog]')?.innerText.replace(/\s+/g, ' ').trim() || null, 4000)
    check(
      'a value typed WITHOUT Enter and the click on the trigger preset: it asks before overwriting it',
      !!questionWithoutEnter?.includes('¿Cambiar los umbrales del tubo izquierdo por el preajuste?'),
      questionWithoutEnter ?? 'no dialog appears',
    )
    if (questionWithoutEnter) {
      await click(button, 'Cancelar', '[role=alertdialog]')
      await until(() => document.querySelector('[role=alertdialog]') === null)
      await wait(300)
    }
    const afterWithoutEnter = await fieldRow(u, SOFT)
    check('and after «Cancelar» the typed value is still there: 10 %, «De este juego» and «Sin guardar»', afterWithoutEnter.value === '10' && afterWithoutEnter.text.includes('De este juego') && afterWithoutEnter.text.includes('Sin guardar'), afterWithoutEnter.text ?? '')

    await click(button, 'Descartar')
    await click(button, 'Descartar los cambios', '[role=alertdialog]')
    await until((n) => document.querySelector(`input[aria-label="${n}"]`)?.value === '12', SOFT)

    // ---------------------------------------------------------------- a profile with rows that are not valid

    await openLooseProfile('BadRows')
    await goToAdvanced('BadRows')
    const notice = await untilOptional(u, () => document.querySelector('section[aria-labelledby="problem-notices"]')?.innerText.replace(/\s+/g, ' ').trim() || null, 6000)
    check(
      'a profile with two advanced rows that are not valid says so at the top: how many, which, and that the controller ignores them',
      !!notice?.includes('2 ajustes de este perfil no valen') && notice.includes('ps2.puff.hard') && notice.includes('ps2.puff.delay') && notice.includes('ni un mando que lea estos ajustes los aplicaría') && notice.includes('Restablecerlos los quita del perfil'),
      notice ?? 'does not appear',
    )
    await openAdvancedGroups(u)
    const marked = await inPage(() => [...document.querySelectorAll('main li')].filter((li) => li.innerText.includes('No vale')).map((li) => li.querySelector('input')?.getAttribute('aria-label')))
    check('the two rows are marked «No vale» and have their «Restablecer» even though they are not own values', marked.length === 2 && marked.every((m) => /tubo central: valor$/.test(m)), marked.join(' | '))
    // The notices at the top (the earlier "Cambios descartados") are closed so that they do not cover anything.
    await inPage(() => [...document.querySelectorAll('button')].filter((b) => b.getAttribute('aria-label') === 'Cerrar el aviso').forEach((b) => b.click()))
    await inPage(() => document.querySelector('main').scrollTo(0, 0))
    await capture('advanced-invalid-rows')
    await inPage(() => document.querySelector('input[aria-label="Umbral fuerte del soplo del tubo central: valor"]').scrollIntoView({ block: 'center' }))
    await capture('advanced-invalid-row')
    await click((n) => document.querySelector(`input[aria-label="${n}"]`)?.closest('li')?.querySelector('button[aria-label^="Restablecer"]'), 'Umbral fuerte del soplo del tubo central: valor')
    await until(() => document.querySelector('section[aria-labelledby="problem-notices"]')?.innerText.includes('1 ajuste de este perfil no vale'))
    const lowered = await inPage(() => document.querySelector('section[aria-labelledby="problem-notices"]').innerText.replace(/\s+/g, ' '))
    check('«Restablecer» on an invalid row removes it from the profile: the notice goes down to one', lowered.includes('ps2.puff.delay') && !lowered.includes('ps2.puff.hard'), lowered)
    await click(button, 'Restablecer este grupo: Tubo central')
    await until(() => !document.querySelector('section[aria-labelledby="problem-notices"]'))
    const withoutMarks = await inPage(() => !document.querySelector('main').innerText.includes('No vale'))
    check('«Restablecer este grupo» removes the one that is left (without asking: there are no own values to lose), the notice goes and no marked row remains', withoutMarks)

    // The import report, with the real core: it says how many advanced settings it brings and warns of what changes.
    await inPage(() => window.__TAURI_INTERNALS__.invoke('discard'))
    const report = await inPage(async (path) => window.__TAURI_INTERNALS__.invoke('import_profile', { path: path }).catch((e) => ({ error: JSON.stringify(e) })), join(incoming, 'Entra.csv'))
    // The core sends codes and parameters (phase 5 R2); the screen writes the sentence. Here the data is checked.
    const reportNotices = (report?.problems ?? []).map((p) => `${p.is_error ? 'E' : 'A'} ${p.cell} ${JSON.stringify(p)}`)
    check(
      'the import report (real core) warns of what is saved another way and, in an informative line, that the profile brings its own sensitivity and it is used for this game',
      // The reasons are codes too (phase 5 R4): the value is saved in its canonical form.
      (report?.problems ?? []).some((p) => p.code === 'advanced_row' && p.key === 'joy.dz' && (p.reasons ?? []).some((m) => m.code === 'value_saved_as' && m.saved === '0.4')) &&
        (report?.problems ?? []).some((p) => p.code === 'advanced_row' && p.key === 'ps1.puff.soft' && (p.reasons ?? []).some((m) => m.code === 'value_saved_as' && m.saved === '12')) &&
        (report?.problems ?? []).some((p) => !p.is_error && p.code === 'own_sensitivity' && p.count === 1) &&
        // There is no longer a warning that "the controller applies it on top" of prefs.csv: sensitivity belongs to each game and is seen as such.
        !reportNotices.some((t) => /por encima|sensibilidad general/.test(t)),
      report?.error ?? reportNotices.join(' | '),
    )
    // The import (through `invoke`, outside the screen) left changes in the open profile: they are thrown away, in the core too.
    await inPage(() => window.__TAURI_INTERNALS__.invoke('discard'))

    // The advanced settings travel WITH the profile: "Perfil 1" is exported (CSV and Excel) and imported into "BadRows"; they come back as own.
    await openLooseProfile('Perfil 1')
    const paths = { csv: join(incoming, 'out.csv'), xlsx: join(incoming, 'out.xlsx') }
    for (const format of ['csv', 'xlsx']) {
      const done = await inPage((path, f) => window.__TAURI_INTERNALS__.invoke('export_profile', { path: path, format: f }).then(() => true, (e) => JSON.stringify(e)), paths[format], format)
      check(`exporting the profile with advanced settings to ${format.toUpperCase()} (real core) succeeds`, done === true && existsSync(paths[format]), String(done))
    }
    check('the exported CSV carries the advanced rows in its Preferences sheet', /Preferences/.test(readFileSync(paths.csv, 'utf8')) && /ps1\.puff\.soft,12\b/.test(readFileSync(paths.csv, 'utf8')))
    await openLooseProfile('BadRows')
    for (const format of ['csv', 'xlsx']) {
      const own = await inPage(async (path) => {
        const { invoke } = window.__TAURI_INTERNALS__
        const report = await invoke('import_profile', { path: path })
        const av = await invoke('advanced')
        const value = (key) => av.groups.flatMap((g) => g.params).find((p) => p.key === key)
        const r = { serious: report.problems.filter((p) => p.is_error).length, soft: value('ps1.puff.soft'), zone: value('joy.dz'), fs: value('ps1.fs') }
        await invoke('discard')
        return r
      }, paths[format])
      check(
        `importing that ${format.toUpperCase()} into another profile (real core) recovers the settings as «De este juego» (12, 0,45 and 1,6) and without errors`,
        own.serious === 0 && own.soft?.own === 12 && own.soft?.origin === 'own' && own.zone?.own === 0.45 && own.fs?.own === 1.6,
        JSON.stringify(own),
      )
    }

    await checkCleanup(ctx)
    u.closeWindow()
    const finalOutput = await waitForExit(10000)
    check('closing the window without changes ends the app cleanly (code 0)', finalOutput !== null && finalOutput.code === 0, finalOutput ? `code ${finalOutput.code}` : 'still alive after 10 s')
  })

  // ---------------------------------------------------------------- without the controller: the save dialog exports the profile
  const profilesWithoutController = newFolder('smoke-profiles-no-controller')
  const dataWithoutController = newFolder('smoke-data-no-controller')
  writeFileSync(join(profilesWithoutController, standaloneFile('Perfil 1')), standaloneProfile('Perfil 1'))
  await execution('saving without the controller', { simulated: false, profiles: profilesWithoutController, data: dataWithoutController, environment: { CONFIGURATOR_TEST_SILENT: '1' } }, async () => {
    const ctx = await prepare()
    const u = ctx.util
    const { click, button, until, inPage, capture } = u
    await openStandaloneProfile(u, 'Perfil 1')
    await click(button, 'Avanzado', 'nav')
    await until((n) => document.querySelectorAll('main details').length === n, ADVANCED_GROUPS)
    const withoutController = await inPage(() => document.querySelector('main').innerText.replace(/\s+/g, ' '))
    check(
      'without the controller, «Avanzado» says that «Guardar» offers to keep the changes on the PC',
      withoutController.includes('«Guardar» ofrece dejarlos en el PC'),
      withoutController.slice(0, 400),
    )
    await openAdvancedGroup(u, 'Joystick')
    await typeInField(u, 'Zona muerta: valor', '0,4', 'Enter')
    await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Cambios sin guardar'))
    await click(button, 'Guardar')
    await until(() => document.querySelector('[role=alertdialog]') !== null)
    const dialog = ((await u.hasDialog()) ?? '').replace(/\s+/g, ' ')
    check(
      '«Guardar» without the controller opens the usual dialog, which offers to save the profile on the PC or export it',
      dialog.includes('¿Guardar sin el mando?') && dialog.includes('Guardar en el PC') && dialog.includes('Exportar CSV'),
      dialog,
    )
    await capture('dialog-save-without-controller')
    await click(button, 'Volver', '[role=alertdialog]')
    await until(() => document.querySelector('[role=alertdialog]') === null)
    await wait(300)
    const focus = await whoHasFocus(u)
    check('on closing it, focus goes back to «Guardar» and not to the start of the page', focus.name.startsWith('Guardar'), JSON.stringify(focus))
    // «Guardar en el PC» writes the profile, with its advanced settings, to the profiles folder, and nothing is left unsaved.
    const onDisk = join(profilesWithoutController, standaloneFile('Perfil 1'))
    const before = readFileSync(onDisk, 'utf8')
    await click(button, 'Guardar')
    await until(() => document.querySelector('[role=alertdialog]') !== null)
    await click(button, 'Guardar en el PC', '[role=alertdialog]')
    // With advanced settings changed the notice is «… y los ajustes avanzados están guardados en el PC».
    await until(() => document.body.innerText.includes('y los ajustes avanzados están guardados en el PC'))
    const after = readFileSync(onDisk, 'utf8')
    check('«Guardar en el PC» writes the profile with its advanced settings to the profiles folder', after !== before && after.includes('joy.dz'), after.slice(0, 400))
    const barAfter = await u.profileState()
    check('after saving on the PC nothing is left unsaved', !barAfter.includes('Cambios sin guardar'), barAfter)
    await checkCleanup(ctx)
    u.closeWindow()
    const finalOutput = await waitForExit(10000)
    check('closing the window without changes ends the app cleanly (code 0)', finalOutput !== null && finalOutput.code === 0, finalOutput ? `code ${finalOutput.code}` : 'still alive after 10 s')
  })
}

// ---------------------------------------------------------------------------- a device that does not answer

/**
 * Another run of the app, with `CONFIGURATOR_TEST_SILENT=1`: the "controller" is plugged in and never
 * answers. It is what the app saw with something that has the controller's USB identifier and does not speak its protocol
 * (or with a half-open port): each attempt to connect waits 2 s for the `hello`, and it repeats every ~7 s
 * (2 s waiting and 5 s resting). When that attempt held the core's lock, every command from the
 * window waited the same and "the app kept spinning".
 *
 * Here, for 11 s (longer than the 7 s period: at least one whole attempt falls in), the app is asked non-stop,
 * from inside the page and by the same route as the interface (`invoke`): the controller's state, whether there are changes,
 * the Steam games list and opening a game. No command exceeds 200 ms. And separately, with real mouse
 * clicks, entering "Juegos" and opening a game while it keeps trying.
 */
// ---------------------------------------------------------------------------- per-game sensitivity

/** A loose profile without settings, with a single output (the one that is opened and saved). */
const sensitivityProfile = (name, rows = '') => `QuadStick Configuration,Version 1.5,,${name}
Profile Name,,Modo uno
${name}.csv
XBox Outputs,Function,usb
A,normal,mp_center_puff
${rows}`

/** A profile with three sensitivity rows that are not valid: a sip one, a puff one and a common one (which has no row of its own). */
const PROFILE_WITH_BAD_SENSITIVITY = sensitivityProfile(
  'Mala',
  `
Preferences

Preference,Value,Units,Description
sip_threshold,abc
puff_maximum,500
sip_puff_maximum,zz
`,
)

/**
 * Each game's sensitivity with the real core and window ("Sensibilidad" block of the Editor):
 *
 * - a new profile, with the simulated controller without `prefs.csv`: the nine "De fábrica" values, without "Restablecer";
 * - typing a value with the keyboard (ONE command to the core), "De este juego" and its "Restablecer" with the name of what it removes,
 *   holding ↑ (a single command), "Restablecer" with Enter and focus on the row's field; the core's error next to the field;
 * - saving: the profile's CSV carries the row and `prefs.csv` is written; another profile sees "Del mando", not the first one's value;
 * - inside a game the sensitivity is the game's: there is no "De este juego / Del mando" selector since 524ae91, so the
 *   controller's default value is not edited from this block and this walkthrough no longer covers it;
 * - a profile with sensitivity rows that are not valid: the notice in its row, the common one's apart, and how they are removed;
 * - the block's layout with a bad row, at several widths; and the captures.
 */
async function sensitivityTest() {
  const profiles = newFolder('smoke-profiles-sensitivity')
  const data = newFolder('smoke-data-sensitivity')
  writeFileSync(join(profiles, 'Uno.csv'), sensitivityProfile('Uno'))
  writeFileSync(join(profiles, 'Dos.csv'), sensitivityProfile('Dos'))
  writeFileSync(join(profiles, 'Mala.csv'), PROFILE_WITH_BAD_SENSITIVITY)
  // What is imported: a profile from the QuadStick library, which brings its own sensitivity (the common soft threshold).
  const incoming = newFolder('smoke-import-sensitivity')
  writeFileSync(join(incoming, 'Trae.csv'), sensitivityProfile('Trae', '\nPreferences\n\nPreference,Value,Units,Description\nsip_puff_threshold_soft,15,,\n'))
  await execution('per-game sensitivity', { simulated: true, profiles, data }, async () => {
    const ctx = await prepare()
    const u = ctx.util
    const { click, button, until, inPage, capture } = u
    const dark = async (theme) => {
      await u.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] })
      await wait(300)
    }
    const field = (pref) => `[data-sensitivity="${pref}"] input:not([type=range])`
    /** A capture with the sensitivity block in view (the clicks sometimes leave it outside). */
    const blockCapture = async (name) => {
      await inPage((s) => document.querySelector(s)?.scrollIntoView({ block: 'center' }), SENSITIVITY_BLOCK)
      await capture(name)
    }
    /** What a preference's row says: its value, its origin, its remove button, its error and where focus is. */
    const row = (pref) =>
      inPage((p) => {
        const f = document.querySelector(`[data-sensitivity="${p}"]`)
        if (!f) return null
        const c = f.querySelector('input:not([type=range])')
        const remove = [...f.querySelectorAll('button')].find((b) => /^(Restablecer|Volver a fábrica)/.test(b.getAttribute('aria-label') ?? ''))
        return {
          value: c?.value ?? null,
          origin: f.querySelector('[data-origin]')?.textContent ?? null,
          remove: remove ? { name: remove.getAttribute('aria-label'), text: remove.textContent.trim() } : null,
          error: f.querySelector('[role=alert]')?.innerText.trim() ?? null,
          invalid: c?.getAttribute('aria-invalid') === 'true',
          focus: document.activeElement === c,
          text: f.innerText.replace(/\s+/g, ' ').trim(),
        }
      }, pref)
    const type = async (pref, text, key = 'Enter') => {
      await click((c) => document.querySelector(c), field(pref))
      await inPage((c) => document.querySelector(c).select(), field(pref))
      await u.cdp.send('Input.insertText', { text: text })
      if (key) await press(u, key)
    }
    const command = (name) => u.commands().filter((o) => o === name).length
    const origins = () => inPage((s) => [...document.querySelectorAll(`${s} [data-origin]`)].map((m) => m.textContent), SENSITIVITY_BLOCK)
    const title = () => inPage((s) => document.querySelector(`${s} h2`)?.textContent ?? null, SENSITIVITY_BLOCK)
    const openLoose = async (name) => {
      // The profiles without a game are listed in «Juegos», after the games.
      await openStandaloneProfile(u, name)
      await until(() => !!document.querySelector('[data-sensitivity]'))
    }
    const save = async () => {
      await click(button, 'Guardar')
      // With another profile on the controller it asks to confirm the replacement.
      const dialog = await untilOptional(u, () => document.querySelector('[role=alertdialog]')?.innerText.includes('¿Sustituir el perfil del mando?') || null, 1500)
      if (dialog) await click(button, 'Sustituir', '[role=alertdialog]')
      await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Todo guardado'))
    }
    const SOFT = 'sip_threshold_soft'
    // A second threshold, for the held arrow and «Restablecer» with Enter (the soft-gesture delay moved to «Avanzado»).
    const PUFF = 'puff_threshold_soft'
    const TITLE = 'Sensibilidad'

    // ---------------------------------------------------------------- "Uno": with nothing of its own, with the controller without `prefs.csv`
    await openLoose('Uno')
    const rest = await origins()
    check(
      `the «Sensibilidad» block shows its ${BLOCK_VALUES} «De fábrica» values (the simulated controller has no prefs.csv) and no «Restablecer»`,
      (await title()) === TITLE && rest.length === BLOCK_VALUES && rest.every((o) => o === 'De fábrica') && (await inPage((s) => document.querySelectorAll(`${s} button[aria-label^="Restablecer"]`).length, SENSITIVITY_BLOCK)) === 0,
      JSON.stringify(rest),
    )
    check(
      'each sip and puff value that uses the shared one says so («Común a sorbo y soplo»), with its value, and does not show a 0 %',
      (await row('sip_threshold')).text.includes('Común a sorbo y soplo') && (await row('puff_maximum')).value === '70' && (await row('sip_threshold')).value === '40',
      (await row('sip_threshold')).text,
    )
    await blockCapture('sensitivity-rest-light')
    await dark('dark')
    await blockCapture('sensitivity-rest-dark')
    await dark('')

    // ---------------------------------------------------------------- typing a value: the game's, with its "Restablecer"
    u.clearCommands()
    await type(SOFT, '12')
    await until((p) => document.querySelector(`[data-sensitivity="${p}"] [data-origin]`)?.textContent === 'De este juego', SOFT)
    const own = await row(SOFT)
    check('typing 12 in the soft sip with the keyboard sends ONE command to the core (set_pref) and the row becomes «De este juego»', command('set_pref') === 1 && own.value === '12', `${command('set_pref')} commands: ${u.commands().join(', ')}`)
    check(
      'and its «Restablecer» appears, called «Restablecer umbral del sorbo suave», and only that row has it',
      own.remove?.name === 'Restablecer umbral del sorbo suave' && (await row('sip_threshold')).remove === null && (await row('puff_threshold_soft')).remove === null,
      JSON.stringify(own.remove),
    )
    check('the profile bar says «Cambios sin guardar» (it is a profile change)', (await u.profileState()).includes('Cambios sin guardar'), await u.profileState())
    // Where the value comes from is also read by the screen reader: it is in the slider's and the field's description (the `id`s of
    // `aria-describedby` exist and the first is the origin's). In the real window, not only in jsdom.
    const descriptions = await inPage((p) => {
      const f = document.querySelector(`[data-sensitivity="${p}"]`)
      const text = (el) => (el?.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? `(missing ${id})`)
      return { slider: text(f.querySelector('input[type=range]')), field: text(f.querySelector('input:not([type=range])')) }
    }, SOFT)
    check(
      'the origin goes into the accessible description of the slider and the field (its first text is «De este juego»)',
      descriptions.slider[0] === 'De este juego' && descriptions.field[0] === 'De este juego' && ![...descriptions.slider, ...descriptions.field].some((t) => t.startsWith('(falta')),
      JSON.stringify(descriptions),
    )

    // A core error, next to the field and in its words: the soft one a point from the hard one (40 → two must be left).
    await type(SOFT, '39')
    await until((p) => document.querySelector(`[data-sensitivity="${p}"] input:not([type=range])`)?.getAttribute('aria-invalid') === 'true', SOFT)
    const error = await row(SOFT)
    check('a soft of 39 % gives the core message next to the field, and the origin and the value of the row do not change', error.invalid && /tiene que quedar al menos 2 puntos por debajo/.test(error.text) && error.origin === 'De este juego', error.text)
    await press(u, 'Escape')
    await until((p) => document.querySelector(`[data-sensitivity="${p}"] input:not([type=range])`)?.value === '12', SOFT)

    // Holding ↑ on another threshold sends a SINGLE command, with the final value.
    u.clearCommands()
    await click((c) => document.querySelector(c), field(PUFF))
    await hold(u, 'ArrowUp', 6)
    await until((c) => document.querySelector(c)?.value === '14', field(PUFF))
    check('holding ↑ down on the soft puff (6 repeats, from 8 to 14 %) sends ONE single command and leaves it «De este juego»', command('set_pref') === 1 && (await row(PUFF)).origin === 'De este juego', `${command('set_pref')} commands`)
    await blockCapture('sensitivity-own-light')
    await dark('dark')
    await blockCapture('sensitivity-own-dark')
    await dark('')

    // "Restablecer" with the keyboard: Enter, and focus stays on the row's field.
    await inPage((c) => [...document.querySelector(c).closest('[data-sensitivity]').querySelectorAll('button')].find((b) => /^Restablecer/.test(b.getAttribute('aria-label') ?? '')).focus(), field(PUFF))
    u.clearCommands()
    await press(u, 'Enter')
    await until((p) => document.querySelector(`[data-sensitivity="${p}"] [data-origin]`)?.textContent === 'De fábrica', PUFF)
    const removed = await row(PUFF)
    check('«Restablecer» with Enter removes the row (one reset_pref command), the soft puff goes back to 8 «De fábrica», the button disappears and focus stays on the field', command('reset_pref') === 1 && removed.value === '8' && removed.remove === null && removed.focus, `${JSON.stringify(removed)} | commands: ${u.commands().join(', ')}`)

    // ---------------------------------------------------------------- saving: the profile carries the row, and the controller saves its values
    await save()
    const csvOne = readFileSync(join(profiles, 'Uno.csv'), 'utf8')
    check('saving writes the row `sip_threshold_soft,12` in the CSV of «Uno» and no other sensitivity one', /^sip_threshold_soft,12\b/m.test(csvOne) && !/^puff_threshold_soft/m.test(csvOne), csvOne.split(/\r?\n/).filter((l) => /^(sip|puff|joystick)/.test(l)).join(' | '))
    // (`prefs.csv`, the controller's sensitivity, is saved on the controller: the PC copy is only the profile.)

    // ---------------------------------------------------------------- another game: the first one's is not its own
    await openLoose('Dos')
    const two = await row(SOFT)
    check('«Dos» does not have the 12 of «Uno»: its soft sip is 8, «Del mando» (the controller already stores `prefs.csv`), without «Restablecer»', two.value === '8' && two.origin === 'Del mando' && two.remove === null, JSON.stringify(two))
    check('and the block carries no scope selector: it is called «Sensibilidad» and does not offer «Del mando»', (await title()) === TITLE && !(await inPage((s) => [...document.querySelectorAll(`${s} label`)].some((l) => l.textContent.trim() === 'Del mando'), SENSITIVITY_BLOCK)), await title())

    // ---------------------------------------------------------------- "Uno" keeps its own, and «Restablecer» removes it
    await openLoose('Uno')
    const softOne = await row(SOFT)
    check('«Uno» keeps its own soft sip: 12 «De este juego»', softOne.value === '12' && softOne.origin === 'De este juego', JSON.stringify(softOne))
    await until((p) => !!document.querySelector(`[data-sensitivity="${p}"] button[aria-label^="Restablecer"]`), SOFT)
    await click((p) => document.querySelector(`[data-sensitivity="${p}"] button[aria-label^="Restablecer"]`), SOFT)
    await until((p) => document.querySelector(`[data-sensitivity="${p}"] [data-origin]`)?.textContent === 'Del mando', SOFT)
    check('«Restablecer» removes the 12 of «Uno»: the soft sip goes back to 8, «Del mando», with focus on its field', (await row(SOFT)).value === '8' && (await row(SOFT)).focus, JSON.stringify(await row(SOFT)))
    await click(button, 'Descartar')
    await click(button, 'Descartar los cambios', '[role=alertdialog]')
    await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.match(/Todo guardado|Guardado en el/))

    // ---------------------------------------------------------------- profile rows that are not valid
    await openLoose('Mala')
    const bad = await row('sip_threshold')
    check(
      'an invalid row is flagged on its row («No se cumple», with the cell and the reason) and «Restablecer» appears even if the value comes from the controller',
      bad.text.includes('No se cumple') && bad.text.includes('dice «abc»') && bad.text.includes('que no vale') && bad.remove?.text === 'Restablecer' && bad.origin !== 'De este juego',
      bad.text,
    )
    const withoutRow = await inPage(() => [...document.querySelectorAll('[role=group]')].find((g) => g instanceof HTMLElement && g.innerText.includes('Lo que el mando no puede cumplir de esta sensibilidad'))?.innerText.replace(/\s+/g, ' ').trim() ?? null)
    check('the bad row of a shared one (with no own row on the screen) appears apart, with its name and its «Restablecer»', !!withoutRow?.includes('Lo que el mando no puede cumplir de esta sensibilidad') && withoutRow.includes('Máximo (sorbo y soplo)') && withoutRow.includes('dice «zz»'), withoutRow ?? 'does not appear')
    await blockCapture('sensitivity-bad-row-light')
    await dark('dark')
    await blockCapture('sensitivity-bad-row-dark')
    await dark('')
    for (const [width, height] of [[900, 760], [1100, 760], [1400, 760]]) {
      await setSize(u, width, 1, height)
      const m = await measureNow(u, SENSITIVITY_BLOCK)
      check(`with three bad rows in view, the block at ${width} px overlaps or cuts nothing and nothing spills out`, m.overlaps + m.overflows + m.outside === 0, [...m.detail].slice(0, 3).join('; '))
    }
    await removeSize(u)
    // "Restablecer" of the row's one, with the mouse: focus stays on its field; the common one's, from its notice.
    await click((p) => document.querySelector(`[data-sensitivity="${p}"] button[aria-label^="Restablecer"]`), 'sip_threshold')
    await until((p) => !document.querySelector(`[data-sensitivity="${p}"] button[aria-label^="Restablecer"]`), 'sip_threshold')
    check('«Restablecer» removes the bad sip row: it no longer says «No se cumple», and focus stays on the field', !(await row('sip_threshold')).text.includes('No se cumple') && (await row('sip_threshold')).focus, JSON.stringify(await row('sip_threshold')))
    await click((p) => document.querySelector(`[data-sensitivity="${p}"] button[aria-label^="Restablecer"]`), 'puff_maximum')
    await until(() => !document.querySelector('[data-sensitivity="puff_maximum"] button[aria-label^="Restablecer"]'))
    await click((s) => [...document.querySelectorAll(`${s} button`)].find((b) => b.getAttribute('aria-label') === 'Restablecer máximo (sorbo y soplo)'), SENSITIVITY_BLOCK)
    await until(() => ![...document.querySelectorAll('[role=group]')].some((g) => g instanceof HTMLElement && g.innerText.includes('Lo que el mando no puede cumplir de esta sensibilidad')))
    const focus = await whoHasFocus(u)
    check('and the shared one, from its notice: the list disappears and focus moves to the block title (it is not lost)', focus.label === 'H2' && focus.name === TITLE, JSON.stringify(focus))
    check('with the three removed the profile of «Mala» has no «No se cumple»', !(await inPage(() => document.body.innerText.includes('No se cumple'))), '')
    await click(button, 'Descartar')
    await click(button, 'Descartar los cambios', '[role=alertdialog]')
    await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.match(/Todo guardado|Guardado en el/))

    // ---------------------------------------------------------------- importing a profile that brings its sensitivity
    const report = await inPage(async (path) => window.__TAURI_INTERNALS__.invoke('import_profile', { path: path }).catch((e) => ({ error: JSON.stringify(e) })), join(incoming, 'Trae.csv'))
    // The core sends the code and its parameters (phase 5 R2): the sentence («Este perfil trae su propia sensibilidad (1 preferencia)…») is the screen's.
    const lines = (report?.problems ?? []).map((p) => `${p.is_error ? 'E' : 'A'} ${JSON.stringify(p)}`)
    check('the import report says in an informative line that the profile brings its own sensitivity (1 preference) and that it is used for this game', (report?.problems ?? []).some((p) => !p.is_error && p.code === 'own_sensitivity' && p.count === 1), report?.error ?? lines.join(' | '))
    // The interface finds out (the import was done underneath it): it is reloaded. Importing with a profile open imports it INTO
    // that profile (it is still "Mala", with what was imported and unsaved).
    await u.cdp.send('Page.reload')
    await until(() => !!document.querySelector('nav'))
    await click(button, 'Editor', 'nav')
    const opened = await untilOptional(u, () => (document.querySelector('h1')?.textContent === 'Mala' && !!document.querySelector('[data-sensitivity]')) || null, 15000)
    check('after reloading, the interface shows in the Editor the open profile with what was imported (unsaved)', !!opened, await inPage(() => `${document.querySelector('h1')?.textContent} | ${document.querySelector('main')?.innerText.replace(/\s+/g, ' ').slice(0, 200)}`))
    if (!opened) return
    const sipRow = await row('sip_threshold_soft')
    const puffRow = await row('puff_threshold_soft')
    check(
      'what was imported shows its sensitivity «De este juego» (the shared soft threshold, 15 %, on sip and on puff) and the «Restablecer» is named after what it removes',
      sipRow.value === '15' && sipRow.origin === 'De este juego' && puffRow.value === '15' && puffRow.origin === 'De este juego' && sipRow.remove?.name === 'Restablecer umbral suave (sorbo y soplo)',
      `${JSON.stringify(sipRow)} | ${JSON.stringify(puffRow)}`,
    )
    await blockCapture('sensitivity-imported-light')
    await click((p) => document.querySelector(`[data-sensitivity="${p}"] button[aria-label^="Restablecer"]`), 'sip_threshold_soft')
    await until((p) => document.querySelector(`[data-sensitivity="${p}"] [data-origin]`)?.textContent !== 'De este juego', 'sip_threshold_soft')
    const sin = await row('puff_threshold_soft')
    check('«Restablecer» removes the shared row the profile brought: sip and puff go back to 8, and are no longer «De este juego»', (await row('sip_threshold_soft')).value === '8' && sin.value === '8' && sin.origin !== 'De este juego', JSON.stringify(sin))
    await click(button, 'Descartar')
    await click(button, 'Descartar los cambios', '[role=alertdialog]')
    await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.match(/Todo guardado|Guardado en el/))

    await openLoose('Dos')
    await blockCapture('sensitivity-whole-editor-light')

    // None of the above has left the test's temporary folders.
    const rowsOf = (f) => readFileSync(join(profiles, f), 'utf8').split(/\r?\n/).filter((l) => /^(sip|puff|joystick)/.test(l))
    check('what was saved is in the temporary folder of the test: «Uno» carries its row and «Dos», which changed nothing, no sensitivity one', rowsOf('Uno.csv').some((l) => l.startsWith('sip_threshold_soft,12')) && rowsOf('Dos.csv').length === 0, `Uno: ${rowsOf('Uno.csv').join(' | ')} — Dos: ${rowsOf('Dos.csv').join(' | ')}`)
  })
}

async function silentControllerTest() {
  const profiles = newFolder('smoke-profiles-silent')
  const data = newFolder('smoke-data-silent')
  await execution('a device that does not answer', { simulated: false, profiles, data, environment: { CONFIGURATOR_TEST_SILENT: '1' } }, async () => {
    const ctx = await prepare()
    const u = ctx.util
    const { click, button, until, inPage, gameCard } = u
    const TITLE = 'Quadstick Profile Editor (mando de prueba que no contesta)'
    check('the title says the controller is a test one and does not answer', u.tauriTitle() === TITLE, u.tauriTitle())

    // With something plugged in that does not answer, the state goes through "Buscando" and ends in an error that is retried.
    await until(() => window.__TAURI_INTERNALS__.invoke('controller_state').then((e) => e.kind === 'error'))
    const state = await inPage(() => window.__TAURI_INTERNALS__.invoke('controller_state'))
    check('the controller state is an error («el mando no ha contestado a tiempo»), not «Conectado»', state.kind === 'error' && state.cause?.kind === 'link' && state.cause.reason?.code === 'no_reply_in_time', JSON.stringify(state))

    await click(button, 'Juegos', 'nav')
    await until(() => document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li[data-game]').length > 0)
    const games = await inPage(() => window.__TAURI_INTERNALS__.invoke('games'))
    check('there are Steam games to test with', games.length > 0, `${games.length}`)
    if (games.length === 0) throw new Error('without Steam games opening one cannot be tested')
    const names = await u.gamesNames()

    // --- the window's commands, non-stop, for 11 s
    info('--- 11 s of commands while the app keeps trying to connect to something that does not answer')
    const probe = await inPage(
      async (ms, appid) => {
        const invoke = window.__TAURI_INTERNALS__.invoke
        const lat = { controller_state: [], has_changes: [], games: [], open_game: [] }
        const states = new Set()
        const command = [['controller_state'], ['has_changes'], ['games'], ['open_game', { appid }]]
        const t0 = performance.now()
        let i = 0
        while (performance.now() - t0 < ms) {
          const [cmd, args] = command[i++ % command.length]
          const t = performance.now()
          const r = await invoke(cmd, args ?? {})
          lat[cmd].push(Math.round((performance.now() - t) * 10) / 10)
          if (cmd === 'controller_state') states.add(r.kind)
          await new Promise((res) => setTimeout(res, 15))
        }
        return { lat, states: [...states] }
      },
      11000,
      games[0].appid,
    )
    const all = Object.values(probe.lat).flat()
    const worst = Math.max(...all)
    const summary = Object.entries(probe.lat)
      .map(([cmd, v]) => `${cmd}: ${v.length} times, the worst ${Math.max(...v)} ms`)
      .join(' · ')
    info(summary)
    check(`none of the ${all.length} commands (state, changes, games list, open a game) goes over 200 ms while the app tries to connect (the worst, ${worst} ms)`, all.length >= 60 && worst < 200, summary)
    check('and the state stays an error the whole time, never «Conectado»', probe.states.length > 0 && probe.states.every((t) => t === 'error'), probe.states.join(', '))

    // --- the same with real clicks: entering "Juegos" and opening a game, for a while longer
    info('--- real clicks (Juegos → open a game) for 9 s')
    const end = Date.now() + 9000
    const list = []
    const open = []
    while (Date.now() < end) {
      list.push(await u.measureClick('games list, with the device that does not answer', () => click(button, 'Juegos', 'nav'), () => document.querySelector('h1')?.textContent === 'Juegos' && document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li[data-game]').length > 0))
      open.push(await u.measureClick('opening a game, with the device that does not answer', () => click(gameCard, names[0]), editorOf, names[0]))
    }
    const worstList = Math.max(...list)
    const worstOpen = Math.max(...open)
    check(`entering «Juegos» and opening a game with real clicks, ${list.length} times each: nothing goes over 700 ms (list ${worstList} ms, open ${worstOpen} ms; with the lock taken they would be ~2000)`, list.length >= 5 && worstList < 700 && worstOpen < 700, `list ${list.join(', ')} · open ${open.join(', ')}`)

    await checkCleanup(ctx)
    // Without unsaved changes the window closes by itself, without asking.
    u.closeWindow()
    const output = await waitForExit(10000)
    check('closing the window while it tries to connect ends the app cleanly (code 0)', output !== null && output.code === 0, output ? `code ${output.code}` : 'still alive after 10 s')
  })
}

/**
 * `--only english`: a SHORT walkthrough with the app started in English (`--language en`; translations plan §4.6, task V3). It
 * checks what a Spanish-only smoke test cannot: `lang` and the title of the window, the navigation and the screens in
 * English, that no Spanish text leaks onto them, opening a profile, changing a gesture, and the hot change to Spanish with
 * unsaved changes and the focus left on the language selector, then saving. The texts it expects are read from the catalogs
 * (`tools/catalogs.mjs` bundles `src/i18n/catalogs/*.ts`: Node cannot import them as they are), so it keeps working when a
 * text of the English catalog changes.
 */
async function englishTest() {
  const { en, es } = await loadCatalogs(['en', 'es'])
  const profiles = newFolder('smoke-profiles-en')
  const data = newFolder('smoke-data-en')

  // The Spanish texts that cannot be on an English screen: those of `es` that are long enough to be sentences and that
  // `en` neither has nor contains.
  const textsOf = (o, output = []) => {
    if (typeof o === 'string') output.push(o)
    else if (o && typeof o === 'object') for (const v of Object.values(o)) textsOf(v, output)
    return output
  }
  const fromEnglish = textsOf(en)
  const spanishOnly = [...new Set(textsOf(es))].filter((t) => t.length >= 14 && !fromEnglish.some((e) => e.includes(t) || t.includes(e)))
  info(`English smoke test: ${spanishOnly.length} es texts that must not appear on screen`)

  await execution('short English smoke test', { simulated: true, profiles, data, language: 'en' }, async () => {
    const ctx = await prepare()
    const u = ctx.util
    const { inPage, until, click, button, gestureButton, showGesture, drawingOutput } = u
    // The helpers of `u` look the games list up by its Spanish label; here it is read by its English one.
    const list = `ul[aria-label="${en.games.gameList}"]`
    const gameCard = (name, sel) => [...document.querySelectorAll(`${sel} li button`)].find((b) => b.textContent.includes(name)) ?? null

    /** What the profile status bar says (its name is a catalog text, so it depends on the language in use). */
    const stateOf = (region) => inPage((r) => document.querySelector(`section[aria-label="${r}"]`)?.innerText.replace(/\s+/g, ' ').trim() ?? '', region)

    /** The Spanish texts that are on the screen now (there must be none). */
    const leaks = async () => {
      const visible = await u.textPage()
      return spanishOnly.filter((t) => visible.includes(t))
    }
    const withoutLeaks = async (where) => {
      const f = await leaks()
      check(`${where}: not a single Spanish text`, f.length === 0, f.slice(0, 3).join(' | '))
    }

    // --- the window and the navigation
    for (const end = Date.now() + 5000; Date.now() < end && u.tauriTitle() !== en.app.windowTitle('simulated'); ) await wait(100)
    check(`in English, the window title says «${en.app.windowTitle('simulated')}»`, u.tauriTitle() === en.app.windowTitle('simulated'), u.tauriTitle())
    const doc = await inPage(() => ({ lang: document.documentElement.lang, dir: document.documentElement.dir, nav: document.querySelector('nav')?.getAttribute('aria-label') ?? null }))
    check('the document `lang` is en-US, the writing goes left to right and the bar is called «Sections»', doc.lang === 'en-US' && doc.dir === 'ltr' && doc.nav === en.nav.title, JSON.stringify(doc))
    const nav = await inPage(() => [...document.querySelectorAll('nav button')].map((b) => b.textContent.trim()))
    const navEn = [en.nav.games, en.nav.editor, en.nav.advanced, en.nav.controller]
    check('the sidebar has the four sections in English', JSON.stringify(nav) === JSON.stringify(navEn), nav.join(' | '))
    const selector = () =>
      inPage((name) => {
        const s = document.querySelector(`select[aria-label="${name}"]`)
        return s ? { value: s.value, options: [...s.options].map((o) => `${o.textContent}|${o.lang}`), focus: document.activeElement === s } : null
      }, en.app.languageSelector.label)
    const sel = await selector()
    // The options follow the registry of languages (`src/i18n/languages.ts`), in its order: «short|bcp47» of each line. It
    // starts with English and Spanish; a language added there (one catalog and one line) is expected here without touching this.
    const registered = [...readFileSync(new URL('../src/i18n/languages.ts', import.meta.url), 'utf8').matchAll(/short: '([^']+)', bcp47: '([^']+)'/g)].map(([, s, b]) => `${s}|${b}`)
    check(
      `the language selector shows «ENG» as chosen, with every registered language and its \`lang\` (${registered.join(', ')})`,
      sel?.value === 'en' && registered.slice(0, 2).join(',') === 'ENG|en-US,SPA|es-ES' && sel.options.join(',') === registered.join(','),
      JSON.stringify(sel),
    )

    // --- the screens in English
    await click(button, en.nav.controller, 'nav')
    await until((t) => document.querySelector('h1')?.textContent === t, en.controller.title)
    const controller = await u.textPage()
    check('«Controller» says «Controller connected», the board and the live pressure, in English', controller.includes(en.shortStatus.connected) && controller.includes(en.controller.pressureTitle) && /rev04b/.test(controller), controller.slice(0, 200))
    await withoutLeaks('«Controller»')
    await click(button, en.nav.games, 'nav')
    await until((t, s) => document.querySelector('h1')?.textContent === t && document.querySelectorAll(s + ' li').length > 0, en.games.title, list)
    await withoutLeaks('«Games»')
    const games = await inPage((s) => [...document.querySelectorAll(s + ' li[data-game]')].map((li) => li.querySelector('[id$="-name"]')?.textContent.trim() ?? ''), list)
    check('«Games» lists the Steam games of this PC', games.length > 0, games.join(' · '))
    await click(button, en.nav.advanced, 'nav')
    await until((t) => document.body.innerText.includes(t), en.editor.noProfileTitle)
    await withoutLeaks('«Advanced» with no profile open (the empty state)')

    // --- opening a profile, changing a gesture
    await click(button, en.nav.games, 'nav')
    await until((s) => document.querySelectorAll(s + ' li').length > 0, list)
    const first = games[0]
    await click(gameCard, first, list)
    await until(editorOf, first)
    const opened = await stateOf(en.changesBar.region)
    check(`opening «${first}» shows the editor and the bar says «${en.changesBar.savedOnPc}» and «${en.changesBar.controller.none}»`, opened.includes(en.changesBar.savedOnPc) && opened.includes(en.changesBar.controller.none), opened)
    const drawing = await inPage(() => ({
      title: document.querySelector('#controller-title')?.textContent ?? null,
      toggle: [...document.querySelectorAll('#controller-title ~ [role=group] button')].map((b) => `${b.textContent.trim()}=${b.getAttribute('aria-pressed')}`),
    }))
    check(
      `the editor opens on the mouthpiece drawing, in English: «${en.deviceView.title}», with «${en.deviceView.mouthpiece}» pressed`,
      drawing.title === en.deviceView.title && JSON.stringify(drawing.toggle) === JSON.stringify([`${en.deviceView.mouthpiece}=true`, `${en.deviceView.xbox}=false`]),
      JSON.stringify(drawing),
    )
    await withoutLeaks('«Editor» (the mouthpiece drawing)')
    await showDrawing(u, 'xbox')
    await withoutLeaks('«Editor» (the Xbox controller drawing)')
    await click(drawingOutput, FREE_BUTTON)
    await until((t) => document.body.innerText.includes(t), en.outputDetail.noGesture)
    await click(button, en.outputDetail.chooseGesture)
    await until((t) => document.querySelector('[role=dialog]')?.innerText.includes(t), en.gestureSelector.title(en.outputs[FREE_BUTTON]))
    await withoutLeaks('the gesture selector («Which gesture triggers D-pad up?»)')
    await showGesture(en.inputs.mp_center_puff_soft)
    await click(gestureButton, en.inputs.mp_center_puff_soft, '[role=dialog]')
    await until((t, r) => !document.querySelector('[role=dialog]') && document.querySelector(`section[aria-label="${r}"]`)?.innerText.includes(t), en.changesBar.pending, en.changesBar.region)
    check(`choosing a gesture leaves «${en.changesBar.pending}»`, (await stateOf(en.changesBar.region)).includes(en.changesBar.pending), await stateOf(en.changesBar.region))
    await click(button, en.nav.advanced, 'nav')
    await until((t) => document.body.innerText.includes(t), en.advanced.title)
    await withoutLeaks('«Advanced» with the profile open')
    await click(button, en.nav.editor, 'nav')
    await until((n) => document.querySelector('h1')?.textContent === n, first)

    // --- the hot change to Spanish with unsaved changes: nothing is lost and the focus stays on the selector
    await inPage((name) => document.querySelector(`select[aria-label="${name}"]`).focus(), en.app.languageSelector.label)
    await press(u, 'ArrowDown')
    await until(() => document.documentElement.lang === 'es-ES')
    const afterwards = await selector()
    const stateEs = await stateOf(es.changesBar.region)
    check('switching to «Español» with the selector changes `lang`, and the unsaved changes are still there', afterwards?.value === 'es' && stateEs.includes(es.changesBar.pending), `${JSON.stringify(afterwards)} | ${stateEs}`)
    check('and focus stays on the selector', afterwards?.focus === true, JSON.stringify(afterwards))
    const navEs = await inPage(() => [...document.querySelectorAll('nav button')].map((b) => b.textContent.trim()))
    check('the sidebar switches to Spanish without reloading', JSON.stringify(navEs) === JSON.stringify([es.nav.games, es.nav.editor, es.nav.advanced, es.nav.controller]), navEs.join(' | '))
    const title = await inPage(() => document.querySelector('h1')?.textContent)
    check('the open profile stays open (same title)', title === first, String(title))
    // It was saved for next time (`settings.json` in the data folder of this run).
    const settings = join(data, 'settings.json')
    for (const end = Date.now() + 3000; Date.now() < end && !existsSync(settings); ) await wait(100)
    check('the choice was saved in settings.json (`language: es`)', existsSync(settings) && JSON.parse(readFileSync(settings, 'utf8')).language === 'es', existsSync(settings) ? readFileSync(settings, 'utf8') : 'does not exist')

    // --- saving, now in Spanish
    await click(button, es.changesBar.save)
    await until((t, r) => document.querySelector(`section[aria-label="${r}"]`)?.innerText.includes(t), es.changesBar.saved, es.changesBar.region)
    check('saving after the language change leaves «Todo guardado»', (await stateOf(es.changesBar.region)).includes(es.changesBar.saved), await stateOf(es.changesBar.region))
    await checkCleanup(ctx)
    u.closeWindow()
    const output = await waitForExit(10000)
    check('closing the window without changes ends the app cleanly (code 0)', output !== null && output.code === 0, output ? `code ${output.code}` : 'still alive after 10 s')
  })
}

// ---------------------------------------------------------------------------- every mode of a profile

/** A profile of two modes: the first one passes to the second with the centre puff, the second drives with the centre sip. */
const TWO_MODES_PROFILE = `QuadStick Configuration,Version 1.5,,Dos modos
Profile Name,,A pie
Dos_modos.csv
XBox Outputs,Function,usb
increment_mode,normal,mp_center_puff
A,normal,mp_left_sip

Profile Name,,Conducir

XBox Outputs,Function,usb
right_trigger,normal,mp_center_sip
`

/**
 * Editing every mode of a profile, in the real window. A profile of two modes is written in the temporary folder: the Editor shows two
 * tabs; clicking and the arrows change the mode; a gesture of mode 2 is changed with clicks; «Probar este perfil en el mando» sends
 * the profile and the controller (whose demo signal puffs the centre tube every 4 s, and which runs `increment_mode`) moves to
 * mode 2, whose tab says «En el mando»; a mode is added, renamed and removed; the tabs are captured at 900, 1100 and 1400 px; it is
 * saved, and the CSV on the disk has the change in the sheet of mode 2, mode 1 byte for byte the same and the QuadStick header.
 * A second execution with the same folders opens the profile and finds mode 2 as it was left.
 */
async function modesTest() {
  const profiles = newFolder('smoke-profiles-modes')
  const data = newFolder('smoke-data-modes')
  const file = join(profiles, 'Dos_modos.csv')
  writeFileSync(file, TWO_MODES_PROFILE)
  const gesture = 'Sorbo fuerte · tubo izquierdo'
  const tabs = (u) =>
    u.inPage(() =>
      [...document.querySelectorAll('[role=tablist][aria-label="Modos"] [role=tab]')].map((t) => ({
        text: t.textContent.replace(/\s+/g, ' ').trim(),
        selected: t.getAttribute('aria-selected') === 'true',
        focus: t === document.activeElement,
      })),
    )
  const tab = (n) => [...document.querySelectorAll('[role=tablist][aria-label="Modos"] [role=tab]')].find((t) => t.textContent.trim().startsWith(`Modo ${n}`)) ?? null
  /** What a gesture does in the mode on screen, read on its card of the mouthpiece drawing («A», «RT» or «libre»). */
  const cell = async (u, name) => {
    await showDrawing(u, 'mouthpiece')
    return gestureOnCard(u, name)
  }
  /** Types the name in the open dialog (what it had is replaced) and accepts it with Enter. */
  const nameInDialog = async (u, text) => {
    await u.until(() => !!document.querySelector('[role=dialog] input'))
    await u.inPage(() => {
      const f = document.querySelector('[role=dialog] input')
      f.focus()
      f.select()
    })
    await u.cdp.send('Input.insertText', { text })
    await key(u, 'Enter')
    await u.until(() => !document.querySelector('[role=dialog]'))
  }

  await execution('editing every mode of a profile', { simulated: true, profiles, data }, async () => {
    const ctx = await prepare()
    const u = ctx.util
    const { click, button, until, inPage, capture } = u

    await openStandaloneProfile(u, 'Dos modos')
    await until(() => document.querySelectorAll('[role=tablist][aria-label="Modos"] [role=tab]').length > 0)
    let t = await tabs(u)
    check('a profile of two modes shows two tabs, the first one chosen', t.length === 2 && t[0].selected && !t[1].selected && t[1].text.includes('Conducir'), JSON.stringify(t))
    check('the panel of mode 1 has its row: A on the left sip', (await cell(u, gesture))?.startsWith('A') === true, String(await cell(u, gesture)))

    // --- mode 2 with a click and with the arrows
    await click(tab, 2)
    await until(() => document.querySelector('[role=tab][aria-selected="true"]')?.textContent.includes('Conducir'))
    const rt = await cell(u, 'Sorbo fuerte · tubo central')
    check('a click on «Modo 2 · Conducir» shows its gestures: RT on the centre sip', rt?.includes('RT') === true, String(rt))
    check('and its left sip is free (mode 1 had the A there)', (await cell(u, gesture))?.startsWith('A') !== true, String(await cell(u, gesture)))
    await key(u, 'ArrowLeft')
    t = await tabs(u)
    check('ArrowLeft goes back to tab 1: chosen and with the focus', t[0].selected && t[0].focus && !t[1].selected, JSON.stringify(t))
    await key(u, 'ArrowRight')
    t = await tabs(u)
    check('ArrowRight goes to tab 2: chosen and with the focus', t[1].selected && t[1].focus && !t[0].selected, JSON.stringify(t))

    // --- a gesture of mode 2 with clicks: its row on the card opens the panel of its part, and there what it does opens «¿Qué hace…?»
    await openGesturePanel(u, gesture)
    await click(panelOutput, gesture)
    await until(() => !!document.querySelector('[role=dialog]'))
    await click(button, 'Botones', '[role=dialog]')
    await click((s) => [...document.querySelectorAll(s)].find((b) => b.textContent.trim().split(/\s+/)[0] === 'B') ?? null, '[role=dialog] button')
    await until(() => !document.querySelector('[role=dialog]'))
    await until(
      (n) => document.querySelector(`[data-region="device-map"] button[data-gesture-name="${n}"] span.ml-auto`)?.textContent.trim().startsWith('B'),
      gesture,
    )
    check('choosing B for the left sip of mode 2 leaves it there', (await cell(u, gesture))?.startsWith('B') === true, String(await cell(u, gesture)))
    await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Cambios sin guardar'))

    // --- «Probar este perfil en el mando»: the controller goes to mode 2 by itself
    const block = await u.onControllerBlock()
    info(`the block before trying: ${JSON.stringify(block)}`)
    if (block.button === 'Probar este perfil en el mando') await click(button, 'Probar este perfil en el mando')
    const onController = await untilOptional(u, () => document.querySelector('[role=tablist][aria-label="Modos"] [role=tab]:nth-child(2)')?.textContent.includes('En el mando') || null, 12000)
    check('on trying the profile, the controller passes to mode 2 and its tab says «En el mando»', onController !== null, JSON.stringify(await tabs(u)))
    t = await tabs(u)
    check('and tab 1 does not', !t[0].text.includes('En el mando'), JSON.stringify(t))

    // --- add, rename, remove
    const { es } = await loadCatalogs(['es'])
    await click(button, es.editor.modes.add)
    await nameInDialog(u, 'Menu')
    await until(() => document.querySelectorAll('[role=tablist][aria-label="Modos"] [role=tab]').length === 3)
    t = await tabs(u)
    check('adding a mode with «Menu» gives three tabs, the new one chosen', t.length === 3 && t[2].selected && t[2].text.includes('Menu'), JSON.stringify(t))
    await click(button, 'Renombrar')
    await nameInDialog(u, 'Menu, pausa')
    await until(() => document.querySelector('[role=tab][aria-selected="true"]')?.textContent.includes('Menu, pausa'))
    t = await tabs(u)
    check('«Renombrar» with «Menu, pausa» (a comma) renames it', t.length === 3 && t[2].text.includes('Menu, pausa'), JSON.stringify(t))
    await click(button, 'Quitar')
    // A mode with rows asks first; an empty one goes at once.
    if (await u.hasDialog()) await click(button, 'Quitar', '[role=alertdialog]')
    await until(() => document.querySelectorAll('[role=tablist][aria-label="Modos"] [role=tab]').length === 2)
    t = await tabs(u)
    check('«Quitar» leaves two tabs', t.length === 2 && t.every((x) => !x.text.includes('Menu')), JSON.stringify(t))
    await click(tab, 2)
    await until(() => document.querySelector('[role=tab][aria-selected="true"]')?.textContent.includes('Conducir'))

    // --- the tabs at three widths
    for (const width of [900, 1100, 1400]) {
      await setSize(u, width, 1)
      const overflow = await inPage(() => document.documentElement.scrollWidth - window.innerWidth)
      check(`at ${width} px the page does not scroll sideways with the tabs`, overflow <= 0, `${overflow} px`)
      await capture(`modes-${width}`)
    }
    await removeSize(u)
    await wait(300)

    // --- save (with the confirmation if it asks) and read the disk
    await click(button, 'Guardar')
    const end = Date.now() + 15000
    while (Date.now() < end && !(await u.profileState()).includes('Todo guardado')) {
      if (await u.hasDialog()) await click(button, 'Sustituir', '[role=alertdialog]')
      await wait(150)
    }
    check('saving leaves «Todo guardado»', (await u.profileState()).includes('Todo guardado'), await u.profileState())
    const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
    const modeTwo = text.split('Profile Name,,').find((b) => b.startsWith('Conducir')) ?? ''
    check('the disk keeps the QuadStick header', text.startsWith('QuadStick Configuration,Version 1.5,,'), text.split('\n')[0])
    check('the block of «Conducir» has B on the left sip and still the RT of the centre sip', modeTwo.includes('B,normal,mp_left_sip') && modeTwo.includes('right_trigger,normal,mp_center_sip'), modeTwo)
    check(
      'mode 1 is the same, line for line',
      text.includes('Profile Name,,A pie\nDos_modos.csv\nXBox Outputs,Function,usb\nincrement_mode,normal,mp_center_puff\nA,normal,mp_left_sip\n'),
      text,
    )
    check('the mode that was added and removed leaves nothing in the file', !text.includes('Menu'), text)

    await checkCleanup(ctx)
    u.closeWindow()
    const finalOutput = await waitForExit(10000)
    check('closing the window without changes ends the app cleanly (code 0)', finalOutput !== null && finalOutput.code === 0, finalOutput ? `code ${finalOutput.code}` : 'still alive after 10 s')
  })

  // The same folders in a new execution: the edit of mode 2 is still there.
  await execution('the edit of mode 2 survives a restart', { simulated: true, profiles, data }, async () => {
    const ctx = await prepare()
    const u = ctx.util
    const { click, until } = u
    await openStandaloneProfile(u, 'Dos modos')
    await until(() => document.querySelectorAll('[role=tablist][aria-label="Modos"] [role=tab]').length === 2)
    await click(tab, 2)
    await until(() => document.querySelector('[role=tab][aria-selected="true"]')?.textContent.includes('Conducir'))
    check('reopened, mode 2 has B on the left sip', (await cell(u, gesture))?.startsWith('B') === true, String(await cell(u, gesture)))
    check('and there is nothing unsaved', !(await u.profileState()).includes('Cambios sin guardar'), await u.profileState())
    await checkCleanup(ctx)
    u.closeWindow()
    const finalOutput = await waitForExit(10000)
    check('closing the window ends the app cleanly (code 0)', finalOutput !== null && finalOutput.code === 0, finalOutput ? `code ${finalOutput.code}` : 'still alive after 10 s')
  })
}

/**
 * The review of the open profile, in the real window and with the real core (`--only review`):
 * - the counter next to the name of a new game's profile, at zero: the template (`sheetfile`'s `template.csv`) only has
 *   outputs our controller runs;
 * - adding an empty mode: mode 1 of the template changes mode (`increment_mode` on the side tube's sip),
 *   so mode 2 is reachable but has no way out (`mode_no_exit`): one serious finding, on mode 2;
 * - «Ir» on that finding, from mode 1: mode 2 is chosen and the focus goes to its drawing's title (a mode finding has no gesture);
 * - «+ Otra salida» on a gesture of mode 1 (the left hard sip, which does LT): two rows with one gesture (`gesture_twice`), a note;
 * - «Ir» on that note (a gesture's finding): with the mouthpiece drawing it opens the panel of the left tube, with the focus on
 *   it; with the Xbox drawing, the panel of the gesture's button;
 * - a note on a gesture's row (the «Nota» field of the button's panel), saving (the notice says how many serious findings
 *   are left), the note in column K of the CSV, and the note and the findings still there after a restart.
 */
async function reviewTest() {
  const profiles = newFolder('smoke-profiles-review')
  const data = newFolder('smoke-data-review')
  const { es } = await loadCatalogs(['es'])
  const NOTE = 'Smoke test note'
  const MODE = 'Revisión'
  // The findings as the panel writes them (the row is that of the file, with its header).
  const NO_EXIT = { severity: es.review.serious, where: es.review.inMode(2), what: es.findings.mode_no_exit.what }
  // The gesture given a second output, and that output (the template has the gesture on LT).
  const GESTURE = es.inputs.mp_left_sip
  const SECOND = 'RB'
  const same = (a, b) => a.severity === b.severity && a.where === b.where && a.what === b.what
  let game = null
  let output = null

  const COUNTER = (start) => [...document.querySelectorAll('header button')].find((b) => b.textContent.trim().startsWith(start)) ?? null
  const counter = (u) => u.inPage((start) => [...document.querySelectorAll('header button')].find((b) => b.textContent.trim().startsWith(start))?.textContent.trim() ?? null, 'Revisión:')
  const openPanel = async (u) => {
    if (await u.inPage(() => !!document.querySelector('#review-panel'))) return
    await u.click(COUNTER, 'Revisión:')
    await u.until(() => !!document.querySelector('#review-panel'))
  }
  /** What the panel lists: severity, where, what and why, and whether it has «Ir», one per finding. */
  const panelFindings = (u) =>
    u.inPage(() =>
      [...document.querySelectorAll('#review-panel li')].map((li) => {
        const spans = li.querySelectorAll('p:first-child > span')
        const ps = li.querySelectorAll('p')
        return {
          severity: spans[0]?.textContent.trim() ?? null,
          where: spans[1]?.textContent.trim() ?? null,
          what: ps[1]?.textContent.trim() ?? null,
          why: ps[2]?.textContent.trim() ?? null,
          goTo: [...li.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Ir'),
        }
      }),
    )
  const tabs = (u) =>
    u.inPage(() =>
      [...document.querySelectorAll('[role=tablist][aria-label="Modos"] [role=tab]')].map((t) => ({ text: t.textContent.replace(/\s+/g, ' ').trim(), selected: t.getAttribute('aria-selected') === 'true' })),
    )
  const tab = (n) => [...document.querySelectorAll('[role=tablist][aria-label="Modos"] [role=tab]')].find((t) => t.textContent.trim().startsWith(`Modo ${n}`)) ?? null
  const NOTE_FIELD = () => {
    const s = document.querySelector('section[aria-labelledby="output-detail"]')
    const label = s && [...s.querySelectorAll('label')].find((l) => l.textContent.trim() === 'Nota')
    return label ? document.getElementById(label.htmlFor) : null
  }
  const noteValue = (u) =>
    u.inPage(() => {
      const s = document.querySelector('section[aria-labelledby="output-detail"]')
      const label = s && [...s.querySelectorAll('label')].find((l) => l.textContent.trim() === 'Nota')
      return label ? (document.getElementById(label.htmlFor)?.value ?? null) : null
    })
  /** Opens the game's profile from «Juegos» (a new one the first time, the saved one afterwards). */
  const openGame = async (u) => {
    await u.click(u.button, 'Juegos', 'nav')
    await u.until(() => document.querySelector('h1')?.textContent === 'Juegos' && document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li[data-game]').length > 0)
    game ??= (await u.gamesNames())[0]
    await u.click(u.gameCard, game)
    await u.until(editorOf, game)
    await u.until((start) => [...document.querySelectorAll('header button')].some((b) => b.textContent.trim().startsWith(start)), 'Revisión:')
  }
  /** Opens the panel of `output` in the Xbox drawing of the chosen mode. */
  const openOutput = async (u, o) => {
    await showDrawing(u, 'xbox')
    await u.click(u.drawingOutput, o)
    await u.until(() => !!document.querySelector('section[aria-labelledby="output-detail"]'))
  }

  await execution('the review of a profile', { simulated: true, profiles, data }, async () => {
    const ctx = await prepare()
    const u = ctx.util
    const { click, button, until, inPage } = u

    // --- a new game's profile, made from the template: nothing to review
    await openGame(u)
    const before = await counter(u)
    await openPanel(u)
    const baseline = await panelFindings(u)
    info(`review of the new profile: ${before} — ${JSON.stringify(baseline)}`)
    check(
      "a new game's profile opens with «Revisión: sin avisos» and an empty panel (the template only has outputs the controller runs)",
      before === es.review.none && baseline.length === 0,
      `${before} — ${JSON.stringify(baseline)}`,
    )

    // --- a second mode, empty: reachable from mode 1, with no way out
    await click(button, es.editor.modes.add)
    await until(() => !!document.querySelector('[role=dialog] input'))
    await inPage(() => {
      const f = document.querySelector('[role=dialog] input')
      f.focus()
      f.select()
    })
    await u.cdp.send('Input.insertText', { text: MODE })
    await key(u, 'Enter')
    await until(() => document.querySelectorAll('[role=tablist][aria-label="Modos"] [role=tab]').length === 2)
    await until((b) => [...document.querySelectorAll('header button')].find((x) => x.textContent.trim().startsWith('Revisión:'))?.textContent.trim() !== b, before)
    const after = await counter(u)
    await openPanel(u)
    const added = await panelFindings(u)
    info(`review with the added mode: ${after} — ${JSON.stringify(added)}`)
    check(
      'adding an empty mode takes the counter to «Revisión: 1 aviso»: serious, on mode 2, no gesture there changes mode',
      after === es.review.count(1) && added.length === 1 && same(added[0], NO_EXIT) && added[0].goTo && added[0].why === es.findings.mode_no_exit.why,
      `${after} — ${JSON.stringify(added)}`,
    )
    const live = await inPage(() => document.querySelector('[data-review-live]')?.textContent.trim() ?? null)
    check('the live region next to the counter says the same', live === es.review.count(1), String(live))

    // --- «Ir» on the finding of mode 2, from mode 1
    await click(tab, 1)
    await until(() => document.querySelector('[role=tablist][aria-label="Modos"] [role=tab][aria-selected="true"]')?.textContent.trim().startsWith('Modo 1'))
    await click((i) => [...document.querySelectorAll('#review-panel li')][i]?.querySelector('button') ?? null, 0)
    await until(() => document.querySelector('[role=tablist][aria-label="Modos"] [role=tab][aria-selected="true"]')?.textContent.trim().startsWith('Modo 2'))
    const toTitle = await untilOptional(u, () => document.activeElement?.id === 'controller-title' || null, 5000)
    const t = await tabs(u)
    check(
      '«Ir» on it, from mode 1, chooses mode 2 and takes the focus to the title of its drawing (the finding is on no gesture)',
      t.length === 2 && !t[0].selected && t[1].selected && toTitle !== null,
      `${JSON.stringify(t)} · focus on #${await inPage(() => document.activeElement?.id || document.activeElement?.tagName)}`,
    )

    // --- «+ Otra salida» on a gesture of mode 1: the same gesture in two rows, a note
    await click(tab, 1)
    await until(() => document.querySelector('[role=tablist][aria-label="Modos"] [role=tab][aria-selected="true"]')?.textContent.trim().startsWith('Modo 1'))
    await openGesturePanel(u, GESTURE)
    await click(button, es.outputDetail.anotherOutputAria(GESTURE))
    await until((title) => document.querySelector('[role=dialog]')?.innerText.includes(title), es.outputSelector.addTitle(GESTURE))
    await click((s, o) => [...document.querySelectorAll(s)].find((b) => b.textContent.trim().split(/\s+/)[0] === o) ?? null, '[role=dialog] button', SECOND)
    await until(() => !document.querySelector('[role=dialog]'))
    await until((b) => [...document.querySelectorAll('header button')].find((x) => x.textContent.trim().startsWith('Revisión:'))?.textContent.trim() !== b, after)
    const twice = await counter(u)
    await openPanel(u)
    const both = await panelFindings(u)
    info(`review with a second output: ${twice} — ${JSON.stringify(both)}`)
    check(
      `«+ Otra salida» with ${SECOND} on «${GESTURE}» (it does LT) takes the counter to «Revisión: 2 avisos», and the new one is a note on mode 1: the gesture is in two rows`,
      twice === es.review.count(2) &&
        both.length === 2 &&
        same(both[0], NO_EXIT) &&
        both[1].severity === es.review.note &&
        both[1].where?.startsWith(`${es.review.inMode(1)}, `) === true &&
        both[1].what?.startsWith(`«${GESTURE}»`) === true &&
        both[1].why === es.findings.gesture_twice.why &&
        both[1].goTo,
      `${twice} — ${JSON.stringify(both)}`,
    )
    await u.capture('review-panel')

    // --- «Ir» on the finding of a gesture (the note on the left hard sip of mode 1), from mode 2
    await click(tab, 2)
    await until(() => document.querySelector('[role=tablist][aria-label="Modos"] [role=tab][aria-selected="true"]')?.textContent.trim().startsWith('Modo 2'))
    const GO = (i) => [...([...document.querySelectorAll('#review-panel li')][i]?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Ir') ?? null
    const goneTo = () =>
      inPage((gesture) => ({
        mode: document.querySelector('[role=tablist][aria-label="Modos"] [role=tab][aria-selected="true"]')?.textContent.trim().slice(0, 6) ?? null,
        focus: document.activeElement?.id || document.activeElement?.tagName || null,
        part: document.querySelector('#part-detail')?.textContent ?? null,
        listed: !!document.querySelector(`section[aria-labelledby="part-detail"] li[data-input-name="${gesture}"]`),
        // The drawing shown, by the map's name: the card's title is the same for both drawings (the owner, 2026-12-11).
        drawing: document.querySelector('[role=group][data-controller]')?.getAttribute('aria-label') ?? null,
        button: document.querySelector('#output-detail')?.textContent ?? null,
      }), GESTURE)
    // With the mouthpiece drawing: the panel of the left tube, with the gesture in it and the focus on its title.
    await showDrawing(u, 'mouthpiece')
    await openPanel(u)
    await click(GO, 1)
    await untilOptional(u, () => document.activeElement?.id === 'part-detail' || null, 5000)
    const toPart = await goneTo()
    check(
      `«Ir» on a gesture's finding, with the mouthpiece drawing: mode 1, the panel of «${es.editor.groups.left}» with «${GESTURE}» in it, and the focus on its title`,
      toPart.mode === 'Modo 1' && toPart.focus === 'part-detail' && toPart.part === es.editor.groups.left && toPart.listed,
      JSON.stringify(toPart),
    )
    // With the Xbox drawing: the panel of the gesture's button, with the focus on it. From mode 2 again, so that «Ir» has to move.
    await click(tab, 2)
    await until(() => document.querySelector('[role=tablist][aria-label="Modos"] [role=tab][aria-selected="true"]')?.textContent.trim().startsWith('Modo 2'))
    await showDrawing(u, 'xbox')
    await openPanel(u)
    await click(GO, 1)
    await untilOptional(u, () => document.activeElement?.id === 'output-detail' || null, 5000)
    const toButton = await goneTo()
    check(
      "«Ir» on a gesture's finding, with the Xbox drawing: mode 1, the panel of the gesture's button, with the focus on it",
      toButton.mode === 'Modo 1' && toButton.focus === 'output-detail' && toButton.drawing === es.xboxController.title,
      JSON.stringify(toButton),
    )

    // --- a note on a gesture of mode 1
    await click(tab, 1)
    await until(() => document.querySelector('[role=tablist][aria-label="Modos"] [role=tab][aria-selected="true"]')?.textContent.trim().startsWith('Modo 1'))
    output = await inPage(() => (document.querySelector('[data-output="B"]')?.getAttribute('data-status') !== 'free' ? 'B' : null) ?? [...document.querySelectorAll('svg[role=group] [data-output]')].find((z) => z.getAttribute('data-status') !== 'free')?.getAttribute('data-output') ?? null)
    info(`the note goes on a gesture of «${output}»`)
    await openOutput(u, output)
    await click(NOTE_FIELD)
    await u.cdp.send('Input.insertText', { text: NOTE })
    await key(u, 'Enter')
    await until(() => document.querySelector('section[aria-label="Estado del perfil"]')?.innerText.includes('Cambios sin guardar'))
    check('a note typed in «Nota» and Enter stays in the field, and the profile has unsaved changes', (await noteValue(u)) === NOTE, String(await noteValue(u)))

    // --- save (with the confirmation if it asks): the notice says how many serious findings are left
    await click(button, 'Guardar')
    const end = Date.now() + 15000
    while (Date.now() < end && !(await u.profileState()).includes('Todo guardado')) {
      if (await u.hasDialog()) await click(button, 'Sustituir', '[role=alertdialog]')
      await wait(150)
    }
    check('saving leaves «Todo guardado»', (await u.profileState()).includes('Todo guardado'), await u.profileState())
    const page = await u.textPage()
    check('the save notice adds that 1 serious finding is left', page.includes(es.review.savedWithSerious(1)), page.match(/La revisión aún[^\n]*/)?.[0] ?? 'not in the page')
    const files = readdirSync(profiles).filter((f) => f.toLowerCase().endsWith('.csv'))
    const text = files.length === 1 ? readFileSync(join(profiles, files[0]), 'utf8').replace(/\r\n/g, '\n') : ''
    const noted = text.split('\n').filter((l) => l.includes(NOTE))
    check(
      `the CSV has the note in column K of the «${output}» row, and the added mode`,
      noted.length === 1 && noted[0].split(',')[10] === NOTE && text.includes(`Profile Name,,${MODE}`),
      `${files.join(' · ')} — ${JSON.stringify(noted)}`,
    )

    await checkCleanup(ctx)
    u.closeWindow()
    const finalOutput = await waitForExit(10000)
    check('closing the window without changes ends the app cleanly (code 0)', finalOutput !== null && finalOutput.code === 0, finalOutput ? `code ${finalOutput.code}` : 'still alive after 10 s')
  })

  // The same folders in a new execution: the note and the findings are still there.
  await execution('the note survives a restart', { simulated: true, profiles, data }, async () => {
    const ctx = await prepare()
    const u = ctx.util
    await openGame(u)
    const after = await counter(u)
    check('reopened, the counter still says «Revisión: 2 avisos»', after === es.review.count(2), String(after))
    await openOutput(u, output)
    check(`reopened, the panel of «${output}» has the note`, (await noteValue(u)) === NOTE, String(await noteValue(u)))
    check('and there is nothing unsaved', !(await u.profileState()).includes('Cambios sin guardar'), await u.profileState())
    await checkCleanup(ctx)
    u.closeWindow()
    const finalOutput = await waitForExit(10000)
    check('closing the window ends the app cleanly (code 0)', finalOutput !== null && finalOutput.code === 0, finalOutput ? `code ${finalOutput.code}` : 'still alive after 10 s')
  })
}

// ---------------------------------------------------------------------------- the CSV sheet

/** The rows of the sheet on screen, as the grid shows them: the CSV row, the text of the cells A to L and the row's marks. */
const sheetRows = (u) =>
  u.inPage(() =>
    [...document.querySelectorAll('table[role=grid] tbody tr')].map((tr) => {
      const th = tr.querySelector('th[role=rowheader]')
      return {
        row: Number((th?.getAttribute('aria-label') ?? '').replace(/\D+/g, '')),
        cells: [...tr.querySelectorAll('td[role=gridcell]')].map((td) => td.textContent),
        notRun: !!th?.querySelector('[data-mark="not-run"]'),
        // What the row number's description says (its marks), as a screen reader reads it.
        described: (th?.getAttribute('aria-describedby') ?? '')
          .split(' ')
          .filter(Boolean)
          .map((id) => document.getElementById(id)?.textContent ?? '')
          .join(' | '),
      }
    }),
  )

/** The cell of CSV row `row`, column `col` (0 = A), in the grid on screen (a finder: it runs in the page). */
const sheetCell = (row, col) =>
  [...document.querySelectorAll('table[role=grid] tbody tr')].find((tr) => tr.querySelector('th[role=rowheader]')?.getAttribute('aria-label') === `Fila ${row}`)?.querySelectorAll('td[role=gridcell]')[col] ?? null

/** The texts of cells `col` and `col + 1` of rows `rows`, in the grid on screen (it runs in the page). */
const sheetBlock = (rows, col) =>
  rows.map((r) =>
    [...([...document.querySelectorAll('table[role=grid] tbody tr')].find((tr) => tr.querySelector('th[role=rowheader]')?.getAttribute('aria-label') === `Fila ${r}`)?.querySelectorAll('td[role=gridcell]') ?? [])]
      .slice(col, col + 2)
      .map((td) => td.textContent),
  )

/** The tabs of a tab list (`label`: «Hojas del perfil» for the sheet, «Modos» for the visual view): text, chosen, warning icon. */
const tabsOf = (u, label) =>
  u.inPage(
    (l) =>
      [...document.querySelectorAll(`[role=tablist][aria-label="${l}"] [role=tab]`)].map((t) => ({
        text: t.textContent.replace(/\s+/g, ' ').trim(),
        selected: t.getAttribute('aria-selected') === 'true',
        warning: !!t.querySelector('svg'),
      })),
    label,
  )

/** A real key with Ctrl held (Ctrl down, the key, Ctrl up), as a person types it. */
async function ctrlKey(u, letter) {
  const upper = letter.toUpperCase()
  const control = { key: 'Control', code: 'ControlLeft', windowsVirtualKeyCode: 17, modifiers: 2 }
  const base = { key: letter, code: `Key${upper}`, windowsVirtualKeyCode: upper.charCodeAt(0), modifiers: 2 }
  await u.cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...control })
  await u.cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
  await u.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
  await u.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...control, modifiers: 0 })
  await wait(120)
}

/**
 * The Windows clipboard, for the copy and paste step of `sheetTest`: read as text (`null` if it holds no text), written as
 * text, or emptied. Through PowerShell, with the text in an environment variable (never in the command line).
 */
const systemClipboard = {
  read() {
    const out = execFileSync(
      'powershell',
      ['-NoProfile', '-Command', '$t = Get-Clipboard -Raw; if ($null -eq $t) { [Console]::Out.Write("<none>") } else { [Console]::Out.Write("<text>" + $t) }'],
      { encoding: 'utf8', windowsHide: true, timeout: 20000 },
    )
    return out.startsWith('<text>') ? out.slice('<text>'.length) : null
  },
  write(text) {
    execFileSync('powershell', ['-NoProfile', '-Command', 'Set-Clipboard -Value $env:SMOKE_CLIPBOARD'], {
      env: { ...process.env, SMOKE_CLIPBOARD: text },
      windowsHide: true,
      timeout: 20000,
    })
  },
  clear() {
    execFileSync('powershell', ['-NoProfile', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::Clear()'], { windowsHide: true, timeout: 20000 })
  },
  /** Puts back what `read` gave before the test (text, or nothing: an image or other data cannot be put back). */
  restore(saved) {
    try {
      if (saved === null) this.clear()
      else this.write(saved)
    } catch (e) {
      info(`the clipboard could not be put back: ${e?.message ?? e}`)
    }
  },
}

/**
 * The «Hoja CSV» view of the Editor, in the real window and with the real core (`--only sheet`). A game's new profile (the
 * QuadStick template) is opened and:
 * - «Hoja CSV» shows its sheets as tabs, the grid with the columns A to L and what each one holds, the file name's cell locked,
 *   and none of the drawing; the choice is remembered (`localStorage['editor-surface']`);
 * - «Editar celda» opens the active cell with its text selected, and is off on the file name's cell;
 * - a cell changed in the sheet is seen in the mouthpiece drawing, and a gesture changed in the drawing is seen in the sheet;
 *   while the profile is tried, the row whose output the controller sends lights up;
 * - Ctrl+Z in the sheet undoes the drawing's change, and Ctrl+Z in the visual view undoes the sheet's (one history);
 * - «+ Otra salida» gives a gesture a second output: its card says both, and the sheet has the two rows;
 * - «Solo en este modo»: a setting added to mode 1 is its row in the sheet, and the sensitivity block says the mode changes it;
 * - an `ir_play` row typed in the sheet (the suggestions offer it marked «el mando no lo ejecuta») is marked as a row this
 *   controller doesn't run, and the visual view shows it among the lip's outputs with the same reason; with a second input it
 *   is a sequence, which the visual view lists among the rows it doesn't change, and its «Editar en la hoja» comes back to it;
 * - a mode added from the sheet and given the `bluetooth` channel there carries the warning on its tab, in the sheet and in the
 *   visual view, with the notice that the controller runs none of its rows;
 * - the clipboard, with the real keys in the real WebView2 (the only check of how it routes copy and paste: jsdom does not):
 *   Ctrl+C on a focused cell, with no text selected, puts its text on the Windows clipboard, and Ctrl+V of a 2 × 2 block put on
 *   the clipboard by this test changes the four cells in one edit, which one Ctrl+Z takes back. The clipboard's text is put
 *   back afterwards (if it held no text, an image say, it is left empty: that cannot be put back);
 * - «Descartar» at the end: the profile on the disk is byte for byte what it was when opened.
 */
async function sheetTest() {
  const profiles = newFolder('smoke-profiles-sheet')
  const data = newFolder('smoke-data-sheet')
  const { es } = await loadCatalogs(['es'])
  const PUFF = es.inputs.mp_center_puff
  const SIP = es.inputs.mp_center_sip
  const LIP = es.inputs.lip
  const BRIGHTNESS = es.sensitivity.prefs.brightness.name
  const MODE = 'BT'
  const PASTED = [
    ['smoke note 1', 'smoke-one'],
    ['smoke note 2', 'smoke-two'],
  ]
  // Column K (notes): the block goes to K and L of two rows.
  const K = 10
  // What the clipboard had before the test (`undefined`: it has not been touched).
  let savedClipboard

  await execution('the CSV sheet', { simulated: true, profiles, data }, async () => {
    const ctx = await prepare()
    const u = ctx.util
    const { click, button, until, inPage, capture } = u
    const notBusy = () => document.querySelector('table[role=grid]')?.getAttribute('aria-busy') === 'false'
    const cellText = (row, col) =>
      inPage(
        (r, c) =>
          [...document.querySelectorAll('table[role=grid] tbody tr')].find((tr) => tr.querySelector('th[role=rowheader]')?.getAttribute('aria-label') === `Fila ${r}`)?.querySelectorAll('td[role=gridcell]')[c]
            ?.textContent ?? null,
        row,
        col,
      )
    /** The first row of the sheet on screen whose cells (A to L) meet `pick`. */
    const findRow = async (pick) => (await sheetRows(u)).find((r) => pick(r.cells)) ?? null
    /** Clicks a cell (it takes the focus), waits for no edit under way, and starts editing it with Enter. */
    const startEditing = async (row, col) => {
      await press(sheetCell, row, col)
      await until(
        (r, c) => {
          const tr = [...document.querySelectorAll('table[role=grid] tbody tr')].find((x) => x.querySelector('th[role=rowheader]')?.getAttribute('aria-label') === `Fila ${r}`)
          return document.activeElement === tr?.querySelectorAll('td[role=gridcell]')[c] && document.querySelector('table[role=grid]')?.getAttribute('aria-busy') === 'false'
        },
        row,
        col,
      )
      await key(u, 'Enter')
      await until(() => document.activeElement?.getAttribute('role') === 'combobox')
    }
    /** Edits a cell: types `text` over what it had and commits it with `end` (Enter or Tab); waits for the core's answer. */
    const editCell = async (row, col, text, end = 'Enter') => {
      await startEditing(row, col)
      await u.cdp.send('Input.insertText', { text })
      await key(u, end)
      await until(notBusy)
      await until(
        (r, c, v) =>
          [...document.querySelectorAll('table[role=grid] tbody tr')].find((tr) => tr.querySelector('th[role=rowheader]')?.getAttribute('aria-label') === `Fila ${r}`)?.querySelectorAll('td[role=gridcell]')[c]
            ?.textContent === v,
        row,
        col,
        text,
      )
    }
    // A notice («Se ha deshecho el último cambio.», «Añadido …») is drawn over the bottom of the content for 8 s and covers what
    // is under it: it is closed before each click on the grid or its toolbar, as a person waits for it or closes it. The view
    // switch is at the top, never under it: it is pressed with the notice up (`toSurface` checks it the first time there is one).
    const closeNotices = async () => {
      while (await inPage(() => !!document.querySelector('[data-region="notices"] button[aria-label="Cerrar el aviso"]'))) {
        await click(button, 'Cerrar el aviso', '[data-region="notices"]')
        await wait(150)
      }
    }
    const press = async (find, ...args) => {
      await closeNotices()
      await click(find, ...args)
    }
    let switchWithNotice = false
    const toSurface = async (name) => {
      const under = await inPage((n) => {
        if (!document.querySelector('[data-region="notices"] p')) return null
        const b = [...document.querySelectorAll('[role=group][aria-label="Cómo se ve el perfil"] button')].find((x) => x.textContent.trim() === n)
        if (!b) return null
        // Brought into view as `click` does (the grid may have scrolled the editor down).
        b.scrollIntoView({ block: 'center' })
        const r = b.getBoundingClientRect()
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        return b.contains(hit) ? '' : (hit?.outerHTML.slice(0, 160) ?? 'nothing')
      }, name)
      if (under !== null && !switchWithNotice) {
        switchWithNotice = true
        check('with a notice up, the «Visual | Hoja CSV» switch is not under it: it is pressed as it is', under === '', under)
      }
      await click(button, name)
      const arrived = (sheet) => (sheet ? !!document.querySelector('table[role=grid]') && !document.querySelector('#controller-title') : !document.querySelector('table[role=grid]') && !!document.querySelector('#controller-title'))
      if (await untilOptional(u, arrived, 8000, name === 'Hoja CSV')) return
      const state = await inPage(() => ({
        buttons: [...document.querySelectorAll('[role=group][aria-label="Cómo se ve el perfil"] button')].map((b) => `${b.textContent.trim()}=${b.getAttribute('aria-pressed')}`),
        grid: !!document.querySelector('table[role=grid]'),
        title: !!document.querySelector('#controller-title'),
        focus: `${document.activeElement?.tagName} ${document.activeElement?.getAttribute('aria-label') ?? ''}`,
        dialog: document.querySelector('[role=dialog],[role=alertdialog]')?.innerText.slice(0, 200) ?? null,
        notice: document.querySelector('[data-region="notices"]')?.innerText ?? null,
      }))
      await capture(`sheet-stuck-${name === 'Hoja CSV' ? 'sheet' : 'visual'}`)
      throw new Error(`«${name}» did not switch the view: ${JSON.stringify(state)}`)
    }
    const sheetTab = (n) => [...document.querySelectorAll('[role=tablist][aria-label="Hojas del perfil"] [role=tab]')].find((t) => t.textContent.trim().startsWith(`Modo ${n}`)) ?? null
    const cardOf = async (name) => {
      await showDrawing(u, 'mouthpiece')
      return gestureOnCard(u, name)
    }

    // --- a game's new profile, on the visual view
    await press(button, 'Juegos', 'nav')
    await until(() => document.querySelector('h1')?.textContent === 'Juegos' && document.querySelectorAll('ul[aria-label="Juegos y perfiles"] li[data-game]').length > 0)
    const game = (await u.gamesNames())[0]
    await press(u.gameCard, game)
    await until(editorOf, game)
    const files = readdirSync(profiles).filter((f) => f.toLowerCase().endsWith('.csv'))
    const file = files.length === 1 ? join(profiles, files[0]) : null
    const opened = file ? readFileSync(file) : null
    info(`the profile of «${game}»: ${files.join(' · ')}`)
    const before = await inPage(() => ({
      buttons: [...document.querySelectorAll('[role=group][aria-label="Cómo se ve el perfil"] button')].map((b) => `${b.textContent.trim()}=${b.getAttribute('aria-pressed')}`),
      remembered: localStorage.getItem('editor-surface'),
    }))
    check(
      'the editor opens on «Visual», with the «Visual | Hoja CSV» switch beside the name',
      JSON.stringify(before.buttons) === JSON.stringify(['Visual=true', 'Hoja CSV=false']) && before.remembered !== 'sheet',
      JSON.stringify(before),
    )

    // --- «Hoja CSV»: the sheets as tabs, the grid, and none of the drawing
    await toSurface('Hoja CSV')
    const shown = await inPage(() => {
      const grid = document.querySelector('table[role=grid]')
      return {
        grid: grid.getAttribute('aria-label'),
        heads: [...grid.querySelectorAll('thead tr')].map((tr) => [...tr.querySelectorAll('th')].map((th) => th.textContent.trim())),
        locked: [...grid.querySelectorAll('td[aria-readonly="true"]')].map((td) => td.getAttribute('aria-label')),
        drawing: !!document.querySelector('#controller-title, [data-region="device-map"]'),
        live: document.body.innerText.includes('Presión en vivo'),
        remembered: localStorage.getItem('editor-surface'),
      }
    })
    const tabsShown = await tabsOf(u, 'Hojas del perfil')
    check(
      "«Hoja CSV» shows the profile's sheets as tabs, mode 1 chosen, and its grid",
      tabsShown.length >= 1 && tabsShown[0].selected && tabsShown[0].text.startsWith('Modo 1') && !!shown.grid?.startsWith('Filas de Modo 1'),
      `${JSON.stringify(tabsShown)} · ${shown.grid}`,
    )
    check(
      'the grid has the columns A to L and, under them, what each one holds',
      JSON.stringify(shown.heads[0]) === JSON.stringify(['Fila', ...'ABCDEFGHIJKL']) &&
        JSON.stringify(shown.heads[1]) === JSON.stringify(['Salida', 'Función', 'Entradas', 'Notas', 'Acción']),
      JSON.stringify(shown.heads),
    )
    check(
      "the file name's cell is the only one locked (column A), and there is no drawing nor live pressure",
      shown.locked.length === 1 && /^A\d+: .+\.csv, de solo lectura$/.test(shown.locked[0]) && !shown.drawing && !shown.live,
      JSON.stringify(shown),
    )
    check('the choice is remembered on this PC (localStorage «editor-surface» = sheet)', shown.remembered === 'sheet', String(shown.remembered))
    await capture('sheet-mode-1')

    // --- sheet → visual: the centre hard puff's output, changed in its cell
    const puffRow = await findRow((c) => c[2] === 'mp_center_puff')
    const sipRow = await findRow((c) => c[2] === 'mp_center_sip')
    info(`centre hard puff: ${JSON.stringify(puffRow?.cells.slice(0, 3))} on row ${puffRow?.row}; centre hard sip: ${JSON.stringify(sipRow?.cells.slice(0, 3))} on row ${sipRow?.row}`)
    if (!puffRow || !sipRow) throw new Error('the template has no centre hard puff or sip row')
    const puffOutput = puffRow.cells[0]
    const sipOutput = sipRow.cells[0]

    // «Editar celda», for who can't double-click or press a key: the active cell opens, as with F2. Off on the file name's.
    const EDIT = es.sheet.toolbar.editCell
    const offOf = (name) => [...document.querySelectorAll('#sheet-panel button')].find((b) => b.textContent.trim() === name)?.getAttribute('aria-disabled') ?? 'false'
    await press(sheetCell, puffRow.row, 0)
    await until(() => document.activeElement?.getAttribute('role') === 'gridcell')
    const onCell = await inPage(offOf, EDIT)
    await press(button, EDIT)
    const inField = await untilOptional(
      u,
      () => {
        const field = document.activeElement
        return field?.getAttribute('role') === 'combobox' ? { name: field.getAttribute('aria-label'), value: field.value, selected: field.value.slice(field.selectionStart, field.selectionEnd) } : null
      },
      5000,
    )
    check(
      `«${EDIT}» opens the active cell (A${puffRow.row}) with its text selected`,
      onCell === 'false' && inField?.name === es.sheet.grid.editLabel('A', puffRow.row) && inField.value === puffOutput && inField.selected === puffOutput,
      JSON.stringify(inField),
    )
    await key(u, 'Escape')
    await until(() => !document.querySelector('table[role=grid] input'))
    const fileNameRow = Number(/^A(\d+)/.exec(shown.locked[0])?.[1])
    await press(sheetCell, fileNameRow, 0)
    await until(() => document.activeElement?.getAttribute('aria-readonly') === 'true')
    const onFileName = await inPage(offOf, EDIT)
    check(`and it is off on the file name's cell (A${fileNameRow})`, onFileName === 'true', onFileName)

    await editCell(puffRow.row, 0, 'Y')
    check(`typing Y in A${puffRow.row} (the centre hard puff) leaves it there, with unsaved changes`, (await u.profileState()).includes('Cambios sin guardar'), await u.profileState())
    // The first edit tries the profile on the controller, whose demo signal puffs the centre tube and sips the left one: the
    // row whose output it is sending lights up.
    const lit = await untilOptional(u, () => [...document.querySelectorAll('table[role=grid] tbody th [data-mark="live"]')].map((m) => m.closest('th').getAttribute('aria-label')), 15000)
    check('while the profile is tried, a row whose output the controller sends lights up (green, with its mark)', lit !== null, JSON.stringify(lit))
    await toSurface('Visual')
    const seen = await cardOf(PUFF)
    check(`and the visual view sees it: «${PUFF}» does Y on its card`, seen?.startsWith('Y') === true, String(seen))

    // --- visual → sheet: the centre hard sip changed with clicks
    await closeNotices()
    await openGesturePanel(u, SIP)
    await press(panelOutput, SIP)
    await until(() => !!document.querySelector('[role=dialog]'))
    await press(button, 'Botones', '[role=dialog]')
    await press((s) => [...document.querySelectorAll(s)].find((b) => b.textContent.trim().split(/\s+/)[0] === 'B') ?? null, '[role=dialog] button')
    await until(() => !document.querySelector('[role=dialog]'))
    await until((n) => document.querySelector(`[data-region="device-map"] button[data-gesture-name="${n}"] span.ml-auto`)?.textContent.trim().startsWith('B'), SIP)
    await toSurface('Hoja CSV')
    check(`choosing B for «${SIP}» in the drawing writes B in A${sipRow.row} of the sheet`, (await cellText(sipRow.row, 0)) === 'B', String(await cellText(sipRow.row, 0)))

    // --- Ctrl+Z from both views: one history
    await press(sheetCell, puffRow.row, 1)
    await until(() => document.activeElement?.getAttribute('role') === 'gridcell')
    await ctrlKey(u, 'z')
    await untilOptional(u, (r, v) => document.querySelector('table[role=grid]')?.getAttribute('aria-busy') === 'false' && [...document.querySelectorAll('table[role=grid] tbody tr')].find((tr) => tr.querySelector('th')?.getAttribute('aria-label') === `Fila ${r}`)?.querySelector('td')?.textContent === v, 5000, sipRow.row, sipOutput)
    const undoneSip = await cellText(sipRow.row, 0)
    const keptPuff = await cellText(puffRow.row, 0)
    check(
      `Ctrl+Z in the sheet undoes the drawing's change: A${sipRow.row} is ${sipOutput} again, and A${puffRow.row} keeps the sheet's Y`,
      undoneSip === sipOutput && keptPuff === 'Y',
      `A${sipRow.row} = ${undoneSip}, A${puffRow.row} = ${keptPuff}`,
    )
    await toSurface('Visual')
    await showDrawing(u, 'mouthpiece')
    await ctrlKey(u, 'z')
    await untilOptional(u, (n, v) => document.querySelector(`[data-region="device-map"] button[data-gesture-name="${n}"] span.ml-auto`)?.textContent.trim().startsWith(v) || null, 5000, PUFF, puffOutput)
    const undonePuff = await cardOf(PUFF)
    check(`Ctrl+Z in the visual view undoes the sheet's change: «${PUFF}» does ${puffOutput} again`, undonePuff?.startsWith(puffOutput) === true, String(undonePuff))

    // --- «+ Otra salida»: a second output for the centre hard puff
    await closeNotices()
    await openGesturePanel(u, PUFF)
    await press(button, es.outputDetail.anotherOutputAria(PUFF))
    await until((title) => document.querySelector('[role=dialog]')?.innerText.includes(title), es.outputSelector.addTitle(PUFF))
    await press((s) => [...document.querySelectorAll(s)].find((b) => b.textContent.trim().split(/\s+/)[0] === 'LB') ?? null, '[role=dialog] button')
    await until(() => !document.querySelector('[role=dialog]'))
    await until((n) => document.querySelector(`[data-region="device-map"] button[data-gesture-name="${n}"] span.ml-auto`)?.textContent.includes('LB'), PUFF)
    const card = await gestureOnCard(u, PUFF)
    const removes = await inPage((n) => document.querySelectorAll(`section[aria-labelledby="part-detail"] li[data-input-name="${n}"] button[aria-label^="Quitar"]`).length, PUFF)
    check(`«+ Otra salida» with LB: the card of «${PUFF}» says «${puffOutput} · LB» and its panel lists two outputs, each with «Quitar»`, card === `${puffOutput} · LB` && removes === 2, `${card} · ${removes} «Quitar»`)
    await capture('sheet-two-outputs-visual')
    await toSurface('Hoja CSV')
    const two = (await sheetRows(u)).filter((r) => r.cells[2] === 'mp_center_puff')
    check(
      'and the sheet has the two rows of that gesture, the new one right after the first, with the CSV name of LB (left_bumper)',
      two.length === 2 && two[0].cells[0] === puffOutput && two[1].cells[0] === 'left_bumper' && two[1].row === two[0].row + 1,
      JSON.stringify(two.map((r) => [r.row, ...r.cells.slice(0, 3)])),
    )

    // --- «Solo en este modo»: the brightness of mode 1
    await toSurface('Visual')
    await press(button, es.modeSettings.addAria(1))
    await until(() => document.activeElement instanceof HTMLSelectElement)
    // A native list: it is chosen as the list itself does it (its value and a `change`), not with clicks on its pop-up.
    await inPage((name) => {
      const select = document.activeElement
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, name)
      select.dispatchEvent(new Event('change', { bubbles: true }))
    }, 'brightness')
    await press(button, es.modeSettings.confirmAddAria(1))
    await until((title) => document.activeElement instanceof HTMLInputElement && document.activeElement.closest('section')?.querySelector('h2')?.textContent === title, es.modeSettings.title)
    await inPage(() => document.activeElement.select())
    await u.cdp.send('Input.insertText', { text: '50' })
    await key(u, 'Enter')
    const settingBlock = await untilOptional(
      u,
      (title, label) => {
        const s = [...document.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent === title)
        const field = s && [...s.querySelectorAll('input')].find((i) => document.querySelector(`label[for="${i.id}"]`)?.textContent.trim() === label)
        return field && field.value === '50' ? s.innerText.replace(/\s+/g, ' ').trim() : null
      },
      8000,
      es.modeSettings.title,
      BRIGHTNESS,
    )
    const note = await untilOptional(u, () => document.body.innerText.match(/En el modo 1 vale [^.\n]*\./)?.[0] ?? null, 5000)
    check(
      `«Añadir ajuste» in mode 1 with «${BRIGHTNESS}» and 50: the «Solo en este modo» block shows it, with the rest of the profile's value`,
      settingBlock !== null && settingBlock.includes(BRIGHTNESS) && settingBlock.includes('en el resto del perfil:'),
      String(settingBlock),
    )
    check('and the sensitivity block says mode 1 changes it: «En el modo 1 vale 50.»', note !== null && /^En el modo 1 vale 50\D/.test(note), String(note))
    await capture('sheet-mode-setting-visual')
    await toSurface('Hoja CSV')
    const setting = await findRow((c) => c[0] === 'brightness')
    check('the sheet has its row in mode 1: brightness,,50', setting !== null && setting.cells[1] === '' && setting.cells[2] === '50', JSON.stringify(setting))

    // --- an `ir_play` row typed in the sheet: marked as a row this controller doesn't run
    const pair = (await sheetRows(u)).filter((r) => r.cells[2] === 'mp_center_puff')
    const below = pair[pair.length - 1].row
    await press(sheetCell, below, 0)
    await until(() => document.activeElement?.getAttribute('role') === 'gridcell')
    await press(button, 'Insertar fila')
    await until(notBusy)
    const added = below + 1
    const empty = (await sheetRows(u)).find((r) => r.row === added)
    check(`«Insertar fila» on row ${below} adds an empty row ${added} under it`, !!empty && empty.cells.every((c) => c === ''), JSON.stringify(empty))
    await startEditing(added, 0)
    await u.cdp.send('Input.insertText', { text: 'ir_p' })
    const offered = await untilOptional(
      u,
      () => [...document.querySelectorAll('[role=listbox] [role=option]')].map((o) => o.textContent.replace(/\s+/g, ' ').trim()).filter((o) => o.startsWith('ir_play')),
      5000,
    )
    check('typing «ir_p» in column A offers ir_play, marked «el mando no lo ejecuta»', offered?.length === 1 && offered[0].endsWith('el mando no lo ejecuta'), JSON.stringify(offered))
    // Taken without `capture`, which takes the focus away first: that would end the edit with «ir_p» in the cell.
    const shot = await u.cdp.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(ARGS.captures, 'sheet-suggestions.png'), Buffer.from(shot.data, 'base64'))
    info('capture sheet-suggestions.png')
    await u.cdp.send('Input.insertText', { text: 'lay' })
    await key(u, 'Tab')
    await until(notBusy)
    await editCell(added, 1, 'normal', 'Tab')
    await editCell(added, 2, 'lip')
    const ir = (await sheetRows(u)).find((r) => r.row === added)
    check(
      `the row ir_play,normal,lip typed in row ${added} is marked as a row the controller doesn't run, saying why`,
      !!ir && ir.cells.slice(0, 3).join(',') === 'ir_play,normal,lip' && ir.notRun && ir.described.startsWith('El mando no ejecuta esta fila:'),
      JSON.stringify(ir),
    )
    const legend = await inPage((text) => {
      const p = [...document.querySelectorAll('#sheet-panel p')].find((x) => x.textContent.trim() === text)
      const grid = document.querySelector('table[role=grid]')
      return p && grid ? { bottom: Math.round(p.getBoundingClientRect().bottom), grid: Math.round(grid.getBoundingClientRect().top) } : null
    }, es.sheet.marks.legendNotRun)
    check(`and the legend «${es.sheet.marks.legendNotRun}» is above the grid`, legend !== null && legend.bottom <= legend.grid, JSON.stringify(legend))
    await capture('sheet-not-run-row')
    // In the visual view the row is one of the lip's (an editable row: its input is a gesture alone), with the same reason.
    const lipRows = (n) =>
      [...document.querySelectorAll(`section[aria-labelledby="part-detail"] li[data-input-name="${n}"]`)].map((li) => li.innerText.replace(/\s+/g, ' ').trim())
    await toSurface('Visual')
    await closeNotices()
    await openGesturePanel(u, LIP)
    const onLip = await untilOptional(u, (n, why) => [...document.querySelectorAll(`section[aria-labelledby="part-detail"] li[data-input-name="${n}"]`)].some((li) => li.innerText.toLowerCase().includes(why.toLowerCase())) || null, 5000, LIP, es.rowReasons.unsupported_output)
    check(
      `and in the visual view the panel of «${LIP}» shows it among the lip's outputs, with the same reason («${es.rowReasons.unsupported_output}»)`,
      onLip !== null,
      JSON.stringify(await inPage(lipRows, LIP)),
    )
    // With a second input in D the row is a sequence, which the visual view doesn't change: it goes to «Filas que esta versión no
    // cambia», and its «Editar en la hoja» opens the sheet with the focus on it.
    await toSurface('Hoja CSV')
    await editCell(added, 3, 'mp_center_puff')
    await toSurface('Visual')
    const editInSheet = es.fixedRows.editInSheetAria(added)
    const listed = await untilOptional(u, (n) => [...document.querySelectorAll('section[aria-labelledby="fixed-rows"] button')].some((b) => b.getAttribute('aria-label') === n) || null, 5000, editInSheet)
    check(
      `with mp_center_puff in D${added} the row is a sequence: the visual view lists it among the rows it doesn't change, with «${editInSheet}»`,
      listed !== null,
      String(await inPage(() => document.querySelector('section[aria-labelledby="fixed-rows"]')?.innerText.replace(/\s+/g, ' ') ?? 'no such list')),
    )
    if (listed) {
      await press(button, editInSheet)
      await until(() => !!document.querySelector('table[role=grid]'))
      const at = await untilOptional(u, (n) => (document.activeElement?.closest('tr')?.querySelector('th[role=rowheader]')?.getAttribute('aria-label') === `Fila ${n}` ? n : null), 5000, added)
      check(`and «${editInSheet}» opens the sheet with the focus on that row`, at === added, String(await inPage(() => `${document.activeElement?.tagName} ${document.activeElement?.getAttribute('aria-label') ?? ''}`)))
    } else await toSurface('Hoja CSV')

    // --- a mode added from the sheet and given the `bluetooth` channel in it
    await press(button, es.editor.modes.add)
    await until(() => !!document.querySelector('[role=dialog] input'))
    await inPage(() => {
      const f = document.querySelector('[role=dialog] input')
      f.focus()
      f.select()
    })
    await u.cdp.send('Input.insertText', { text: MODE })
    await key(u, 'Enter')
    await until(() => !document.querySelector('[role=dialog]'))
    await until((n) => document.querySelector('[role=tablist][aria-label="Hojas del perfil"] [role=tab][aria-selected="true"]')?.textContent.includes(n), MODE)
    await until(notBusy)
    info(`mode 2 of the sheet: ${JSON.stringify((await sheetRows(u)).map((r) => [r.row, ...r.cells.slice(0, 3)]))}`)
    const channel = await findRow((c) => c[2] === 'usb')
    if (!channel) throw new Error('the added mode has no channel cell')
    await editCell(channel.row, 2, 'bluetooth')
    const tabsBt = await tabsOf(u, 'Hojas del perfil')
    const btTab = tabsBt.find((t) => t.text.includes(MODE))
    const notice = await inPage(() => document.querySelector('#sheet-panel')?.innerText.replace(/\s+/g, ' ').match(/Su canal es «bluetooth», no usb ni both[^.]*\./)?.[0] ?? null)
    check(
      `writing bluetooth in C${channel.row} (the channel of mode 2) marks its tab with the warning, as the visual tabs do`,
      !!btTab && btTab.selected && btTab.warning && btTab.text.includes(es.editor.modes.warning) && !tabsBt[0].warning,
      JSON.stringify(tabsBt),
    )
    check('and the sheet says the controller runs none of its rows', notice !== null && notice.includes('no ejecuta ninguna de sus filas'), String(notice))
    await capture('sheet-bluetooth-mode')
    await toSurface('Visual')
    const visualTabs = await tabsOf(u, 'Modos')
    check(
      'the visual view shows mode 2 with the same warning on its tab, and the same notice',
      visualTabs.length === 2 && visualTabs[1].selected && visualTabs[1].warning && !visualTabs[0].warning && (await u.textPage()).includes('Su canal es «bluetooth», no usb ni both'),
      JSON.stringify(visualTabs),
    )

    // --- the clipboard, with the real keys
    await toSurface('Hoja CSV')
    await press(sheetTab, 1)
    await until(() => document.querySelector('[role=tablist][aria-label="Hojas del perfil"] [role=tab][aria-selected="true"]')?.textContent.trim().startsWith('Modo 1'))
    await until(notBusy)
    const source = await findRow((c) => c[2] === 'mp_center_puff')
    savedClipboard = systemClipboard.read()
    systemClipboard.write('smoke-sentinel')
    await press(sheetCell, source.row, 0)
    await until(() => document.activeElement?.getAttribute('role') === 'gridcell')
    await ctrlKey(u, 'c')
    let copied = null
    for (const end = Date.now() + 3000; Date.now() < end; await wait(200)) {
      copied = systemClipboard.read()
      if (copied !== 'smoke-sentinel') break
    }
    check(`Ctrl+C on A${source.row}, with the focus on the cell and no text selected, puts «${source.cells[0]}» on the Windows clipboard`, copied === source.cells[0], JSON.stringify(copied))

    const rows = await sheetRows(u)
    const at = rows.findIndex((r) => r.cells[0] === 'dpad_N')
    if (at < 0 || !rows[at + 1]) throw new Error('the template has no dpad_N row with another under it')
    const target = [rows[at].row, rows[at + 1].row]
    const was = await inPage(sheetBlock, target, K)
    systemClipboard.write(PASTED.map((r) => r.join('\t')).join('\r\n'))
    await press(sheetCell, target[0], K)
    await until(() => document.activeElement?.getAttribute('role') === 'gridcell')
    u.clearCommands()
    await ctrlKey(u, 'v')
    const pasted = await untilOptional(
      u,
      (rs, k, want) => {
        const got = rs.map((r) =>
          [...([...document.querySelectorAll('table[role=grid] tbody tr')].find((tr) => tr.querySelector('th[role=rowheader]')?.getAttribute('aria-label') === `Fila ${r}`)?.querySelectorAll('td[role=gridcell]') ?? [])]
            .slice(k, k + 2)
            .map((td) => td.textContent),
        )
        return JSON.stringify(got) === JSON.stringify(want) && document.querySelector('table[role=grid]')?.getAttribute('aria-busy') === 'false' ? got : null
      },
      5000,
      target,
      K,
      PASTED,
    )
    const sheetEdits = u.commands().filter((c) => c === 'edit_sheet').length
    check(
      `Ctrl+V of a 2 × 2 block from the Windows clipboard on K${target[0]} fills K${target[0]}:L${target[1]} in one edit (one edit_sheet)`,
      pasted !== null && sheetEdits === 1,
      `${JSON.stringify(pasted ?? (await inPage(sheetBlock, target, K)))} · commands: ${u.commands().join(', ')}`,
    )
    await capture('sheet-pasted')
    await ctrlKey(u, 'z')
    const back = await untilOptional(u, (rs, k, want) => {
      const got = rs.map((r) =>
        [...([...document.querySelectorAll('table[role=grid] tbody tr')].find((tr) => tr.querySelector('th[role=rowheader]')?.getAttribute('aria-label') === `Fila ${r}`)?.querySelectorAll('td[role=gridcell]') ?? [])]
          .slice(k, k + 2)
          .map((td) => td.textContent),
      )
      return JSON.stringify(got) === JSON.stringify(want) ? got : null
    }, 5000, target, K, was)
    check('and one Ctrl+Z takes the four cells back', back !== null, JSON.stringify(await inPage(sheetBlock, target, K)))
    systemClipboard.restore(savedClipboard)
    savedClipboard = undefined

    // --- «Descartar»: nothing of this is left
    await press(button, 'Descartar')
    await until(() => document.querySelector('[role=alertdialog]')?.innerText.includes('¿Descartar los cambios sin guardar?'))
    await press(button, 'Descartar los cambios', '[role=alertdialog]')
    await until(() => !(document.querySelector('section[aria-label="Estado del perfil"]')?.innerText ?? '').includes('Cambios sin guardar'))
    const tabsAfter = await tabsOf(u, 'Hojas del perfil')
    check(
      '«Descartar» leaves no unsaved changes and one mode again',
      !(await u.profileState()).includes('Cambios sin guardar') && tabsAfter.filter((t) => t.text.startsWith('Modo')).length === 1,
      `${await u.profileState()} · ${JSON.stringify(tabsAfter)}`,
    )
    check('and the profile on the disk is byte for byte what it was when opened', file !== null && opened !== null && Buffer.compare(readFileSync(file), opened) === 0, file ?? 'no profile file')

    await checkCleanup(ctx)
    u.closeWindow()
    const finalOutput = await waitForExit(10000)
    check('closing the window without changes ends the app cleanly (code 0)', finalOutput !== null && finalOutput.code === 0, finalOutput ? `code ${finalOutput.code}` : 'still alive after 10 s')
  })
  // If the walkthrough stopped halfway through the clipboard step, its text is put back here.
  if (savedClipboard !== undefined) systemClipboard.restore(savedClipboard)
}

// ---------------------------------------------------------------------------- run

await run()
