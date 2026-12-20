// In-memory `Api`, to see the mock-up in a browser without Tauri or a controller.
//
// It imitates what the core does with a simulated rev04b controller (sensors 1 and 2 mounted, no
// lip sensor): the view rows, the reasons, the soft < hard < max rule, the save that asks to
// confirm if the controller has another game's profile, the log and the events. The texts it
// produces (reasons, errors, log) copy the core's, which are what the user will see.
//
// Events come out on the next turn of the loop, like Tauri's, and commands take a little while
// (`delay`) so that the «Saving…» states can be seen.

import { language } from '@/i18n/languages'
import { validCell } from '../logic/behaviors'
import { bestMatch } from '../logic/titles'
import { prefLabel, prefsConflictsText, PUFF, SIP } from '../logic/prefs'
import type { Api, EventPayload, Unsubscribe, ControllerMode, EventName } from './api'
import {
  coverRefusal,
  coverSvg,
  DEMO_COVER_IMAGE,
  GAMES,
  FITTED_REV04B,
  fileName,
  treeProfile,
  importedProfile,
  PREFS,
  ownCoverOf,
  STORE_GAMES,
  template,
  type DemoCover,
  type DemoMode,
  type DemoRow,
  type DemoGame,
  type DemoProfile,
} from './demo-data'
import { DemoAdvancedEditing, generalPrefsOf, NO_GENERAL_PREFS, type GeneralPrefs } from './demo-advanced'
import type { Dialogs } from './dialogs'
import type { PrefScope } from './generated/PrefScope'
import type { ResetScope } from './generated/ResetScope'
import type { AdvancedView } from './generated/AdvancedView'
import type { FolderNotice } from './generated/FolderNotice'
import type { PrefsChain } from './generated/PrefsChain'
import type { Threshold } from './generated/Threshold'
import type { ProfilesFolderView } from './generated/ProfilesFolderView'
import type { PrefConflict } from './generated/PrefConflict'
import type { LogEntry } from './generated/LogEntry'
import type { ErrorCause } from './generated/ErrorCause'
import type { CoreError } from './generated/CoreError'
import type { OnController } from './generated/OnController'
import type { ControllerState } from './generated/ControllerState'
import type { ReportRow } from './generated/ReportRow'
import type { RowView } from './generated/RowView'
import type { Format } from './generated/Format'
import type { InitialLanguage } from './generated/InitialLanguage'
import type { ImportReport } from './generated/ImportReport'
import type { ModeReport } from './generated/ModeReport'
import type { ModeState } from './generated/ModeState'
import type { ModeView } from './generated/ModeView'
import type { GameView } from './generated/GameView'
import type { Fitted } from './generated/Fitted'
import type { FolderReason } from './generated/FolderReason'
import type { FolderOrigin } from './generated/FolderOrigin'
import type { PrefOrigin } from './generated/PrefOrigin'
import type { Pad } from './generated/Pad'
import type { StandaloneProfileView } from './generated/StandaloneProfileView'
import type { PrefView } from './generated/PrefView'
import type { PrefProblem } from './generated/PrefProblem'
import type { PrefValue } from './generated/PrefValue'
import type { PrefName } from './generated/PrefName'
import type { Problem } from './generated/Problem'
import type { SaveOutcome } from './generated/SaveOutcome'
import type { GestureDirection } from './generated/GestureDirection'
import type { Slots } from './generated/Slots'
import type { SlotsView } from './generated/SlotsView'
import type { AssignOutcome } from './generated/AssignOutcome'
import type { Telemetry } from './generated/Telemetry'
import type { CoreErrorKind } from './generated/CoreErrorKind'
import type { ProfileView } from './generated/ProfileView'
import type { SheetVocabulary } from './generated/SheetVocabulary'
import type { SheetView } from './generated/SheetView'
import type { SheetRow } from './generated/SheetRow'
import type { ModeSettingView } from './generated/ModeSettingView'
import type { ModeValue } from './generated/ModeValue'
import type { GridReason } from './generated/GridReason'
import type { Finding } from './generated/Finding'
import type { FirmwareImagesView } from './generated/FirmwareImagesView'
import type { UpdateOutcome } from './generated/UpdateOutcome'
import type { ProfilesAfterUpdate } from './generated/ProfilesAfterUpdate'
import type { GamePlatform } from './generated/GamePlatform'
import type { NewProfileDetails } from './generated/NewProfileDetails'
import type { ProfileDetails } from './generated/ProfileDetails'
import type { ProfileDataReason } from './generated/ProfileDataReason'
import type { RestoreOffer } from './generated/RestoreOffer'
import type { RescueReason } from './generated/RescueReason'
import type { UpdateStep } from './generated/UpdateStep'
import { notNumericError } from './validation'
import { assignableInput, combinationOf, COMBINATION_INPUTS, INPUTS, isControllerOutput, modeSetting, modeSettingName, modeSettingValueOk, runsInput, runsOutput } from '@/logic/capabilities'
import { padFromOutputs } from '@/logic/controller'
import type { DemoControl, SavedOption, Platform } from './platform'

export interface DemoOptions {
  /** How long each command takes, in ms (0 in tests). */
  delay?: number
  /** How long each cover takes, in ms. */
  coverDelay?: number
  /** Emit the synthetic pressure at 30 Hz. */
  telemetry?: boolean
  /** What `closeAndExit` does (in the app, Tauri closes the window). */
  onExit?: () => void
  /**
   * The controller has profile slots (`hello.slots`): it stores up to 5 profiles, one per slot. `false` by default, the controller
   * with the older firmware (a single profile).
   */
  slots?: boolean
  /**
   * The language asked for at launch, as `--language` would (in the browser, `?lang=xx` in the address). `null` by
   * default: the interface follows the saved one (in memory) and then the browser's.
   */
  language?: string | null
}

/** The slots the mock-up controller starts with: the Faro profile in 1 and the Árbol one in 2. */
function sampleSlots(): Slots {
  const empty = () => ({ file: null, color: [0x00, 0x50, 0xff] as [number, number, number] })
  return {
    slots: [
      { file: 'El_Faro_del_Norte.csv', color: [0x00, 0x50, 0xff] },
      { file: 'Arbol_de_Cristal.csv', color: [0xff, 0x88, 0x00] },
      empty(),
      empty(),
      empty(),
    ],
    hold_ms: 2000,
    direction: 'puff',
  }
}

const SLOT_COUNT = 5
/** The longest file name the controller takes, in bytes (`MAX_NAME_BYTES` in `core/src/slots.rs`). */
const MAX_NAME_BYTES = 31

/** The core's `name_for_slot`: at most 31 bytes, `[A-Za-z0-9_.-]`, ending in `.csv`, not a reserved or Windows device name. */
function nameForSlot(file: string): boolean {
  if (new TextEncoder().encode(file).length > MAX_NAME_BYTES) return false
  if (!/^[A-Za-z0-9_.-]+\.csv$/i.test(file)) return false
  if (/^(prefs|slots)\.csv$/i.test(file)) return false
  return !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(file.split('.')[0] ?? '')
}

// The core's reasons and errors (app/crates/profiles and app/crates/core).
const GAP = 2
/** The least a soft threshold can be (the core's `MIN_SOFT_THRESHOLD`). */
const MIN_SOFT_THRESHOLD = 2

const PS_TO_XBOX: Record<string, string> = {
  left_1: 'left_bumper',
  left_2: 'left_trigger',
  left_3: 'left_stick',
  right_1: 'right_bumper',
  right_2: 'right_trigger',
  right_3: 'right_stick',
  x: 'A',
  circle: 'B',
  square: 'X',
  triangle: 'Y',
  select: 'back',
  ps3: 'guide',
}

const FULL_SCALE_KPA = 2

// Raw ADC readings of the rev04b, like the core's simulator: 12-bit counts, with
// the zero of an MPXV7002 at 5 V at 2048 and 819.2 counts per kPa.
const REST_COUNTS = 2048
const COUNTS_PER_KPA = 819.2
const MAX_COUNTS = 4095
/** What the ADC reads from the +3V3 reference, ~0.649 of full scale. */
const REF_3V3_COUNTS = 2658

/** ADC counts for a value `v` from zero, without leaving the 12 bits. */
const countsOf = (v: number, byUnit: number) =>
  Math.min(MAX_COUNTS, Math.max(0, Math.round(REST_COUNTS + v * byUnit)))

/**
 * The advanced-settings rows carried by the profile the mock-up imports (in its `Preferences` sheet), to see the
 * report: two good values, a repeated key, one out of range, a fraction, an integer shaped like thousands and
 * a key that is not from this version. The first is on line `FIRST_ADVANCED_ROW` of the text.
 */
const IMPORTED_ADVANCED_ROWS: ReadonlyArray<readonly [string, string]> = [
  ['ps1.puff.soft', '12'],
  ['joy.dz', '0.4'],
  ['joy.dz', '0,35'],
  ['ps2.puff.hard', '120'],
  ['ps2.puff.release', '0.12'],
  ['ps2.puff.delay', '1,000'],
  ['ps5.puff.soft', '10'],
]
/** What the core allows: 16 modes, names of up to 40 characters, and two outputs that change the controller's mode. */
const MAX_MODES = 16
const MAX_MODE_NAME = 40
/** An action name, as the core: up to 40 characters. */
const MAX_ACTION_NAME = 40
/** The longest row the controller reads, in bytes (`QS_LINE_MAX`), as the core measures it. */
const LINE_MAX = 1023
const MODE_CHANGE_OUTPUTS: readonly string[] = ['increment_mode', 'decrement_mode']
/** The first row of mode 1 in the text of the profile the mock-up imports (after its three opening rows). */
const FIRST_MODE_ROW = 4
/** After the three modes of that profile (rows 4 to 35, with their opening rows and blank lines). */
const FIRST_ADVANCED_ROW = 40
/** The own sensitivity carried by the profile the mock-up imports (row of its `Preferences` sheet): that game uses it. */
const IMPORTED_SENSITIVITY: Record<string, number> = { sip_puff_threshold_soft: 15 }

/** The mock-up's profiles folder: the default one, and the one its folder dialog proposes. */
const DEFAULT_FOLDER = 'C:\\Users\\demo\\Documents\\configurator\\Profiles'
/** The app's backups folder, as the core names it when it deletes a profile. */
const DEMO_BACKUPS = 'C:\\Users\\demo\\AppData\\Roaming\\configurator\\backups'
const SUGGESTED_FOLDER = 'C:\\Users\\demo\\Documents\\Claude\\Quad\\Profiles'

/** Why a folder is not valid (the shape rules of `core::folder::check_shape`), or `null` if it is. */
function folderShapeInvalid(path: string): FolderReason | null {
  if (path.trim() === '') return { code: 'none_chosen' }
  if (path.startsWith('\\\\') || path.startsWith('//')) return { code: 'network_path' }
  if (!/^[A-Za-z]:[\\/]/.test(path)) return { code: 'not_absolute' }
  if (path.slice(2).includes(':')) return { code: 'colon_misplaced' }
  return null
}

/** The core's log text for a folder reason that the mock-up gives (`FolderReason`'s `Display`). */
const FOLDER_TEXT: Partial<Record<FolderReason['code'], string>> = {
  none_chosen: 'no folder was chosen',
  network_path: 'network folders (\\\\server\\folder) are not supported yet: choose a folder on a disk of the PC',
  not_absolute: 'the path must be complete, starting from the drive letter (for example C:\\Profiles)',
  colon_misplaced: 'the path has a ":" where it cannot go (after the drive letter it is not used)',
  fixed_by_installer: 'the profiles folder was set by whoever installed the app: it cannot be changed from here',
  pending_save_unknown:
    'a save was cut off halfway and it is not yet known whether the controller completed it. To change the folder, connect the controller (that checks it) or close and reopen the app (which does not remember that cut-off save); otherwise the profile could end up in the new folder',
}

/** A folder error, like the core's: its reason as data and its text for the log. */
function folderFailure(reason: FolderReason): never {
  failure('folder', FOLDER_TEXT[reason.code] ?? reason.code, { kind: 'folder', reason })
}

/**
 * What the folder's index says of a profile (`ProfileEntry` in the core): the name it shows, its platform and its own cover.
 * A profile without one shows its game's name and is a PC one if it belongs to a game, and otherwise shows its file's
 * name and has no platform.
 */
interface DemoEntry {
  name: string
  platform: GamePlatform | null
  cover: DemoCover | null
}

/** The longest name a profile can show, in characters (`MAX_TITLE` in the core's store.rs). */
const MAX_PROFILE_NAME = 100
/** The largest image a cover can be, in bytes (`games::MAX_COVER` in the core). */
const MAX_COVER_BYTES = 8 * 1024 * 1024

/** Refuses a profile's details as the core does (`ProfileError::ProfileData`): its text for the log, and the reason as data. */
function profileDataFailure(reason: ProfileDataReason): never {
  const text: Record<ProfileDataReason['code'], string> = {
    empty_name: 'the profile name is empty',
    name_too_long: `the profile name is longer than ${MAX_PROFILE_NAME} characters`,
    cover_not_image: 'the cover is neither a JPEG nor a PNG image',
    cover_too_large: `the cover is larger than ${MAX_COVER_BYTES / (1024 * 1024)} MiB`,
    platform_removed: 'a profile with a platform cannot be left without one',
  }
  failure('profile', text[reason.code], { kind: 'profile_data', reason })
}

/** The name a profile is given, as the core checks it: without the spaces around it, from 1 to 100 characters. */
function checkedName(name: string): string {
  const trimmed = name.trim()
  if (trimmed === '') profileDataFailure({ code: 'empty_name' })
  // Characters, as Rust's `chars()`: one per code point, also outside the BMP.
  if ([...trimmed].length > MAX_PROFILE_NAME) profileDataFailure({ code: 'name_too_long', max: MAX_PROFILE_NAME })
  return trimmed
}

/** The image at `path` as a cover, or the core's refusal (see `coverRefusal` in demo-data.ts). */
function checkedCover(path: string): DemoCover {
  const refusal = coverRefusal(path)
  if (refusal === 'cover_too_large') profileDataFailure({ code: 'cover_too_large', max: MAX_COVER_BYTES })
  if (refusal === 'cover_not_image') profileDataFailure({ code: 'cover_not_image' })
  return ownCoverOf(path)
}

/** What is in a mock-up profiles folder. */
interface FolderContents {
  disk: Map<string, DemoProfile>
  standalone: Set<string>
  entries: Map<string, DemoEntry>
  /** The profile of each game in `GAMES`, in the same order. */
  ofGames: (string | null)[]
}

/** The firmware version the mock-up «carries» for the rev04b, newer than the controller's 0.5.0. */
const DEMO_IMAGE = '0.6.0'
/** The version of the loader A (the rescue firmware) the mock-up «carries», which its controller has too (`setLoader` changes it). */
const DEMO_LOADER = '0.1.0'
/** The chip id of the mock-up's controller: made up, 16 hexadecimal digits like the RP2350's factory id. */
const DEMO_CHIP_ID = 'E6614103E7452D2F'

/** When the mock-up's firmware B was installed (`firmwareUpdateDate`): 30/11/2026 at 11:28 in Madrid. */
const DEMO_UPDATE_DATE = Date.UTC(2026, 10, 30, 10, 28)

/** `a` is an older `MAJOR.MINOR.PATCH` version than `b`. */
function olderVersion(a: string, b: string): boolean {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0)
  return false
}

/** The name the core gives the copy it makes before an update (`%Y%m%dT%H%M%SZ`, UTC), for `now`. */
function backupDirOf(now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  const stamp = `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}T${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}Z`
  return `before-firmware-update.${stamp}`
}

/** The first row of a mode that a gesture has with an output, or else its first row without one (the row `assign` edits). */
function gestureRow(rows: DemoRow[], input: string): DemoRow | undefined {
  return rows.find((x) => x.editable && x.input === input && x.output !== null) ?? rows.find((x) => x.editable && x.input === input)
}

function failure(kind: CoreErrorKind, text: string, cause?: ErrorCause): never {
  const e: CoreError = cause ? { kind, text, cause } : { kind, text }
  throw e
}

/** The same object with the keys in order, to compare it as text. */
function sorted(o: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)))
}

function copy<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T
}

function time(): string {
  const d = new Date()
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':')
}

/** The sensor of a tube input (`mp_center_puff_soft` → 2). */
function sensorOf(input: string): number | null {
  const m = /^(mp_left|mp_center|mp_right|right)_(sip|puff)(_soft)?$/.exec(input)
  if (!m) return null
  return { mp_left: 1, mp_center: 2, mp_right: 3, right: 4 }[m[1] as 'mp_left']
}

/** Why the controller does not run a row, as the core sends it (`RowReason`). */
type RowReason = NonNullable<RowView['reason']>

/** The sensors of a tube combination input (`mp_right_center_sip` → [2, 3]), like the core's `combination_sensors`. */
function combinationSensors(input: string): readonly number[] | null {
  return combinationOf(input)?.sensors ?? null
}

/** Measured with the joystick: a direction, a zone (`NE`, `NE_inner`…), `any_direction` or `center` (the core's `joystick_input`). */
const joystickInput = (input: string): boolean =>
  ['left', 'right', 'up', 'down', 'any_direction', 'center'].includes(input) || /^(N|NE|E|SE|S|SW|W|NW)(_inner)?$/.test(input)

function fittingReason(input: string, m: Fitted): RowReason | null {
  const sensor = sensorOf(input)
  if (sensor !== null) return m.ps[sensor - 1] ? null : { code: 'sensor_not_fitted', sensor }
  const sensors = combinationSensors(input)
  if (sensors !== null) {
    const missing = sensors.find((s) => !m.ps[s - 1])
    return missing === undefined ? null : { code: 'sensor_not_fitted', sensor: missing }
  }
  if (input === 'lip' || input === 'lip_soft') return m.lip ? null : { code: 'lip_not_fitted' }
  if (joystickInput(input)) return m.joy ? null : { code: 'joystick_not_fitted' }
  if (input === 'digital_in_1' || input === 'digital_in_2') return m.in ? null : { code: 'in_jack_not_fitted' }
  return null
}

function outputReason(output: string): RowReason {
  const xbox = PS_TO_XBOX[output]
  return xbox ? { code: 'playstation_output', xbox } : { code: 'unsupported_output' }
}

/** What the v1 controller says about a row with an output (like the core's `evaluar`). */
/** The function of a row with an empty cell (the core's: `DEFAULT_FUNCTION`). */
const DEFAULT_FUNCTION = 'normal'

/** The inputs of a mock-up row as the core sends them: one, or the sequence in order. */
const inputsOf = (f: DemoRow): string[] => (f.sequence ? [...f.sequence] : [f.input])

function verdict(f: DemoRow, m: Fitted) {
  const steps = inputsOf(f)
  // A preference the mode sets while active (`mouse_speed,,200`): its value is the only input; the function is ignored.
  const setting = f.output !== null && !runsOutput(f.output) ? modeSetting(f.output) : null
  if (setting !== null) {
    const ok = modeSettingValueOk(setting, steps)
    return { supported: ok, available: true, reason: ok ? null : ({ code: 'invalid_setting_value', min: setting[0], max: setting[1] } as const) }
  }
  const notFitted = steps.map((p) => fittingReason(p, m)).find((x) => x !== null) ?? null
  let outside: RowReason | null = null
  if (steps.length > 1) outside = { code: 'unsupported_sequence' }
  else if (!runsInput(steps[0])) outside = { code: 'unsupported_input' }
  else if (f.function && f.function !== DEFAULT_FUNCTION && !validCell(`${f.function} ${f.params ?? ''}`)) outside = { code: 'unsupported_function' }
  else if (f.output !== null && !runsOutput(f.output)) outside = outputReason(f.output)
  return { supported: outside === null, available: notFitted === null, reason: outside ?? notFitted }
}

/** What the controller does with a mode of the mock-up, by its channel: like the core's `walk`, it runs `usb` or `both` in any case. */
function modeStateOf(mode: DemoMode): ModeState {
  const channel = mode.channel.toLowerCase()
  return channel === 'usb' || channel === 'both' ? { code: 'runs' } : { code: 'not_usb', channel: mode.channel }
}

/** What the controller does with a row of a mode: the mode's reason goes first (a mode that isn't for USB runs none of its rows). */
function verdictIn(f: DemoRow, state: ModeState, m: Fitted) {
  const v = verdict(f, m)
  return state.code === 'not_usb' ? { ...v, supported: false, reason: { code: 'mode_not_usb' } as const } : v
}

/** The row is one that sets a preference while its mode is active (`mouse_speed,,200`): the output is the name, the input the value. */
const isSettingRow = (f: DemoRow): boolean => f.output !== null && !runsOutput(f.output) && modeSettingName(f.output) !== null

/** The row carries one input of the controller alone and has an output: the editor shows it, and the row commands take it. */
const isGestureRow = (f: DemoRow): boolean => !f.sequence && f.output !== null && !isSettingRow(f) && assignableInput(f.input)

/** The CSV row each mode's first row has (like the core, each sheet opens with three rows and a blank line ends it). */
function modeStarts(modes: readonly DemoMode[]): number[] {
  let first = FIRST_MODE_ROW
  return modes.map((mode) => {
    const start = first
    first += mode.rows.length + 1 + 3
    return start
  })
}

/** What the sensitivity says of a preference in this profile (`PrefView::value`), or `null` if the sensitivity does not show it. */
type ProfileValue = (name: string) => number | null

/**
 * A mode as the editor shows it, like the core's `mode_rows`: for each controller input and tube combination, every row of
 * the mode that carries it alone with an output (editable, in file order), or one with no row (`row: null`) if it has none;
 * then the rest of the mode's rows, which are not editable. The mode settings (`name,,value`) go to `settings`, one per
 * name: its last row. `row` is the row's number in the CSV, as the demo numbers it (`modeStarts`).
 */
function modeViewOf(mode: DemoMode, n: number, start: number, m: Fitted, profileValue: ProfileValue): ModeView {
  const state = modeStateOf(mode)
  const shown = new Set<DemoRow>()
  const rowOf = (f: DemoRow) => start + mode.rows.indexOf(f)
  const inputRows: RowView[] = [...INPUTS, ...COMBINATION_INPUTS].flatMap((input): RowView[] => {
    const mine = mode.rows.filter((x) => isGestureRow(x) && x.input === input)
    if (mine.length === 0) {
      const reason = fittingReason(input, m)
      return [{ row: null, inputs: [input], output: null, action: null, note: null, function: DEFAULT_FUNCTION, params: '', available: reason === null, supported: true, reason, editable: true }]
    }
    return mine.map((f) => {
      shown.add(f)
      return {
        row: rowOf(f),
        inputs: [input],
        output: f.output,
        action: f.action,
        note: f.note || null,
        function: f.function ?? DEFAULT_FUNCTION,
        params: f.params ?? '',
        ...verdictIn(f, state, m),
        editable: true,
      }
    })
  })
  const rest: RowView[] = mode.rows
    .filter((f) => !shown.has(f) && f.output !== null && !isSettingRow(f))
    .map((f) => ({
      row: rowOf(f),
      inputs: inputsOf(f),
      output: f.output,
      action: f.action,
      note: f.note || null,
      function: f.function ?? DEFAULT_FUNCTION,
      params: f.params ?? '',
      ...verdictIn(f, state, m),
      editable: false,
    }))
  const settings = new Map<string, ModeSettingView>()
  for (const f of mode.rows.filter(isSettingRow)) {
    const name = modeSettingName(f.output!)!
    const [min, max] = modeSetting(name)!
    const ok = modeSettingValueOk([min, max], inputsOf(f))
    settings.set(name, {
      row: rowOf(f),
      name,
      value: inputsOf(f).join(' '),
      min,
      max,
      reason: ok ? null : { code: 'invalid_setting_value', min, max },
      profile_value: profileValue(name),
    })
  }
  return { n, name: mode.name, state, rows: [...inputRows, ...rest], settings: [...settings.values()] }
}

/** The titles of a mode sheet's columns A to L (the third row of each sheet). */
const SHEET_TITLES = ['Output', 'Function', 'Input', '', '', '', '', '', '', '', 'Note', 'Action']

/**
 * The profile as a spreadsheet, like the core's `sheets`: one sheet per mode, from its keyword row to the blank line
 * that ends it, each row with its cells A to L. The first sheet's second row carries the file name, which the app manages.
 */
function sheetsOf(profile: DemoProfile, file: string): SheetView[] {
  const starts = modeStarts(profile.modes)
  const blank = (): string[] => Array<string>(SHEET_TITLES.length).fill('')
  const cells = (c: Record<number, string>): string[] => Object.assign(blank(), c)
  return profile.modes.map((mode, i): SheetView => {
    const start = starts[i]
    const rows: SheetRow[] = [
      { row: start - 3, cells: cells({ 0: 'Profile Name', 2: mode.name ?? '' }), file_name_row: false },
      { row: start - 2, cells: i === 0 ? cells({ 0: file }) : blank(), file_name_row: i === 0 },
      { row: start - 1, cells: [...SHEET_TITLES], file_name_row: false },
      ...mode.rows.map((f, k): SheetRow => {
        const c = blank()
        c[0] = f.output ?? ''
        if (isSettingRow(f)) c[2] = f.input
        else {
          c[1] = f.output === null ? '' : [f.function ?? DEFAULT_FUNCTION, f.params ?? ''].filter((x) => x !== '').join(' ')
          inputsOf(f).slice(0, 8).forEach((input, j) => (c[2 + j] = input))
        }
        c[10] = f.note ?? ''
        c[11] = f.action ?? ''
        return { row: start + k, cells: c, file_name_row: false }
      }),
      { row: start + mode.rows.length, cells: blank(), file_name_row: false },
    ]
    return { index: i, kind: 'mode', name: mode.name ?? '', mode: i + 1, rows }
  })
}

/** The controller runs `word` in column `col` (the core's `runs_in`): an output or a preference in A, a function in B, an input in C to J. */
function runsInColumn(col: number, word: string): boolean {
  if (col === 0) return runsOutput(word) || modeSettingName(word) !== null || PREFS.some((p) => p.name === word)
  if (col === 1) return validCell(word)
  return col <= 9 && runsInput(word)
}

/** The words each column of the sheet offers while typing: those of the rows of the mock-up, first the ones the controller runs. */
function vocabularyOf(profile: DemoProfile | null): SheetVocabulary {
  const columns: Set<string>[] = SHEET_TITLES.map(() => new Set<string>())
  for (const f of (profile?.modes ?? []).flatMap((mode) => mode.rows)) {
    if (f.output !== null) columns[0].add(f.output)
    if (!isSettingRow(f) && f.output !== null) columns[1].add(f.function ?? DEFAULT_FUNCTION)
    if (!isSettingRow(f)) for (const input of inputsOf(f)) columns[2].add(input)
    if (f.action) columns[11].add(f.action)
  }
  return {
    by_column: columns.map((words, col) => {
      const list = [...words].map((word) => ({ word, runs: runsInColumn(col, word) }))
      return [...list.filter((w) => w.runs), ...list.filter((w) => !w.runs)]
    }),
  }
}

/** Where a mode change takes the controller in the cycle, by its output: the next mode or the previous one. */
const STEP: Partial<Record<string, 1 | -1>> = { increment_mode: 1, decrement_mode: -1 }

/** The functions that leave their output on (the core's `latches`, `crates/profiles/src/review.rs`). */
function latches(f: DemoRow): boolean {
  const name = f.function ?? DEFAULT_FUNCTION
  if (name === 'toggle' || name === 'delayed_latch') return true
  return (name === 'delay_on' || name === 'tap') && (f.params ?? '').split(/[ \t]+/).filter((x) => x !== '')[1] === '1'
}

/**
 * The review of a mock-up profile, like the core's `review` (`crates/profiles/src/review.rs`) without the validator's
 * problems (the mock-up has no file to check): modes the controller does not run, the cycle of modes, rows it does not
 * run, `force_off` rows that do nothing and one gesture on several rows. Ordered like the core: severity, mode, file row.
 */
export function reviewOf(modes: DemoMode[], m: Fitted): Finding[] {
  const findings: Finding[] = []
  const at = (severity: Finding['severity'], mode: number, input: string | null, cellRow: number | null) => ({
    severity,
    mode,
    input,
    cell_row: cellRow,
  })
  // The rows of each mode with their file row (numbered like the import report) and what the controller does with them.
  const starts = modeStarts(modes)
  const walked = modes.map((mode, i) => {
    const state = modeStateOf(mode)
    const rows = mode.rows.map((f, k) => ({ f, row: starts[i] + k, v: verdictIn(f, state, m) }))
    return { n: i + 1, mode, state, rows: rows.filter((r) => r.f.output !== null) }
  })
  /** The input of a row, if it is the editable row the editor shows for it. */
  const editableInput = (_mode: DemoMode, f: DemoRow): string | null => (isGestureRow(f) ? f.input : null)
  /** The rows the controller runs (mode settings are not rows of a gesture). */
  const runs = (w: (typeof walked)[number]) =>
    w.state.code === 'runs' ? w.rows.filter((r) => r.v.supported && (runsOutput(r.f.output!) || modeSetting(r.f.output!) === null)) : []

  for (const w of walked) {
    if (w.state.code !== 'runs') findings.push({ ...at('serious', w.n, null, null), code: 'mode_not_running', state: w.state })
  }

  // The cycle: every mode is in it (the mock-up has no ignored or misread mode); the controller starts in mode 1. With
  // mode 1 not for USB the controller runs its factory profile, not these modes: nothing to say about their cycle.
  if (walked.length >= 2 && walked[0].state.code === 'runs') {
    const len = walked.length
    const gestures = walked.map((w) =>
      [...new Set(runs(w).filter((r) => STEP[r.f.output!] !== undefined && !r.f.sequence).map((r) => `${r.f.output} ${r.f.input}`))].sort(),
    )
    const reached = walked.map((_, i) => i === 0)
    const queue = [0]
    while (queue.length > 0) {
      const i = queue.shift()!
      for (const g of gestures[i]) {
        const j = (i + len + STEP[g.split(' ')[0]]!) % len
        if (!reached[j]) {
          reached[j] = true
          queue.push(j)
        }
      }
    }
    walked.forEach((w, i) => {
      if (!reached[i]) findings.push({ ...at('serious', w.n, null, null), code: 'mode_unreachable' })
      else if (gestures[i].length === 0) findings.push({ ...at('serious', w.n, null, null), code: 'mode_no_exit' })
    })
    // Only the modes it reaches and can leave; one set inside the other is not a difference.
    const withExit = gestures.map((g, i) => [g, i] as const).filter(([g, i]) => reached[i] && g.length > 0)
    const inside = (a: readonly string[], b: readonly string[]) => a.every((x) => b.includes(x))
    const differs = withExit.slice(1).find(([g]) => !inside(g, withExit[0][0]) && !inside(withExit[0][0], g))
    if (differs) findings.push({ ...at('warning', walked[differs[1]].n, null, null), code: 'mode_change_differs' })
  }

  for (const w of walked) {
    if (w.state.code !== 'runs') continue
    for (const r of w.rows) {
      if (!r.v.supported && r.v.reason) {
        findings.push({ ...at('serious', w.n, editableInput(w.mode, r.f), r.row), code: 'row_not_runnable', reason: r.v.reason })
      }
    }
    const executable = runs(w)
    /** A `force_off` row on an output that is not a mode change (a mode change changes mode whatever the function). */
    const forceOff = (f: DemoRow) => (f.function ?? DEFAULT_FUNCTION) === 'force_off' && STEP[f.output!] === undefined
    executable.forEach((r, i) => {
      if (!forceOff(r.f)) return
      const output = r.f.output!
      const latched = executable.some((x) => x.f.output === output && latches(x.f))
      const cancels = executable.slice(0, i).some((x) => x.f.output === output && x.f.function !== 'force_off')
      if (!latched && !cancels) {
        findings.push({ ...at('warning', w.n, editableInput(w.mode, r.f), r.row), code: 'force_off_nothing_latched', output })
      }
    })
    const byGesture = new Map<string, typeof executable>()
    for (const r of executable) {
      // `force_off` puts nothing on its output: it is not a second press of its gesture.
      if (r.f.sequence || forceOff(r.f)) continue
      byGesture.set(r.f.input, [...(byGesture.get(r.f.input) ?? []), r])
    }
    for (const rows of byGesture.values()) {
      if (rows.length < 2) continue
      findings.push({
        ...at('note', w.n, editableInput(w.mode, rows[0].f), rows[0].row),
        code: 'gesture_twice',
        outputs: rows.map((r) => r.f.output!),
      })
    }
  }

  const rank: Record<Finding['severity'], number> = { serious: 0, warning: 1, note: 2 }
  return findings.sort((a, b) => rank[a.severity] - rank[b.severity] || (a.mode ?? 0) - (b.mode ?? 0) || (a.cell_row ?? 0) - (b.cell_row ?? 0))
}

/** The values the controller uses in each soft < hard < max chain (as in prefs.rs). */
function chains(v: number[]): [string, number[], PrefsChain][] {
  const i = (n: string) => PREFS.findIndex((p) => p.name === n)
  const shared = ['sip_puff_threshold_soft', 'sip_puff_threshold', 'sip_puff_maximum'].map(i)
  const effective = (ownNames: string[]) =>
    ownNames.map(i).map((idx, k) => (v[idx] === 0 ? v[shared[k]] : v[idx]))
  return [
    ['for sip and puff', shared.map((idx) => v[idx]), 'general'],
    ['for sip', effective(['sip_threshold_soft', 'sip_threshold', 'sip_maximum']), 'sip'],
    ['for puff', effective(['puff_threshold_soft', 'puff_threshold', 'puff_maximum']), 'puff'],
  ]
}

function checkOrder(before: number[], after: number[]) {
  const a = chains(before)
  const d = chains(after)
  const pairs: [number, number, string, string, Threshold, Threshold][] = [
    [0, 1, 'The soft threshold', 'the hard one', 'soft', 'hard'],
    [1, 2, 'The hard threshold', 'the maximum one', 'hard', 'maximum'],
  ]
  d.forEach(([chainText, des, chain], k) => {
    const prev = a[k][1]
    for (const [low, high, subject, against, lower, upper] of pairs) {
      if (prev[low] === des[low] && prev[high] === des[high]) continue
      if (des[low] + GAP > des[high]) {
        failure(
          'profile',
          `${subject} ${chainText} (${des[low]}) must be at least ${GAP} points below ${against} (${des[high]})`,
          {
            kind: 'order',
            reason: { code: 'not_below', chain, lower, lower_value: des[low], upper, upper_value: des[high], gap: GAP },
          },
        )
      }
    }
  })
}

/** Two problems with the same values are the same one, whatever each value comes from (the core's `by_values`). */
const sameProblemKey = (p: PrefProblem) => JSON.stringify(p, (key, value: unknown) => (key === 'origin' ? undefined : value))

/**
 * What does not hold in the D-pad rings and in the thresholds that run for sip and for puff (a 0 of their own is the shared
 * one) with the values `values` (the core's `problems`, `crates/profiles/src/mode_settings.rs`).
 */
function orderProblems(values: readonly PrefValue[]): PrefProblem[] {
  const of = (name: string) => values.find((v) => v.name === name)!
  const found: PrefProblem[] = []
  const record = (p: PrefProblem) => {
    if (!found.some((f) => sameProblemKey(f) === sameProblemKey(p))) found.push(p)
  }
  const below = (lower: PrefValue, upper: PrefValue) => {
    if (lower.value + GAP > upper.value) record({ code: 'not_below', lower, upper, gap: GAP })
  }
  below(of('joystick_D_Pad_inner'), of('joystick_D_Pad_outer'))
  const shared = ['sip_puff_threshold_soft', 'sip_puff_threshold', 'sip_puff_maximum']
  for (const own of [SIP, PUFF]) {
    const [soft, hard, maximum] = own.map((name, k) => (of(name).value === 0 ? of(shared[k]) : of(name)))
    if (soft.value < MIN_SOFT_THRESHOLD) record({ code: 'soft_below_minimum', pref: soft, minimum: MIN_SOFT_THRESHOLD })
    below(soft, hard)
    below(hard, maximum)
    if (maximum.value > 100) record({ code: 'over_100', pref: maximum })
  }
  return found
}

interface OpenProfile {
  file: string
  working: DemoProfile
  /** This profile's advanced settings: the working copy (the base is what is stored). */
  settings: DemoAdvancedEditing
  /** The controller's default value (`prefs.csv`), with the unsaved changes. */
  prefs: number[]
  /** This profile's own sensitivity (rows of its `Preferences` sheet), with the unsaved changes. */
  sensitivity: Record<string, number>
  /** The controller's default value has been edited in this session: there is now a `prefs.csv` to save. */
  controllerEdited: boolean
  /**
   * The preferences that `prefs.csv` does not carry (the controller's value follows the factory one): «Use factory value» removes its row
   * and writing a value to them puts it back. It is saved and discarded with the profile.
   */
  noControllerRow: Set<string>
  /**
   * What the core warns about a preference that is not a bad profile row: thresholds that do not fit together
   * (`DemoControl.setPrefProblem`). It is only removed with `null`: fixing it means changing values.
   * While there is any, `save` refuses with its text.
   */
  problems: Record<string, PrefProblem>
  /**
   * The controller has different sensitivity defaults than the ones changed here (`DemoControl.setPrefsConflict`):
   * `save` asks to confirm before overwriting them. It is removed on save or discard.
   */
  prefsConflict: readonly PrefConflict[] | null
  /** The preferences of `prefsConflict` (`DemoControl.setPrefsConflict`): what «Keep the controller’s values» returns to the controller. */
  namesConflict: readonly string[]
  /**
   * The sensitivity rows the profile has wrong (`DemoControl.setBadPrefRow`): name → what the cell says.
   * The controller ignores them; removing them or writing a new value in the game deletes them.
   */
  badRows: Record<string, string>
  /** Imported and unsaved: there are changes even if it matches the disk. */
  imported: boolean
  /** «Try on the controller» without editing anything: the controller has it live, unsaved (lost when unplugged). */
  tried: boolean
}

/** What an edit changes of the open profile: what undo and redo put back (`Demo.undo`), as the core keeps its whole `Editing`. */
type EditState = Pick<
  OpenProfile,
  'working' | 'settings' | 'prefs' | 'sensitivity' | 'controllerEdited' | 'noControllerRow' | 'problems' | 'prefsConflict' | 'namesConflict' | 'badRows'
>

const editState = (a: OpenProfile): EditState => ({
  working: copy(a.working),
  settings: a.settings.clone(),
  prefs: [...a.prefs],
  sensitivity: { ...a.sensitivity },
  controllerEdited: a.controllerEdited,
  noControllerRow: new Set(a.noControllerRow),
  problems: { ...a.problems },
  prefsConflict: a.prefsConflict,
  namesConflict: [...a.namesConflict],
  badRows: { ...a.badRows },
})

/** The working copy as text: whether an edit changed something, and whether a step still applies (the core compares its CSV). */
const editKey = (a: OpenProfile): string =>
  JSON.stringify([a.working, [...a.settings.own], a.prefs, a.sensitivity, a.controllerEdited, [...a.noControllerRow].sort(), a.badRows])

/**
 * Which state of the working copy each view shows, like the core's (`ProfileView.revision`): it grows with every change,
 * and the edits that name a row or a mode by its number are refused (`stale`) if those numbers changed since the view they
 * came from. `rowsSince` and `modesSince` are the revisions from which rows and modes keep their numbers.
 */
interface DemoRevisions {
  current: number
  rowsSince: number
  modesSince: number
  /** What the working copy held at `current`: the file, the mode rows and everything else an edit changes. */
  seen: { file: string; working: string; key: string } | null
}

/** What an edit names by its number. */
type Names = 'mode' | 'row'

/** How the mock-up numbers rows and modes: the rows of each mode, in order. */
const layoutOf = (a: OpenProfile): number[] => a.working.modes.map((m) => m.rows.length)

/**
 * What going from one layout to another renumbers. The mock-up only adds modes at the end and removes them whole, so the
 * modes keep their numbers unless one went; any row added or removed moves the rows after it.
 */
const renumberedBetween = (before: number[], after: number[]) => ({
  rows: before.join() !== after.join(),
  modes: after.length < before.length,
})

/** A step of the history: the state to go back to, and the working copy it applies to. */
interface EditStep {
  state: EditState
  from: string
}

/** Where a value comes from, as the core writes it in its error text (in English). */
const WHERE_FROM: Record<PrefOrigin, string> = { game: 'from this game', controller: 'from the controller', factory: 'factory' }

/**
 * The text of a clash as the core writes it in the error that blocks saving (`PrefProblem::text`): the mock-up refuses with the same text. The screen does not show it as is: it composes its own from the data.
 */
function clashText(p: PrefProblem): string {
  const v = (x: PrefValue) => `"${prefLabel(language('en').catalog, x.name)}" (${x.value} %, ${WHERE_FROM[x.origin]})`
  switch (p.code) {
    case 'invalid_row':
      return `this profile's row says "${p.text}", which is not valid (it must be a whole number from ${p.min} to ${p.max}): the controller ignores it`
    case 'soft_below_minimum':
      return `${v(p.pref)} must be ${p.minimum} % or more (the release is half the soft one and needs a point of margin); because of that the controller discards the thresholds of this sensitivity and uses the factory ones`
    case 'not_below':
      return `${v(p.lower)} must be below ${v(p.upper)} (at least ${p.gap} point of difference); because of that the controller discards the thresholds of this sensitivity and uses the factory ones`
    case 'over_100':
      return `${v(p.pref)} cannot go over 100 %; because of that the controller discards the thresholds of this sensitivity and uses the factory ones`
  }
}

class Demo implements Api, DemoControl {
  private controller: ControllerState
  private flash: string | null = 'El_Faro_del_Norte.csv'
  /** The controller's flash has a file with the open profile's name, but different from the app's. */
  private flashOtherVersion = false
  private steam = true
  private demoGames: DemoGame[] = copy(GAMES)
  /** The PC profiles folder: file → what is stored. */
  private disk = new Map<string, DemoProfile>()
  private standalone = new Set<string>(['Puff_tests.csv'])
  /** The folder's index: lowercase file → name, platform and own cover. Profiles without an entry use `entryOf`'s defaults. */
  private entries = new Map<string, DemoEntry>()
  /** The platform chosen last in the "Profile details" dialog (in `settings.json` in the core). */
  private lastPlatformChosen: GamePlatform | null = null
  /** The current profiles folder, where it comes from, and what is in the other ones already used. */
  private folder = DEFAULT_FOLDER
  private folderOrigin: FolderOrigin = 'default'
  /** What the core would say about the stored choice (see `DemoControl.setFolderNotice`). */
  private folderNotice: FolderNotice | null = null
  private otherFolders = new Map<string, FolderContents>()
  private savedPrefs = PREFS.map((p) => p.value)
  /** What `prefs.csv` does not carry in what is stored (see `OpenProfile.noControllerRow`). */
  private noControllerRowSaved = new Set<string>()
  /** The last `save` asked about replacing the controller's profile: the confirmation that follows may also ask for the `prefs.csv` one. */
  private profileAsked = false
  private opened: OpenProfile | null = null
  private revisions: DemoRevisions = { current: 0, rowsSince: 0, modesSince: 0, seen: null }
  /** An edit is running: the view it builds takes its revision when it ends (`edit`). */
  private editing = false
  /** The controller runs the factory profile (`DemoControl.setControllerAtFactory`); by default, it does not. */
  private controllerAtFactory = false
  /** The controller's general LED brightness saved in its `prefs.csv` (`brightness`): the factory 75. */
  private ledBrightness = 75
  /** The brightness the controller shows without having saved it (provisional `prefs.csv`); unplugging forgets it, as in the core. */
  private ledBrightnessPreview: number | null = null
  /** The active profile's own `brightness` row (`DemoControl.setLedBrightnessOwn`). */
  private ledBrightnessOwn: number | null = null
  /** Something is being tried on the controller without saving (`DemoControl.setLedBrightnessUnderTest`). */
  private ledBrightnessUnderTest = false
  /** The controller is not at rest: a `commit` is refused with `busy` (`DemoControl.setControllerBusy`). */
  private controllerBusy = false
  /** The PC copy is stale (`DemoControl.setPcCopyStale`); by default, it is not. */
  private pcCopyStale = false
  /** The PC profiles folder cannot be written (`DemoControl.setPcDiskFails`). */
  private pcDiskFails = false
  private log: LogEntry[] = []
  /** The interface language «saved» (`setLanguage`): in memory, as the rest of the mock-up. */
  private savedLanguage: string | null = null
  private listeners = new Map<EventName, Set<(d: never) => void>>()
  private excel = false
  private saveCut: 'did_save' | 'did_not_save' | null = null
  private clock: ReturnType<typeof setInterval> | null = null
  private readonly start = Date.now()
  /** The slots the controller stores (`slots.csv`); `null` = controller without slots (older firmware). */
  private controllerSlots: Slots | null = null
  /** The app's slots: the controller's plus the unsaved changes. */
  private appSlots: Slots | null = null
  /** What the controller stored when the app started changing its slots (to ask whether another PC changed them in the meantime). */
  private baseSlots: Slots | null = null
  /** The active slot (1 to 5), the one the controller runs. */
  private activeSlot: number | null = null
  /** The controller's firmware B (an update changes it). */
  private fw = '0.5.0'
  /** Its loader A (the rescue firmware); `null` = the flash layout of before A (0.2.x), which an update moves to A's. */
  private loader: string | null = DEMO_LOADER
  /** Why the loader A is in its rescue mode, when the controller is `rescue`. */
  private rescueReason: RescueReason = 'b_invalid'
  /** The next firmware update does not start and leaves the controller in rescue mode for this reason (`setNextUpdateInRescue`). */
  private nextUpdateRescue: RescueReason | null = null
  /** Its firmware B goes into BOOTSEL by itself (`hello.bootsel`); `false` = one older than 0.2.0 (`setRestartsByItself`). */
  private restartsByItself = true
  /**
   * The copy the last update made of what the controller stored (as the core keeps one per controller, `restore.rs`): its files,
   * offered back while the store is empty, and what they put back. A later update with files replaces it; it is not dropped
   * when it is sent back.
   */
  private updateCopy: { offer: RestoreOffer; flash: string | null; slots: Slots | null; activeSlot: number | null } | null = null
  /** How the last firmware update ended, and whether one is running. */
  private lastUpdate: UpdateOutcome | null = null
  private updating = false
  /** The update waiting for BOOTSEL was canceled. */
  private updateCanceled = false

  private readonly options: Required<Omit<DemoOptions, 'onExit'>> & Pick<DemoOptions, 'onExit'>

  constructor(options: Required<Omit<DemoOptions, 'onExit'>> & Pick<DemoOptions, 'onExit'>) {
    this.options = options
    this.disk.set('Arbol_de_Cristal.csv', treeProfile('Arbol_de_Cristal.csv'))
    const faro = template('El_Faro_del_Norte.csv')
    faro.modes[0].rows = faro.modes[0].rows.map((f) => (f.input === 'mp_center_puff' ? { ...f, output: 'A', action: 'light the lamp' } : f))
    this.disk.set('El_Faro_del_Norte.csv', faro)
    this.disk.set('Puff_tests.csv', template('Puff_tests.csv'))
    if (options.slots) {
      this.controllerSlots = sampleSlots()
      this.appSlots = copy(this.controllerSlots)
      this.baseSlots = copy(this.controllerSlots)
      this.activeSlot = 1
    }
    this.controller = this.stateOf('connected')
    this.record('info', 'controller connected: board rev04b, firmware 0.5.0')
  }

  // ------------------------------------------------------------------ utilities

  private reply<T>(f: () => T, delay = this.options.delay): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const run = () => {
        try {
          resolve(f())
        } catch (e) {
          reject(e)
        }
      }
      if (delay <= 0) run()
      else setTimeout(run, delay)
    })
  }

  private emit<E extends EventName>(event: E, data: EventPayload[E]) {
    const fns = this.listeners.get(event)
    if (!fns || fns.size === 0) return
    setTimeout(() => {
      for (const fn of [...fns]) (fn as (d: EventPayload[E]) => void)(data)
    }, 0)
  }

  private record(level: 'info' | 'warn' | 'error', text: string) {
    const input = { time: time(), level, text }
    this.log.push(input)
    if (this.log.length > 500) this.log.shift()
    this.emit('log', input)
  }

  private fitted(): Fitted {
    return this.controller.kind === 'connected' ? this.controller.fitted : FITTED_REV04B
  }

  private stateOf(kind: ControllerState['kind']): ControllerState {
    switch (kind) {
      case 'searching':
        return { kind }
      case 'connected':
        return {
          kind,
          fw: this.fw,
          built: '2026-11-05 14:14',
          board: 'rev04b',
          chip_id: DEMO_CHIP_ID,
          // With the loader A, B is always in its partition; on the old layout, the 0.2.x image was in A.
          part: this.loader === null ? 'A' : 'B',
          loader: this.loader,
          trial: false,
          firmware: {
            can_update: true,
            automatic: this.restartsByItself,
            image: DEMO_IMAGE,
            newer: this.fw !== DEMO_IMAGE || this.loader === null,
            migrates: this.loader === null,
            loader_image: DEMO_LOADER,
            loader_newer: this.loader !== null && olderVersion(this.loader, DEMO_LOADER),
          },
          fitted: FITTED_REV04B,
          profile: this.flash,
          profile_name: this.flash === null ? null : this.nameOf(this.flash),
          at_factory: this.controllerAtFactory,
          active_slot: this.activeSlot,
          slots: this.controllerSlots === null ? null : copy(this.controllerSlots),
          led_brightness: {
            value: this.ledBrightnessPreview ?? this.ledBrightness,
            own: this.ledBrightnessOwn,
            blocked: this.ledBrightnessUnderTest ? 'under_test' : null,
          },
        }
      case 'bench_firmware':
        return { kind }
      case 'incompatible':
        return { kind, proto: 2 }
      case 'original_quadstick':
        return { kind, vid: 0x16d0, pid: 0x092b }
      case 'bootloader':
        return { kind, board: 'rev04b' }
      case 'rescue':
        return {
          kind,
          board: 'rev04b',
          chip_id: DEMO_CHIP_ID,
          loader: this.loader ?? DEMO_LOADER,
          // A firmware that does not start is still found; a missing or damaged one, not.
          fw: this.rescueReason === 'b_invalid' ? null : this.fw,
          reason: this.rescueReason,
          firmware: {
            can_update: true,
            automatic: true,
            image: DEMO_IMAGE,
            newer: this.rescueReason === 'b_invalid' || this.fw !== DEMO_IMAGE,
            migrates: false,
            loader_image: DEMO_LOADER,
            loader_newer: false,
          },
        }
      case 'updating':
        return { kind, step: 'verifying' }
      case 'error':
        return { kind, cause: { kind: 'port_busy', port: 'COM4' } }
    }
  }

  private withController(): boolean {
    return this.controller.kind === 'connected'
  }

  /** The working copy is not what is on disk. */
  private hasLocalChanges(a: OpenProfile): boolean {
    return this.profileDirty(a) || this.controllerDirty(a)
  }

  /** What `save` would write to the profile differs from what is stored: its rows, its sensitivity, its advanced settings, what was imported. */
  private profileDirty(a: OpenProfile): boolean {
    return (
      a.imported ||
      a.settings.isDirty() ||
      JSON.stringify({ ...a.working, own: undefined, sensitivity: undefined }) !==
        JSON.stringify({ ...this.disk.get(a.file), own: undefined, sensitivity: undefined }) ||
      JSON.stringify(sorted(a.sensitivity)) !== JSON.stringify(sorted(this.disk.get(a.file)?.sensitivity ?? {}))
    )
  }

  /** What `save` would write to `prefs.csv` (the controller's default values) differs from what is stored. */
  private controllerDirty(a: OpenProfile): boolean {
    return a.prefs.some((v, i) => v !== this.savedPrefs[i]) || [...a.noControllerRow].sort().join() !== [...this.noControllerRowSaved].sort().join()
  }

  /** There are unsaved changes: in the working copy, or being tested on the controller (like the core). */
  private hasChangesNow(): boolean {
    const a = this.opened
    if (!a) return false
    return this.hasLocalChanges(a) || (a.tried && this.withController())
  }

  /**
   * What counts as «general» for the open profile's advanced settings, like the core: its sensitivity, which
   * overrides the controller's (`prefs.csv`, if the controller has one or it has been edited) and, if nobody says anything, the factory one.
   */
  private general(): GeneralPrefs {
    const a = this.opened
    if (!a) return NO_GENERAL_PREFS
    return generalPrefsOf(this.generalOfValues(a, a.prefs, a.sensitivity))
  }

  /**
   * The controller stores a `prefs.csv` (every «Save» writes it, next to the profile): otherwise its default sensitivity is
   * the factory one. A connected controller with a stored profile already has it.
   */
  private controllerHasPrefs(): boolean {
    return this.withController() && this.flash !== null
  }

  /** The sensitivity values that count as «general» with these controller preferences and this own sensitivity. */
  private generalOfValues(a: OpenProfile, prefs: number[], own: Record<string, number>): Record<string, number> {
    const fromController =
      this.controllerHasPrefs() || a.controllerEdited
        ? Object.fromEntries(PREFS.flatMap((p, i) => (a.noControllerRow.has(p.name) ? [] : [[p.name, prefs[i]] as const])))
        : {}
    return { ...fromController, ...own }
  }

  /** The effective values of the 12 preferences in this profile, in the order of `PREFS`. */
  private effective(a: OpenProfile, prefs = a.prefs, own = a.sensitivity): number[] {
    return PREFS.map((p, i) => own[p.name] ?? prefs[i])
  }

  /** The name to show for a file's profile: the index's, otherwise the game's if it is a game's, otherwise the file's. */
  private nameOf(file: string): string {
    return this.entryOf(file).name
  }

  /** The game whose profile is `file`, if any. */
  private gameOf(file: string): DemoGame | undefined {
    return this.demoGames.find((j) => j.profile?.toLowerCase() === file.toLowerCase())
  }

  /** What the index says of the profile `file`, or what a profile without an entry shows (see `DemoEntry`). */
  private entryOf(file: string): DemoEntry {
    const entry = this.entries.get(file.toLowerCase())
    if (entry) return entry
    const game = this.gameOf(file)
    return game ? { name: game.name, platform: 'pc', cover: null } : { name: file.slice(0, -4).replaceAll('_', ' '), platform: null, cover: null }
  }

  /**
   * The file of the folder's profile `file` (ignoring case), or the core's error: `invalid_profile_name` if the controller
   * does not take that name, `io` `not_found` if it does but there is no such file (deleted by hand).
   */
  private profileInFolder(file: string): string {
    if (!nameForSlot(file)) {
      failure('profile', `"${file}" is not valid as a profile name for the controller (up to 31 characters: letters without accents, digits, "_", "." or "-", ending in .csv)`, {
        kind: 'invalid_profile_name',
        name: file,
      })
    }
    return (
      [...this.disk.keys()].find((d) => d.toLowerCase() === file.toLowerCase()) ??
      failure('io', `could not read or write a file: ${file} is not in the profiles folder`, {
        kind: 'io',
        reason: 'not_found',
        detail: `${file} is not in the profiles folder`,
      })
    )
  }

  /**
   * Creates a profile without a game with the details of the "Profile details" dialog, like the core's
   * `create_with_details`: the cover is checked first, then the name; a refused one creates nothing. The platform is
   * remembered for the next dialog. With no image chosen, its cover is that of the game its name names
   * (`foundCover`), as the core's `cover_search` does.
   */
  private createWithDetails(details: NewProfileDetails): string {
    const cover = details.cover === null ? null : checkedCover(details.cover)
    const name = checkedName(details.name)
    const found = cover === null ? this.foundCover(name) : null
    const file = this.fileFree(name)
    this.disk.set(file, template(file))
    this.standalone.add(file)
    this.entries.set(file.toLowerCase(), { name, platform: details.platform, cover: cover ?? found?.cover ?? null })
    this.record('info', `created profile without a game ${file}`)
    if (found) this.record('info', `${file}: its cover is that of the Steam game ${found.appid} (${found.origin})`)
    this.lastPlatformChosen = details.platform
    return file
  }

  /**
   * The cover of the game `title` names, like the core's `cover_search`: the installed game's (if it has one), and if there
   * is none, the made-up store's (`STORE_GAMES`). `null` if neither has a game of that name.
   */
  private foundCover(title: string): { appid: number; cover: DemoCover; origin: 'installed' | 'on the Steam store' } | null {
    const installed = this.steam ? bestMatch(this.demoGames, title) : undefined
    if (installed?.cover) return { appid: installed.appid, cover: installed.cover, origin: 'installed' }
    const store = bestMatch(STORE_GAMES, title)
    return store ? { appid: store.appid, cover: store.cover, origin: 'on the Steam store' } : null
  }

  /** Where the open profile stands relative to the controller, with the same rules as the core. */
  private onControllerOf(a: OpenProfile): OnController {
    if (!this.withController()) return { kind: 'no_controller' }
    // With unsaved changes the controller has them live (on reconnecting they are tested again).
    if (a.tried || this.hasLocalChanges(a)) return { kind: 'trying' }
    if (this.controllerSlots !== null) {
      // With slots, the profile is stored if any of those the controller stores carries it.
      if (this.slotOf(this.controllerSlots, a.file) === null) return { kind: 'no_slot' }
      return this.flashOtherVersion ? { kind: 'other_version', file: a.file, name: this.nameOf(a.file) } : { kind: 'saved' }
    }
    if (this.flash === null) return { kind: 'no_profile' }
    const name = this.nameOf(this.flash)
    if (this.flash.toLowerCase() === a.file.toLowerCase()) {
      return this.flashOtherVersion ? { kind: 'other_version', file: this.flash, name } : { kind: 'saved' }
    }
    return { kind: 'other', file: this.flash, name }
  }

  private noChanges() {
    if (this.hasChangesNow()) {
      failure('pending_changes', 'there are unsaved changes: save or discard them before going on')
    }
  }

  /** The open profile's history (`undo` and `redo`): each opened profile starts with its own, empty. */
  private steps = new WeakMap<OpenProfile, { undo: EditStep[]; redo: EditStep[] }>()

  private stepsOf(a: OpenProfile) {
    let h = this.steps.get(a)
    if (!h) {
      h = { undo: [], redo: [] }
      this.steps.set(a, h)
    }
    return h
  }

  /** An edit of the open profile: like `reply`, and noted in its history if it changed something (the core's `Core::edit`). */
  private edit<T>(f: () => T): Promise<T> {
    return this.reply(() => {
      const a = this.opened
      this.observeRevision()
      const before = a ? { state: editState(a), key: editKey(a), layout: layoutOf(a) } : null
      this.editing = true
      let out: T
      try {
        out = f()
      } finally {
        this.editing = false
      }
      if (a && before && this.opened === a) {
        const now = editKey(a)
        if (now !== before.key) {
          const h = this.stepsOf(a)
          h.redo = []
          h.undo.push({ state: before.state, from: now })
          if (h.undo.length > 100) h.undo.shift()
        }
        this.noteRevision(renumberedBetween(before.layout, layoutOf(a)))
        if (typeof out === 'object' && out !== null && 'sheets' in out && 'revision' in out) out.revision = this.revisions.current
      }
      return out
    })
  }

  /** What the working copy holds now, for the revisions. */
  private seenNow(): DemoRevisions['seen'] {
    const a = this.opened
    return a ? { file: a.file, working: JSON.stringify(a.working), key: `${a.file} ${editKey(a)}` } : null
  }

  /** Takes note of a change to the working copy, if there was one, with what it renumbered. */
  private noteRevision(renumbered: { rows: boolean; modes: boolean }): void {
    const now = this.seenNow()
    const r = this.revisions
    if (now?.key === r.seen?.key) return
    r.current++
    if (renumbered.rows) r.rowsSince = r.current
    if (renumbered.modes) r.modesSince = r.current
    r.seen = now
  }

  /** Takes note of a change made outside an edit (opening, undo, discarding…): it renumbers everything, unless only the preferences changed. */
  private observeRevision(): void {
    const [now, seen] = [this.seenNow(), this.revisions.seen]
    const same = now !== null && seen !== null && now.file === seen.file && now.working === seen.working
    this.noteRevision(same ? { rows: false, modes: false } : { rows: true, modes: true })
  }

  /** Refuses, as the core does, an edit computed from a view older than the last change to the numbers it names. */
  private checkRevision(revision: number, names: Names): void {
    this.openedOrFail()
    this.observeRevision()
    const r = this.revisions
    const since = names === 'mode' ? r.modesSince : Math.max(r.rowsSince, r.modesSince)
    if (revision < since || revision > r.current) {
      failure('profile', 'the edit came from an out-of-date view of the profile: rows or modes changed their numbers since', {
        kind: 'grid',
        reason: { code: 'stale' },
      })
    }
  }

  /** Undoes or redoes one step; `null` if there is none, or if the working copy is no longer the one it left (then all is forgotten). */
  private step(which: 'undo' | 'redo'): ProfileView | null {
    const a = this.openedOrFail()
    const h = this.stepsOf(a)
    const [from, to] = which === 'undo' ? [h.undo, h.redo] : [h.redo, h.undo]
    const s = from.pop()
    if (!s) return null
    if (editKey(a) !== s.from) {
      this.steps.delete(a)
      return null
    }
    const left = editState(a)
    Object.assign(a, s.state)
    to.push({ state: left, from: editKey(a) })
    this.record('info', which === 'undo' ? 'the last change was undone' : 'the undone change was redone')
    return this.viewOf(a)
  }

  undo() {
    return this.reply(() => this.step('undo'))
  }

  redo() {
    return this.reply(() => this.step('redo'))
  }

  private openedOrFail(): OpenProfile {
    return this.opened ?? failure('no_open_profile', 'there is no open profile')
  }

  private viewOf(a: OpenProfile): ProfileView {
    const m = this.fitted()
    const starts = modeStarts(a.working.modes)
    const profileValue: ProfileValue = (name) => {
      const i = PREFS.findIndex((p) => p.name === name)
      return i < 0 ? null : (a.sensitivity[name] ?? a.prefs[i])
    }
    return {
      modes: a.working.modes.map((mode, i) => modeViewOf(mode, i + 1, starts[i], m, profileValue)),
      findings: reviewOf(a.working.modes, m),
      // Mode 1 of every mock-up profile is a USB one and no row is too long: the controller uses the profile.
      uses_factory_profile: false,
      prefs: PREFS.map((p, i) => this.prefView(a, p, i)),
      on_controller: this.onControllerOf(a),
      controller_runs_factory_profile: this.withController() && this.controllerAtFactory,
      pc_copy_stale: this.pcCopyStale,
      // Like the core: what the controller tests without its own changes in `prefs.csv` is the unsaved profile.
      profile_dirty: this.profileDirty(a) || (a.tried && this.withController() && !this.controllerDirty(a)),
      controller_dirty: this.controllerDirty(a),
      sheets: sheetsOf(a.working, a.file),
      revision: this.editing ? this.revisions.current : (this.observeRevision(), this.revisions.current),
    }
  }

  /** A preference as it holds in this profile: the own row, otherwise the controller's, otherwise the factory one. */
  private prefView(a: OpenProfile, p: (typeof PREFS)[number], i: number): PrefView {
    const fromController = this.hasControllerRow(a, p.name)
    const own = a.sensitivity[p.name]
    return {
      name: p.name,
      min: p.min,
      max: p.max,
      unit: p.unit,
      value: own ?? a.prefs[i],
      origin: this.originOf(a, p.name),
      controller_value: fromController ? a.prefs[i] : p.value,
      controller_factory_value: !fromController,
      default_value: p.value,
      problems: this.problemsOf(a, p),
      problem_is_row_level: a.badRows[p.name] !== undefined,
      modes: this.modeValuesOf(a, p.name),
    }
  }

  /** Where the value of a preference comes from in this profile. */
  private originOf(a: OpenProfile, name: string): PrefOrigin {
    return a.sensitivity[name] !== undefined ? 'game' : this.hasControllerRow(a, name) ? 'controller' : 'factory'
  }

  /** `prefs.csv` carries this preference: the controller stores one (or it has been edited) and its row has not been removed. */
  private hasControllerRow(a: OpenProfile, name: string): boolean {
    return (this.controllerHasPrefs() || a.controllerEdited) && !a.noControllerRow.has(name)
  }

  /** What the core says about this preference, as data: a bad row, a threshold clash, or both (in that order, like the core). */
  private problemsOf(a: OpenProfile, p: (typeof PREFS)[number]): PrefProblem[] {
    const cell = a.badRows[p.name]
    const clash = a.problems[p.name]
    return [
      ...(cell === undefined ? [] : [{ code: 'invalid_row' as const, text: cell, min: p.min, max: p.max }]),
      ...(clash === undefined ? [] : [clash]),
    ]
  }

  private open(file: string): ProfileView {
    const saved = this.disk.get(file)
    if (!saved) failure('io', `could not read or write a file: ${file} does not exist`, { kind: 'io', reason: 'not_found', detail: `${file} does not exist` })
    this.opened = {
      file,
      working: copy(saved),
      settings: DemoAdvancedEditing.fromOwn(saved.own),
      prefs: [...this.savedPrefs],
      sensitivity: { ...saved.sensitivity },
      controllerEdited: false,
      noControllerRow: new Set(this.noControllerRowSaved),
      problems: {},
      prefsConflict: null,
      namesConflict: [],
      badRows: {},
      imported: false,
      tried: false,
    }
    this.record('info', `opened profile ${file}`)
    return this.viewOf(this.opened)
  }

  /**
   * A file name for a new profile that clashes with nothing, like the core's `free_name` (`without_clash`): another file
   * of the folder, ignoring case, or a reserved name (`prefs.csv`, `slots.csv`) is taken; the suffix shortens the base so
   * the name still fits the controller's 31 bytes.
   */
  private fileFree(name: string): string {
    const base = fileName(name).slice(0, -4)
    const taken = (f: string) => /^(prefs|slots)\.csv$/i.test(f) || [...this.disk.keys()].some((d) => d.toLowerCase() === f.toLowerCase())
    let candidate = `${base}.csv`
    for (let n = 2; taken(candidate); n++) {
      const suffix = `_${n}`
      candidate = `${base.slice(0, MAX_NAME_BYTES - '.csv'.length - suffix.length)}${suffix}.csv`
    }
    return candidate
  }

  // ------------------------------------------------------------------- queries

  controllerState() {
    return this.reply(() => this.controller)
  }

  games() {
    return this.reply((): GameView[] => {
      if (!this.steam) return []
      // The core sorts by bytes («Ō» after «Z»): the interface reorders.
      return this.demoGames
        .map((j) => {
          // As the core: a game with a profile shows what the index says of it; one without, its name on Steam.
          const entry = j.profile === null ? null : this.entryOf(j.profile)
          return {
            appid: j.appid,
            name: entry?.name ?? j.name,
            has_profile: j.profile !== null,
            file: j.profile,
            platform: entry?.platform ?? null,
            own_cover: entry?.cover != null,
          }
        })
        .sort((a, b) => (a.name < b.name ? -1 : 1))
    })
  }

  cover(appid: number) {
    const j = this.demoGames.find((x) => x.appid === appid)
    const delay = this.options.coverDelay > 0 ? this.options.coverDelay + (appid % 5) * 60 : 0
    return this.reply(() => (j?.cover ? coverSvg(j.cover) : null), delay)
  }

  recentLog(max = 200) {
    return this.reply(() => this.log.slice(-Math.min(max, 500)))
  }

  view() {
    return this.reply(() => (this.opened ? this.viewOf(this.opened) : null))
  }

  openProfile() {
    return this.reply(() => this.opened?.file ?? null)
  }

  hasChanges() {
    return this.reply(() => this.hasChangesNow())
  }

  standaloneProfiles() {
    return this.reply((): StandaloneProfileView[] =>
      [...this.standalone]
        .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
        .map((file) => {
          const { name, platform, cover } = this.entryOf(file)
          return { file, name, platform, own_cover: cover !== null }
        }),
    )
  }

  profilesFolder() {
    return this.reply((): ProfilesFolderView => this.folderView())
  }

  profileCover(file: string) {
    return this.reply((): string | null => {
      const known = [...this.disk.keys()].some((d) => d.toLowerCase() === file.toLowerCase())
      if (!known) return null
      const own = this.entryOf(file).cover
      if (own) return coverSvg(own)
      // Its game's on Steam, as `cover`.
      const game = this.steam ? this.gameOf(file) : undefined
      return game?.cover ? coverSvg(game.cover) : null
    }, this.options.coverDelay)
  }

  lastPlatform() {
    return this.reply(() => this.lastPlatformChosen)
  }

  coverPreview(path: string) {
    return this.reply(() => coverSvg(checkedCover(path)), this.options.coverDelay)
  }

  private folderView(): ProfilesFolderView {
    return {
      path: this.folder,
      origin: this.folderOrigin,
      can_change: this.folderOrigin === 'setting' || this.folderOrigin === 'default',
      notice: this.folderNotice,
    }
  }

  // ------------------------------------------------------------------------ open

  openGame(appid: number) {
    return this.reply(() => {
      this.noChanges()
      const j = this.steam ? this.demoGames.find((x) => x.appid === appid) : undefined
      if (!j) failure('game_not_found', `game ${appid} is not among those installed in Steam`, { kind: 'game_not_found', appid })
      if (!j.profile || !this.disk.has(j.profile)) {
        const file = this.fileFree(j.name)
        this.disk.set(file, template(file))
        j.profile = file
        this.record('info', `created profile ${file} for "${j.name}"`)
      }
      return this.open(j.profile)
    })
  }

  openStandaloneProfile(file: string) {
    return this.reply(() => {
      this.noChanges()
      return this.open(file)
    })
  }

  newStandaloneProfile(details: NewProfileDetails) {
    return this.reply(() => {
      this.noChanges()
      return this.open(this.createWithDetails(details))
    })
  }

  setProfileDetails(file: string, details: ProfileDetails) {
    return this.reply(() => {
      // In the core's order: the image, the file, the name and the platform; a refused one changes nothing.
      const cover = details.cover.kind === 'set' ? checkedCover(details.cover.path) : null
      const real = this.profileInFolder(file)
      const name = checkedName(details.name)
      const before = this.entryOf(real)
      if (before.platform !== null && details.platform === null) profileDataFailure({ code: 'platform_removed' })
      // The index, not the profile: the working copy, the unsaved changes and the slots (which name the file) stay.
      this.entries.set(real.toLowerCase(), {
        name,
        platform: details.platform,
        cover: details.cover.kind === 'keep' ? before.cover : cover,
      })
      this.record('info', `changed the details of profile ${real}`)
      // Only a platform the edit changed: fixing the name keeps the one chosen last.
      if (details.platform !== null && details.platform !== before.platform) this.lastPlatformChosen = details.platform
      // The core works the controller state's `profile_name` out when asked for it, without an event.
      if (this.withController()) this.controller = this.stateOf('connected')
    })
  }

  deleteProfile(file: string, discardChanges: boolean) {
    return this.reply((): string => {
      const real = this.profileInFolder(file)
      const isOpen = this.opened?.file.toLowerCase() === real.toLowerCase()
      if (isOpen && !discardChanges) this.noChanges()
      this.disk.delete(real)
      this.entries.delete(real.toLowerCase())
      this.standalone.delete(real)
      const game = this.gameOf(real)
      if (game) game.profile = null
      // What was being tried goes with the working copy: the controller goes back to what is saved. Its slots stay.
      if (isOpen) this.opened = null
      const copy = `${real.replace(/\.csv$/i, '')}.deleted.20261220T120000Z.csv`
      this.record('info', `deleted profile ${real}; there is a copy in the backups folder: ${copy}`)
      if (this.withController()) this.controller = this.stateOf('connected')
      return `${DEMO_BACKUPS}\\${copy}`
    })
  }

  // ----------------------------------------------------------------------- edit

  /** The mode of the open profile with that number, or the core's `not_found` error. */
  private modeOf(a: OpenProfile, mode: number): DemoMode {
    return a.working.modes[mode - 1] ?? failure('profile', `mode ${mode} does not exist in this profile`, { kind: 'mode', reason: { code: 'not_found', mode } })
  }

  assign(revision: number, mode: number, input: string, output: string, action?: string | null) {
    return this.edit(() => {
      this.checkRevision(revision, 'mode')
      const a = this.openedOrFail()
      const rows = this.modeOf(a, mode).rows
      if (!assignableInput(input)) failure('profile', `"${input}" is not an input of this controller`, { kind: 'invalid_input', input })
      if (!isControllerOutput(output) && !MODE_CHANGE_OUTPUTS.includes(output)) failure('profile', `"${output}" is not an output of this controller`, { kind: 'invalid_output', output })
      const name = (action ?? '').trim()
      const f = gestureRow(rows, input)
      // An action name is shared by every row of every mode that has it, and they all have the same output.
      const other = a.working.modes
        .flatMap((md) => md.rows)
        .some((g) => g !== f && g.action !== null && g.action.toLowerCase() === name.toLowerCase() && g.output !== output)
      if (name !== '' && other) {
        failure('profile', `there is already another action called "${name}" with a different output`, { kind: 'action', reason: { code: 'name_taken', name } })
      }
      if (f) {
        f.output = output
        f.action = name || null
        delete f.function
        delete f.params
      } else {
        rows.push({ input, output, action: name || null, editable: true })
      }
      return this.viewOf(a)
    })
  }

  setAction(revision: number, mode: number, output: string, action: string | null) {
    return this.edit(() => {
      this.checkRevision(revision, 'mode')
      const a = this.openedOrFail()
      const rows = this.modeOf(a, mode).rows
      const name = (action ?? '').trim()
      // As the core: up to 40 characters (UTF-16, as .NET counts them) and not the name of an output.
      if (name !== '' && (name.length > MAX_ACTION_NAME || isControllerOutput(name.replace(/ /g, '_')))) {
        failure('profile', `"${name}" is not valid as an action name (up to 40 characters, and it cannot be the name of an output)`, {
          kind: 'action',
          reason: { code: 'invalid_name', name },
        })
      }
      const mine = rows.filter((f) => f.output === output)
      if (mine.length === 0) {
        failure('profile', `"${name}" cannot be set: no gesture of the mode activates that button`, { kind: 'action', reason: { code: 'no_gesture', name } })
      }
      const taken = a.working.modes
        .flatMap((md) => md.rows)
        .some((g) => g.action !== null && g.action.toLowerCase() === name.toLowerCase() && g.output !== output)
      if (name !== '' && taken) {
        failure('profile', `there is already another action called "${name}" with a different output`, { kind: 'action', reason: { code: 'name_taken', name } })
      }
      for (const f of mine) f.action = name || null
      return this.viewOf(a)
    })
  }

  /** Sets the note of a row, or fails like the core: line breaks, no row, or a row too long for the controller. */
  private noteOf(f: DemoRow | undefined, note: string | null): void {
    const raw = note ?? ''
    if (/[\r\n]/.test(raw)) failure('profile', 'a note cannot have line breaks', { kind: 'note', reason: { code: 'line_break' } })
    const text = raw.trim()
    if (!f || f.output === null) failure('profile', 'that gesture has no row in the mode to carry a note', { kind: 'note', reason: { code: 'no_row' } })
    // As the core: the row, as the CSV writes it (A to L), cannot pass the 1023 bytes the controller reads.
    const bytes = (s: string) => new TextEncoder().encode(s).length
    const cell = (s: string) => (/[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
    const fn = [f.function ?? DEFAULT_FUNCTION, f.params ?? ''].filter((x) => x !== '').join(' ')
    const rowWith = (k: string) => bytes([f.output ?? '', fn, f.input, '', '', '', '', '', '', '', cell(k), f.action ?? ''].join(','))
    if (text !== '' && rowWith(text) > LINE_MAX) {
      const fits = LINE_MAX - (rowWith('x') - 1)
      failure('profile', `the note makes the row too long for the controller: up to ${fits} bytes fit`, { kind: 'note', reason: { code: 'too_long', fits } })
    }
    if (text === '') delete f.note
    else f.note = text
  }

  /** Sets the `Function` cell of a row (`pulse 100 3`; empty means `normal`), or fails like the core. */
  private functionOf(f: DemoRow, fn: string): void {
    const cell = fn.split(/[ \t]+/).filter((x) => x !== '').join(' ') || DEFAULT_FUNCTION
    if (!validCell(cell)) {
      failure('profile', `"${cell}" is not valid as a function: the controller does not run its name or its parameters`, {
        kind: 'function',
        reason: { code: 'invalid_function', cell },
      })
    }
    const [name, ...rest] = cell.split(' ')
    if (name === DEFAULT_FUNCTION) {
      delete f.function
      delete f.params
    } else {
      f.function = name
      f.params = rest.join(' ')
    }
  }

  // ---------------------------------------------------- the commands by row

  /** Fails with the core's `grid` cause. */
  private gridFailure(reason: GridReason): never {
    return failure('profile', `row ${'row' in reason ? reason.row : ''}: ${reason.code}`, { kind: 'grid', reason })
  }

  /**
   * The row `row` of the mode, which must still carry `input` alone with an output (`no_such_row` past the end of the file,
   * `row_moved` if it carries something else now: the view the command came from is out of date).
   */
  private rowOf(a: OpenProfile, mode: number, row: number, input: string): DemoRow {
    const md = this.modeOf(a, mode)
    if (!assignableInput(input)) failure('profile', `"${input}" is not an input of this controller`, { kind: 'invalid_input', input })
    const starts = modeStarts(a.working.modes)
    // The blank line that ends the last mode is not a row of the file.
    const last = starts[starts.length - 1] + a.working.modes[a.working.modes.length - 1].rows.length - 1
    if (!Number.isInteger(row) || row < 1 || row > last) this.gridFailure({ code: 'no_such_row', row })
    const f = md.rows[row - starts[mode - 1]]
    if (!f || !isGestureRow(f) || f.input !== input) this.gridFailure({ code: 'row_moved', row })
    return f
  }

  /** The output and action name of a new assignment, checked like the core: a controller output, and a name that is not another output's. */
  private checkAssignment(a: OpenProfile, output: string, action: string | null | undefined, except: DemoRow | null): string {
    if (!isControllerOutput(output) && !MODE_CHANGE_OUTPUTS.includes(output)) failure('profile', `"${output}" is not an output of this controller`, { kind: 'invalid_output', output })
    const name = (action ?? '').trim()
    const taken = a.working.modes
      .flatMap((md) => md.rows)
      .some((g) => g !== except && g.action !== null && g.action.toLowerCase() === name.toLowerCase() && g.output !== output)
    if (name !== '' && taken) {
      failure('profile', `there is already another action called "${name}" with a different output`, { kind: 'action', reason: { code: 'name_taken', name } })
    }
    return name
  }

  setOutputAt(revision: number, mode: number, row: number, input: string, output: string, action?: string | null) {
    return this.edit(() => {
      this.checkRevision(revision, 'row')
      const a = this.openedOrFail()
      const f = this.rowOf(a, mode, row, input)
      const name = this.checkAssignment(a, output, action, f)
      f.output = output
      f.action = name || null
      return this.viewOf(a)
    })
  }

  setFunctionAt(revision: number, mode: number, row: number, input: string, fn: string) {
    return this.edit(() => {
      this.checkRevision(revision, 'row')
      const a = this.openedOrFail()
      this.functionOf(this.rowOf(a, mode, row, input), fn)
      return this.viewOf(a)
    })
  }

  setNoteAt(revision: number, mode: number, row: number, input: string, note: string | null) {
    return this.edit(() => {
      this.checkRevision(revision, 'row')
      const a = this.openedOrFail()
      this.noteOf(this.rowOf(a, mode, row, input), note)
      return this.viewOf(a)
    })
  }

  removeRow(revision: number, mode: number, row: number, input: string) {
    return this.edit(() => {
      this.checkRevision(revision, 'row')
      const a = this.openedOrFail()
      const f = this.rowOf(a, mode, row, input)
      const rows = this.modeOf(a, mode).rows
      rows.splice(rows.indexOf(f), 1)
      return this.viewOf(a)
    })
  }

  addOutput(revision: number, mode: number, input: string, output: string, action?: string | null) {
    return this.edit(() => {
      this.checkRevision(revision, 'mode')
      const a = this.openedOrFail()
      const rows = this.modeOf(a, mode).rows
      if (!assignableInput(input)) failure('profile', `"${input}" is not an input of this controller`, { kind: 'invalid_input', input })
      const name = this.checkAssignment(a, output, action, null)
      // After the gesture's last row, or at the end of the mode if it has none.
      const last = rows.map((f, i) => (isGestureRow(f) && f.input === input ? i : -1)).reduce((x, y) => Math.max(x, y), -1)
      rows.splice(last < 0 ? rows.length : last + 1, 0, { input, output, action: name || null, editable: true })
      return this.viewOf(a)
    })
  }

  moveRow(revision: number, mode: number, row: number, input: string, to: string) {
    return this.edit(() => {
      this.checkRevision(revision, 'row')
      const a = this.openedOrFail()
      const f = this.rowOf(a, mode, row, input)
      if (!assignableInput(to)) failure('profile', `"${to}" is not an input of this controller`, { kind: 'invalid_input', input: to })
      // Like the core: a gesture that already has that output would send it twice.
      const twin = to === input ? -1 : this.modeOf(a, mode).rows.findIndex((g) => isGestureRow(g) && g.input === to && g.output === f.output)
      if (twin >= 0) this.gridFailure({ code: 'already_there', row: modeStarts(a.working.modes)[mode - 1] + twin })
      f.input = to
      return this.viewOf(a)
    })
  }

  // ------------------------------------------------------------ mode settings

  /** The modes the controller runs that set the preference `name` with a valid value (the last row of each), as `PrefView::modes` lists them. */
  private modeValuesOf(a: OpenProfile, name: string): ModeValue[] {
    return a.working.modes.flatMap((md, i): ModeValue[] => {
      if (modeStateOf(md).code !== 'runs') return []
      const rows = md.rows.filter((f) => isSettingRow(f) && modeSettingName(f.output!) === name)
      const f = rows[rows.length - 1]
      return f && modeSettingValueOk(modeSetting(name)!, inputsOf(f)) ? [{ mode: i + 1, value: Number(inputsOf(f)[0]) }] : []
    })
  }

  /**
   * The profile's effective values, in `PREFS` order, with the valid settings of `mode` laid over them (what the controller runs
   * in it), and with `edit` made in it; without `mode`, the profile's alone.
   */
  private valuesIn(a: OpenProfile, mode: DemoMode | null, edit?: { name: string; value: number | null }): PrefValue[] {
    const settings = new Map<string, number>()
    for (const f of mode?.rows.filter(isSettingRow) ?? []) {
      const name = modeSettingName(f.output!)!
      if (modeSettingValueOk(modeSetting(name)!, inputsOf(f))) settings.set(name, Number(inputsOf(f)[0]))
    }
    if (edit) {
      if (edit.value === null) settings.delete(edit.name)
      else settings.set(edit.name, edit.value)
    }
    return PREFS.map((p, i): PrefValue => {
      const name = p.name as PrefName
      const set = settings.get(p.name)
      return set !== undefined ? { name, value: set, origin: 'game' } : { name, value: a.sensitivity[p.name] ?? a.prefs[i], origin: this.originOf(a, p.name) }
    })
  }

  /**
   * Fails with `mode_order` if that edit leaves the thresholds or the D-pad rings of the mode, on top of the profile's, with a
   * problem that neither the profile alone nor the mode had before (the core's `check_modes`): the first one, as data.
   */
  private checkModeOrder(a: OpenProfile, mode: number, edit: { name: string; value: number | null }): void {
    const md = this.modeOf(a, mode)
    const known = new Set([...orderProblems(this.valuesIn(a, null)), ...orderProblems(this.valuesIn(a, md))].map(sameProblemKey))
    const problem = orderProblems(this.valuesIn(a, md, edit)).find((p) => !known.has(sameProblemKey(p)))
    if (problem) {
      failure('profile', `in mode ${mode}: the thresholds or the D-pad rings would not be in order`, {
        kind: 'mode_order',
        mode,
        reason: { code: 'chain', problem },
      })
    }
  }

  setModeSetting(revision: number, mode: number, name: string, value: number) {
    return this.edit(() => {
      this.checkRevision(revision, 'mode')
      const a = this.openedOrFail()
      const rows = this.modeOf(a, mode).rows
      const canonical = modeSettingName(name.trim())
      if (canonical === null) failure('profile', `"${name}" is not a preference a mode can set`, { kind: 'unknown_setting', name })
      const [min, max] = modeSetting(canonical)!
      if (!Number.isInteger(value) || value < min || value > max) {
        failure('profile', `${canonical} must be between ${min} and ${max}`, { kind: 'out_of_range', name: canonical, value, min, max })
      }
      const mine = rows.filter((f) => isSettingRow(f) && modeSettingName(f.output!) === canonical)
      const last = mine[mine.length - 1]
      if (last && inputsOf(last).length === 1 && last.input === String(value)) return this.viewOf(a)
      this.checkModeOrder(a, mode, { name: canonical, value })
      if (last) {
        delete last.sequence
        last.input = String(value)
      } else {
        rows.push({ input: String(value), output: canonical, action: null, editable: false })
      }
      return this.viewOf(a)
    })
  }

  removeModeSetting(revision: number, mode: number, name: string) {
    return this.edit(() => {
      this.checkRevision(revision, 'mode')
      const a = this.openedOrFail()
      const md = this.modeOf(a, mode)
      const canonical = modeSettingName(name.trim())
      if (canonical === null) failure('profile', `"${name}" is not a preference a mode can set`, { kind: 'unknown_setting', name })
      if (!md.rows.some((f) => isSettingRow(f) && modeSettingName(f.output!) === canonical)) return this.viewOf(a)
      this.checkModeOrder(a, mode, { name: canonical, value: null })
      md.rows = md.rows.filter((f) => !(isSettingRow(f) && modeSettingName(f.output!) === canonical))
      return this.viewOf(a)
    })
  }

  // --------------------------------------------------------------- the sheet

  /** The sheet of the mock-up is read-only: the interface knows it from `platform.demo` and does not call this. */
  editSheet(): Promise<ProfileView> {
    return Promise.reject(new Error('the demo sheet is read-only'))
  }

  sheetVocabulary(): Promise<SheetVocabulary> {
    return this.reply(() => vocabularyOf(this.opened?.working ?? null))
  }

  /** A mode name as the core writes it: trimmed, at most 40 characters and no control characters; it can be empty. */
  private modeName(name: string): string {
    const clean = name.trim()
    if ([...clean].length > MAX_MODE_NAME || /\p{Cc}/u.test(clean)) {
      failure('profile', `"${clean}" is not a valid mode name`, { kind: 'mode', reason: { code: 'invalid_name', name: clean } })
    }
    return clean
  }

  /** Fails if the profile cannot take another mode. */
  private checkRoom(a: OpenProfile): void {
    if (a.working.modes.length >= MAX_MODES) {
      failure('profile', `a profile can have ${MAX_MODES} modes at most`, { kind: 'mode', reason: { code: 'too_many', max: MAX_MODES } })
    }
  }

  addMode(name: string) {
    return this.edit(() => {
      const a = this.openedOrFail()
      const clean = this.modeName(name)
      this.checkRoom(a)
      // Like the core: a new mode has no rows and the channel of mode 1 only if it runs on USB (`usb` or `both`); else it is for `usb`.
      const first = a.working.modes[0].channel
      const channel = ['usb', 'both'].includes(first.toLowerCase()) ? first : 'usb'
      a.working.modes.push({ name: clean || null, channel, rows: [] })
      return this.viewOf(a)
    })
  }

  duplicateMode(revision: number, mode: number, name: string) {
    return this.edit(() => {
      this.checkRevision(revision, 'mode')
      const a = this.openedOrFail()
      const source = this.modeOf(a, mode)
      const clean = this.modeName(name)
      this.checkRoom(a)
      a.working.modes.push({ ...copy(source), name: clean || null })
      return this.viewOf(a)
    })
  }

  renameMode(revision: number, mode: number, name: string) {
    return this.edit(() => {
      this.checkRevision(revision, 'mode')
      const a = this.openedOrFail()
      const target = this.modeOf(a, mode)
      target.name = this.modeName(name) || null
      return this.viewOf(a)
    })
  }

  removeMode(revision: number, mode: number) {
    return this.edit(() => {
      this.checkRevision(revision, 'mode')
      const a = this.openedOrFail()
      this.modeOf(a, mode)
      if (a.working.modes.length <= 1) failure('profile', 'a profile needs at least one mode', { kind: 'mode', reason: { code: 'only_one' } })
      a.working.modes.splice(mode - 1, 1)
      return this.viewOf(a)
    })
  }

  /**
   * Changes the sensitivity in the given `scope` (sensitivity is per game, as in the core): `'game'`
   * writes it to this profile and `'controller'` changes the controller's default value. With no own row (`value` `null`) in the
   * game scope the row is removed (reset).
   */
  private changePref(name: string, value: number | null, scope: PrefScope) {
    const a = this.openedOrFail()
    const i = PREFS.findIndex((p) => p.name === name)
    if (i < 0) failure('profile', `"${name}" is not a setting that can be changed from here`, { kind: 'unknown_setting', name })
    const def = PREFS[i]
    if (value !== null && (value < def.min || value > def.max)) {
      failure('profile', `${value} is not valid for "${name}": it must be between ${def.min} and ${def.max}`, {
        kind: 'out_of_range',
        name,
        value,
        min: def.min,
        max: def.max,
      })
    }
    const prefs = [...a.prefs]
    const own = { ...a.sensitivity }
    const noRow = new Set(a.noControllerRow)
    if (scope === 'game') {
      if (value === null) delete own[name]
      else own[name] = value
    } else {
      if (value === null) {
        // «Use factory value» removes the `prefs.csv` row and the value follows the factory one; with no row there is nothing to remove
        // and it does not dirty anything.
        if (!this.hasControllerRow(a, name)) return this.viewOf(a)
        noRow.add(name)
        prefs[i] = def.value
      } else {
        noRow.delete(name)
        prefs[i] = value
      }
      // The controller's default value has to be valid on its own: the other games inherit it.
      checkOrder(a.prefs, prefs)
    }
    // The order is checked with what is effective for THIS profile, and with that of the advanced settings that depend on it.
    checkOrder(this.effective(a), this.effective(a, prefs, own))
    // A controller without `prefs.csv` that is edited and left as it was does not come to «have» the values.
    const editedController =
      !this.controllerHasPrefs() && noRow.size === 0 && prefs.every((v, k) => v === PREFS[k].value)
        ? false
        : a.controllerEdited || scope === 'controller'
    const before = this.generalOfValues(a, a.prefs, a.sensitivity)
    const after = this.generalOfValues({ ...a, controllerEdited: editedController, noControllerRow: noRow }, prefs, own)
    a.settings.checkGeneralChange(generalPrefsOf(before), generalPrefsOf(after))
    a.prefs = prefs
    a.sensitivity = own
    a.controllerEdited = editedController
    a.noControllerRow = noRow
    // A new good row (or removing the row) leaves the profile without the bad row.
    if (scope === 'game') delete a.badRows[name]
    return this.viewOf(a)
  }

  setPref(name: string, value: number, scope: PrefScope = 'game') {
    return this.edit(() => this.changePref(name, value, scope))
  }

  resetPref(name: string, scope: PrefScope = 'game') {
    return this.edit(() => this.changePref(name, null, scope))
  }

  keepControllerValues() {
    return this.edit(() => {
      const a = this.openedOrFail()
      if (a.prefsConflict === null) return this.viewOf(a)
      // What is discarded, as the core words it in its log sentence (`conflicts_text`).
      const values = prefsConflictsText(language('en').catalog, a.prefsConflict)
      // The conflicting preferences go back to what the controller has (what is stored), with their row or without it; everything else changed here stays.
      const prefs = [...a.prefs]
      const noRow = new Set(a.noControllerRow)
      for (const name of a.namesConflict) {
        const i = PREFS.findIndex((p) => p.name === name)
        if (i < 0) continue
        prefs[i] = this.savedPrefs[i]
        if (this.noControllerRowSaved.has(name)) noRow.add(name)
        else noRow.delete(name)
      }
      a.prefs = prefs
      a.noControllerRow = noRow
      a.prefsConflict = null
      a.namesConflict = []
      this.record('info', `the controller's default values are kept and the ones changed here are discarded (${values})`)
      return this.viewOf(a)
    })
  }

  convertToXbox() {
    return this.edit(() => {
      const a = this.openedOrFail()
      let changed = 0
      for (const f of a.working.modes.flatMap((mode) => mode.rows)) {
        if (f.output !== null && PS_TO_XBOX[f.output]) {
          f.output = PS_TO_XBOX[f.output]
          changed++
        }
      }
      if (changed > 0) this.record('info', `${changed} PlayStation outputs moved to their Xbox names`)
      return this.viewOf(a)
    })
  }

  save(confirmReplacement: boolean) {
    return this.reply((): SaveOutcome => {
      // A confirmation answers the last thing asked; each save starts with no questions asked (like the core).
      const askedProfile = this.profileAsked
      this.profileAsked = false
      const a = this.opened
      if (!a) {
        // Nothing new to save: only, perhaps, the PC copy that was left behind (a retry).
        if (!this.pcCopyStale) failure('no_open_profile', 'there is no open profile')
        return this.retryCopy()
      }
      // With misordered advanced-settings thresholds nothing is saved (the controller would discard them).
      const problem = a.settings.orderProblems(this.general())[0]
      if (problem) failure('profile', problem.text, { kind: 'order', reason: problem.reason })
      // Likewise with thresholds the controller cannot honour: the core would say so with the same row text, writing nothing.
      const clash = Object.values(a.problems)[0]
      if (clash) failure('profile', clashText(clash), { kind: 'order', reason: { code: 'chain', problem: clash } })
      if (this.controller.kind !== 'connected') return { kind: 'no_controller' }
      // With slots: its own in the app, or the first free one; with all 5 taken by others it asks which one is replaced.
      let slot: number | null = null
      if (this.appSlots !== null) {
        slot = this.slotOf(this.appSlots, a.file) ?? this.appSlots.slots.findIndex((r) => r.file === null) + 1
        if (slot === 0) {
          return { kind: 'needs_slot', occupied: this.appSlots.slots.map((r, i): [number, string] => [i + 1, r.file ?? '']) }
        }
      }
      // First the usual one (no slots): replacing the profile the controller stores.
      const replaces = slot === null && this.flash !== null && this.flash !== a.file ? this.flash : null
      if (replaces && !confirmReplacement) {
        this.profileAsked = true
        return { kind: 'needs_confirmation', replaces, reason: { code: 'other_profile', name: this.nameOf(replaces) } }
      }
      // The controller's default values that changed in the meantime: the core says so with `replaces` = `prefs.csv`. It comes AFTER
      // the one for replacing the profile (confirming one does not cover the other: one's dialog says nothing about the other). A `save(true)` with
      // no earlier question confirms everything.
      if (a.prefsConflict !== null && (!confirmReplacement || askedProfile)) {
        return { kind: 'needs_confirmation', replaces: 'prefs.csv', reason: { code: 'controller_prefs', conflicts: [...a.prefsConflict] } }
      }
      // A single file: the profile carries its advanced settings.
      this.disk.set(a.file, { ...copy(a.working), own: a.settings.toRecord(), sensitivity: { ...a.sensitivity } })
      a.settings.clear()
      // What is saved is the new base: a step from before it would bring the old one back.
      this.steps.delete(a)
      this.savedPrefs = [...a.prefs]
      this.noControllerRowSaved = new Set(a.noControllerRow)
      a.prefsConflict = null
      a.namesConflict = []
      a.imported = false
      a.tried = false
      this.flashOtherVersion = false
      if (slot !== null && this.appSlots !== null) {
        // The profile and `slots.csv` go in the same save: the app's slots become the controller's.
        this.appSlots.slots[slot - 1].file = a.file
        // What can be written with it (the core's `writable` with this profile as its own): a slot of another profile the
        // controller does not have stays pending in the app.
        this.controllerSlots = this.writable(this.appSlots, a.file)
        this.baseSlots = copy(this.controllerSlots)
        this.activeSlot ??= slot
        this.flash = this.controllerSlots.slots[this.activeSlot - 1].file
        this.controller = this.stateOf('connected')
      } else {
        this.flash = a.file
        this.controller = { ...this.controller, profile: a.file, profile_name: this.nameOf(a.file) }
      }
      this.record(
        'info',
        replaces ? `saved ${a.file} on the controller and on the PC; replaces ${replaces}` : `saved ${a.file} on the controller and on the PC`,
      )
      this.emit('controller', this.controller)
      // The controller saved; if the PC profiles folder cannot be written, the copy stays behind (like the core).
      if (this.pcDiskFails) {
        this.pcCopyStale = true
        return this.noPcCopy()
      }
      this.pcCopyStale = false
      return { kind: 'done' }
    }, this.options.delay > 0 ? 700 : 0)
  }

  /**
   * «Save on the PC», without the controller (like the core's `save_on_pc`): the profile, with its sensitivity and its advanced
   * settings, goes to the PC; the controller's default values changed here stay unsaved. With the controller connected it is `save`.
   */
  saveOnPc(confirmReplacement: boolean) {
    if (this.controller.kind === 'connected') return this.save(confirmReplacement)
    return this.reply((): SaveOutcome => {
      this.profileAsked = false
      const a = this.openedOrFail()
      // The same refusals as «Save»: what the controller would discard is not written to the PC either.
      const problem = a.settings.orderProblems(this.general())[0]
      if (problem) failure('profile', problem.text, { kind: 'order', reason: problem.reason })
      const clash = Object.values(a.problems)[0]
      if (clash) failure('profile', clashText(clash), { kind: 'order', reason: { code: 'chain', problem: clash } })
      if (this.profileDirty(a)) {
        this.disk.set(a.file, { ...copy(a.working), own: a.settings.toRecord(), sensitivity: { ...a.sensitivity } })
        a.settings.clear()
        // What is saved is the new base: a step from before it would bring the old one back.
        this.steps.delete(a)
        a.imported = false
        // The controller holds another version of it now, if it held this profile (as its only one, or in a slot).
        const held = this.controllerSlots !== null ? this.slotOf(this.controllerSlots, a.file) !== null : this.flash === a.file
        if (held) this.flashOtherVersion = true
      }
      this.record('info', `saved ${a.file} on the PC only, without the controller`)
      return { kind: 'saved_on_pc' }
    }, this.options.delay > 0 ? 400 : 0)
  }

  /** Retries the PC copy that was left behind, without saving anything to the controller. */
  private retryCopy(): SaveOutcome {
    if (!this.pcCopyStale) return { kind: 'done' }
    if (this.pcDiskFails) return this.noPcCopy()
    this.pcCopyStale = false
    this.record('info', 'the PC copy is up to date with the controller again')
    return { kind: 'done' }
  }

  retryPcCopy() {
    return this.reply((): SaveOutcome => this.retryCopy())
  }

  /** «Saved on the controller, but not on the PC», with the core's cause (the operating system's text goes in `detail`). */
  private noPcCopy(): SaveOutcome {
    return { kind: 'saved_without_pc_copy', cause: { kind: 'io', reason: 'other', detail: 'the profiles folder is not available' } }
  }

  discard() {
    return this.reply((): ProfileView | null => {
      // Throws away everything, including advanced settings (they belong to the profile). With no open profile there is no view to give.
      const a = this.opened
      if (!a) return null
      const saved = this.disk.get(a.file)!
      a.working = copy(saved)
      a.settings = DemoAdvancedEditing.fromOwn(saved.own)
      a.prefs = [...this.savedPrefs]
      a.sensitivity = { ...saved.sensitivity }
      a.controllerEdited = false
      a.noControllerRow = new Set(this.noControllerRowSaved)
      a.prefsConflict = null
      a.namesConflict = []
      a.imported = false
      a.tried = false
      this.steps.delete(a)
      this.record('info', `discarded the changes to ${a.file}: the controller goes back to what was saved`)
      return this.viewOf(a)
    })
  }

  tryOnController() {
    return this.reply(() => {
      const a = this.openedOrFail()
      if (!this.withController()) failure('no_controller', 'there is no controller connected that can be configured')
      // It is already being tested: nothing to send. If the controller already stores it, it is sent again (like the core).
      const where = this.onControllerOf(a).kind
      if (where !== 'trying') {
        a.tried = true
        this.record('info', `${a.file} is being tested on the controller, unsaved`)
      }
      return this.viewOf(a)
    })
  }

  // --------------------------------------------------- import, export, reload

  changeProfilesFolder(path: string) {
    return this.reply((): ProfilesFolderView => {
      if (this.folderOrigin === 'argument' || this.folderOrigin === 'environment') {
        folderFailure({ code: 'fixed_by_installer' })
      }
      // A cut-off save is resolved on reconnecting, in the folder of that moment (like the core).
      if (this.saveCut !== null) folderFailure({ code: 'pending_save_unknown' })
      this.noChanges()
      const notValid = folderShapeInvalid(path)
      if (notValid !== null) folderFailure(notValid)
      this.folderOrigin = 'setting'
      this.folderNotice = null
      if (path.toLowerCase() !== this.folder.toLowerCase()) {
        // Each folder has its profiles: what belongs to the one being left is saved and what belongs to the other is loaded
        // (nothing, the first time). The old one's is neither moved nor deleted.
        this.otherFolders.set(this.folder.toLowerCase(), {
          disk: this.disk,
          standalone: this.standalone,
          entries: this.entries,
          ofGames: this.demoGames.map((j) => j.profile),
        })
        const updated = this.otherFolders.get(path.toLowerCase())
        this.otherFolders.delete(path.toLowerCase())
        this.disk = updated?.disk ?? new Map()
        this.standalone = updated?.standalone ?? new Set()
        this.entries = updated?.entries ?? new Map()
        this.demoGames.forEach((j, i) => {
          j.profile = updated?.ofGames[i] ?? null
        })
        this.opened = null
        this.folder = path
      }
      this.record('info', `profiles folder: ${path}`)
      return this.folderView()
    })
  }

  importProfile(path: string, details: NewProfileDetails | null) {
    return this.reply((): ImportReport => {
      this.noChanges()
      const fileName = path.split(/[\\/]/).pop() ?? ''
      const point = fileName.lastIndexOf('.')
      const ext = point >= 0 ? fileName.slice(point + 1).toLowerCase() : ''
      if (ext !== 'csv' && ext !== 'xlsx') {
        failure('profile', ext ? `files .${ext} cannot be imported; .csv or .xlsx is needed` : 'the file has no extension; .csv or .xlsx is needed', {
          kind: 'unsupported_format',
          extension: ext ?? '',
        })
      }
      // Like the core: into the open profile, which keeps its details; otherwise a new one with the details, or with the
      // file's name and no platform without them.
      let file = this.opened?.file
      if (!file && details !== null) file = this.createWithDetails(details)
      if (!file) {
        file = this.fileFree(fileName.slice(0, point))
        this.disk.set(file, template(file))
        this.standalone.add(file)
        this.record('info', `created profile without a game ${file}`)
      }
      const imported = importedProfile(file)
      // Like the core: the PlayStation names that have an Xbox equivalent arrive converted (the controller only reads the
      // Xbox ones), in every mode.
      let convertedToXbox = 0
      for (const f of imported.modes.flatMap((mode) => mode.rows)) {
        if (f.output !== null && PS_TO_XBOX[f.output]) {
          f.output = PS_TO_XBOX[f.output]
          convertedToXbox++
        }
      }
      // The advanced settings the profile carries enter as own values, unsaved: what is stored is what is on disk.
      const reading = DemoAdvancedEditing.fromRows(IMPORTED_ADVANCED_ROWS, FIRST_ADVANCED_ROW)
      reading.editing.base = DemoAdvancedEditing.fromOwn(this.disk.get(file)?.own).base
      this.opened = {
        file,
        working: imported,
        settings: reading.editing,
        prefs: this.opened?.prefs ?? [...this.savedPrefs],
        // The sensitivity carried by the imported profile is this game's.
        sensitivity: { ...IMPORTED_SENSITIVITY },
        controllerEdited: this.opened?.controllerEdited ?? false,
        noControllerRow: new Set(this.opened?.noControllerRow ?? this.noControllerRowSaved),
        problems: {},
        prefsConflict: null,
        namesConflict: [],
        badRows: {},
        imported: true,
        tried: false,
      }

      // Every mode with the verdict of each of its rows, like the core. The rows are numbered as in a QuadStick CSV: each
      // sheet opens with three rows (keyword and name, file name, column titles) and a blank line ends it.
      const m = this.fitted()
      const reportOf = (n: number, name: string | null, state: ModeState, rows: DemoRow[], first: number): ModeReport => {
        const mode: ModeReport = { n, name, state, supported: [], unsupported: [] }
        rows.forEach((f, i) => {
          if (f.output === null) return
          const { reason } = verdictIn(f, state, m)
          const row: ReportRow = { row: first + i, inputs: inputsOf(f), output: f.output, reason }
          if (reason === null) mode.supported.push(row)
          else mode.unsupported.push(row)
        })
        return mode
      }
      const modes: ModeReport[] = []
      let first = FIRST_MODE_ROW
      imported.modes.forEach((mode, i) => {
        modes.push(reportOf(i + 1, mode.name, modeStateOf(mode), mode.rows, first))
        first += mode.rows.length + 1 + 3
      })
      const runs = modes.reduce((n, mode) => n + mode.supported.length, 0)
      const doesNot = modes.reduce((n, mode) => n + mode.unsupported.length, 0)
      this.record('info', `imported ${fileName} as ${file}, unsaved: ${runs} rows this controller does and ${doesNot} it does not, in ${modes.length} modes`)
      return {
        modes,
        uses_factory_profile: false,
        converted_to_xbox: convertedToXbox,
        problems: [
          // Codes and parameters, like the core (phase 5 R2): the screen writes the sentence. A validator warning on a cell,
          // a helper tab of a workbook…
          { cell_row: 17, cell: 'C17', is_error: false, code: 'unknown_input' },
          { cell_row: null, cell: '', is_error: false, code: 'helper_tab_skipped', tab: 'Outputs' },
          // The advanced-settings rows, one by one (like the core): a value that is not valid is an error of its row.
          ...reading.report.errors.map(
            (f): Problem => ({ cell_row: f.row, cell: `B${f.row}`, is_error: true, code: 'advanced_row', key: f.key, reasons: f.reasons }),
          ),
          ...reading.report.warnings.map(
            (f): Problem => ({ cell_row: f.row, cell: `B${f.row}`, is_error: false, code: 'advanced_row', key: f.key, reasons: f.reasons }),
          ),
          // And the profile carries its own sensitivity: it is used for this game (an informative line, no row).
          { cell_row: null, cell: '', is_error: false, code: 'own_sensitivity', count: Object.keys(IMPORTED_SENSITIVITY).length },
        ],
      }
    })
  }

  exportProfile(path: string, format: Format) {
    return this.reply(() => {
      this.openedOrFail()
      if (!path.toLowerCase().endsWith(`.${format}`) || path.split(/[\\/]/).pop()!.includes(':')) {
        failure('io', `could not read or write a file: a profile exported as ${format} has to be saved in a .${format} file`, {
          kind: 'io',
          reason: 'other',
          detail: `a profile exported as ${format} has to be saved in a .${format} file`,
        })
      }
    })
  }

  reloadIfChanged() {
    return this.reply((): ProfileView | null => {
      const a = this.opened
      if (!this.excel || !a) return null
      if (this.hasChangesNow()) {
        this.record('warn', `${a.file} changed outside the app; it is not reloaded because there are unsaved changes`)
        this.excel = false
        return null
      }
      this.excel = false
      const onDisk = this.disk.get(a.file)!
      const f = onDisk.modes[0].rows.find((x) => x.input === 'mp_center_sip_soft')
      if (f) {
        f.output = 'dpad_N'
        f.action = null
      } else {
        onDisk.modes[0].rows.push({ input: 'mp_center_sip_soft', output: 'dpad_N', action: null, editable: true })
      }
      a.working = copy(onDisk)
      a.settings = DemoAdvancedEditing.fromOwn(onDisk.own)
      a.sensitivity = { ...onDisk.sensitivity }
      this.record('info', `${a.file} changed outside the app: it was read again`)
      return this.viewOf(a)
    })
  }

  // -------------------------------------------------- the profile's advanced settings
  //
  // The mock-up imitates them for real (`demo-advanced.ts`): own values, where each comes from, kPa, threshold
  // order, reset and PS1 preset. Like the core, they belong to the OPEN profile: without a profile there is nothing to see
  // or change, and they are tested, saved, discarded, exported and imported with the profile.

  private advancedView(): AdvancedView {
    const a = this.opened
    if (!a) {
      return { open_profile: false, groups: [], has_own_values: false, saved: true, warnings: [], problems: [], trigger_preset_overwrites_values: false, pc_copy_stale: this.pcCopyStale }
    }
    const g = this.general()
    return {
      open_profile: true,
      groups: a.settings.view(g),
      has_own_values: a.settings.own.size > 0,
      saved: !a.settings.isDirty(),
      warnings: a.settings.orderProblems(g).map((f) => f.reason),
      problems: a.settings.problems(),
      trigger_preset_overwrites_values: a.settings.ps1TriggerPresetOverwrites(),
      pc_copy_stale: this.pcCopyStale,
    }
  }

  advanced() {
    return this.reply(() => this.advancedView())
  }

  setAdvanced(key: string, value: number) {
    return this.edit(() => {
      const a = this.openedOrFail()
      if (!Number.isFinite(value)) throw notNumericError(key)
      a.settings.set(key, value, this.general())
      return this.advancedView()
    })
  }

  ps1TriggerPreset() {
    return this.edit(() => {
      const a = this.openedOrFail()
      a.settings.ps1TriggerPreset(this.general())
      return this.advancedView()
    })
  }

  resetAdvanced(scope: ResetScope) {
    return this.edit(() => {
      const a = this.openedOrFail()
      a.settings.reset(scope, this.general())
      return this.advancedView()
    })
  }

  /** The mock-up's controller log: a few made-up entries, nothing written. */
  saveControllerLog(path: string) {
    return this.reply(() => {
      if (this.controller.kind !== 'connected' && this.controller.kind !== 'rescue')
        failure('no_controller', 'no controller that can be configured is connected')
      // A firmware of the layout of before the loader A (older than 0.3.0) keeps no log.
      if (this.controller.kind === 'connected' && this.loader === null) {
        failure('controller_log', "the controller's firmware has no event log (older than 0.3.0)", {
          kind: 'controller_log',
          reason: 'not_supported',
        })
      }
      if (!path.toLowerCase().endsWith('.txt')) {
        failure('io', "could not read or write a file: the controller's event log has to be saved to a .txt file", {
          kind: 'io',
          reason: 'other',
          detail: "the controller's event log has to be saved to a .txt file",
        })
      }
      return 4
    })
  }

  /**
   * When the controller's firmware B was installed, as the core reads it from its event log: a fixed date in the mock-up,
   * `null` on the layout of before the loader A (a firmware without a log). Without a controller running B, `no_controller`.
   */
  firmwareUpdateDate() {
    return this.reply((): number | null => {
      if (this.controller.kind !== 'connected')
        failure('no_controller', 'there is no controller connected that can be configured')
      return this.loader === null ? null : DEMO_UPDATE_DATE
    })
  }

  diagnostics(path: string) {
    return this.reply(() => {
      if (!path.toLowerCase().endsWith('.txt')) {
        failure('io', 'could not read or write a file: the diagnostics report has to be saved in a .txt file', {
          kind: 'io',
          reason: 'other',
          detail: 'the diagnostics report has to be saved in a .txt file',
        })
      }
    })
  }

  // ---------------------------------------------------------------------- the controller

  zero() {
    return this.reply(() => {
      if (this.controller.kind !== 'connected') failure('no_controller', 'there is no controller connected that can be configured')
      this.record('info', 'tube zero requested')
    })
  }

  calibrateJoystick() {
    return this.reply(() => {
      if (this.controller.kind !== 'connected') failure('no_controller', 'there is no controller connected that can be configured')
      this.record('info', 'joystick calibration requested')
    })
  }

  setLedBrightness(value: number, save: boolean) {
    return this.reply(() => {
      if (this.controller.kind !== 'connected') failure('no_controller', 'there is no controller connected that can be configured')
      if (this.ledBrightnessUnderTest) {
        failure(
          'under_test',
          'a profile is being tested on the controller without saving: save it or discard it first (saving now would save it too)',
        )
      }
      // Like the core: first `prefs.csv` goes as provisional (the controller shows it), then, if saving, the `commit`.
      this.ledBrightnessPreview = value
      if (save && this.controllerBusy) {
        this.controller = this.stateOf('connected')
        this.emit('controller', this.controller)
        this.record('error', 'not saved: the controller rejected the command: busy')
        failure('link', 'the controller rejected the command: busy', {
          kind: 'link',
          reason: { code: 'device_rejected', err: 'busy', detail: 'busy' },
        })
      }
      if (save) {
        this.ledBrightness = value
        this.ledBrightnessPreview = null
        this.record('info', `LED brightness saved on the controller (prefs.csv): ${value} %`)
      }
      this.controller = this.stateOf('connected')
      this.emit('controller', this.controller)
    })
  }

  controllerMode() {
    return this.reply((): ControllerMode => 'real')
  }

  // ---------------------------------------------------------------------- the firmware

  firmwareImages() {
    return this.reply(
      (): FirmwareImagesView => ({
        can_update: true,
        boards: [{ board: 'rev04b', image: DEMO_IMAGE, loader: DEMO_LOADER }],
        last_board: 'rev04b',
      }),
    )
  }

  lastFirmwareUpdate() {
    return this.reply(() => this.lastUpdate)
  }

  /** Updates the loader A to the one the mock-up carries, only when the controller runs its firmware B with an older A. */
  async updateLoader(): Promise<UpdateOutcome> {
    await this.reply(() => {
      if (this.updating) failure('firmware', 'a firmware update is already running', { kind: 'firmware', reason: { code: 'update_in_progress' } })
      if (this.controller.kind !== 'connected' || this.loader === null)
        failure('firmware', 'the loader A is only updated with the controller running its firmware B launched by A', {
          kind: 'firmware',
          reason: { code: 'loader_needs_healthy_b' },
        })
      if (!olderVersion(this.loader, DEMO_LOADER))
        failure('firmware', "the app carries no loader A newer than the controller's", {
          kind: 'firmware',
          reason: { code: 'loader_not_newer' },
        })
    })
    this.record('info', `updating the rev04b's loader A to ${DEMO_LOADER}`)
    this.copyFirst()
    return this.walkUpdate('connected', ['restarting', 'writing_loader', 'verifying'], () => {
      this.loader = DEMO_LOADER
      this.record('info', `the new loader A stayed: ${DEMO_LOADER}`)
      this.controller = this.stateOf('connected')
      return { kind: 'stayed', fw: this.fw, part: 'B', loader: this.loader }
    })
  }

  /** The controller stores no profile: no file of its own, no slot with one. */
  private storeEmpty() {
    return this.flash === null && (this.controllerSlots?.slots.every((s) => s.file === null) ?? true)
  }

  /** The files the controller stores now, in order of name, as the copy lists them. */
  private storedFiles() {
    const files = new Set<string>(['prefs.csv'])
    if (this.flash !== null) files.add(this.flash)
    if (this.controllerSlots !== null) {
      files.add('slots.csv')
      for (const s of this.controllerSlots.slots) if (s.file !== null) files.add(s.file)
    }
    return [...files].sort()
  }

  /**
   * What can be said of the profiles after the last update that made a copy, as the core says it: kept when the controller,
   * running its firmware B (with or without A), stores the copy's files; the copy offered when its store is empty and B was
   * launched by A; copied when it cannot be read (rescue mode, BOOTSEL) or its store is empty on the old layout (the move is
   * not finished); unknown with no copy or other files.
   */
  profilesAfterUpdate() {
    return this.reply((): ProfilesAfterUpdate => {
      const b = this.updateCopy
      if (!b) return { kind: 'unknown' }
      if (this.controller.kind !== 'connected') return { kind: 'copied' }
      if (this.storeEmpty()) {
        if (this.loader === null) return { kind: 'copied' }
        return { kind: 'offer', offer: { backup_dir: b.offer.backup_dir, files: [...b.offer.files] } }
      }
      const now = this.storedFiles()
      const same = now.length === b.offer.files.length && now.every((f, i) => f === b.offer.files[i])
      return { kind: same ? 'kept' : 'unknown' }
    })
  }

  /** The copy an update makes first of what the controller stores, from its firmware (the rescue mode holds none). */
  private copyFirst() {
    this.updateCopy = {
      offer: { backup_dir: backupDirOf(new Date()), files: this.storedFiles() },
      flash: this.flash,
      slots: this.controllerSlots === null ? null : copy(this.controllerSlots),
      activeSlot: this.activeSlot,
    }
  }

  restoreProfiles(backupDir: string) {
    return this.reply(() => {
      if (this.controller.kind !== 'connected') failure('no_controller', 'no controller that can be configured is connected')
      const b = this.updateCopy
      // Only the copy offered: with the store empty again (another window may have sent it already).
      if (!b || b.offer.backup_dir !== backupDir || this.loader === null || !this.storeEmpty()) return 0
      this.flash = b.flash
      if (b.slots !== null) {
        this.controllerSlots = copy(b.slots)
        this.appSlots = copy(b.slots)
        this.baseSlots = copy(b.slots)
        this.activeSlot = b.activeSlot
      }
      this.record('info', `the ${b.offer.files.length} files of the backup (${backupDir}) were saved on the controller again: it is read again`)
      this.controller = this.stateOf('connected')
      this.emit('controller', this.controller)
      if (this.opened) this.emit('view', this.viewOf(this.opened))
      return b.offer.files.length
    })
  }

  cancelFirmwareUpdate() {
    return this.reply(() => {
      const waiting = this.controller.kind === 'updating' && this.controller.step === 'waiting_for_bootsel'
      if (waiting) this.updateCanceled = true
      return waiting
    })
  }

  /**
   * Walks through the steps as the core would, a few tenths of a second each, and leaves the new firmware B. A controller on
   * the old layout (`loader` `null`) moves to the loader A's: the table and A are copied too, and its store comes back empty
   * with its copy offered. From BOOTSEL A is written as well; from the rescue mode, only B.
   */
  async updateFirmware(board?: string | null, file?: string | null): Promise<UpdateOutcome> {
    const start = this.controller.kind
    await this.reply(() => {
      if (this.updating) failure('firmware', 'a firmware update is already running', { kind: 'firmware', reason: { code: 'update_in_progress' } })
      if (start !== 'connected' && start !== 'rescue' && start !== 'bench_firmware' && start !== 'bootloader')
        failure('firmware', 'there is no controller to update', { kind: 'firmware', reason: { code: 'no_controller' } })
      if ((start === 'bench_firmware' || start === 'bootloader') && !board)
        failure('firmware', 'the board is not known', { kind: 'firmware', reason: { code: 'board_unknown' } })
    })
    const migrates = start === 'connected' && this.loader === null
    const steps: UpdateStep[] =
      start === 'connected'
        ? [
            'backing_up',
            // A firmware that cannot restart by itself: the user plugs it in holding BOOTSEL.
            this.restartsByItself ? 'restarting' : 'waiting_for_bootsel',
            ...(migrates ? (['writing_table', 'writing_loader'] as const) : []),
            'writing_image',
            'verifying',
          ]
        : start === 'rescue'
          ? ['restarting', 'writing_image', 'verifying']
          : start === 'bootloader'
            ? ['writing_table', 'writing_loader', 'writing_image', 'verifying']
            : ['waiting_for_bootsel', 'writing_table', 'writing_loader', 'writing_image', 'verifying']
    this.record('info', `updating the rev04b's firmware to ${DEMO_IMAGE}${file ? ' (from a file)' : ''}`)
    // Its files go to the PC first, from its firmware (the rescue mode and BOOTSEL hold none to copy).
    if (start === 'connected') this.copyFirst()
    return this.walkUpdate(start, steps, () => {
      this.fw = DEMO_IMAGE
      // The new firmware goes into BOOTSEL by itself.
      this.restartsByItself = true
      if (migrates) this.migrate()
      else if (start === 'bench_firmware' || start === 'bootloader') this.loader = DEMO_LOADER
      if (this.nextUpdateRescue !== null) {
        this.rescueReason = this.nextUpdateRescue
        this.nextUpdateRescue = null
        this.record('warn', `the new firmware does not start: the controller is in rescue mode (${this.rescueReason})`)
        this.controller = this.stateOf('rescue')
        return { kind: 'rescue', reason: this.rescueReason }
      }
      this.record('info', `the new firmware stayed: ${this.fw}`)
      this.controller = this.stateOf('connected')
      return { kind: 'stayed', fw: this.fw, part: 'B', loader: this.loader }
    })
  }

  /** The steps of an update, one after the other; canceled while waiting for BOOTSEL, it goes back to `start`; otherwise, `finish`. */
  private async walkUpdate(start: ControllerState['kind'], steps: UpdateStep[], finish: () => UpdateOutcome): Promise<UpdateOutcome> {
    this.updating = true
    this.updateCanceled = false
    const pause = () => new Promise((resolve) => setTimeout(resolve, Math.max(this.options.delay, 1) * 8))
    let outcome: UpdateOutcome
    try {
      for (const step of steps) {
        this.controller = { kind: 'updating', step }
        this.emit('controller', this.controller)
        await pause()
        if (this.updateCanceled) break
      }
      if (this.updateCanceled) {
        outcome = { kind: 'cancelled' }
        this.controller = this.stateOf(start)
      } else {
        outcome = finish()
      }
    } finally {
      this.updating = false
    }
    this.lastUpdate = outcome
    this.emit('controller', this.controller)
    return outcome
  }

  /** Moves the controller to the layout of the loader A: its store starts empty, and the copy made first is offered back. */
  private migrate() {
    this.loader = DEMO_LOADER
    this.flash = null
    if (this.controllerSlots !== null) {
      const empty = copy(this.controllerSlots)
      for (const s of empty.slots) s.file = null
      this.controllerSlots = empty
      this.appSlots = copy(empty)
      this.baseSlots = copy(empty)
      this.activeSlot = null
    }
    this.record(
      'info',
      `the rev04b moved to the layout of the loader A with its store empty: the backup ${this.updateCopy?.offer.backup_dir ?? ''} can be restored`,
    )
  }

  // ------------------------------------------------------------- the interface language

  initialLanguage() {
    return this.reply((): InitialLanguage => ({ argument: this.options.language, saved: this.savedLanguage }))
  }

  setLanguage(code: string | null) {
    return this.reply(() => {
      const clean = code?.trim() || null
      if (clean !== null && !/^[A-Za-z0-9-]{1,35}$/.test(clean)) failure('io', 'the interface language code is not valid')
      this.savedLanguage = clean
      this.record('info', clean === null ? "interface language: the system's" : `interface language: ${clean}`)
    })
  }

  /** The close protocol's acknowledgement: in the real shell it never waits for the core, so here it does not wait either. */
  ackCloseRequest() {
    return Promise.resolve()
  }

  closeAndExit() {
    return this.reply(() => {
      if (this.opened && this.hasChangesNow()) {
        this.record('info', `closed ${this.opened.file} without saving the changes`)
      }
      this.opened = null
      if (this.clock) clearInterval(this.clock)
      this.clock = null
      this.options.onExit?.()
    })
  }

  // ------------------------------------------------------------------------ events

  listen<E extends EventName>(event: E, fn: (data: EventPayload[E]) => void): Promise<Unsubscribe> {
    let fns = this.listeners.get(event)
    if (!fns) {
      fns = new Set()
      this.listeners.set(event, fns)
    }
    const saved = fn as (d: never) => void
    fns.add(saved)
    if (event === 'telemetry') this.startTelemetry()
    return Promise.resolve(() => {
      fns.delete(saved)
    })
  }

  // ------------------------------------------------------------------- the slots

  private slotOf(r: Slots, file: string): number | null {
    const i = r.slots.findIndex((x) => x.file?.toLowerCase() === file.toLowerCase())
    return i < 0 ? null : i + 1
  }

  /** The app's slots, or the core's error if there is no controller, it has no slots or the number is not valid. */
  private slotsOrFail(n?: number): Slots {
    if (!this.withController()) failure('no_controller', 'there is no controller connected that can be configured')
    if (this.appSlots === null) failure('no_slots', 'the controller has firmware older than the slots: it stores a single profile')
    if (n !== undefined && !(Number.isInteger(n) && n >= 1 && n <= SLOT_COUNT)) failure('slots', `slot ${n} does not exist: the controller has slots 1 to ${SLOT_COUNT}`, {
        kind: 'slots',
        reason: { code: 'slot_out_of_range', n, max: SLOT_COUNT },
      })
    return this.appSlots
  }

  /** The profile is on the controller's flash: in one of its slots, or the one it runs. */
  private onController(file: string): boolean {
    const f = file.toLowerCase()
    return this.flash?.toLowerCase() === f || (this.controllerSlots?.slots.some((x) => x.file?.toLowerCase() === f) ?? false)
  }

  /**
   * The core's `writable`: the controller's slots with the app's gesture, and each app slot that is empty or names a
   * profile the controller has. A slot naming a profile the controller does not have stays as the controller has it.
   */
  private writable(current: Slots, own: string | null = null): Slots {
    const r = copy(this.controllerSlots ?? current)
    r.hold_ms = current.hold_ms
    r.direction = current.direction
    const isThere = (f: string) => this.onController(f) || own?.toLowerCase() === f.toLowerCase()
    current.slots.forEach((s, i) => {
      if (s.file !== null && !isThere(s.file)) return
      // Like `Slots::assign`: a profile leaves any other slot it was in.
      if (s.file !== null) {
        const f = s.file.toLowerCase()
        r.slots.forEach((x, j) => {
          if (j !== i && x.file?.toLowerCase() === f) x.file = null
        })
      }
      r.slots[i] = copy(s)
    })
    return r
  }

  private unsavedSlots(): boolean {
    return JSON.stringify(this.appSlots) !== JSON.stringify(this.baseSlots)
  }

  slots() {
    return this.reply((): SlotsView | null =>
      this.withController() && this.appSlots !== null ? { slots: copy(this.appSlots), unsaved: this.unsavedSlots() } : null,
    )
  }

  assignSlot(file: string, n: number, confirm: boolean) {
    return this.reply((): AssignOutcome => {
      const r = this.slotsOrFail(n)
      if (!nameForSlot(file)) {
        failure(
          'slots',
          `"${file}" cannot go in a slot: the name must be valid for the controller (at most ${MAX_NAME_BYTES} characters: letters without accents, digits, "_", "." or "-", ending in .csv, and not prefs.csv or slots.csv)`,
          { kind: 'slots', reason: { code: 'file_not_slot_name', file, max: MAX_NAME_BYTES } },
        )
      }
      const occupied = r.slots[n - 1].file
      if (occupied !== null && occupied.toLowerCase() !== file.toLowerCase() && !confirm) {
        return { kind: 'needs_confirmation', occupied_by: occupied }
      }
      for (const x of r.slots) if (x.file?.toLowerCase() === file.toLowerCase()) x.file = null
      r.slots[n - 1].file = file
      this.record('info', `${file} goes to slot ${n} (unsaved)`)
      return { kind: 'done' }
    })
  }

  setGesture(holdMs: number, direction: GestureDirection) {
    return this.reply(() => {
      const r = this.slotsOrFail()
      if (!(Number.isInteger(holdMs) && holdMs >= 500 && holdMs <= 5000)) {
        failure('slots', `${holdMs} ms is not valid for the gesture: it must be between 500 and 5000 ms`, {
          kind: 'slots',
          reason: { code: 'hold_out_of_range', value: holdMs, min: 500, max: 5000 },
        })
      }
      r.hold_ms = holdMs
      r.direction = direction
    })
  }

  saveSlots(confirm: boolean) {
    return this.reply((): SaveOutcome => {
      // Like the core: with no controller it is an answer, not an error.
      if (!this.withController()) return { kind: 'no_controller' }
      const r = this.slotsOrFail()
      if (!this.unsavedSlots()) return { kind: 'done' }
      // The controller has different slots than when the changes began (another PC): it asks before overwriting them, like the core.
      if (!confirm && JSON.stringify(this.controllerSlots) !== JSON.stringify(this.baseSlots)) {
        return { kind: 'needs_confirmation', replaces: 'slots.csv', reason: { code: 'slots_from_another_pc' } }
      }
      // Only what can be written (the core's `writable`): the rest stays pending in the app, and it still answers `done`.
      const controller = this.writable(r)
      if (JSON.stringify(controller) === JSON.stringify(this.controllerSlots)) {
        this.baseSlots = copy(controller)
        return { kind: 'done' }
      }
      this.controllerSlots = controller
      this.baseSlots = copy(controller)
      const active = this.activeSlot
      if (active === null || controller.slots[active - 1].file === null) {
        const first = controller.slots.findIndex((x) => x.file !== null)
        this.activeSlot = first < 0 ? null : first + 1
      }
      this.flash = this.activeSlot === null ? null : controller.slots[this.activeSlot - 1].file
      this.controller = this.stateOf('connected')
      this.record('info', 'slots saved on the controller (slots.csv)')
      this.emit('controller', this.controller)
      return { kind: 'done' }
    })
  }

  discardSlots() {
    return this.reply(() => {
      this.slotsOrFail()
      this.appSlots = copy(this.controllerSlots)
      this.baseSlots = copy(this.controllerSlots)
    })
  }

  activateSlot(n: number) {
    return this.reply(() => {
      this.slotsOrFail(n)
      this.changeSlot(n)
    })
  }

  /** The controller switches to slot `n` (the `slot` command or the side-tube gesture) and says so with the `controller` event. */
  private changeSlot(n: number) {
    const file = this.controllerSlots?.slots[n - 1]?.file ?? null
    if (file === null) failure('link', `the controller rejected the command: args: slot ${n} is empty`, {
        kind: 'link',
        reason: { code: 'device_rejected', err: 'args', detail: `slot ${n} is empty` },
      })
    this.activeSlot = n
    this.flash = file
    this.controller = this.stateOf('connected')
    this.record('info', `the controller switches to slot ${n}`)
    this.emit('controller', this.controller)
  }

  // -------------------------------------------------------------- mock-up panel

  simulateSlotGesture(n: number) {
    if (!this.withController() || this.controllerSlots === null) return
    // The controller skips empty slots: with an empty one nothing changes.
    if (this.controllerSlots.slots[n - 1]?.file == null) return
    this.changeSlot(n)
  }

  fillSlots() {
    const controller = this.controllerSlots
    if (controller === null) return
    controller.slots.forEach((r, i) => {
      if (r.file === null) {
        const file = `Perfil_${i + 1}.csv`
        r.file = file
        if (!this.disk.has(file)) this.disk.set(file, template(file))
      }
    })
    this.appSlots = copy(controller)
    this.baseSlots = copy(controller)
    if (this.withController()) {
      this.controller = this.stateOf('connected')
      this.emit('controller', this.controller)
    }
  }

  changeControllerSlots() {
    const controller = this.controllerSlots
    if (controller === null) return
    // Another PC stores other slots: what the controller stores changes. If the app had no changes, it takes them (like the core on
    // reconnecting); if it had, it keeps them and «Save the slots» asks.
    const noChanges = !this.unsavedSlots()
    controller.hold_ms = controller.hold_ms === 4000 ? 3500 : 4000
    if (noChanges) {
      this.appSlots = copy(controller)
      this.baseSlots = copy(controller)
    }
    if (this.withController()) {
      this.controller = this.stateOf('connected')
      this.emit('controller', this.controller)
    }
  }

  setState(kind: ControllerState['kind']) {
    const before = this.controller.kind
    if (before === kind) return
    // Unplugged, the controller forgets what it showed without saving (the brightness too).
    if (kind !== 'connected') this.ledBrightnessPreview = null
    // A controller found in rescue mode: its firmware is missing or damaged.
    if (kind === 'rescue') this.rescueReason = 'b_invalid'
    this.controller = this.stateOf(kind)
    // When the controller goes away, what was being tested without changes is lost: the controller goes back to what was stored.
    if (kind !== 'connected' && this.opened) this.opened.tried = false
    const changes = this.hasChangesNow()
    if (kind === 'connected') {
      this.record('info', 'controller connected: board rev04b, firmware 0.5.0')
      if (this.saveCut) {
        const file = this.opened?.file ?? ''
        this.record(
          this.saveCut === 'did_save' ? 'info' : 'warn',
          this.saveCut === 'did_save'
            ? `the save that was cut off did complete: ${file} is saved on the controller and on the PC`
            : `the save that was cut off did not reach the controller: ${file} is still unsaved`,
        )
        this.emit('after_reconnect', this.saveCut)
        this.saveCut = null
      }
      if (changes) this.record('info', 'unsaved changes tested on the controller again')
    } else if (before === 'connected') {
      this.record('warn', 'controller disconnected: back to the last saved')
      if (changes) this.record('info', 'the changes are still in the app, unsaved')
    }
    if (kind === 'bench_firmware') this.record('warn', 'the controller has the old bench firmware: it has to be updated')
    if (kind === 'incompatible') this.record('warn', 'the controller speaks another protocol version (2)')
    if (kind === 'original_quadstick') this.record('info', 'an original QuadStick is plugged in (USB 16D0:092B): this app does not configure it')
    if (kind === 'error') this.record('error', 'could not open the controller: port COM4 is in use by another program')
    this.emit('controller', this.controller)
    if (this.opened) this.emit('view', this.viewOf(this.opened))
  }

  setLoader(version: string | null) {
    this.loader = version
    if (version === null) this.updateCopy = null
    this.record('info', version === null ? 'the controller has no loader A: the flash layout of before it' : `the controller's loader A: ${version}`)
    if (this.controller.kind === 'connected' || this.controller.kind === 'rescue') {
      this.controller = this.stateOf(this.controller.kind)
      this.emit('controller', this.controller)
    }
  }

  setNextUpdateInRescue(reason: RescueReason | null) {
    this.nextUpdateRescue = reason
  }

  setRescueReason(reason: RescueReason) {
    this.rescueReason = reason
    if (this.controller.kind === 'rescue') {
      this.controller = this.stateOf('rescue')
      this.emit('controller', this.controller)
    }
  }

  setRestartsByItself(on: boolean) {
    this.restartsByItself = on
    if (this.controller.kind === 'connected') {
      this.controller = this.stateOf('connected')
      this.emit('controller', this.controller)
    }
  }

  cutSave(arrived: boolean) {
    const a = this.opened
    if (!a || this.controller.kind !== 'connected') return
    if (arrived) {
      this.disk.set(a.file, { ...copy(a.working), sensitivity: { ...a.sensitivity } })
      this.savedPrefs = [...a.prefs]
      this.noControllerRowSaved = new Set(a.noControllerRow)
      a.imported = false
      this.flash = a.file
    }
    this.saveCut = arrived ? 'did_save' : 'did_not_save'
    this.record(
      'warn',
      'the save was cut off (the controller does not answer): when the controller reconnects it will show whether it was saved',
    )
    a.tried = false
    this.controller = this.stateOf('searching')
    this.emit('controller', this.controller)
    this.emit('view', this.viewOf(a))
  }

  setSaved(what: SavedOption) {
    const a = this.opened
    switch (what) {
      case 'none':
        this.flash = null
        break
      case 'this':
      case 'other_version':
        if (a) this.flash = a.file
        break
      case 'other':
        // Another game's profile: the Faro one, unless the open one is the Faro one.
        this.flash = a?.file.toLowerCase() === 'el_faro_del_norte.csv' ? 'Arbol_de_Cristal.csv' : 'El_Faro_del_Norte.csv'
        break
      case 'long': {
        // The game with the very long name, with its profile: to see how the warning is split.
        const game = this.demoGames.find((j) => j.name.length > 60)
        if (game) {
          if (!game.profile) {
            game.profile = this.fileFree(game.name)
            this.disk.set(game.profile, template(game.profile))
          }
          this.flash = game.profile
        }
        break
      }
    }
    this.flashOtherVersion = what === 'other_version' && a !== null
    // As when plugging in the controller with something else inside: what was being tested without changes is lost.
    if (a) a.tried = false
    if (this.withController()) this.controller = this.stateOf('connected')
    this.emit('controller', this.controller)
    if (a) this.emit('view', this.viewOf(a))
  }

  simulateClose() {
    // As the real shell does while the UI listens: every close request goes to the UI, which decides (CloseProtocol).
    this.emit('close_requested', null)
  }

  simulateExcel() {
    this.excel = true
  }

  withSteam() {
    return this.steam
  }

  setSteam(on: boolean) {
    this.steam = on
  }

  setFolder(origin: FolderOrigin) {
    this.folderOrigin = origin
  }

  setFolderNotice(notice: FolderNotice | null) {
    this.folderNotice = notice
  }

  setPcDiskFails(fails: boolean) {
    this.pcDiskFails = fails
  }

  setBadPrefRow(name: string, cell: string | null) {
    const a = this.opened
    if (!a) return
    if (cell === null) delete a.badRows[name]
    else a.badRows[name] = cell
    this.emit('view', this.viewOf(a))
  }

  setPrefsConflict(changes: readonly PrefConflict[] | null, names: readonly string[] = []) {
    const a = this.opened
    if (!a) return
    a.prefsConflict = changes
    a.namesConflict = changes === null ? [] : names
  }

  /**
   * Like a profile that reached the folder without being imported (edited outside the app): the open profile's outputs
   * that have a PlayStation name go back to it. The import converts them; this is what «Convert to Xbox names» is for.
   */
  setPlayStationNames() {
    const a = this.opened
    if (!a) return
    const back: Record<string, string> = Object.fromEntries(Object.entries(PS_TO_XBOX).map(([ps, xbox]) => [xbox, ps]))
    for (const f of a.working.modes.flatMap((mode) => mode.rows)) {
      if (f.output !== null && back[f.output]) f.output = back[f.output]
    }
    this.emit('view', this.viewOf(a))
  }

  setPrefProblem(name: string, problem: PrefProblem | null) {
    const a = this.opened
    if (!a) return
    if (problem === null) delete a.problems[name]
    else a.problems[name] = problem
    this.emit('view', this.viewOf(a))
  }

  setControllerAtFactory(on: boolean) {
    this.controllerAtFactory = on
    // Like the core: the datum travels with the controller state (and is repainted with its event), with or without an open profile.
    if (this.withController()) {
      this.controller = this.stateOf('connected')
      this.emit('controller', this.controller)
    }
    if (this.opened) this.emit('view', this.viewOf(this.opened))
  }

  setLedBrightnessOwn(pct: number | null) {
    this.ledBrightnessOwn = pct
    this.emitController()
  }

  setLedBrightnessUnderTest(on: boolean) {
    this.ledBrightnessUnderTest = on
    this.emitController()
  }

  setControllerBusy(on: boolean) {
    this.controllerBusy = on
  }

  /** The controller state again, with its event (only with a controller connected: the others carry nothing of this). */
  private emitController() {
    if (!this.withController()) return
    this.controller = this.stateOf('connected')
    this.emit('controller', this.controller)
  }

  setPcCopyStale(on: boolean) {
    this.pcCopyStale = on
    // With the copy stale the disk fails; when it is removed, the disk works again.
    this.pcDiskFails = on
    // The open profile's view and the advanced settings say so; the interface asks for the latter again with the
    // controller event (the core announces the controller state on reconnecting, which is when it brings the copy up to date).
    if (this.withController()) this.emit('controller', this.controller)
    if (this.opened) this.emit('view', this.viewOf(this.opened))
  }

  // -------------------------------------------------------------------- telemetry

  private startTelemetry() {
    if (!this.options.telemetry || this.clock) return
    this.clock = setInterval(() => this.sample(), 33)
  }

  /** A central puff from 0 to 1.2 kPa every 4 s and a slow sip through the left tube. */
  private sample() {
    if (this.controller.kind !== 'connected' || !this.listeners.get('telemetry')?.size) return
    const t = Date.now() - this.start
    const phase = t % 4000
    const soft = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, x)))
    let puff = 0
    if (phase >= 1000 && phase < 1400) puff = soft((phase - 1000) / 400)
    else if (phase >= 1400 && phase < 2200) puff = 1
    else if (phase >= 2200 && phase < 2600) puff = 1 - soft((phase - 2200) / 400)
    const noise = () => (Math.random() - 0.5) * 0.02
    const kpa: [number, number, number, number] = [
      -0.5 * (0.5 - 0.5 * Math.cos((2 * Math.PI * t) / 9000)) + noise(),
      1.2 * puff + noise(),
      0,
      0,
    ]
    const pct = kpa.map((k) => Math.round((k / FULL_SCALE_KPA) * 1000) / 10) as [number, number, number, number]
    const v = this.opened ? this.effective(this.opened) : this.savedPrefs
    const [, sip, puffs] = chains(v)
    const level = (p: number) => {
      const [s, f] = p < 0 ? sip[1] : puffs[1]
      const a = Math.abs(p)
      const n = a >= f ? 2 : a >= s ? 1 : 0
      return p < 0 ? -n : n
    }
    // The joystick makes a turn from time to time (2.4 s of every 7).
    const t7 = t % 7000
    const rotation = ((t7 - 4200) / 2400) * 2 * Math.PI
    const joy: [number, number] = t7 >= 4200 && t7 < 6600 ? [Math.cos(rotation) * 0.95, Math.sin(rotation) * 0.95] : [0, 0]
    const lvl = pct.map(level) as [number, number, number, number]
    // [JOY_X, JOY_Y, PS1, PS2, REF]: the joystick from -1 to 1 about the centre, and the pressure of PS1 and PS2.
    const raw = [
      countsOf(joy[0], REST_COUNTS - 1),
      countsOf(joy[1], REST_COUNTS - 1),
      countsOf(kpa[0], COUNTS_PER_KPA),
      countsOf(kpa[1], COUNTS_PER_KPA),
      REF_3V3_COUNTS,
    ]
    const sample: Telemetry = { t, raw, kpa, pct, lvl, joy, lip: 0, pad: this.padOf(lvl, joy), mode: 1 }
    this.emit('telemetry', sample)
  }

  /**
 * The profile the controller runs now (the one that lights up the drawing): the open one if it is being tested or already
 * stored; another file's if it stores that; the factory one if it stores none; none if there is no controller.
   */
  private profileControllerRuns(a: OpenProfile): DemoProfile | null {
    const where = this.onControllerOf(a)
    switch (where.kind) {
      case 'no_controller':
        return null
      case 'trying':
        return a.working
      case 'saved':
      case 'other_version':
        return this.disk.get(a.file) ?? a.working
      case 'other':
        return this.disk.get(where.file) ?? null
      case 'no_profile':
        return template('Factory.csv')
      case 'no_slot':
        // The controller runs the one in its active slot (or the factory one if none has a profile).
        return this.flash === null ? template('Factory.csv') : (this.disk.get(this.flash) ?? null)
    }
  }

  /** What the controller would send with the profile it runs, like the simulator. */
  private padOf(lvl: readonly number[], joy: readonly [number, number]): Pad {
    const a = this.opened
    const profile = a ? this.profileControllerRuns(a) : null
    if (!profile) return padFromOutputs([])
    const m = this.fitted()
    const active = (input: string) => {
      const sensor = sensorOf(input)
      if (sensor !== null) {
        if (!m.ps[sensor - 1]) return false
        const sign = input.includes('_sip') ? -1 : 1
        return lvl[sensor - 1] === sign * (input.endsWith('_soft') ? 1 : 2)
      }
      if (!m.joy) return false
      if (input === 'left') return joy[0] <= -0.5
      if (input === 'right') return joy[0] >= 0.5
      if (input === 'up') return joy[1] >= 0.5
      if (input === 'down') return joy[1] <= -0.5
      return false
    }
    return padFromOutputs(
      profile.modes[0].rows
        .filter((f) => f.editable && f.output !== null && isControllerOutput(f.output) && (!f.function || f.function === 'normal'))
        .filter((f) => active(f.input))
        .map((f) => f.output as string),
    )
  }
}

/** The mock-up's open and save dialogs: made-up paths, without touching the disk. */
function demoDialogs(): Dialogs {
  return {
    chooseProfile: async () => 'C:\\Users\\demo\\Downloads\\Racing_PS4.csv',
    chooseImage: async () => DEMO_COVER_IMAGE,
    chooseFolder: async () => SUGGESTED_FOLDER,
    chooseFirmware: async () => 'C:\\Users\\demo\\Downloads\\quad_v1_rev04b.uf2',
    chooseTarget: async (kind, name) => `C:\\Users\\demo\\Documents\\Configurator\\${name}.${kind}`,
  }
}

export function createDemo(options: DemoOptions = {}): Platform & { demo: DemoControl } {
  const demo = new Demo({
    delay: options.delay ?? 60,
    coverDelay: options.coverDelay ?? 250,
    telemetry: options.telemetry ?? true,
    onExit: options.onExit,
    slots: options.slots ?? false,
    language: options.language?.trim() || null,
  })
  return { api: demo, dialogs: demoDialogs(), demo }
}
