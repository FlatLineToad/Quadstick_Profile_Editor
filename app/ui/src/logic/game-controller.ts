// Which controller the game sees, by the platform the profile is for: a PS5 game sees a DualSense, a Switch game a
// Switch 2 Pro, and the rest (Xbox, PC or no platform) the Xbox controller. The outputs are the same in all three (the
// profile still says `A` or `left_bumper`); what changes is the drawing (`components/map-controllers.ts`) and the name each
// button has on that controller (`labels.ts`).
import type { GamePlatform } from '@/api/generated/GamePlatform'

export type ControllerKind = 'xbox' | 'dualsense' | 'switch'

export const CONTROLLER_KINDS: readonly ControllerKind[] = ['xbox', 'dualsense', 'switch']

/** The controller a profile for `platform` shows: PS5 → DualSense, Switch → Switch 2 Pro, anything else → Xbox. */
export function controllerOf(platform: GamePlatform | null | undefined): ControllerKind {
  if (platform === 'ps5') return 'dualsense'
  if (platform === 'switch') return 'switch'
  return 'xbox'
}
