// @vitest-environment node
//
// In ALL the interface code and not only in the four boxes of the first batch: no layout break
// in pixels (`@min-[760px]`) or per window (`sm:`), and no width cap in pixels (`max-w-[1600px]`).
//   - A container query in `px` does not grow with the font: with the font at 200 % the same container has half the «rems» and
//     the break fires late or never. In `rem` the break follows the font, and with normal font it is the same number.
//   - A window query (`sm:`…) measures the window, not the screen: with the sidebar open the real space is 13.5 rem
//     smaller, and the settings row split into two columns in a 20 rem container.
// Exception: the `sm:max-w-*` cap of the five dialogs. It only limits the width (`w-full` leaves them in the window: they do not clip).
import { describe, expect, it } from 'vitest'
import { SOURCES, matches } from './source-files'

const DIALOGS = [
  'components/ui/dialog.tsx',
  'components/ui/alert-dialog.tsx',
  'components/GestureSelector.tsx',
  'components/OutputSelector.tsx',
  'components/ProfileDetailsDialog.tsx',
  'components/BehaviorGuide.tsx',
]

describe('G-02 batch 2: no breakpoints in pixels or per window', () => {
  it('there are files to read', () => {
    expect(SOURCES.length).toBeGreaterThan(30)
    expect(SOURCES.some((f) => f.name === 'screens/Editor.tsx')).toBe(true)
  })

  it('no container query or media query in pixels (`@min-[Npx]`, `min-[Npx]`…)', () => {
    expect(matches(/(?:^|[^\w-])@?(?:min|max)-\[[\d.]+px\](?:\/[\w-]+)?:/g)).toEqual([])
  })

  it('no window variant (`sm:`, `md:`, `lg:`, `xl:`, `2xl:`), except the width cap of the dialogs', () => {
    const WINDOW = /(?<![\w@[-])(?:max-)?(?:sm|md|lg|xl|2xl):(?=[!\w[@-])/g
    expect(matches(WINDOW, DIALOGS)).toEqual([])
    // In the dialogs, only `sm:max-w-*`.
    const full = /(?<![\w@[-])(?:max-)?(?:sm|md|lg|xl|2xl):[\w[@!-][^\s"'`]*/g
    for (const d of DIALOGS) {
      const ownNames = matches(full).filter((h) => h.startsWith(`${d}:`))
      for (const h of ownNames) expect(h, 'in a dialog only the width cap is allowed').toMatch(/: sm:max-w-/)
    }
  })

  it('no width cap in pixels (`max-w-[1600px]`): it grows with the font, in `rem`', () => {
    expect(matches(/(?<![\w-])max-w-\[[\d.]+px\]/g)).toEqual([])
  })
})
