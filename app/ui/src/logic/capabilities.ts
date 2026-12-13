// What controller v1 does: a copy of app/protocol/capabilities_v1.json.
//
// It is copied instead of imported because the JSON lives outside `app/ui` and the Vite server does not
// serve files from outside. `capabilities.test.ts` checks that the lists are equal.
//
// `INPUTS` and `OUTPUTS` are what the editor offers; the controller also runs `EXTRA_INPUTS`, `EXTRA_OUTPUTS`, the keys
// (`kb_` + `KEYBOARD`) and the preferences a mode sheet sets (`MODE_SETTINGS`), like the core's `Capabilities`.

/** The inputs controller v1 can measure, in the order of the JSON. */
export const INPUTS = [
  'mp_left_sip',
  'mp_left_puff',
  'mp_center_sip',
  'mp_center_puff',
  'mp_right_sip',
  'mp_right_puff',
  'mp_left_sip_soft',
  'mp_left_puff_soft',
  'mp_center_sip_soft',
  'mp_center_puff_soft',
  'mp_right_sip_soft',
  'mp_right_puff_soft',
  'right_sip',
  'right_puff',
  'right_sip_soft',
  'right_puff_soft',
  'lip',
  'left',
  'right',
  'up',
  'down',
  'digital_in_1',
  'digital_in_2',
] as const

/** The Xbox 360 controller outputs that controller v1 can produce: the only ones that can be chosen. */
export const OUTPUTS = [
  'A',
  'B',
  'X',
  'Y',
  'left_bumper',
  'right_bumper',
  'left_trigger',
  'right_trigger',
  'left_stick',
  'right_stick',
  'back',
  'start',
  'guide',
  'dpad_N',
  'dpad_E',
  'dpad_S',
  'dpad_W',
  'left_joy_left',
  'left_joy_right',
  'left_joy_up',
  'left_joy_down',
  'right_joy_left',
  'right_joy_right',
  'right_joy_up',
  'right_joy_down',
] as const

export type Output = (typeof OUTPUTS)[number]

export function isControllerOutput(s: string): s is Output {
  return (OUTPUTS as readonly string[]).includes(s)
}

/**
 * Inputs the controller runs beyond `INPUTS`: tube combinations, joystick zones, `any_direction`, `center`, `constant` and
 * `lip_soft`. Of these the editor assigns only the tube combinations (`COMBINATION_INPUTS`).
 */
export const EXTRA_INPUTS = [
  'mp_left_center_sip',
  'mp_left_center_sip_soft',
  'mp_left_center_puff',
  'mp_left_center_puff_soft',
  'mp_right_center_sip',
  'mp_right_center_sip_soft',
  'mp_right_center_puff',
  'mp_right_center_puff_soft',
  'mp_left_right_sip',
  'mp_left_right_sip_soft',
  'mp_left_right_puff',
  'mp_left_right_puff_soft',
  'mp_triple_sip',
  'mp_triple_sip_soft',
  'mp_triple_puff',
  'mp_triple_puff_soft',
  'N',
  'NE',
  'E',
  'SE',
  'S',
  'SW',
  'W',
  'NW',
  'N_inner',
  'NE_inner',
  'E_inner',
  'SE_inner',
  'S_inner',
  'SW_inner',
  'W_inner',
  'NW_inner',
  'any_direction',
  'center',
  'constant',
  'lip_soft',
] as const

/** Outputs the controller runs and the editor does not assign: the diagonal D-pad, the mouse and the mode change. */
export const EXTRA_OUTPUTS = [
  'dpad_NE',
  'dpad_SE',
  'dpad_SW',
  'dpad_NW',
  'mouse_left',
  'mouse_right',
  'mouse_up',
  'mouse_down',
  'mouse_wheel_up',
  'mouse_wheel_down',
  'mouse_pan_left',
  'mouse_pan_right',
  'mouse_back',
  'mouse_forward',
  'mouse_left_button',
  'mouse_right_button',
  'mouse_middle_button',
  'increment_mode',
  'decrement_mode',
] as const

/** The keyboard keys the controller runs: the output is `kb_` and the name. */
export const KEYBOARD = [
  'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w',
  'x', 'y', 'z', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'enter', 'escape', 'backspace', 'tab', 'space',
  'minus', 'equal', 'opening_bracket', 'closing_bracket', 'backslash', 'non_us_hashmark_and_tilde', 'semicolon',
  'apostrophe', 'grave_accent_and_tilde', 'comma', 'dot', 'slash', 'caps_lock', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6',
  'f7', 'f8', 'f9', 'f10', 'f11', 'f12', 'printscreen', 'roll_lock', 'pause', 'insert', 'home', 'page_up', 'delete',
  'end', 'page_down', 'right_arrow', 'left_arrow', 'down_arrow', 'up_arrow', 'num_lock', 'keypad_slash',
  'keypad_asterisk', 'keypad_minus', 'keypad_plus', 'keypad_enter', 'keypad_1', 'keypad_2', 'keypad_3', 'keypad_4',
  'keypad_5', 'keypad_6', 'keypad_7', 'keypad_8', 'keypad_9', 'keypad_0', 'keypad_dot', 'non_us_backslash_and_pipe',
  'application', 'power', 'equal_sign', 'f13', 'f14', 'f15', 'f16', 'f17', 'f18', 'f19', 'f20', 'f21', 'f22', 'f23',
  'f24', 'execute', 'help', 'manu', 'select', 'stop', 'again', 'undo', 'cut', 'copy', 'paste', 'find', 'mute',
  'volume_up', 'volume_down', 'locking_caps_lock', 'locking_num_lock', 'lockingroll_lock', 'keypad_comma',
  'keypad_equal_sign', 'international1', 'international2', 'international3', 'international4', 'international5',
  'international6', 'international7', 'international8', 'international9', 'lang1', 'lang2', 'lang3', 'lang4',
  'lang5', 'lang6', 'lang7', 'lang8', 'lang9', 'alternate_erase', 'sisreq', 'cancel', 'clear', 'prior', 'return',
  'separator', 'out', 'oper', 'clear_and_again', 'crsel_andprops', 'exsel', 'keypad_00', 'keypad_000',
  'thousands_separator', 'decimal_separator', 'currency_unit', 'currency_sub_unit', 'keypad_opening_parenthesis',
  'keypad_closing_parenthesis', 'keypad_opening_brace', 'keypad_closing_brace', 'keypad_tab', 'keypad_backspace',
  'keypad_a', 'keypad_b', 'keypad_c', 'keypad_d', 'keypad_e', 'keypad_f', 'keypad_xor', 'keypad_caret',
  'keypad_percentage', 'keypad_less_than_sign', 'keypad_greater_than_sign', 'keypad_amp', 'keypad_amp_amp',
  'keypad_pipe', 'keypad_pipe_pipe', 'keypad_colon', 'keypad_hashmark', 'keypad_space', 'keypad_at',
  'keypad_exclamation_sign', 'keypad_memory_store', 'keypad_memory_recall', 'keypad_memory_clear',
  'keypad_memory_add', 'keypad_memory_subtract', 'keypad_memory_multiply', 'keypad_memory_divide',
  'keypad_plus_and_minus', 'keypad_clear', 'keypad_clear_entry', 'keypad_binary', 'keypad_octal', 'keypad_decimal',
  'keypad_hexadecimal', 'left_control', 'left_shift', 'left_alt', 'left_gui', 'right_control', 'right_shift',
  'right_alt', 'right_gui',
] as const

/** The preferences a row of a mode sheet sets while the mode is active, with the range of their value (both ends included). */
export const MODE_SETTINGS: Readonly<Record<string, readonly [number, number]>> = {
  sip_puff_threshold_soft: [5, 100],
  sip_puff_threshold: [1, 100],
  sip_puff_maximum: [10, 100],
  sip_puff_delay_soft: [100, 3000],
  sip_threshold_soft: [0, 100],
  sip_threshold: [0, 100],
  sip_maximum: [0, 100],
  puff_threshold_soft: [0, 100],
  puff_threshold: [0, 100],
  puff_maximum: [0, 100],
  joystick_deflection_maximum: [10, 100],
  joystick_deflection_minimum: [0, 100],
  deflection_multiplier_up: [1, 1000],
  deflection_multiplier_down: [1, 1000],
  deflection_multiplier_left: [1, 1000],
  deflection_multiplier_right: [1, 1000],
  joystick_D_Pad_inner: [10, 100],
  joystick_D_Pad_outer: [10, 100],
  joystick_dead_zone_shape: [0, 1],
  brightness: [0, 100],
  volume: [0, 100],
  enable_swap_inputs: [0, 1],
  lip_position_minimum: [1, 100],
  lip_position_maximum: [5, 100],
  mouse_speed: [0, 1000],
  mouse_response_curve: [0, 2],
}

/**
 * The mouthpiece tube combinations, the only place the interface writes them: the editor's name for each one (its tubes from
 * left to right, as in `GROUPS`), the prefix of its inputs (`mp_right_center_sip`) and its sensors (PS1 left, PS2 center,
 * PS3 right), like `COMBINATIONS` of the core's `tubes.rs`. A fifth one (`mp_right_mode_*`) would be added here.
 */
export const COMBINATION_TUBES = [
  { group: 'leftCenter', prefix: 'mp_left_center', sensors: [1, 2] },
  { group: 'centerRight', prefix: 'mp_right_center', sensors: [2, 3] },
  { group: 'leftRight', prefix: 'mp_left_right', sensors: [1, 3] },
  { group: 'triple', prefix: 'mp_triple', sensors: [1, 2, 3] },
] as const

export type CombinationTubes = (typeof COMBINATION_TUBES)[number]
export type Combination = CombinationTubes['group']

/** The tube combination of an input (`mp_right_center_sip_soft` → center and right), or `null`. Case-sensitive, like the firmware. */
export function combinationOf(input: string): CombinationTubes | null {
  const m = /^(.+)_(sip|puff)(_soft)?$/.exec(input)
  return (m && COMBINATION_TUBES.find((c) => c.prefix === m[1])) ?? null
}

/**
 * The mouthpiece tube combinations among `EXTRA_INPUTS` (`mp_left_center_sip`…), in the order of the JSON: the controller
 * runs them and the editor can assign them, like the core's `Capabilities::combination_inputs`.
 */
export const COMBINATION_INPUTS: readonly string[] = EXTRA_INPUTS.filter((i) => combinationOf(i) !== null)

/** What the editor can assign: an input with a row of its own or a tube combination (the core's `assignable_input`). */
export function assignableInput(s: string): boolean {
  return (INPUTS as readonly string[]).includes(s) || COMBINATION_INPUTS.includes(s)
}

/** The controller runs this input (case-sensitive, like the firmware). */
export function runsInput(s: string): boolean {
  return (INPUTS as readonly string[]).includes(s) || (EXTRA_INPUTS as readonly string[]).includes(s)
}

/** The controller runs this output: one of the editor's, an extra one or a key (case-sensitive, like the firmware). */
export function runsOutput(s: string): boolean {
  return (
    isControllerOutput(s) ||
    (EXTRA_OUTPUTS as readonly string[]).includes(s) ||
    (s.startsWith('kb_') && (KEYBOARD as readonly string[]).includes(s.slice(3)))
  )
}

/** The name of the preference a mode sets with this output, as `MODE_SETTINGS` writes it (`Mouse_Speed` → `mouse_speed`); `null` if it is not one. */
export function modeSettingName(output: string): string | null {
  return Object.keys(MODE_SETTINGS).find((k) => k.toLowerCase() === output.toLowerCase()) ?? null
}

/** The range of the preference a mode sets with this output (`mouse_speed`), without regard to case; `null` if it is not one. */
export function modeSetting(output: string): readonly [number, number] | null {
  const key = modeSettingName(output)
  return key === null ? null : MODE_SETTINGS[key]
}

/** The value of a mode setting row is applied: a single input, a whole number (optional sign and digits) inside the range. */
export function modeSettingValueOk(range: readonly [number, number], inputs: readonly string[]): boolean {
  if (inputs.length !== 1 || !/^[+-]?[0-9]+$/.test(inputs[0])) return false
  const v = Number(inputs[0])
  return v >= range[0] && v <= range[1]
}
