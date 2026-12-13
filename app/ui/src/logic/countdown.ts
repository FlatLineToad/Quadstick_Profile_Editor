// The countdown of «Sensores de presión» (zero) and «Joystick» (calibrate) on the «Mando» screen: a click does not take the
// reading at once, it leaves these seconds to let go of the mouthpiece or the joystick, and to cancel a click by mistake.
// The length of a tick is here so that a test can shorten it with `vi.mock` instead of waiting for real seconds.

/** How many seconds the countdown lasts. */
export const COUNTDOWN_SECONDS = 3

/** How long a second of the countdown is, in ms. */
export const COUNTDOWN_TICK_MS = 1000
