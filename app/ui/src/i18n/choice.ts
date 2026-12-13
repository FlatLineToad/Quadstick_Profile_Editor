// Which language the app starts in (translations plan §3.1), as pure functions over the registry: the store
// (`state.ts`) applies them, and the tests check each step without a window.
//
// Order, the first one that is a registered language wins:
//   1. `--language <code>`, otherwise `CONFIGURATOR_LANGUAGE` (the core already put the option first);
//   2. the one saved in `settings.json`;
//   3. the system's: the first of `navigator.languages` whose primary subtag is registered (`es-MX` → `es`);
//   4. `en` (D-1).
// A code in 1 or 2 that is not registered (one from a newer app, a typo) is ignored with a line for the log, and the
// next step is tried. It is not removed from the file.

import type { InitialLanguage } from '@/api/generated/InitialLanguage'
import { DEFAULT_LANGUAGE, LANGUAGES, type LanguageCode } from './languages'

/** The registered language for `value` (`es`, `ES`, `es-MX`, `es_MX`: by its primary subtag), or `null`. */
export function registeredCode(value: string | null | undefined): LanguageCode | null {
  const primary = value?.trim().split(/[-_]/)[0]?.toLowerCase()
  if (!primary) return null
  return LANGUAGES.find((i) => i.code === primary)?.code ?? null
}

/** The system's language (steps 3 and 4): the first of `preferred` that the app has, otherwise `en`. */
export function systemLanguage(preferred: readonly string[]): LanguageCode {
  for (const p of preferred) {
    const c = registeredCode(p)
    if (c) return c
  }
  return DEFAULT_LANGUAGE
}

/** The languages the system prefers, as the WebView gives them (`navigator.languages`); none outside a browser. */
export function systemPreferred(): readonly string[] {
  if (typeof navigator === 'undefined') return []
  if (navigator.languages?.length) return navigator.languages
  return navigator.language ? [navigator.language] : []
}

/** What choosing the language at start-up gives. */
export interface InitialChoice {
  /** The language the app paints in. */
  language: LanguageCode
  /**
   * What the selector shows as chosen: the language asked for at launch or the saved one; `null` is «System», which
   * follows `fromSystem`.
   */
  choice: LanguageCode | null
  /** The system's language (steps 3 and 4), (where the first choice comes from). */
  fromSystem: LanguageCode
  /** Lines for the log (in English, D-3) about what was ignored. */
  notices: string[]
}

/** Applies the order of §3.1 to what the core says (`initialLetter`) and to the system's languages. */
export function chooseInitialLanguage(initial: InitialLanguage | null, preferred: readonly string[]): InitialChoice {
  const fromSystem = systemLanguage(preferred)
  const notices: string[] = []
  const tryOut = (value: string | null | undefined, fromWhere: string): LanguageCode | null => {
    if (value == null || value.trim() === '') return null
    const c = registeredCode(value)
    if (!c) notices.push(`${fromWhere} asks for the interface language "${value}", which the app does not have: it is ignored`)
    return c
  }
  const choice =
    tryOut(initial?.argument, '--language or CONFIGURATOR_LANGUAGE') ?? tryOut(initial?.saved, 'the saved settings (settings.json)')
  return { language: choice ?? fromSystem, choice, fromSystem, notices }
}
