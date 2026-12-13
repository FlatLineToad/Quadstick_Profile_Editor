import { formatters } from '@/i18n/state'

/** The first letter in upper case (the core's texts start in lower case), with the rules of the active language. */
export function capitalize(text: string): string {
  return text.length === 0 ? text : formatters().uppercase(text.charAt(0)) + text.slice(1)
}

/** The initial of a name, for the gap of a cover that is missing («Ōkami» → «Ō»). */
export function initialLetter(name: string): string {
  const first = [...name.trim()][0] ?? ''
  return formatters().uppercase(first)
}

// A piece of path between two slashes: without slashes, colons or the characters Windows does not allow in a name. With or without spaces
// inside («Ana María», «Mis documentos»); paths with forward slashes and POSIX ones are read without spaces, so as not to swallow
// the sentence that follows («… x.csv y/o …»).
const CHUNK_WITH_SPACES = String.raw`[^\\/:*?"<>|\r\n«»]+`
const CHUNK_WITHOUT_SPACES = String.raw`[^\\/:*?"<>|\s«»]+`

/** Each absolute path form: what is removed is everything up to the last folder (the file name remains). */
const PATHS = [
  // C:\Users\Ana María\Documentos\ and the prefixed form that `canonicalize` gives (\\?\C:\…). The drive letter is not stuck to
  // another letter (so «https://…» does not count).
  new RegExp(String.raw`(?:\\\\\?\\)?(?<!\w)[A-Za-z]:\\(?:${CHUNK_WITH_SPACES}\\)*`, 'g'),
  // \\servidor\recurso\carpeta\
  new RegExp(String.raw`\\\\${CHUNK_WITHOUT_SPACES}\\${CHUNK_WITHOUT_SPACES}\\(?:${CHUNK_WITH_SPACES}\\)*`, 'g'),
  // C:/Users/ana/Documentos/
  new RegExp(String.raw`(?<!\w)[A-Za-z]:/(?:${CHUNK_WITHOUT_SPACES}/)*`, 'g'),
  // /home/usuario/Documentos/ (the leading slash is not stuck to a word, another slash or «:»: «sorbo/soplo» and «https://» do not count)
  new RegExp(String.raw`(?<![\w./\\:])/(?:${CHUNK_WITHOUT_SPACES}/)+`, 'g'),
]

/**
 * It does not depend on the language: it cleans the core's raw text (which keeps its own «» quotes until phase 5 of the
 * translations plan), never a text of the catalog.
 *
 * The text without Windows, network or POSIX paths (`C:\Users\Ana María\...\Profiles\nuevo.csv` becomes `nuevo.csv`): what
 * is shown on screen carries no user name. The core already does this with its errors; this is the safety net in case another
 * slips through. It recognises folders with spaces, `\\servidor\recurso\...`, `C:/Users/...` and `/home/usuario/...`.
 */
export function withoutPaths(text: string): string {
  return PATHS.reduce((t, r) => t.replace(r, ''), text)
}

/** For the search: lower case and without accents, so «arbol» finds «Árbol». */
export function searchKey(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
}
