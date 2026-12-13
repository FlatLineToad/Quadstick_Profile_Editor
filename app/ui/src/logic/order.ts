// The order of the games list, as someone reading the active language expects it (`formato().compare`).
//
// The core sorts by bytes and leaves «Ōkami» after «Zelda»; here Ō goes with O, Á with A
// and case is ignored.

import type { GameView } from '@/api/generated/GameView'
import { formatters } from '@/i18n/state'

export function compareNames(a: string, b: string): number {
  return formatters().compare(a, b)
}

/** A copy of the list, sorted by name. */
export function sortByName<T extends { name: string }>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => compareNames(a.name, b.name))
}

/** A copy of the list, sorted by name (and by appid if the names tie). */
export function sortGames(games: readonly GameView[]): GameView[] {
  return [...games].sort((a, b) => compareNames(a.name, b.name) || a.appid - b.appid)
}
