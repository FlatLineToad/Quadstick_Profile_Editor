// Threshold clashes as the core sends them (`PrefProblem`, task R3) for the tests that put one in the mock-up with
// `DemoControl.setPrefProblem`, and the text the screen composes for each one in Spanish (the language the tests run in).
import type { PrefProblem } from '@/api/generated/PrefProblem'

/** The controller's soft sip threshold (20 %) over this game's hard one (12 %): what the mock-up's «Thresholds that don’t fit together» puts. */
export const SIP_CLASH: PrefProblem = {
  code: 'not_below',
  lower: { name: 'sip_threshold_soft', value: 20, origin: 'controller' },
  upper: { name: 'sip_threshold', value: 12, origin: 'game' },
  gap: 1,
}

/** `SIP_CLASH` as the core used to write it, which is what the screen says with `es`. */
export const SIP_CLASH_TEXT =
  '«Umbral suave del sorbo» (20 %, del mando) tiene que quedar por debajo de «Umbral fuerte del sorbo» (12 %, de este juego) (al menos 1 punto de diferencia); con eso el mando descarta los umbrales de esta sensibilidad y usa los de fábrica'

/** `SIP_CLASH` as the core writes it in the error that blocks saving (English, like its log), which is what the mock-up refuses with. */
export const CORE_SIP_CLASH_TEXT =
  '"Soft sip threshold" (20 %, from the controller) must be below "Hard sip threshold" (12 %, from this game) (at least 1 point of difference); because of that the controller discards the thresholds of this sensitivity and uses the factory ones'

/** This game's soft sip threshold (45 %) over the controller's hard one (40 %): a clash that is not a row of this game's hard one. */
export const CONTROLLER_HARD_CLASH: PrefProblem = {
  code: 'not_below',
  lower: { name: 'sip_threshold_soft', value: 45, origin: 'game' },
  upper: { name: 'sip_threshold', value: 40, origin: 'controller' },
  gap: 1,
}

/** The shared maximum past 100 %. */
export const MAXIMUM_ABOVE: PrefProblem = {
  code: 'over_100',
  pref: { name: 'sip_puff_maximum', value: 120, origin: 'controller' },
}
