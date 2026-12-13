// All the texts of a catalog (`i18n/catalogs/<language>.ts`) or of a part of one: strings, and what the functions return with a few sample arguments. Used by the tests
// that watch the language of the texts (glossary, plain Spanish): one per rule, without repeating the walk.

const SAMPLES: unknown[][] = [[2, 'x', 'y'], ['x', 'y', 'z'], [1, 2, 3], ['x', 2, null], [0, true, false], [1, true, true]]

/** Adds to `output` every text of `value` with its path (`notices.zeroDone`; functions carry `()` at the end). */
export function walkTexts(value: unknown, path: string, output: [string, string][]): void {
  if (typeof value === 'string') {
    output.push([path, value])
  } else if (typeof value === 'function') {
    for (const args of SAMPLES) {
      try {
        const r = (value as (...a: unknown[]) => unknown)(...args)
        if (typeof r === 'string') output.push([`${path}()`, r])
      } catch {
        // A function that does not accept those sample arguments: the others are enough.
      }
    }
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => walkTexts(v, `${path}[${i}]`, output))
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) walkTexts(v, path === '' ? k : `${path}.${k}`, output)
  }
}

/** The path without the functions' `()`. */
export const withoutParentheses = (path: string): string => path.replace(/\(\)$/, '')
