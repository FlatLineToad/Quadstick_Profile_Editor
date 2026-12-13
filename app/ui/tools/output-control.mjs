// Which control in the map photo each output belongs to, for `smoke.mjs`. The control (`[data-control]`, its line and its
// label) and the photo zone (`[data-output]`) are two different things in the drawing, and the only link between them is
// the `CONTROLS` table in `src/components/map-geometry.ts`. The smoke test cannot import a TypeScript file, so this is a
// hand-made copy: `src/tests/output-control.test.tsx` compares it with `CONTROLS` (and with what the map renders) so that
// it cannot drift silently.

/**
 * The photo control (its line and its label) that an output belongs to: a stick and its four directions, for example,
 * are a single one. `null` if the output belongs to no control.
 *
 * @param {string} output
 * @returns {string | null}
 */
export function outputControl(output) {
  const own = { left_trigger: 'LT', left_bumper: 'LB', back: 'back', guide: 'guide', start: 'start', right_trigger: 'RT', right_bumper: 'RB', Y: 'Y', B: 'B', X: 'X', A: 'A' }
  if (Object.hasOwn(own, output)) return own[output]
  return (output.startsWith('dpad_') ? 'dpad' : output.startsWith('left_') ? 'LS' : output.startsWith('right_') ? 'RS' : null)
}
