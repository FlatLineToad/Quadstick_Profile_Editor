// Copied from qsprofiles/ui/src/editor/suggest.test.ts (2026-12-09).
import { describe, expect, it } from 'vitest'
import { suggestions } from './suggest'

const WORDS = ['mp_left_sip', 'mp_left_puff', 'lip', 'Left_Bumper', 'joystick_up']

describe('autocomplete suggestions', () => {
  it('prefix matches first, then the ones that contain it, ignoring case', () => {
    expect(suggestions(WORDS, 'LEFT')).toEqual(['Left_Bumper', 'mp_left_sip', 'mp_left_puff'])
    expect(suggestions(WORDS, 'p_')).toEqual(['mp_left_sip', 'mp_left_puff'])
  })

  it('an empty query offers every word, and a word with no match offers nothing', () => {
    expect(suggestions(WORDS, '')).toEqual(WORDS)
    expect(suggestions(WORDS, 'zzz')).toEqual([])
  })

  it('a sole exact match is not offered (there is nothing to complete); with others it is', () => {
    expect(suggestions(WORDS, 'lip')).toEqual([])
    expect(suggestions([...WORDS, 'lip_soft'], 'lip')).toEqual(['lip', 'lip_soft'])
  })

  it('keeps at most the limit', () => {
    expect(suggestions(WORDS, '', 2)).toEqual(WORDS.slice(0, 2))
  })
})
