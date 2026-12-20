// The interface between the screen and the app's core.
//
// One method per command of `handler()` (app/src-tauri/src/commands.rs), with the same name in
// camelCase and the same arguments, and `listen` for the six events of events.rs. There are two
// implementations: `demo.ts` (in memory, to see the mock-up in a browser) and `tauri.ts` (the real
// one). `api.test.ts` checks this list against the Rust.
//
// Errors: every method rejects with an `CoreError` ({kind, text}), except Tauri's errors when
// reading the arguments, which arrive as a string. `errors.ts` accepts both forms.

import type { PrefScope } from './generated/PrefScope'
import type { ResetScope } from './generated/ResetScope'
import type { AdvancedView } from './generated/AdvancedView'
import type { ProfilesFolderView } from './generated/ProfilesFolderView'
import type { LogEntry } from './generated/LogEntry'
import type { ControllerState } from './generated/ControllerState'
import type { Format } from './generated/Format'
import type { InitialLanguage } from './generated/InitialLanguage'
import type { ImportReport } from './generated/ImportReport'
import type { GameView } from './generated/GameView'
import type { StandaloneProfileView } from './generated/StandaloneProfileView'
import type { GestureDirection } from './generated/GestureDirection'
import type { SlotsView } from './generated/SlotsView'
import type { AssignOutcome } from './generated/AssignOutcome'
import type { SaveOutcome } from './generated/SaveOutcome'
import type { Telemetry } from './generated/Telemetry'
import type { AfterReconnect } from './generated/AfterReconnect'
import type { ProfileView } from './generated/ProfileView'
import type { FirmwareImagesView } from './generated/FirmwareImagesView'
import type { UpdateOutcome } from './generated/UpdateOutcome'
import type { ProfilesAfterUpdate } from './generated/ProfilesAfterUpdate'
import type { NewProfileDetails } from './generated/NewProfileDetails'
import type { ProfileDetails } from './generated/ProfileDetails'
import type { GamePlatform } from './generated/GamePlatform'
import type { GridOp } from './generated/GridOp'
import type { SheetVocabulary } from './generated/SheetVocabulary'

/** The events sent by the Tauri layer (app/src-tauri/src/events.rs). */
export const EVENTS = ['controller', 'log', 'after_reconnect', 'telemetry', 'view', 'close_requested'] as const

export type EventName = (typeof EVENTS)[number]

/** What each event carries. `close_requested` carries nothing. */
export interface EventPayload {
  controller: ControllerState
  log: LogEntry
  after_reconnect: AfterReconnect
  telemetry: Telemetry
  view: ProfileView
  close_requested: null
}

/** Stops listening to an event. */
export type Unsubscribe = () => void

export interface Api {
  // ------------------------------------------------------------------ queries
  controllerState(): Promise<ControllerState>
  games(): Promise<GameView[]>
  /** `data:image/...;base64,...`, or `null` if the game has no cover art. */
  cover(appid: number): Promise<string | null>
  /** The latest log entries, newest last (200 by default, 500 at most). */
  recentLog(max?: number): Promise<LogEntry[]>
  view(): Promise<ProfileView | null>
  /** The file of the open profile (`Okami_HD.csv`), if there is one. */
  openProfile(): Promise<string | null>
  hasChanges(): Promise<boolean>
  standaloneProfiles(): Promise<StandaloneProfileView[]>
  /** The folder where profiles are stored, where it comes from and whether it can be changed from the screen. */
  profilesFolder(): Promise<ProfilesFolderView>
  /**
   * The advanced settings of the open PROFILE (sensors, joystick and auto-zero), with the own value, the effective one and
   * where each comes from: they are rows of the `Preferences` sheet of its CSV. With no open profile they come empty (`open_profile` false).
   */
  advanced(): Promise<AdvancedView>
  /**
   * A profile's cover as `data:image/...;base64,...`: its own cover if it has one, otherwise its game's cover art, and
   * `null` if it has neither (or `file` is not a profile of the folder).
   */
  profileCover(file: string): Promise<string | null>
  /** The platform chosen last for a profile, to offer it on creating the next one; `null` if none was ever chosen. */
  lastPlatform(): Promise<GamePlatform | null>
  /**
   * The image at `path` (from the choose-image dialog) as `data:image/...;base64,...`, to show it before saving it as a
   * cover. Rejects with the same `profile_data` error as saving it (`cover_not_image`, `cover_too_large`).
   */
  coverPreview(path: string): Promise<string>

  // ---------------------------------------------------------------------- open
  openGame(appid: number): Promise<ProfileView>
  openStandaloneProfile(file: string): Promise<ProfileView>
  /**
   * Creates a profile without a game, with its name, platform and own cover, and opens it. Its file is named after the
   * name. A refused detail rejects with a `profile_data` error and creates nothing.
   */
  newStandaloneProfile(details: NewProfileDetails): Promise<ProfileView>
  /**
   * Changes the name, platform and own cover of a profile of the folder (`file`). It writes the folder's index, not the
   * profile, so it is allowed with unsaved changes. A platform cannot be taken away (`platform_removed`).
   */
  setProfileDetails(file: string, details: ProfileDetails): Promise<void>
  /**
   * Deletes a profile of the folder (`file`): its CSV, its details and its own cover. Gives the path of the copy left in the
   * backups folder, or `null` if the CSV was already gone. What the controller holds stays. The open profile is closed;
   * with unsaved changes, only with `discardChanges` (`pending_changes` otherwise, and nothing is deleted).
   */
  deleteProfile(file: string, discardChanges: boolean): Promise<string | null>

  // --------------------------------------------------------------------- edit
  /**
   * Every edit takes the mode's number (from 1). The edits that name a mode or a row by its number take first `revision`,
   * that of the view they were computed from (`ProfileView.revision`): if an edit in between added, removed or moved rows
   * or modes, the same number may name something else, and they are refused with the cause `grid` (`stale`), changing
   * nothing.
   */
  /**
   * Gives `output` to the gesture: it changes the first row that carries it alone, or adds one if it has none. The
   * gesture's other rows (more outputs) are edited with the row commands below.
   */
  assign(revision: number, mode: number, input: string, output: string, action?: string | null): Promise<ProfileView>
  /**
   * Undoes the last edit of the open profile (any of them: a gesture, its function, a mode, the sensitivity, an advanced
   * setting) and tests the profile on the controller. It puts back exactly what there was, rows in their place. `null` if
   * there is nothing to undo: nothing changed since opening, saving or discarding, or the controller's preferences
   * changed what the profile is based on.
   */
  undo(): Promise<ProfileView | null>
  /** Redoes what the last `undo` undid, if nothing was edited after it; `null` if there is nothing to redo. */
  redo(): Promise<ProfileView | null>
  /**
   * Sets what a button does in the game (its action name, column L) on every row of the mode that sends that output;
   * `null` or empty removes it. Optional: the profile works the same without it.
   */
  setAction(revision: number, mode: number, output: string, action: string | null): Promise<ProfileView>
  /**
   * The row commands: one gesture can have several rows (the controller runs them all), so each takes the row's number in
   * the CSV (`RowView.row`, from 1) with the gesture it carries alone. They are refused with the cause `grid`
   * (`row_moved`) if that row is no longer that gesture's: the view they came from is out of date.
   *
   * `setOutputAt` sets the row's output (column A) and action name (column L; `null` or empty removes it).
   */
  setOutputAt(revision: number, mode: number, row: number, input: string, output: string, action?: string | null): Promise<ProfileView>
  /** Sets the row's `Function` cell (`pulse 100 3`); empty means `normal`. */
  setFunctionAt(revision: number, mode: number, row: number, input: string, fn: string): Promise<ProfileView>
  /**
   * Sets the row's note (column K): free text the controller does not run. `null` or empty clears it. Refused with the
   * cause `note` if the row has no output, the note has a line break or the row would be too long for the controller
   * (`too_long`, with how many bytes fit).
   */
  setNoteAt(revision: number, mode: number, row: number, input: string, note: string | null): Promise<ProfileView>
  /** Removes that row; the gesture's other rows stay. */
  removeRow(revision: number, mode: number, row: number, input: string): Promise<ProfileView>
  /** Adds one more output to the gesture: a new row after its last one, with the `normal` function. */
  addOutput(revision: number, mode: number, input: string, output: string, action?: string | null): Promise<ProfileView>
  /**
   * Moves that row to the gesture `to`, which keeps the rows it already had. Refused with the cause `grid`
   * (`already_there`) if one of them sends the same output.
   */
  moveRow(revision: number, mode: number, row: number, input: string, to: string): Promise<ProfileView>
  /**
   * Sets a preference that the mode changes while it is active (`mouse_speed`, a threshold…). Refused with the cause
   * `mode_order` if it leaves that mode's thresholds unusable together with the profile's.
   */
  setModeSetting(revision: number, mode: number, name: string, value: number): Promise<ProfileView>
  /** Removes a preference the mode changes: the mode runs the profile's value again. */
  removeModeSetting(revision: number, mode: number, name: string): Promise<ProfileView>
  /**
   * An edit of the sheet view (a cell, a paste, rows inserted, deleted or moved), done whole or not at all and undone in
   * one step. Refused with the cause `grid` if a row or column is not in the profile, if it touches the file-name cell
   * or its row, or if the profile would no longer open.
   */
  editSheet(revision: number, op: GridOp): Promise<ProfileView>
  /** The words each column of the sheet view offers while typing, what this controller does not run marked. */
  sheetVocabulary(): Promise<SheetVocabulary>
  /** Adds a mode with that name after the last one. */
  addMode(name: string): Promise<ProfileView>
  /** Adds a copy of the mode with that name after the last one. */
  duplicateMode(revision: number, mode: number, name: string): Promise<ProfileView>
  renameMode(revision: number, mode: number, name: string): Promise<ProfileView>
  removeMode(revision: number, mode: number): Promise<ProfileView>
  /**
   * Changes a sensitivity preference. **Sensitivity is per game**: `scope` `'game'` (the default) writes it to the open
   * profile (a row of its `Preferences` sheet) and `'controller'` changes the controller's default value
   * (`prefs.csv`). An open profile is needed in both cases. Returns the new view (effective value and where it comes from).
   */
  setPref(name: string, value: number, scope?: PrefScope): Promise<ProfileView>
  /**
   * Resets a sensitivity preference: with `'game'` (the default) it removes the profile's row and the game
   * inherits the controller's value again; with `'controller'`, the controller's default goes back to the factory one.
   */
  resetPref(name: string, scope?: PrefScope): Promise<ProfileView>
  /**
   * «Keep the controller's»: the controller defaults that were changed here and that the controller has different (the
   * ones the save dialog names, `needs_confirmation` with `replaces` = `prefs.csv`) go back to what the controller has, and the
   * conflict is considered resolved. **It saves nothing**, nor does it confirm replacing the controller's profile: `save` follows.
   * Everything else changed here stays. With no conflicts it changes nothing. An open profile is needed. Returns the new view.
   */
  keepControllerValues(): Promise<ProfileView>
  /**
   * Changes the own value of an advanced setting (`key`: `ps1.puff.soft`, `joy.dz`…) and tests it on the controller.
   * `value` is a finite number: a `NaN`, an infinity or `null` is rejected and resets nothing (`resetAdvanced`
   * is for that). Returns the new view.
   */
  setAdvanced(key: string, value: number): Promise<AdvancedView>
  /**
   * The preset of sensor 1's proportional triggers (puff and sip): release 3 %, soft 6 %, hard 12 % and
   * max 60 %, all or nothing and with a single synchronisation with the controller. Returns the new view. It is not the factory
   * value (that is the one in the preferences, the same on all four sensors): it is requested on purpose.
   */
  ps1TriggerPreset(): Promise<AdvancedView>
  /**
   * Resets advanced settings: `{ group }` (one sensor, the joystick or auto-zero), `{ key }` (one value,
   * goes back to the general one from `prefs.csv` or the factory one) or `{ all: true }` (everything, including rows of another version:
   * the file ceases to exist on save).
   */
  resetAdvanced(scope: ResetScope): Promise<AdvancedView>
  convertToXbox(): Promise<ProfileView>
  /**
   * Saves to the controller and the PC. If the controller saves and the PC copy cannot be written, it is NOT an error:
   * it returns `saved_without_pc_copy` (with the `text` to show), and the view says `pc_copy_stale` until it
   * can be written again (the core retries on save, on reconnect and on close).
   */
  save(confirmReplace: boolean): Promise<SaveOutcome>
  /**
   * Saves the open profile, with its advanced settings, on the PC only (the profiles folder), without the controller: the way
   * out of a `save` that gave `no_controller`. It gives `saved_on_pc`; the controller's default values changed here stay unsaved.
   * If the file changed outside the app it asks first (`needs_confirmation`, `changed_on_pc`; `confirmReplace` answers it). With
   * a controller connected it is `save`.
   */
  saveOnPc(confirmReplace: boolean): Promise<SaveOutcome>
  /**
   * Writes to the PC again the copy that was left behind in a save. It saves NOTHING to the controller and does not touch
   * unsaved changes. `done` if it is already up to date (or nothing was pending); `saved_without_pc_copy` if it still
   * cannot be written (not an error).
   */
  retryPcCopy(): Promise<SaveOutcome>
  /**
   * Throws away ALL unsaved changes (profile, preferences and advanced settings: they belong to the profile) and the controller goes back to what was
   * saved. Returns the open profile's view, or `null` if there is none (there was nothing to throw away).
   */
  discard(): Promise<ProfileView | null>
  /**
   * Sends the open profile to the controller WITHOUT saving it (like the first edit), so that the controller executes what
   * is shown. Afterwards there are unsaved changes; `discard` returns the controller to what it had. Does nothing if
   * it is already being tested; if the controller already saves it, it sends it again (the interface does not offer the button in that case) and also sends the
   * advanced settings with changes. The view carries `on_controller`.
   */
  tryOnController(): Promise<ProfileView>

  // ---------------------------------------------- import, export and reload
  /**
   * Switches to storing profiles in another folder (and remembers it). `path` comes from the choose-folder
   * dialog. Profiles in the previous folder are not moved; the open profile is closed.
   */
  changeProfilesFolder(path: string): Promise<ProfilesFolderView>
  /**
   * `path` comes from the open-file dialog (`.csv` or `.xlsx`). With a profile open, the file goes into it and `details`
   * is not used; otherwise `details` gives the new profile's name, platform and own cover, and with `null` its name
   * comes from the file and it has no platform.
   */
  importProfile(path: string, details: NewProfileDetails | null): Promise<ImportReport>
  /** `path` comes from the save dialog, with the format's extension. */
  exportProfile(path: string, format: Format): Promise<void>
  reloadIfChanged(): Promise<ProfileView | null>
  /** `path` is a `.txt`. It is not sent anywhere. */
  diagnostics(path: string): Promise<void>

  // ------------------------------------------------------------------- the controller
  zero(): Promise<void>
  calibrateJoystick(): Promise<void>
  /**
   * The controller's general LED brightness (`brightness` of its `prefs.csv`, 0 to 100), with or without an open profile:
   * with `save` false the controller only shows it; with `save` true it is also saved. What it is now travels in
   * `controllerState` (`led_brightness`). Rejects with `under_test` while a profile is being tested without saving, and
   * with `link` (`busy`) if the controller was not at rest: then it stays shown, unsaved.
   */
  setLedBrightness(value: number, save: boolean): Promise<void>
  /** Closes the app discarding unsaved changes (answer to `close_requested`). */
  closeAndExit(): Promise<void>
  /**
   * The window-close protocol (`app/src-tauri/README.md`, `CloseProtocol` in `commands.rs`): called once right after the
   * `close_requested` listener is registered (the UI announces it is listening) and as the very first thing on every
   * `close_requested`. While a request stays unacknowledged for 5 s, the next close of the window is not stopped. It never
   * waits for the core.
   */
  ackCloseRequest(): Promise<void>
  /** Which controller this run talks to, for the window title (translations plan R7). */
  controllerMode(): Promise<ControllerMode>

  // ------------------------------------------------------------- the interface language
  /**
   * What the interface needs to choose its language at start-up (translations plan §3.1): what the launch asked for
   * (`--language`, otherwise `CONFIGURATOR_LANGUAGE`) and what `settings.json` holds. The interface applies the order.
   */
  initialLanguage(): Promise<InitialLanguage>
  /** Remembers the interface language for next time; `null` follows the system's. The rest of the settings stay. */
  setLanguage(code: string | null): Promise<void>

  // ---------------------------------------------------------------- the slots
  /**
   * The 5 profile slots **of the app** (those the controller stores plus unsaved changes) and whether there are unsaved changes.
   * `null` with no controller or with a controller without slots (older firmware): then they are not shown. What the controller **stores** and the
   * active slot travel in `controllerState` (`slots`, `active_slot`).
   */
  slots(): Promise<SlotsView | null>
  /**
   * Puts profile `file` in slot `n` (1 to 5), without saving (if it was in another, it leaves that one). If another profile occupies it and
   * it is not confirmed: `needs_confirmation` with `occupied_by` (its file), changing nothing. With `confirm`, the other loses the slot and, on
   * save, leaves the controller (it stays on the PC).
   */
  assignSlot(file: string, n: number, confirm: boolean): Promise<AssignOutcome>
  /** Changes the side-tube gesture (`holdMs` from 500 to 5000 and the direction), without saving. */
  setGesture(holdMs: number, direction: GestureDirection): Promise<void>
  /**
   * Writes only `slots.csv` with the app's slots to the controller. Without `confirm`, if the controller has different slots than
   * when the changes began (another PC), returns `needs_confirmation` with `replaces` = `slots.csv`. With no changes, `done`.
   */
  saveSlots(confirm: boolean): Promise<SaveOutcome>
  /** Throws away the unsaved slot changes: they go back to the controller's. */
  discardSlots(): Promise<void>
  /** Makes slot `n` the active one on the controller, without saving (when unplugged it goes back to the saved one). */
  activateSlot(n: number): Promise<void>

  // -------------------------------------------------------------- the firmware
  /**
   * The firmware images the app carries, for a controller whose board is not known (the test firmware, or one waiting in
   * BOOTSEL): the screen lets the user choose the board. A connected controller carries its own in `controllerState().firmware`.
   */
  firmwareImages(): Promise<FirmwareImagesView>
  /** How the last firmware update ended since the app opened, if there was one (for a window that reloads). */
  lastFirmwareUpdate(): Promise<UpdateOutcome | null>
  /** Cancels a firmware update that waits for the user to hold BOOTSEL. `true` if there was one to cancel. */
  cancelFirmwareUpdate(): Promise<boolean>
  /**
   * Updates the controller's firmware without buttons and resolves when it ends (up to a minute, or the user's time when
   * BOOTSEL has to be held); meanwhile each step arrives in the `controller` event (`updating`). `board` only for a controller
   * whose board is not known; `file`, a `.uf2` chosen with `Dialogs.chooseFirmware`, instead of the image the app carries.
   */
  updateFirmware(board?: string | null, file?: string | null): Promise<UpdateOutcome>
  /**
   * Updates the controller's loader A (its rescue firmware) with the app's, only when `controllerState().firmware.loader_newer`
   * offers it and the user accepts: never together with the firmware. Resolves when it ends, like `updateFirmware`.
   */
  updateLoader(): Promise<UpdateOutcome>
  /**
   * What can be said of the controller's profiles after its last firmware update that copied them to the PC: kept (it holds
   * that copy's files), the copy offered back (its store came back empty and it has the loader A: the user is asked before
   * `restoreProfiles`), copied (the app has the copy, and the controller's store cannot be read now, or it is empty and the
   * controller has no loader A yet, or no controller is connected after this run's update) or unknown.
   */
  profilesAfterUpdate(): Promise<ProfilesAfterUpdate>
  /** Sends the offered backup back to the controller and saves it; how many files (0 if it is not the one offered). */
  restoreProfiles(backupDir: string): Promise<number>
  /** Reads the controller's event log and writes it to `path` (a `.txt`), one line per entry; how many entries. */
  saveControllerLog(path: string): Promise<number>
  /**
   * When the firmware B the controller runs was installed (milliseconds since 1970, an instant: shown in local time), from
   * the controller's event log: its last `B_UPDATED` to that version, dated by the `CLOCK` of that boot. `null` when it is
   * not known (no such entry, a boot without `CLOCK`, a firmware without a log, a bench test image `…-test-…`, whose log
   * says one version below its `hello.fw`). Rejects with `no_controller` without a
   * controller running its firmware B (A's rescue included). The first read of a connection can take some seconds; the core
   * reads it a page at a time, so the other commands and the telemetry go on meanwhile.
   */
  firmwareUpdateDate(): Promise<number | null>

  // -------------------------------------------------------------------- events
  /** Listens to an event. The promise resolves once it is already listening. */
  listen<E extends EventName>(event: E, fn: (data: EventPayload[E]) => void): Promise<Unsubscribe>
}

type Method = Exclude<keyof Api, 'listen'>

/**
 * What each method is called in Tauri and which arguments its parameters go to, in order. It is what
 * the Tauri adapter needs: `invoke(command, {arg0: p0, arg1: p1…})`.
 */
/** Which controller this run talks to (`controller_mode`): a real one, the simulated one (`--simulated`) or the silent test one. */
export type ControllerMode = 'real' | 'simulated' | 'silent'

export const COMMANDS = {
  controllerState: { command: 'controller_state', args: [] },
  games: { command: 'games', args: [] },
  cover: { command: 'cover', args: ['appid'] },
  recentLog: { command: 'recent_log', args: ['max'] },
  view: { command: 'view', args: [] },
  openProfile: { command: 'open_profile', args: [] },
  hasChanges: { command: 'has_changes', args: [] },
  standaloneProfiles: { command: 'standalone_profiles', args: [] },
  profilesFolder: { command: 'profiles_folder', args: [] },
  advanced: { command: 'advanced', args: [] },
  profileCover: { command: 'profile_cover', args: ['file'] },
  lastPlatform: { command: 'last_platform', args: [] },
  coverPreview: { command: 'cover_preview', args: ['path'] },
  openGame: { command: 'open_game', args: ['appid'] },
  openStandaloneProfile: { command: 'open_standalone_profile', args: ['file'] },
  newStandaloneProfile: { command: 'new_standalone_profile', args: ['details'] },
  setProfileDetails: { command: 'set_profile_details', args: ['file', 'details'] },
  deleteProfile: { command: 'delete_profile', args: ['file', 'discardChanges'] },
  assign: { command: 'assign', args: ['revision', 'mode', 'input', 'output', 'action'] },
  undo: { command: 'undo', args: [] },
  redo: { command: 'redo', args: [] },
  setAction: { command: 'set_action', args: ['revision', 'mode', 'output', 'action'] },
  setOutputAt: { command: 'set_output_at', args: ['revision', 'mode', 'row', 'input', 'output', 'action'] },
  setFunctionAt: { command: 'set_function_at', args: ['revision', 'mode', 'row', 'input', 'function'] },
  setNoteAt: { command: 'set_note_at', args: ['revision', 'mode', 'row', 'input', 'note'] },
  removeRow: { command: 'remove_row', args: ['revision', 'mode', 'row', 'input'] },
  addOutput: { command: 'add_output', args: ['revision', 'mode', 'input', 'output', 'action'] },
  moveRow: { command: 'move_row', args: ['revision', 'mode', 'row', 'input', 'to'] },
  setModeSetting: { command: 'set_mode_setting', args: ['revision', 'mode', 'name', 'value'] },
  removeModeSetting: { command: 'remove_mode_setting', args: ['revision', 'mode', 'name'] },
  editSheet: { command: 'edit_sheet', args: ['revision', 'op'] },
  sheetVocabulary: { command: 'sheet_vocabulary', args: [] },
  addMode: { command: 'add_mode', args: ['name'] },
  duplicateMode: { command: 'duplicate_mode', args: ['revision', 'mode', 'name'] },
  renameMode: { command: 'rename_mode', args: ['revision', 'mode', 'name'] },
  removeMode: { command: 'remove_mode', args: ['revision', 'mode'] },
  setPref: { command: 'set_pref', args: ['name', 'value', 'scope'] },
  resetPref: { command: 'reset_pref', args: ['name', 'scope'] },
  keepControllerValues: { command: 'keep_controller_values', args: [] },
  setAdvanced: { command: 'set_advanced', args: ['key', 'value'] },
  ps1TriggerPreset: { command: 'ps1_trigger_preset', args: [] },
  resetAdvanced: { command: 'reset_advanced', args: ['scope'] },
  convertToXbox: { command: 'convert_to_xbox', args: [] },
  save: { command: 'save', args: ['confirmReplace'] },
  saveOnPc: { command: 'save_on_pc', args: ['confirmReplace'] },
  retryPcCopy: { command: 'retry_pc_copy', args: [] },
  discard: { command: 'discard', args: [] },
  tryOnController: { command: 'try_on_controller', args: [] },
  importProfile: { command: 'import_profile', args: ['path', 'details'] },
  exportProfile: { command: 'export_profile', args: ['path', 'format'] },
  changeProfilesFolder: { command: 'change_profiles_folder', args: ['path'] },
  reloadIfChanged: { command: 'reload_if_changed', args: [] },
  diagnostics: { command: 'diagnostics', args: ['path'] },
  zero: { command: 'zero', args: [] },
  calibrateJoystick: { command: 'calibrate_joystick', args: [] },
  setLedBrightness: { command: 'set_led_brightness', args: ['value', 'save'] },
  closeAndExit: { command: 'close_and_exit', args: [] },
  ackCloseRequest: { command: 'ack_close_request', args: [] },
  controllerMode: { command: 'controller_mode', args: [] },
  initialLanguage: { command: 'initial_language', args: [] },
  setLanguage: { command: 'set_language', args: ['code'] },
  slots: { command: 'slots', args: [] },
  assignSlot: { command: 'assign_slot', args: ['file', 'n', 'confirm'] },
  setGesture: { command: 'set_gesture', args: ['holdMs', 'direction'] },
  saveSlots: { command: 'save_slots', args: ['confirm'] },
  discardSlots: { command: 'discard_slots', args: [] },
  activateSlot: { command: 'activate_slot', args: ['n'] },
  firmwareImages: { command: 'firmware_images', args: [] },
  lastFirmwareUpdate: { command: 'last_firmware_update', args: [] },
  cancelFirmwareUpdate: { command: 'cancel_firmware_update', args: [] },
  updateFirmware: { command: 'update_firmware', args: ['board', 'file'] },
  updateLoader: { command: 'update_loader', args: [] },
  profilesAfterUpdate: { command: 'profiles_after_update', args: [] },
  restoreProfiles: { command: 'restore_profiles', args: ['backupDir'] },
  saveControllerLog: { command: 'save_controller_log', args: ['path'] },
  firmwareUpdateDate: { command: 'firmware_update_date', args: [] },
} as const satisfies Record<Method, { command: string; args: readonly string[] }>
