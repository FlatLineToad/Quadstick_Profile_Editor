// THE PSEUDO-LANGUAGE `qps` (translations plan §4.6): the English catalog made hard to miss and 40 % longer, generated on
// the fly. DEVELOPMENT AND TESTS ONLY: it is not in the registry (`languages.ts`), so the selector never lists it, and the
// app build does not include this file (nothing in the app imports it) nor lets `setPseudoLanguage` run.
//
// What it does to each text of `en`:
//   - every letter becomes an accented look-alike (`Save` → `Śàvé`): a text that was NOT taken from the catalog shows up
//     at a glance, because it comes out without accents and without the brackets;
//   - it is wrapped in `⟦…⟧`: a text cut off at its end shows the missing bracket;
//   - it is lengthened by 40 %, with filler «words» (`ẋẋẋẋ`) that can wrap like real ones: what German or Finnish will do.
// What a function returns is converted the same way, after the function has interpolated its arguments: digits,
// punctuation and the no-break space stay as they are, so a number or a unit is still readable.
//
// Use: in a test, `enablePseudoLanguage()`; in the mock-up (a browser, not the app), `?lang=qps` in the address.

import type { Language } from './languages'
import { en } from './catalogs/en'
import { setPseudoLanguage } from './state'

const ACCENTED: Record<string, string> = {
  a: 'á', b: 'ƀ', c: 'ç', d: 'ď', e: 'é', f: 'ḟ', g: 'ĝ', h: 'ĥ', i: 'í', j: 'ĵ', k: 'ķ', l: 'ĺ', m: 'ḿ',
  n: 'ñ', o: 'ó', p: 'ṕ', q: 'ɋ', r: 'ŕ', s: 'ś', t: 'ţ', u: 'ú', v: 'ṽ', w: 'ŵ', x: 'ẋ', y: 'ý', z: 'ž',
  A: 'Á', B: 'Ɓ', C: 'Ç', D: 'Ď', E: 'É', F: 'Ḟ', G: 'Ĝ', H: 'Ĥ', I: 'Í', J: 'Ĵ', K: 'Ķ', L: 'Ĺ', M: 'Ḿ',
  N: 'Ñ', O: 'Ó', P: 'Ṕ', Q: 'Ɋ', R: 'Ŕ', S: 'Ś', T: 'Ţ', U: 'Ú', V: 'Ṽ', W: 'Ŵ', X: 'Ẋ', Y: 'Ý', Z: 'Ž',
}

/** The growth the pseudo-language applies to every text (the plan's +40 %). */
export const GROWTH = 0.4

/** Filler of about `n` characters, as words of four letters that can wrap. */
function padding(n: number): string {
  const words = Math.max(1, Math.ceil(n / 5))
  return Array.from({ length: words }, () => 'ẋẋẋẋ').join(' ')
}

/** One text in the pseudo-language: accents, +40 % and `⟦…⟧`. */
export function pseudoText(text: string): string {
  const accented = Array.from(text, (c) => ACCENTED[c] ?? c).join('')
  const extra = Math.ceil(text.length * GROWTH)
  // A text of one or two characters (`A`, `LB`, an arrow) grows too, so a tight button shows it.
  return `⟦${accented} ${padding(extra)}⟧`
}

/** The catalog `source` (or any part of one) in the pseudo-language: strings converted, functions wrapped, structure kept. */
export function pseudoCatalog<T>(source: T): T {
  if (typeof source === 'string') return pseudoText(source) as T
  if (typeof source === 'function') {
    const f = source as unknown as (...a: unknown[]) => unknown
    return ((...a: unknown[]) => {
      const r = f(...a)
      return typeof r === 'string' ? pseudoText(r) : r
    }) as T
  }
  if (Array.isArray(source)) return source.map((v) => pseudoCatalog(v)) as T
  if (source !== null && typeof source === 'object') {
    return Object.fromEntries(Object.entries(source).map(([k, v]) => [k, pseudoCatalog(v)])) as T
  }
  return source
}

/**
 * The pseudo-language as a registry entry would be. `en-XA` is the tag Android and others give their accented
 * pseudo-locale: a valid BCP 47 tag, with the user-assigned region XA, so `lang` stays valid for axe.
 */
export const PSEUDO_LANGUAGE: Language = {
  code: 'en',
  endonym: 'Pseudo-English',
  short: 'PSE',
  bcp47: 'en-XA',
  dir: 'ltr',
  catalog: pseudoCatalog(en),
}

/** Puts the pseudo-language in use, in the whole window and without remounting anything. */
export function enablePseudoLanguage(): void {
  setPseudoLanguage(PSEUDO_LANGUAGE)
}
