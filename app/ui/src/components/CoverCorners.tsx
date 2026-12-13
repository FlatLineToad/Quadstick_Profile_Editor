// The two corners over a cover in Games (spec 2026-12-04 §5.2):
// - top left, the controller slot that carries the profile: a triangle in the slot yellow of the LEDs (`SLOT_COLOR`) with
//   its number in black;
// - bottom right, the profile's platform: a triangle in its colour (`--platform-<code>`), with no text.
// Both only for looking (`aria-hidden`): the card says the slot for screen readers and writes the platform under its name,
// so colour is never the only cue. About 44 px of side at the normal text size (2.75rem: they grow with the app's text
// size), clipped by the cover's rounded corner (the box that holds them inherits its radius), and each with a 1 px line
// along its diagonal so it does not fuse with a cover of its own colour: light on the platform colours, dark on the yellow,
// where a light line could not stand out (`tests/contrast.test.tsx`). It goes inside the cover's `relative` box.
import type { GamePlatform } from '@/api/generated/GamePlatform'
import { SLOT_COLOR, textColor } from '@/logic/slots'

export function CoverCorners({ slot, platform }: { slot: number | null; platform: GamePlatform | null }) {
  if (slot === null && platform === null) return null
  const ink = textColor(SLOT_COLOR)
  return (
    <span className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]">
      {slot !== null && (
        <span
          aria-hidden="true"
          data-corner="slot"
          className="absolute top-0 left-0 size-[2.75rem] [clip-path:polygon(0_0,100%_0,0_100%)]"
          style={{ backgroundColor: SLOT_COLOR, color: ink }}
        >
          {/* Its lower edge on the diagonal, turned about the bottom-left corner: the line stays inside the triangle. */}
          <span data-diagonal="" className="absolute bottom-0 left-0 h-px w-[142%] origin-bottom-left -rotate-45" style={{ backgroundColor: ink }} />
          {/* At the centre of the circle that fits in the triangle (29.3 % of the side from each leg). */}
          <span className="absolute top-[29.3%] left-[29.3%] -translate-x-1/2 -translate-y-1/2 text-sm leading-none font-semibold tabular-nums">{slot}</span>
        </span>
      )}
      {platform !== null && (
        <span
          aria-hidden="true"
          data-corner="platform"
          data-platform={platform}
          className="absolute right-0 bottom-0 size-[2.75rem] [clip-path:polygon(100%_0,100%_100%,0_100%)]"
          style={{ backgroundColor: `var(--platform-${platform})` }}
        >
          {/* Its upper edge on the diagonal, turned about the bottom-left corner: the line stays inside the triangle. */}
          <span
            data-diagonal=""
            className="absolute top-full left-0 h-px w-[142%] origin-top-left -rotate-45"
            style={{ backgroundColor: 'var(--on-platform)' }}
          />
        </span>
      )}
    </span>
  )
}
