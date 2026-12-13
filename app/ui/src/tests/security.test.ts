// @vitest-environment node
//
// The interface paints third-party strings (Steam game names, CSV action names,
// the controller log): never as HTML. This test fails if any file in src/ uses a raw HTML
// dump, requests anything from the network (fonts, scripts, analytics) or puts the demo in the app bundle
// (it can only be loaded separately, with `import()`, so that `VITE_NO_DEMO` removes it).

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SRC = fileURLToPath(new URL('..', import.meta.url))
const THIS = fileURLToPath(import.meta.url)
const ROOT = join(SRC, '..')

function sources(folder: string): string[] {
  return readdirSync(folder).flatMap((n) => {
    const path = join(folder, n)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.(ts|tsx|css|html)$/.test(path) && path !== THIS ? [path] : []
  })
}

/** A line that is only a comment (the ts-rs generated files cite their website in the header). */
const isComment = (l: string) => /^\s*(\/\/|\/?\*)/.test(l)

function find(paths: string[], pattern: RegExp, alsoComments = true): string[] {
  return paths.flatMap((path) =>
    readFileSync(path, 'utf8')
      .split('\n')
      .flatMap((l, i) =>
        pattern.test(l) && (alsoComments || !isComment(l)) ? [`${relative(ROOT, path)}:${i + 1}: ${l.trim()}`] : [],
      ),
  )
}

describe('security of the interface', () => {
  const all = [...sources(SRC), join(ROOT, 'index.html')]
  /** The app code: without tests or test helpers. */
  const app = sources(SRC).filter((r) => /\.tsx?$/.test(r) && !/\.test\.tsx?$/.test(r) && !r.includes(join('src', 'tests')))

  it('no raw HTML dump in src/', () => {
    const sinks = ['inner' + 'HTML', 'dangerously' + 'SetInnerHTML', 'insertAdjacent' + 'HTML', 'outer' + 'HTML', 'document' + '.write']
    expect(find(all, new RegExp(sinks.join('|')))).toEqual([])
  })

  it('nothing is requested from the network: no fonts, no scripts, no fetch to other sites', () => {
    const red = /https?:\/\/(?!www\.w3\.org\/2000\/svg)|fonts\.googleapis|fonts\.gstatic|\bfetch\(|XMLHttpRequest|navigator\.sendBeacon|new WebSocket/
    expect(find(all, red, false)).toEqual([])
  })

  it('the mock-up is only loaded separately (dynamic import in startup.ts), never with a static import', () => {
    expect(find(app, /from\s+['"](@\/api\/demo|\.\/demo|\.\.\/api\/demo)['"]/)).toEqual([])
    expect(find(app, /import\(['"](\.\/demo|@\/api\/demo)['"]\)/).map((l) => l.split(':')[0])).toEqual([
      join('src', 'api', 'startup.ts'),
    ])
  })
})

// The WebView2 browser that paints the window has its own background network activity (component updates, reliability notices,
// pings): the page requests nothing from outside, but the browser process did open connections to Microsoft.
// It is switched off from the window configuration. When `additionalBrowserArgs` is set, Tauri (wry 0.57) stops adding its own by
// default, so those go too: `--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection` and, since `autoplay` is
// on, `--autoplay-policy=no-user-gesture-required` (wry, `src/webview2/mod.rs`, `create_environment`).
describe('the WebView2 window', () => {
  const configuration = JSON.parse(readFileSync(join(ROOT, '..', 'src-tauri', 'tauri.conf.json'), 'utf8'))

  it('starts with the background network of the browser switched off and with the arguments Tauri used to add by default', () => {
    const windows = configuration.app.windows as { additionalBrowserArgs?: string }[]
    expect(windows).toHaveLength(1)
    const args = (windows[0].additionalBrowserArgs ?? '').split(/\s+/).filter(Boolean).sort()
    expect(args).toEqual(
      [
        '--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection',
        '--autoplay-policy=no-user-gesture-required',
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-domain-reliability',
        '--no-pings',
      ].sort(),
    )
  })
})
