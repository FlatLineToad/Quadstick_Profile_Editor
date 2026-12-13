// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { GameView } from '@/api/generated/GameView'
import { sortGames } from './order'

const j = (name: string, appid = 1): GameView => ({
  appid,
  name,
  has_profile: false,
  file: null,
  platform: null,
  own_cover: false,
})

describe('order of the games', () => {
  it('sorts as in Spanish: Ō goes with O and Á with A, ignoring case', () => {
    const sorted = sortGames([
      j('Zigurat'),
      j('Ōkami no Mori'),
      j('bruma'),
      j('Árbol de Cristal'),
      j('Pequeña Nave'),
    ])
    expect(sorted.map((x) => x.name)).toEqual([
      'Árbol de Cristal',
      'bruma',
      'Ōkami no Mori',
      'Pequeña Nave',
      'Zigurat',
    ])
  })
  it('does not change the list it receives and breaks ties by appid', () => {
    const list = [j('Igual', 9), j('igual', 3)]
    const sorted = sortGames(list)
    expect(sorted.map((x) => x.appid)).toEqual([3, 9])
    expect(list.map((x) => x.appid)).toEqual([9, 3])
  })
})
