// Whether a game's name is the game a title means: the mock-up's mirror of `games::store` (app/crates/games/src/store.rs),
// with which the core finds the Steam cover of a new profile by its name. Both run the cases of
// `crates/games/tests/title_cases.json`; if they disagree, the core is right.

/** The marks dropped without leaving a space: apostrophes and ™ ® ©. */
const DROPPED = new Set(["'", '’', '‘', '`', '´', '™', '®', '©'])

/** A letter or a digit, as Rust's `char::is_alphanumeric`. */
const ALPHANUMERIC = /^[\p{Alphabetic}\p{N}]$/u

/**
 * `text` reduced to what tells two names apart: lower case, the letters and digits kept (accents included), the apostrophes
 * and ™ ® © dropped («Baldur’s» is «baldurs»), and any other mark a single space between words.
 */
export function titleKey(text: string): string {
  let words = ''
  for (const c of text) {
    if (DROPPED.has(c)) continue
    words += ALPHANUMERIC.test(c) ? c.toLowerCase() : ' '
  }
  return words.split(' ').filter((w) => w !== '').join(' ')
}

/** The marks that start a subtitle in a game's name: «The Witcher 3: Wild Hunt», «DOOM - Eternal». */
const SUBTITLE_MARKS = [':', ' - ', ' – ', ' — ']

/** `name` without its subtitle (from the first of `SUBTITLE_MARKS`), or `null` if it has none. */
function withoutSubtitle(name: string): string | null {
  const at = SUBTITLE_MARKS.map((m) => name.indexOf(m)).filter((i) => i >= 0)
  return at.length === 0 ? null : name.slice(0, Math.min(...at))
}

/** How a game's name matches a title. */
export type TitleMatch = 'whole' | 'before_subtitle'

/**
 * Whether the game named `name` is the one meant by `title` (`titleKey`): the whole name, or the part before its subtitle.
 * `null` if neither, or if the title has nothing to compare (only marks or spaces).
 */
export function sameGame(title: string, name: string): TitleMatch | null {
  const key = titleKey(title)
  if (key === '') return null
  if (titleKey(name) === key) return 'whole'
  const head = withoutSubtitle(name)
  return head !== null && titleKey(head) === key ? 'before_subtitle' : null
}

/** The candidate that best matches `title`: the first whole-name match or, if none, the first that matches before its subtitle. */
export function bestMatch<T extends { name: string }>(candidates: readonly T[], title: string): T | undefined {
  return candidates.find((c) => sameGame(title, c.name) === 'whole') ?? candidates.find((c) => sameGame(title, c.name) === 'before_subtitle')
}
