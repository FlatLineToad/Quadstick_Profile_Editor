# Where the catalogue comes from

Everything in this folder was written for this crate (GPL-3.0-or-later). Nothing was taken from another
program's code or data files. The lists hold **names and functional facts only** (the kind of value, range,
default, unit, options, whether a preference can be set per mode); no descriptions, labels or sentences were
copied from anywhere.

Collected on 2026-12-18.

## Sources

| Key | Source |
|---|---|
| **manual** | The public QuadStick user manual, `https://quadstick.s3.amazonaws.com/documents/user_manual/um/` (page names below are its `.htm` files) |
| **firmware** | Our firmware, `firmware/core/qs_run.c`: `PREFS` (names, ranges, per-mode flag), `prefs_defaults`, `FUNCS`, `input_id`, `output_id`, `FACTORY` |
| **capabilities** | `app/protocol/capabilities_v1.json`: what our controller runs |
| **compat** | Our document `firmware/COMPATIBILIDAD_PERFILES_QUADSTICK.md` (group sizes, the old input names, function arity) |
| **profiles** | The names used by the 316 factory profiles kept locally outside git (`perfiles-qs/csv`); only the names were read, no profile is copied here |
| **interface** | `.scratch/qpe-todo-propio/interfaz.md`: the behaviour the app relies on, described in our own words |

The firmware, compat and interface files are in the original repository, not included here.

## `names.json`

### `inputs` (140)

| Names | Source |
|---|---|
| The mouthpiece tubes and their combinations, the side tube, `lip`, the joystick directions and zones, `any_direction`, `usb_1_*` / `usb_2_*` directions, zones and buttons 1 to 15, `digital_in_1` to `8`, `center`, `constant` | manual, `dropdown_list_for_inputs` (and `input_jack_with_two_switches`, `usb_a_jack_with_two_switches`, `lip_sensor_jack_with_two_switches`, `input_output_jack` for the eight digital inputs) |
| `usb_1_button_16` | profiles (8 uses) |
| `usb_2_button_16` | compat counts 72 `usb_*` inputs, 36 per controller, which needs a 16th button on both; **inferred**, not seen in a profile |
| `mp_right_mode_sip` | profiles (2 uses); also named in the app's own tests |
| `mp_right_mode_puff`, `mp_right_mode_sip_soft`, `mp_right_mode_puff_soft` | compat counts 4 `mp_right_mode_*` names; the other three are **inferred** from the pattern of the other tube names |

The manual's input page also lists `lip_soft`, `right_sip_long` and `right_puff_long`. They are kept out of
`inputs` and listed as old names instead (`LEGACY_INPUTS` in `src/vocab.rs`: `lip_soft`, `push`,
`right_sip_long`, `right_puff_long`, `bluetooth_status`), as compat lists them.

`none` is not an input name; the validator accepts it as "no input" (interface).

### `outputs` (406 names: 393 with the PlayStation convention, 380 with the Xbox one, 367 in both)

| Names | Platform | Source |
|---|---|---|
| Controller, mouse, digital outputs 1 and 2 (`digital_out1_on`…), system control, infrared (`ir_*`) and keyboard (`kb_*`) names | as each page lists them: a name on both pages is `both` | manual, `playstation_output_names` and `xbox_output_names` |
| `kb_locking_caps_lock`, `kb_crsel_andprops` | both | the manual pages print these two with a search-and-replace slip (`…caXBox_lock`, `…andproXBox`); the spelling here is that of capabilities |
| `kb_application` | both | capabilities (keyboard list); not on the manual pages |
| `capture` | xbox | manual, `usb_emulation_mode_5__nintendo_switch_`; profiles (27 uses) |
| `touch`, `touch_up`, `touch_down`, `touch_left`, `touch_right` | both | manual, `usb_emulation_mode_4__ps4_`; profiles |
| `xac_left_{A,B,LB,LS,view,menu,up,down}`, `xac_right_{X,Y,RB,RS,view,menu,up,down}` | both | profiles (the manual's `xbox_adaptive_controller` page names `xac_left_up` and `xac_right_up` and shows the rest as pictures) |
| `digital_out3_{on,off,toggle}`, `digital_out4_{on,off,toggle}` | both | compat (`digital_out1..4_{on,off,toggle}`, 12 names); manual, `input_output_jack` (four digital outputs) |
| `digital_out_1` to `digital_out_4` | both | manual, `input_output_jack` (usable "just like a controller button"); profiles (`digital_out_1`, `digital_out_2`) |
| Every preference that can be set per mode (50 of the 54 names), except the four below | both, except `joystick_warning` and `joystick_alarm` (playstation, per compat) | manual, `preferences`: a per-mode preference is chosen from the outputs list in column A. The manual does not say which preferences are in that list, so the per-mode ones are included |
| `none` | both | profiles (48 rows, in column A, with or without an input); compat: a row with the output `none` does nothing on the QuadStick. Seen in the factory profiles, accepted by the previous validator (parity check, 2026-12-18) |

The acceleration and gyroscope names are `playstation` because only the PlayStation page lists them.

`titan_two`, `enable_usb_a_host`, `enable_left_side_tube` and `sip_puff_delay_hard` are per-mode preferences in
`settings.json` but **not** outputs: the factory profiles set them only in a `Preferences` sheet, never in column A
of a mode, and the previous validator did not take them as output names (an action may be called `titan two`;
parity check, 2026-12-18).

### `functions` (14)

manual, `dropdown_list_for_ouput_functions`. The order in `src/vocab.rs` and the number of parameters of
each are those of compat; the parameter ranges are those of interface §3.1 (for the functions our firmware
runs they can be compared with `FUNCS`).

## `settings.json` (58 definitions)

| Names | Fields | Source |
|---|---|---|
| The 28 preferences our firmware applies | name, range, per-mode flag: firmware `PREFS`; default: firmware `prefs_defaults` (not the manual's, which differ for four of them); unit: manual, `preferences` (the three per-direction sip and puff thresholds take the unit of the shared ones) |
| `anti_dead_zone`, `joystick_warning`, `joystick_alarm`, `usb_1_multiplier_*`, `usb_2_multiplier_*`, `bluetooth_device_mode`, `bluetooth_authentication_mode`, `bluetooth_connection_mode`, `bluetooth_throttle`, `enable_select_files`, `enable_usb_a_device`, `enable_DS3_emulation`, `enable_rumble` | name, default, unit | manual, `preferences` |
| options of the three Bluetooth choices | | manual, `settings` (Bluetooth). The manual writes one connection option as two words ("auto master"); it is listed here as `auto`, **unconfirmed** |
| options of `enable_DS3_emulation` (`0` to `7`) | | manual, `emulation_preference_settings`, `usb_emulation_mode_6__disable_flash_`, `usb_emulation_mode_7__ds4_`. `firmwareMayAddMore` because the profiles use a higher value (`9`) |
| options of `mouse_response_curve` (`0`, `1`, `2`) | | manual, `preferences` and `miscellaneous_tab` |
| `digital_out_3`, `digital_out_4` | name | manual, `input_output_jack`; profiles (`digital_out_4`) |
| `titan_two` | name | manual, `beloader_pro_and_beloader`; profiles |
| `enable_auto_zero`, `usb_2_dead_zone`, `watchdog_disable`, `bluetooth_remote_address` | name | interface §3.1 (settings with special rules); `enable_auto_zero` also in manual, `miscellaneous_tab`, and `usb_2_dead_zone` in profiles |
| `usb_1_dead_zone`, `enable_left_side_tube`, `enable_usb_a_host`, `sip_puff_delay_hard` | name | profiles (`Preferences` sheets); `enable_usb_a_host` and the long-press delay are also described in the manual (`miscellaneous_tab`, `sip_puff_tab`) |

Decisions:

- **Editor kind.** `toggle` for the on/off settings (the manual gives them as 0/1 or on/off), `choice` for
  the five settings with a closed list of values, `text` for `bluetooth_remote_address`, `integer` for the rest.
- **Per-mode flag.** For the 28 firmware preferences it is the firmware's. For the others: every preference
  except the four `digital_out_N` (which are relay outputs inside a mode sheet). The manual marks the per-mode
  ones by cell colour only; the profiles confirm `anti_dead_zone`, `usb_1_dead_zone` and `usb_1_multiplier_*`.
- **Ranges.** Only the 28 firmware preferences have one (the firmware's). No range is invented for the rest.

## `template.csv`

Written for this app; it is not derived from any QuadStick template. One mode sheet with the Xbox names:

- a row for each of the 25 outputs of capabilities (`outputs`), in that order, all `normal`;
- the gestures of our firmware's built-in profile (firmware `FACTORY`): the centre tube on `A`, `B`, `X`, `Y`,
  the left tube on the triggers, the joystick on the left stick;
- the other rows have no input (the D-pad among them);
- `increment_mode` on the side tube (`right_sip`), so a second mode can be reached.

## Not found in our sources

Left out because none of the sources above confirms them:

- **About 3 preference definitions** (interface counts 61; here there are 58). The manual's Misc tab describes
  settings whose file names it does not give (CronusMax, voice commands over USB, file management over the serial
  port).
- **Ranges of the preferences our firmware does not apply** (interface counts 20 definitions with a range).
- **Which per-mode preferences are in the outputs list** (interface: 45 of 57).
- **The exact PlayStation-only and Xbox-only sets** (interface: 21 and 13 names; here 26 and 13).
- `usb_*` and Bluetooth **output** names: interface mentions that such names exist; none appears in the manual
  pages or in the profiles.
- Names that appear in profiles only as mistakes are not included: `joystick_dead_zone` (1 use, in a
  `Preferences` sheet), `digital_out1`, `kb_left_sh`, `kb_left_shi`, and output or function names written in an
  input column.
