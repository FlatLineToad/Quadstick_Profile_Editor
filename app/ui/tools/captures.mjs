// Captures of the mock: a 1100 x 760 PNG per screen, state and theme (light and dark), and the
// editor also at 900 x 600, the smallest window of the app.
//
// Opens Edge without a window and drives it through the DevTools protocol: real mouse clicks on the
// demo, as someone with the controller would. With `npm run dev` running:
//
//   node tools/captures.mjs http://localhost:5173/?demo <output folder>
//
// The output folder must not be the repository. Another browser: NAVEGADOR variable (path to the .exe
// of Chrome or Edge).
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const URL_APP = process.argv[2] ?? 'http://localhost:5173/?demo'
const OUTPUT = process.argv[3]
if (!OUTPUT) {
  console.error('usage: node tools/captures.mjs <url> <output folder>')
  process.exit(2)
}
const EDGE = process.env.BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const PORT = 9339
mkdirSync(OUTPUT, { recursive: true })

const profile = join(tmpdir(), `edge-captures-${Date.now()}`)
const edge = spawn(EDGE, [
  '--headless=new',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  '--window-size=1100,760',
  '--no-first-run',
  '--disable-extensions',
  'about:blank',
])
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function connect() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
      const page = list.find((t) => t.type === 'page')
      if (page) return page.webSocketDebuggerUrl
    } catch {}
    await wait(200)
  }
  throw new Error('Edge does not answer')
}

let ws = null
let id = 0
const pending = new Map()
const receive = (m) => {
  const d = JSON.parse(m.data)
  if (d.id && pending.has(d.id)) {
    const { res, rej } = pending.get(d.id)
    pending.delete(d.id)
    if (d.error) rej(new Error(JSON.stringify(d.error)))
    else res(d.result)
  }
}
const cdp = (method, params = {}) =>
  new Promise((res, rej) => {
    const n = ++id
    pending.set(n, { res, rej })
    ws.send(JSON.stringify({ id: n, method, params }))
  })

async function evaluate(expr) {
  const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + expr)
  return r.result.value
}

/** Waits until `expr` is true. */
async function until(expr, ms = 5000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await evaluate(expr)) return
    await wait(100)
  }
  throw new Error(`did not arrive: ${expr}`)
}

/** Real mouse click (press and release) at the centre of the element that `find` returns. */
async function click(find) {
  const r = await evaluate(`(() => { const el = (${find})(); if (!el) return null; el.scrollIntoView({block:'center'}); const b = el.getBoundingClientRect(); return [b.x + b.width/2, b.y + b.height/2] })()`)
  if (!r) throw new Error(`not found: ${find}`)
  const [x, y] = r
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  await wait(250)
}

const button = (text, inside = 'document') =>
  `() => [...${inside}.querySelectorAll('button,[role=tab]')].find(b => b.textContent.trim() === ${JSON.stringify(text)} || b.getAttribute('aria-label') === ${JSON.stringify(text)})`
const buttonStartingWith = (text, inside = 'document') =>
  `() => [...${inside}.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)}))`
const nav = (text) => button(text, "document.querySelector('nav')")
const dialog = "document.querySelector('[role=dialog],[role=alertdialog]')"

async function capture(name) {
  await evaluate(`document.activeElement && document.activeElement.blur && document.activeElement.blur()`)
  await wait(300)
  const r = await cdp('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(OUTPUT, `${name}.png`), Buffer.from(r.data, 'base64'))
  console.log('capture', name)
}

async function open(theme) {
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] })
  await cdp('Page.navigate', { url: URL_APP })
  await until(`!!document.querySelector('nav') && document.body.textContent.includes('Mando conectado')`)
}

/**
 * Waits until the covers that are visible are loaded: at least one, all complete and the same number half a second later.
 * How many are requested depends on how many cards fit in the window (`Cover.tsx` requests them when seen), not on the data.
 */
async function coversLoaded() {
  const lists = `(() => { const c = [...document.querySelectorAll('img[data-cover]')]; return c.length > 0 && c.every((i) => i.complete && i.naturalWidth > 0) ? c.length : 0 })()`
  const end = Date.now() + 5000
  while (Date.now() < end) {
    const n = await evaluate(lists)
    if (n > 0) {
      await wait(500)
      if ((await evaluate(lists)) === n) return
    }
    await wait(100)
  }
  throw new Error('the covers did not arrive')
}

// Everything that drives the browser goes in here: if a wait fails, Edge is closed anyway and does not leave the port busy or its
// temporary profile.
try {
ws = new WebSocket(await connect())
ws.addEventListener('message', receive)
await new Promise((r) => ws.addEventListener('open', r, { once: true }))

await cdp('Page.enable')
await cdp('Runtime.enable')
await cdp('Emulation.setDeviceMetricsOverride', { width: 1100, height: 760, deviceScaleFactor: 1, mobile: false })

const demoPanel = "document.querySelector('#demo-panel')"
const openDemo = async () => {
  if (!(await evaluate(`!!${demoPanel}`))) await click(button('Demo'))
}
const inDemo = (text) => button(text, demoPanel)
const inController = (output) => `() => document.querySelector('[data-output="${output}"]')`
/**
 * Shows one of the editor's two drawings, 'mouthpiece' (where the editor opens the first time) or 'xbox'. The editor remembers the
 * last one (and this Edge profile keeps it between passes), so every step that needs one asks for it. The toggle's buttons are
 * found by position: the first is the mouthpiece, the second the Xbox controller.
 */
const showDrawing = async (which) => {
  const pressed = `document.querySelectorAll('#controller-title ~ [role=group] button')[${which === 'xbox' ? 1 : 0}]`
  await until(`!!${pressed}`)
  if (!(await evaluate(`${pressed}.getAttribute('aria-pressed') === 'true'`))) await click(`() => ${pressed}`)
  await until(which === 'xbox' ? `!!document.querySelector('[data-output="Y"]')` : `!!document.querySelector('[data-region="device-map"] [data-part]')`)
}
/** The panel of a part, open on the mouthpiece drawing: what a gesture does, as a button that opens «¿Qué hace…?». */
const inPanel = (gesture) => `() => document.querySelector('section[aria-labelledby="part-detail"] li[data-input-name="${gesture}"] button')`
const measurements = []

for (const theme of ['light', 'dark']) {
  const t = theme === 'light' ? 'light' : 'dark'
  await open(theme)

  // 1. Games, with the covers loaded
  await coversLoaded()
  await capture(`01-games-${t}`)

  // 2. Editor: the Xbox controller with a button lit (the centre puff gives "A")
  await click(buttonStartingWith('Árbol de Cristal'))
  await until(`document.querySelector('h1')?.textContent === 'Árbol de Cristal'`)
  await showDrawing('xbox')
  await until(`!!document.querySelector('[data-output="A"][data-status="lit"]')`, 9000)
  await capture(`02-editor-${t}`)
  measurements.push(
    `${t}: editor ${await evaluate(`(() => { const m = document.querySelector('main'); return m.scrollHeight + ' px of content, ' + m.clientHeight + ' px visible' })()`)}`,
  )
  await evaluate(`document.querySelector('main').scrollTop = document.querySelector('main').clientHeight`)
  await capture(`03-editor-bottom-${t}`)
  await evaluate(`document.querySelector('main').scrollTop = 99999`)
  await capture(`04-editor-final-${t}`)
  await evaluate(`document.querySelector('main').scrollTop = 0`)

  // 3. A button chosen in the drawing: its panel
  await click(inController('A'))
  await until(`!!document.querySelector('#output-detail')`)
  await capture(`05-editor-chosen-button-${t}`)

  // 4. The output selector (from "Cambiar" in the panel)
  await click(`() => [...document.querySelectorAll('section[aria-labelledby="output-detail"] button')].find(b => b.textContent.trim() === 'Cambiar')`)
  await until(`!!${dialog}`)
  await click(button('Botones', dialog))
  await capture(`06-output-selector-${t}`)
  await click(button('Cancelar', dialog))
  await until(`!${dialog}`)

  // 5. An unassigned button and the gesture selector
  await click(inController('guide'))
  await click(button('Elegir un gesto'))
  await until(`!!${dialog}`)
  await capture(`07-gesture-selector-${t}`)
  await click(button('Cancelar', dialog))
  await until(`!${dialog}`)
  await click(button('Cerrar'))

  // 6. With changes: Y for the centre hard sip, from the centre tube's panel on the mouthpiece drawing
  await showDrawing('mouthpiece')
  await click(`() => document.querySelector('[data-region="device-map"] button[data-gesture-name="Sorbo fuerte · tubo central"]')`)
  await until(`!!(${inPanel('Sorbo fuerte · tubo central')})()`)
  await click(inPanel('Sorbo fuerte · tubo central'))
  await until(`!!${dialog}`)
  await click(button('Botones', dialog))
  await click(`() => [...${dialog}.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Y'))`)
  await until(`!${dialog}`)
  await until(`!document.querySelector('section[aria-label="Estado del perfil"] button:last-child').disabled`)
  await evaluate(`document.querySelector('main').scrollTop = 0`)
  await capture(`08-editor-with-changes-${t}`)
  await evaluate(`document.querySelector('#controller-title').scrollIntoView({ block: 'start' })`)
  await capture(`09-editor-mouthpiece-with-changes-${t}`)

  // 7. Save: asks for confirmation
  await click(button('Guardar'))
  await until(`!!document.querySelector('[role=alertdialog]')`)
  await capture(`10-replace-dialog-${t}`)
  await click(button('Sustituir', dialog))
  await until(`!document.querySelector('[role=alertdialog]')`)

  // 8. Import and export, with the report
  await click(nav('Importar y exportar'))
  await click(buttonStartingWith('Elegir fichero'))
  await until(`document.body.textContent.includes('Informe de la importación')`)
  await capture(`11-import-${t}`)
  await evaluate(`document.querySelector('#report').scrollIntoView({ block: 'start' })`)
  await capture(`12-import-report-${t}`)

  // 9. The "Demo" handle open, and the controller states on the Controller screen
  await click(nav('Mando'))
  await openDemo()
  await capture(`13-demo-panel-open-${t}`)
  for (const [state, fileName] of [
    ['Buscando', '14-controller-searching'],
    ['Firmware de pruebas', '15-controller-bench-firmware'],
    ['Incompatible', '16-controller-incompatible'],
    ['Error', '17-controller-error'],
    ['Conectado', '18-controller-connected'],
  ]) {
    await openDemo()
    await click(inDemo(state))
    await click(button('Cerrar la demo'))
    await wait(300)
    await capture(`${fileName}-${t}`)
  }
}

// The editor in the smallest window the app lets open (900 × 600).
await cdp('Emulation.setDeviceMetricsOverride', { width: 900, height: 600, deviceScaleFactor: 1, mobile: false })
for (const theme of ['light', 'dark']) {
  const t = theme === 'light' ? 'light' : 'dark'
  await open(theme)
  await click(`() => [...document.querySelectorAll('button')].find(b => b.textContent.includes('Árbol de Cristal'))`)
  await until(`document.querySelector('h1')?.textContent === 'Árbol de Cristal'`)
  await showDrawing('xbox')
  await until(`!!document.querySelector('[data-output="A"][data-status="lit"]')`, 9000)
  await capture(`19-editor-900x600-${t}`)
  measurements.push(
    `${t} 900×600: editor ${await evaluate(`(() => { const m = document.querySelector('main'); return m.scrollHeight + ' px of content, ' + m.clientHeight + ' px visible; width ' + document.documentElement.scrollWidth + ' of ' + innerWidth })()`)}`,
  )
  await evaluate(`document.querySelector('#live-title').scrollIntoView({ block: 'start' })`)
  await capture(`20-editor-live-900x600-${t}`)
  await showDrawing('mouthpiece')
  await evaluate(`document.querySelector('#controller-title').scrollIntoView({ block: 'start' })`)
  await capture(`21-editor-mouthpiece-900x600-${t}`)
  await evaluate(`document.querySelector('main').scrollTop = 99999`)
  await capture(`22-editor-final-900x600-${t}`)
  await evaluate(`document.querySelector('main').scrollTop = 0`)
  await showDrawing('xbox')
  await click(inController('A'))
  await until(`!!document.querySelector('#output-detail')`)
  await capture(`23-editor-chosen-button-900x600-${t}`)
}

console.log(measurements.join('\n'))
console.log('done')
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  ws?.close()
  edge.kill()
  // Edge takes a moment to release the profile files.
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  } catch {}
}
process.exit(process.exitCode ?? 0)
