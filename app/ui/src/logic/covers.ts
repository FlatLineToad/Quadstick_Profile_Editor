// The covers of the cards, one per profile.
//
// A card with a profile (a game's or one without a game) shows its profile's cover: its own if it has one, otherwise its
// game's Steam cover (`Api.profileCover`). A game without a profile shows its Steam cover (`Api.cover`). Each has its key
// in the covers loader, so that changing a profile's cover forgets only that card's (`Loader.forget`).

import type { Api } from '@/api/api'
import { createLoader, type Loader } from '@/logic/loader'

const PROFILE = 'profile:'
const GAME = 'game:'

/** The key of a card's cover: `profile:<file>` when it has a profile, `game:<appid>` otherwise. */
export function coverKey(card: { file: string | null; appid: number | null }): string {
  return card.file !== null ? `${PROFILE}${card.file}` : `${GAME}${card.appid}`
}

/** The cover a key names, as a `data:` URL, or `null` if there is none (a key that names neither asks for nothing). */
function coverOf(api: Pick<Api, 'cover' | 'profileCover'>, key: string): Promise<string | null> {
  if (key.startsWith(PROFILE)) return api.profileCover(key.slice(PROFILE.length))
  const appid = key.startsWith(GAME) ? Number(key.slice(GAME.length)) : Number.NaN
  return Number.isInteger(appid) ? api.cover(appid) : Promise.resolve(null)
}

/** The app's covers loader (at most two requests at a time, see `logic/loader.ts`), keyed by `coverKey`. */
export function createCoverLoader(api: Pick<Api, 'cover' | 'profileCover'>, limit = 2): Loader<string, string | null> {
  // A cover that fails is a cover that does not exist: it is not retried in a loop.
  return createLoader((key: string) => coverOf(api, key).catch(() => null), limit)
}
