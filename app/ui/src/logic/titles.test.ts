// @vitest-environment node
//
// The mock-up tells the game a title means like the core: the cases of `crates/games/tests/title_cases.json`, which the
// core's `the_shared_title_cases` also runs, give the same answer here. If they disagree, the core is right.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { bestMatch, sameGame, titleKey, type TitleMatch } from './titles'

const cases = JSON.parse(readFileSync(new URL('../../../crates/games/tests/title_cases.json', import.meta.url), 'utf8')) as {
  title: string
  name: string
  match: TitleMatch | null
}[]

describe('the game a title means', () => {
  it.each(cases)('«$title» against «$name»: $match', ({ title, name, match }) => {
    expect(sameGame(title, name)).toBe(match)
  })

  it('keeps letters and digits, accents included, and drops apostrophes and marks', () => {
    expect(titleKey('  Baldur’s Gate 3 ')).toBe('baldurs gate 3')
    expect(titleKey('ELDEN RING™')).toBe('elden ring')
    expect(titleKey('Ōkami: Zetsubō Ø')).toBe('ōkami zetsubō ø')
    expect(titleKey(' - ™ ')).toBe('')
  })

  it('a whole name wins over one that only matches before its subtitle, whatever their order', () => {
    const games = [{ name: 'Hades: Origins' }, { name: 'Hades II' }, { name: 'Hades' }]
    expect(bestMatch(games, 'hades')).toBe(games[2])
    expect(bestMatch(games.slice(0, 2), 'hades')).toBe(games[0])
    expect(bestMatch(games, 'Celeste')).toBeUndefined()
  })
})
