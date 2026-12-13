// What the screen can say of the controller's profiles after a firmware update (`profilesAfterUpdate` in `state.ts`), for the
// firmware panel and the notice at the top: never a promise that may be false.
import { useAppState } from '@/state'
import { useTexts } from '@/i18n/state'

/**
 * That they are kept; that they may be gone and the app has their copy (after moving the controller to the layout of the loader
 * A, also through the rescue mode); or nothing (`null`), when the update is one this window did not see.
 */
export function useProfilesNote(): string | null {
  const t = useTexts()
  const profiles = useAppState((e) => e.profilesAfterUpdate)
  return profiles === 'kept' ? t.firmware.profilesKept : profiles === 'may_be_gone' ? t.firmware.profilesCopied : null
}
