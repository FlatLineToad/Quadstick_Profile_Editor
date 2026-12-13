// The "map photo does not shrink when the window is widened" comparison, used by `smoke.mjs` (`mapZonesByWidth`) with
// what it measures in the real window. It is a pure function, with nothing from the page or from Node, so that it can be
// tested with vitest (`src/tests/photo-does-not-shrink.test.ts`): a comparison that is only alive through each run's data
// has never been seen to fail.

/** How much the photo may drop from one measurement to the next, in px, without counting as shrinking (browser rounding). */
export const PHOTO_TOLERANCE = 2

/**
 * Compares each measurement with the previous one OF THE SAME TEXT SIZE, from narrower to wider window, within each map mode
 * (stacked or side). The only step left out is stacked to side when widening: there the photo goes from filling the
 * card to leaving room for the side labels and may measure less (a decision by the coordinator; that step only has to
 * meet the 300 px floor, which is checked separately). Going from side to stacked when widening IS compared. A drop of up
 * to `PHOTO_TOLERANCE` px is not shrinking.
 *
 * The step where the sidebar unfolds (from icons only to icons with their names: below 44 rem of window, that is 704 px with
 * normal text and 1056 px with the text at 150 %) is also left out: the sidebar takes width from the content, so the card,
 * and with it the photo, can measure less than in the narrower window. That step too only has to meet the 300 px floor.
 * Measurements without `sidebar` are compared as before.
 *
 * The step where the panel of the chosen button moves from below the map to beside it (a map card of 72 rem or more) is left
 * out as well: the column takes width from the map, so the photo can measure less than in the narrower window (accepted by
 * the owner on 2026-12-02: the panel stays next to what was chosen). That step too only has to meet the 300 px floor.
 * Measurements without `panel` are compared as before.
 *
 * @param {{ width: number, text: string, mode: 'stacked' | 'side', photo: number, sidebar?: 'folded' | 'unfolded', panel?: 'below' | 'beside' }[]} rows the measurements, in any order
 * @param {string[]} texts the names of the text sizes, as they appear in `rows[].text`
 * @returns {{ shrunk: string[], excluded: string[] }} the steps where the photo shrinks and those left out, as text
 */
export function comparePhoto(rows, texts) {
  const shrunk = []
  const excluded = []
  for (const name of texts) {
    const ofText = rows.filter((f) => f.text === name).sort((a, b) => a.width - b.width)
    for (let i = 1; i < ofText.length; i++) {
      const before = ofText[i - 1]
      const now = ofText[i]
      if (before.mode === 'stacked' && now.mode === 'side') {
        excluded.push(`${name}: ${before.width} → ${now.width} px, photo ${before.photo} → ${now.photo} px`)
        continue
      }
      if (before.sidebar === 'folded' && now.sidebar === 'unfolded') {
        excluded.push(`${name}: ${before.width} → ${now.width} px, the sidebar unfolds, photo ${before.photo} → ${now.photo} px`)
        continue
      }
      if (before.panel === 'below' && now.panel === 'beside') {
        excluded.push(`${name}: ${before.width} → ${now.width} px, the output panel moves beside the map, photo ${before.photo} → ${now.photo} px`)
        continue
      }
      if (now.photo < before.photo - PHOTO_TOLERANCE) shrunk.push(`${name}: ${before.width} → ${now.width} px (${before.mode} → ${now.mode}), photo ${before.photo} → ${now.photo} px`)
    }
  }
  return { shrunk, excluded }
}
