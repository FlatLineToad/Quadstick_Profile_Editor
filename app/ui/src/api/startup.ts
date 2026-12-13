// What sits behind the interface at startup: inside the Tauri window, the real core; in
// a browser, the mock-up with made-up data.
//
// The mock-up is loaded separately (`import()`), only if needed. With `VITE_NO_DEMO` (the app build,
// `npm run build`, `release` mode: see .env.release) the demo branch disappears
// entirely: the bundle that goes inside the .exe does not include it.

import { texts } from '@/i18n/state'
import { inTauri, type Platform } from './platform'
import { createTauri } from './tauri'

export async function createPlatform(options: { onExit(): void }): Promise<Platform> {
  if (inTauri()) return createTauri()
  if (!import.meta.env.VITE_NO_DEMO) {
    const { createDemo } = await import('./demo')
    // `?lang=xx` in the address does what `--language xx` does in the app.
    const language = new URLSearchParams(window.location.search).get('lang')
    // `?lang=qps`: the pseudo-language of development (translations plan §4.6). It is not a registered language, so the
    // mock-up does not get it as one; this branch does not exist in the app build.
    if (language === 'qps') {
      const { enablePseudoLanguage: activatePseudoLanguage } = await import('@/i18n/pseudo-language')
      activatePseudoLanguage()
      return createDemo({ onExit: options.onExit, language: null })
    }
    return createDemo({ onExit: options.onExit, language })
  }
  const t = texts()
  throw new Error(t.errors.noDemo)
}
