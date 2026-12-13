import '@testing-library/jest-dom/vitest'
import { beforeEach } from 'vitest'
import { setLanguageForTests } from '@/i18n/state'

// The tests run in Spanish (translations plan §4.1): what they check is the behavior, and the Spanish catalog is the
// most complete and reviewed one. A test that changes the language does not leak it into the next one.
//
// The «system» of the tests is Spanish too (as `--language es` in the smoke test): the app that starts with `Root` chooses
// the system's language when nothing else is asked for (§3.1), and jsdom would say `en-US`.
if (typeof navigator !== 'undefined') {
  Object.defineProperty(navigator, 'languages', { value: ['es-ES', 'es'], configurable: true })
  Object.defineProperty(navigator, 'language', { value: 'es-ES', configurable: true })
}
beforeEach(() => {
  setLanguageForTests('es')
  // The editor's drawing is remembered on the computer: every test starts on the mouthpiece, the default. A test of the
  // Xbox controller asks for it (`startOnXbox` in `helpers.tsx`). The editor's surface too: every test starts on the visual
  // view, and a test of the CSV sheet switches to it.
  try {
    localStorage.removeItem('editor-view')
    localStorage.removeItem('editor-surface')
  } catch {
    // No storage (a test with no DOM).
  }
})
