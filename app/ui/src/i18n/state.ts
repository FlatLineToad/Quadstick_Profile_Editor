// The active interface language: its catalog and its formatters, in one small store.
//
// - Components read the catalog with `const t = useTexts()` (and the formatters with `useFormatters()`): they paint again
//   when the language changes, without remounting anything (focus, open dialogs and unsaved changes stay).
// - Logic and API read it with `texts()` / `formato()` AT CALL TIME, never stored at module level: a value kept
//   there would stay in the old language.
//
// Start-up (§3.1): the store starts in the system's language (so even the start-up error screen is in it), and
// `startLanguage` refines it with `--language` and `settings.json` before the app paints. The selector (§3.3) changes it
// with `chooseLanguage`, while running and without remounting anything.

import { create } from 'zustand'
import type { InitialLanguage } from '@/api/generated/InitialLanguage'
import type { Texts } from './catalogs/en'
import { chooseInitialLanguage, systemLanguage, systemPreferred } from './choice'
import { createFormatters, type Formatters } from './format'
import { language as registeredLanguage, type LanguageCode, type Language } from './languages'

/** The shape of every catalog, for code outside `i18n/` (which must not import a catalog: `tests/texts.test.ts`). */
export type { Texts }

interface LanguageState {
  language: LanguageCode
  texts: Texts
  formatters: Formatters
}

/** What the selector shows: the chosen language (`null`: «System») and which one the system's is. */
interface Choice {
  choice: LanguageCode | null
  fromSystem: LanguageCode
}

/** One state per language, made once: the same language always gives the same objects (stable for `memo`). */
const states = new Map<LanguageCode, LanguageState>()

function stateOf(code: LanguageCode): LanguageState {
  let state = states.get(code)
  if (!state) {
    const { catalog, bcp47 } = registeredLanguage(code)
    state = { language: code, texts: catalog, formatters: createFormatters(bcp47) }
    states.set(code, state)
  }
  return state
}

const systemAtLoad = systemLanguage(systemPreferred())

const store = create<LanguageState & Choice>(() => ({
  ...stateOf(systemAtLoad),
  choice: null,
  fromSystem: systemAtLoad,
}))

/** The code of the active language. */
export const activeLanguage = (): LanguageCode => store.getState().language

/** The catalog of the active language, for logic and API: read it when the text is needed. */
export const texts = (): Texts => store.getState().texts

/** The formatters of the active language, for logic and API: read them when needed. */
export const formatters = (): Formatters => store.getState().formatters

/** The catalog of the active language, in a component (it paints again when the language changes). */
export const useTexts = (): Texts => store((s) => s.texts)

/** The formatters of the active language, in a component. */
export const useFormatters = (): Formatters => store((s) => s.formatters)

/** The code of the active language, in a component. */
export const useLanguage = (): LanguageCode => store((s) => s.language)

/** What the language selector shows: the chosen one (`null`: «System») and the system's. */
export const useLanguageChoice = (): LanguageCode | null => store((s) => s.choice)

/** The system's language in a component. */
export const useSystemLanguage = (): LanguageCode => store((s) => s.fromSystem)

/** `lang` and `dir` of the document follow the language: a screen reader reads with its voice, and RTL lays out right to left. */
function applyToDocument(code: LanguageCode): void {
  if (typeof document === 'undefined') return
  const { bcp47, dir } = registeredLanguage(code)
  document.documentElement.lang = bcp47
  document.documentElement.dir = dir
}

/**
 * Changes the active language, and `lang` and `dir` of the document with it. It does not save it (that is
 * `chooseLanguage`) nor move the focus.
 */
export function setLanguage(code: LanguageCode): void {
  pseudoLanguageActive = false
  store.setState(stateOf(code))
  applyToDocument(code)
}

/** Whether the pseudo-language (`pseudo-language.ts`, development and tests only) is the one in use. */
let pseudoLanguageActive = false

/**
 * Puts a pseudo-language in use (`i18n/pseudo-language.ts`, translations plan §4.6): its catalog and formatters, and its `lang`
 * and `dir` in the document. DEVELOPMENT AND TESTS ONLY: it is not in the registry (so the selector never lists it), and
 * the app build (`VITE_NO_DEMO`) refuses it. The store keeps the code of the language it replaced (`language` stays what it was),
 * and any later `setLanguage` (the selector, a test's setup) takes the real language back.
 */
export function setPseudoLanguage(pseudo: Pick<Language, 'catalog' | 'bcp47' | 'dir'>): void {
  if (import.meta.env.VITE_NO_DEMO) throw new Error('The pseudo-language is not available in the app build')
  pseudoLanguageActive = true
  store.setState({ texts: pseudo.catalog, formatters: createFormatters(pseudo.bcp47) })
  if (typeof document !== 'undefined') {
    document.documentElement.lang = pseudo.bcp47
    document.documentElement.dir = pseudo.dir
  }
}

// Before anything paints (and before `startLanguage` answers), the document already says the system's language.
applyToDocument(systemAtLoad)

/** What was ignored while choosing the language at start-up, for the log (the app's store takes it once it starts). */
let pendingNotices: string[] = []

/** The start-up lines about the language, once: whoever takes them puts them in the log. */
export function takeLanguageNotices(): string[] {
  const notices = pendingNotices
  pendingNotices = []
  return notices
}

/** How long the start-up waits for the core to say the language before painting in the system's (UIC-09). */
export const INITIAL_LANGUAGE_WAIT_MS = 1500

/** Bumped by every choice made with the selector: a late start-up answer does not override it. */
let choices = 0

/**
 * Chooses the language at start-up (§3.1), before the first paint: asks the core what the launch and `settings.json`
 * say (`read`) and weighs it with the system's. If the core cannot answer, the system's stays (with a line for the log).
 * If it does not answer within `waitMs`, it returns with the system's language (the app paints instead of a blank
 * window) and the answer, when it arrives, is applied then.
 */
export async function startLanguage(
  read: () => Promise<InitialLanguage>,
  preferred = systemPreferred(),
  waitMs = INITIAL_LANGUAGE_WAIT_MS,
): Promise<void> {
  const apply = (initial: InitialLanguage | null, notices: string[]) => {
    const r = chooseInitialLanguage(initial, preferred)
    pendingNotices = [...pendingNotices, ...notices, ...r.notices]
    store.setState({ choice: r.choice, fromSystem: r.fromSystem })
    // A pseudo-language asked for before (the mock-up's `?lang=qps`) is not replaced by the start-up choice.
    if (!pseudoLanguageActive) setLanguage(r.language)
  }
  pendingNotices = []
  const reply = read().then(
    (initial) => ({ initial, notices: [] as string[] }),
    () => ({ initial: null, notices: ["the saved interface language could not be read: the system's is used"] }),
  )
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'late'>((r) => (timer = setTimeout(() => r('late'), waitMs)))
  const first = await Promise.race([reply, late])
  clearTimeout(timer)
  if (first !== 'late') {
    apply(first.initial, first.notices)
    return
  }
  // The core is busy (its lock is held by a slow command): the app starts now in the system's language, and the saved one
  // (or `--language`) is applied when the answer arrives, unless the selector was used in the meantime.
  apply(null, [`the core did not say the interface language within ${waitMs} ms: the system's is used until it does`])
  const choicesBefore = choices
  void reply.then(({ initial, notices }) => {
    if (choices !== choicesBefore || initial === null) {
      pendingNotices = [...pendingNotices, ...notices]
      return
    }
    apply(initial, notices)
  })
}

/**
 * The selector's choice (`null`: «System»): the language changes at once, in the whole window and without remounting.
 * Saving it is the caller's (`set_language`): if that fails, the language stays changed for this session.
 */
export function chooseLanguage(choice: LanguageCode | null): void {
  choices++
  store.setState({ choice })
  setLanguage(choice ?? store.getState().fromSystem)
}

/** For tests: the language they run in (`es`, plan §4.1), set again before each one by `tests/setup.ts`. */
export function setLanguageForTests(code: LanguageCode): void {
  pendingNotices = []
  store.setState({ choice: null, fromSystem: systemLanguage(systemPreferred()) })
  setLanguage(code)
}
