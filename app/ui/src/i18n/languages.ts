// THE ONLY REGISTRY of the interface languages: code, endonym, BCP 47 tag, writing direction and catalog.
//
// Adding a language is one catalog in `catalogs/` and one line here (plan `2026-11-11-app-traducciones.md` §6.1).
// The catalogs are packed into the app: nothing is downloaded.

import type { Texts } from './catalogs/en'
import { ca } from './catalogs/ca'
import { en } from './catalogs/en'
import { es } from './catalogs/es'

/** One interface language. */
export interface Language {
  /** The code the app uses (`settings.json`, `--language`): the BCP 47 primary subtag. */
  readonly code: string
  /** Its name in its own language, as the selector shows it («English», «Español»). */
  readonly endonym: string
  /** Its three-letter label in the selector («ENG», «SPA»). */
  readonly short: string
  /** The full BCP 47 tag: `lang` of the document and locale of the formatters. */
  readonly bcp47: string
  /** Writing direction (`dir` of the document). */
  readonly dir: 'ltr' | 'rtl'
  readonly catalog: Texts
}

export const LANGUAGES = [
  { code: 'en', endonym: 'English', short: 'ENG', bcp47: 'en-US', dir: 'ltr', catalog: en },
  { code: 'es', endonym: 'Español', short: 'SPA', bcp47: 'es-ES', dir: 'ltr', catalog: es },
  { code: 'ca', endonym: 'Català', short: 'CAT', bcp47: 'ca', dir: 'ltr', catalog: ca },
] as const satisfies readonly Language[]

/** The code of a registered language. */
export type LanguageCode = (typeof LANGUAGES)[number]['code']

/** The language used when the system's has no translation (D-1). */
export const DEFAULT_LANGUAGE: LanguageCode = 'en'

/** Whether `code` is a registered language (a code from `settings.json` may come from a newer app). */
export function isLanguageCode(code: string): code is LanguageCode {
  return LANGUAGES.some((i) => i.code === code)
}

/** The registered language `code`. */
export function language(code: LanguageCode): Language {
  const found = LANGUAGES.find((i) => i.code === code)
  if (!found) throw new Error(`Unregistered language: ${code}`)
  return found
}
