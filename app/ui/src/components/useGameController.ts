// Which controller the game of the open profile sees (by the platform its card in Games has), for the editor's drawing and
// the names of its buttons («Cruz (✕)» in a PS5 profile, «ZL» in a Switch one).
import type { GamePlatform } from '@/api/generated/GamePlatform'
import { controllerOf, type ControllerKind } from '@/logic/game-controller'
import { useAppState, type AppState } from '@/state'

/** The platform of the profile `file`, as its card in Games has it (a game's or one without a game); `null` without one. */
export function platformOf(s: AppState, file: string | null): GamePlatform | null {
  if (file === null) return null
  const same = (f: string | null) => f !== null && f.toLowerCase() === file.toLowerCase()
  return (s.games?.find((g) => same(g.file)) ?? s.standaloneProfiles.find((p) => same(p.file)))?.platform ?? null
}

/** The controller the open profile's game sees: DualSense for PS5, Switch 2 Pro for Switch, the Xbox one otherwise. */
export function useGameController(): ControllerKind {
  return useAppState((s) => controllerOf(platformOf(s, s.openProfile)))
}
