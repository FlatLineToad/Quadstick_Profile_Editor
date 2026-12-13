// Captures and measurement of the block "where the open profile stands relative to the controller", on the
// mock, to see it without having the controller or the Tauri window.
//
// Opens Edge without a window and drives it through the DevTools protocol (like captures.mjs): real mouse clicks on
// the demo. With `npm run dev` running:
//
//   node tools/captures-on-controller.mjs http://localhost:5173/?demo <output folder> [--no-measurements]
//
// 1. One PNG per case (another profile, being tested, another version, none, very long name, saved and without
//    controller), theme (light and dark) and size (1100 × 760 and 900 × 600), of the top of the editor.
// 2. The layout of each case at 5 widths (600, 700, 900, 1100, 1400 px) × 3 scales (100, 125 and 150 %)
//    with `layout.mjs`, the same one the real window measures: no text overlaps, is cut off or spills out
//    of its card, and the button fits entirely inside the block and the window. Exits with code 1 if anything fails.
//
// The output folder must not be the repository. Another browser: NAVEGADOR variable (path to the .exe).
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { reviewLayout } from './layout.mjs'

const [URL_APP = 'http://localhost:5173/?demo', OUTPUT] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const NO_MEASUREMENTS = process.argv.includes('--no-measurements')
if (!OUTPUT) {
  console.error('usage: node tools/captures-on-controller.mjs <url> <output folder> [--no-measurements]')
  process.exit(2)
}
const EDGE = process.env.BROWSER ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const PORT = 9341
mkdirSync(OUTPUT, { recursive: true })

const profile = join(tmpdir(), `edge-on-controller-${Date.now()}`)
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

const ws = new WebSocket(await connect())
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
let id = 0
const pending = new Map()
ws.addEventListener('message', (m) => {
  const d = JSON.parse(m.data)
  if (d.id && pending.has(d.id)) {
    const { res, rej } = pending.get(d.id)
    pending.delete(d.id)
    if (d.error) rej(new Error(JSON.stringify(d.error)))
    else res(d.result)
  }
})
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
const inPage = (fn, ...args) => evaluate(`(${fn.toString()})(...${JSON.stringify(args)})`)

async function until(expr, ms = 6000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await evaluate(expr)) return
    await wait(100)
  }
  throw new Error(`did not arrive: ${expr}`)
}

/** Real mouse click (press and release) at the centre of the element that `find` returns. */
async function click(find) {
  const r = await evaluate(
    `(() => { const el = (${find})(); if (!el) return null; el.scrollIntoView({block:'center'}); const b = el.getBoundingClientRect(); return [b.x + b.width/2, b.y + b.height/2] })()`,
  )
  if (!r) throw new Error(`not found: ${find}`)
  const [x, y] = r
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  await wait(250)
}

const button = (text, inside = 'document') =>
  `() => [...${inside}.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)} || b.getAttribute('aria-label') === ${JSON.stringify(text)})`
const buttonStartingWith = (text) => `() => [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)}))`
const PANEL = "document.querySelector('#demo-panel')"
const BLOCK = '[data-region="profile-on-controller"]'

/** Presses something in the mock's panel (opening it if needed) and closes it again. */
async function inPanel(text) {
  if (!(await evaluate(`!!${PANEL}`))) await click(button('Demo'))
  await click(button(text, PANEL))
  await click(button('Cerrar la demo'))
  await wait(250)
}

async function capture(name) {
  // The notice that appears on discarding covers what is above: it is closed to see the whole block.
  if (await evaluate(`!!document.querySelector('button[aria-label="Cerrar el aviso"]')`)) await click(button('Cerrar el aviso'))
  await evaluate(`document.activeElement && document.activeElement.blur && document.activeElement.blur()`)
  await evaluate(`document.querySelector('main').scrollTop = 0`)
  await wait(300)
  const r = await cdp('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(OUTPUT, `${name}.png`), Buffer.from(r.data, 'base64'))
  console.log('capture', name)
}

async function open(theme, width, height, scale = 1) {
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] })
  await cdp('Emulation.setDeviceMetricsOverride', { width: width, height: height, deviceScaleFactor: scale, mobile: false })
  await cdp('Page.navigate', { url: URL_APP })
  await until(`!!document.querySelector('nav') && document.body.textContent.includes('Mando conectado')`)
  await until(`!![...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Árbol de Cristal'))`)
  await click(buttonStartingWith('Árbol de Cristal'))
  await until(`document.querySelector('h1')?.textContent === 'Árbol de Cristal' && !!document.querySelector('${BLOCK} section')`)
}

/** The cases, in the order of the captures: how each one is reached from the previous one. */
const CASES = [
  { name: 'other-profile', reach: () => inPanel('Otro perfil') },
  {
    name: 'trying',
    reach: async () => {
      await click(button('Probar este perfil en el mando'))
      await until(`document.querySelector('${BLOCK}')?.innerText.includes('se está probando')`)
    },
  },
  {
    name: 'other-version',
    reach: async () => {
      await click(button('Descartar'))
      await until(`!!document.querySelector('${BLOCK}')?.innerText.match(/el que tiene guardado/)`)
      await inPanel('Otra versión de este')
    },
  },
  { name: 'none', reach: () => inPanel('Ninguno') },
  { name: 'long-name', reach: () => inPanel('Otro, de nombre largo') },
  { name: 'saved', reach: () => inPanel('Este mismo') },
  {
    name: 'no-controller',
    reach: async () => {
      await inPanel('Buscando')
      await until(`document.querySelector('${BLOCK}')?.innerText === ''`)
    },
  },
]

const WIDTHS = [600, 700, 900, 1100, 1400]
const SCALES = [1, 1.25, 1.5]

/** What the block measures: the button (if any) fits in the block and in the window, and the block does not scroll. */
function measureBlock(selector) {
  const b = document.querySelector(selector)
  const button = b?.querySelector('button')
  const box = b?.querySelector('section')
  if (!b || !box) return { exists: false }
  const r = box.getBoundingClientRect()
  const rb = button?.getBoundingClientRect()
  return {
    exists: true,
    buttonInside: !rb || (rb.left >= r.left - 0.5 && rb.right <= r.right + 0.5 && rb.right <= window.innerWidth + 0.5),
    withoutScroll: box.scrollWidth - box.clientWidth <= 1,
    height: Math.round(r.height),
  }
}

let failures = 0
const problem = (text) => {
  failures++
  console.log(`  ✗ ${text}`)
}

await cdp('Page.enable')
await cdp('Runtime.enable')

try {
// ------------------------------------------------------------------------------ 1. captures
for (const [width, height] of [
  [1100, 760],
  [900, 600],
]) {
  for (const theme of ['light', 'dark']) {
    await open(theme, width, height)
    for (const testCase of CASES) {
      await testCase.reach()
      await capture(`${width}x${height}-${theme === 'light' ? 'light' : 'dark'}-${testCase.name}`)
    }
  }
}

// --------------------------------------------------------------------------- 2. the layout
if (!NO_MEASUREMENTS) {
  // (control) the measurement has to be able to fail: a very long word that is not split spills out of the block, and with
  // `wrap-anywhere` (what the text carries) it does not.
  await open('light', 700, 720)
  await evaluate(`(() => { const p = document.querySelector('${BLOCK} p'); p.textContent = 'W'.repeat(140) })()`)
  const withClass = await inPage(reviewLayout, BLOCK)
  await evaluate(`(() => { const p = document.querySelector('${BLOCK} p'); p.classList.remove('wrap-anywhere') })()`)
  const withoutClass = await inPage(reviewLayout, BLOCK)
  const bad = (r) => r.nOverlaps + r.nOverflows + r.nOutside
  if (bad(withClass) === 0 && bad(withoutClass) > 0) {
    console.log(`(control) without «wrap-anywhere» a 140-letter word spills out (${bad(withoutClass)} problems) and with the class it does not (${bad(withClass)})`)
  } else {
    problem(`(control) the measurement does not tell apart a very long word with and without «wrap-anywhere»: with ${bad(withClass)}, without ${bad(withoutClass)}`)
  }

  console.log('\nlayout of the block at 5 widths × 3 scales (overlapped / do not fit / outside their card; ↔ = button outside or scrolling)')
  await open('light', 1100, 760)
  for (const testCase of CASES) {
    await testCase.reach()
    const lines = []
    for (const width of WIDTHS) {
      const cells = []
      for (const scale of SCALES) {
        await cdp('Emulation.setDeviceMetricsOverride', { width: width, height: 720, deviceScaleFactor: scale, mobile: false })
        await wait(350)
        let overlaps = 0
        let overflows = 0
        let outside = 0
        let boxes = 0
        let cut = false
        for (let i = 0; i < 2; i++) {
          // The block alone and the whole window.
          for (const scope of [BLOCK, null]) {
            const r = await inPage(reviewLayout, scope)
            overlaps = Math.max(overlaps, r.nOverlaps)
            overflows = Math.max(overflows, r.nOverflows)
            outside = Math.max(outside, r.nOutside)
            if (scope) boxes = Math.max(boxes, r.boxes)
            cut ||= r.page.doc || r.page.main
            if (r.nOverlaps + r.nOverflows + r.nOutside + (r.page.doc || r.page.main ? 1 : 0) > 0) {
              const detail = [...r.overlaps.map((s) => `«${s.a.text}» and «${s.b.text}» overlap`), ...r.overflows.map((d) => `«${d.text}» does not fit`), ...r.outside.map((f) => `outside «${f.text}»`)]
              problem(`${testCase.name} ${width}×${scale}${scope ? ' (block)' : ''}: ${detail.slice(0, 3).join('; ') || 'the screen scrolls sideways'}`)
            }
          }
          const m = await inPage(measureBlock, BLOCK)
          if (m.exists && !(m.buttonInside && m.withoutScroll)) {
            cut = true
            problem(`${testCase.name} ${width}×${scale}: the button or the text does not fit in the block (${JSON.stringify(m)})`)
          }
          if (i === 0) await wait(250)
        }
        const ok = !cut && overlaps + overflows + outside === 0
        cells.push(`×${scale}: ${overlaps}/${overflows}/${outside}${ok ? '' : '↔'}`)
        if (testCase.name !== 'no-controller' && boxes < 1) problem(`${testCase.name} ${width}×${scale}: no text of the block was measured`)
      }
      lines.push(`  ${String(width).padStart(4)} px   ${cells.join('    ')}`)
    }
    console.log(`${testCase.name}:\n${lines.join('\n')}`)
  }
}

} catch (e) {
  failures++
  console.error(e)
} finally {
  ws.close()
  edge.kill()
}
console.log(failures === 0 ? '\ndone: no problems' : `\ndone: ${failures} problem(s)`)
process.exit(failures === 0 ? 0 : 1)
