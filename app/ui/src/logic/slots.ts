// The controller's profile slots: what the UI computes from them.
import type { Slots } from '@/api/generated/Slots'

/** The LED colour of every slot: yellow. It cannot be chosen (the app always writes `FFD000` in `slots.csv`). */
export const SLOT_COLOR = '#FFD000'

/** WCAG 2.x relative luminance of a `#RRGGBB`. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/**
 * The colour of the text read over the background `hex` (`#RRGGBB`): black or white, whichever gives more contrast. With any background, one of
 * the two exceeds 4.5:1 (the worst case, a mid grey, gives about 4.6:1).
 */
export function textColor(hex: string): '#000000' | '#FFFFFF' {
  const l = luminance(hex)
  return (l + 0.05) / 0.05 >= 1.05 / (l + 0.05) ? '#000000' : '#FFFFFF'
}

/** The slot (1 to 5) that holds the profile `file`, or `null`. File names are case-insensitive (like the controller). */
export function slotOf(slots: Slots, file: string): number | null {
  const i = slots.slots.findIndex((r) => r.file?.toLowerCase() === file.toLowerCase())
  return i < 0 ? null : i + 1
}

/**
 * What the profile `file` is called, to show it: its game's name, the one in the list of profiles with no game or, if it is in
 * no slot (another PC saved it), the file without `.csv` and with spaces instead of `_`.
 */
export function profileName(
  file: string,
  games: readonly { name: string; file: string | null }[],
  standalone: readonly { name: string; file: string }[],
): string {
  const equal = (f: string | null) => f?.toLowerCase() === file.toLowerCase()
  return (
    games.find((j) => equal(j.file))?.name ??
    standalone.find((p) => equal(p.file))?.name ??
    file.replace(/\.csv$/i, '').replace(/_/g, ' ')
  )
}

type ListSlot = Slots['slots'][number]

/** The app's slot is the same as the one the controller stores: the same profile (case-insensitive). The colour does not count: it cannot be chosen. */
export function sameSlot(a: ListSlot, b: ListSlot | undefined): boolean {
  if (!b) return false
  return (a.file?.toLowerCase() ?? null) === (b.file?.toLowerCase() ?? null)
}
