/**
 * The joystick settings that fix the two inner circles, as the profile stores them
 * (`joystick_deflection_maximum` and `_minimum`, in % of the ADC reading over its reference).
 */
export interface JoystickSettings {
  maxDeflection: number
  minDeflection: number
}

/** By default, the same figures as the firmware (`prefs_defaults`). */
export const FACTORY_JOYSTICK: JoystickSettings = { maxDeflection: 25, minDeflection: 8 }
