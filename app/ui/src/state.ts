// The interface state (Zustand): what is seen and the actions that call the core.
//
// Start-up (rules in app/src-tauri/README.md):
// - The events are listened to and THEN the controller state, view, open profile and log are requested. What
//   arrives in the meantime is kept and applied after the responses, so the newest wins; a log
//   entry that arrives by both routes is noted once.
// - A cancelled start-up (StrictMode) applies nothing and stops listening by itself.
// - The close protocol (`CloseProtocol` in `src-tauri/src/commands.rs`): once `close_requested` is listened to the UI
//   announces it (`ackCloseRequest`), and it acknowledges every `close_requested` at once, before anything else. While the UI
//   listens, the shell sends EVERY close of the window here, so `close_requested` usually arrives with nothing to lose: what
//   waits its turn is sent, what is typed is applied, the core is asked again (changes, PC copy, slots) and, with nothing
//   pending, it closes without bothering anyone. The error screen keeps answering it (`listenForClose`).
// - On returning to the window (`focus`) `reloadIfChanged` is requested, in case the CSV changed in Excel.
// - Opening, creating or importing another profile with unsaved changes fails in the core: it first asks
//   whether to save, discard or go back.
//
// `tryOnController` sends the open profile to the controller without saving it. The view carries `on_controller` and the
// screen is repainted with each new view; after «Save» it is requested again.
//
// Invariant of «Changed»: when `hasChanges` becomes false, `base` (what is saved) is the current view,
// also if it arrives through the events (`view`, `after_reconnect`).
//
// Preferences: they are tried on the controller 150 ms after the last change to each one; what is pending is
// sent before saving or changing profile, thrown away on discarding or closing, and sent at once if
// the control disappears. Sensitivity belongs to each game: each change carries its scope (`game` or
// `controller`) and the same setting in the two scopes counts as two changes. `sensitivityScope` belongs to the Editor and
// goes back to `game` with each profile that is opened.
//
// Advanced settings (`advanced`): they belong to the open profile; they are requested on start-up, on opening another profile,
// on reconnecting and after saving or discarding. A change returns the error text for the field that
// wrote it, not for the notice at the top.
//
// `pcCopyStale` («saved on the controller, PC copy missing») is a PERSISTENT notice: it comes from the
// latest view, from the advanced settings or from the last save and stays until one of them says it no longer applies.
//
// Slots (up to 5 profiles): `slots` are the app's (the controller's plus `unsavedSlots`),
// `null` with no controller or with older firmware. They are requested on start-up, with each `controller` event and after each
// change or save. `activeSlot` comes from the controller's latest state. If «Save» finds all 5
// taken, the core gives `needs_slot` and the question stays in `slotRequest` until `saveToSlot` or
// `cancelSlotRequest`.
//
// Telemetry does not go through here: it goes to `TelemetrySource`, to repaint only the bars. Its event is not
// listened to on start-up: it is registered with the first screen that draws the pressure and removed with the
// last one or with the window hidden (`listenOnDemand`), because a registered listener makes the
// core evaluate a script in the WebView for every sample.

import { createContext, useContext, useMemo } from 'react'
import { createStore, useStore, type StoreApi } from 'zustand'
import { EVENTS, type Api, type EventPayload, type Unsubscribe, type EventName } from '@/api/api'
import { rawErrorText, errorText, errorKind, controllerBusy, type ErrorContext, type ErrorControl } from '@/api/errors'
import type { PrefScope } from '@/api/generated/PrefScope'
import type { ResetScope } from '@/api/generated/ResetScope'
import type { AdvancedView } from '@/api/generated/AdvancedView'
import type { ErrorCause } from '@/api/generated/ErrorCause'
import type { ProfilesFolderView } from '@/api/generated/ProfilesFolderView'
import type { LogEntry } from '@/api/generated/LogEntry'
import type { PrefConflict } from '@/api/generated/PrefConflict'
import type { ControllerState } from '@/api/generated/ControllerState'
import type { ConfirmReason } from '@/api/generated/ConfirmReason'
import type { Format } from '@/api/generated/Format'
import type { Group } from '@/api/generated/Group'
import type { ImportReport } from '@/api/generated/ImportReport'
import type { GameView } from '@/api/generated/GameView'
import type { StandaloneProfileView } from '@/api/generated/StandaloneProfileView'
import type { CoreError } from '@/api/generated/CoreError'
import type { GamePlatform } from '@/api/generated/GamePlatform'
import type { NewProfileDetails } from '@/api/generated/NewProfileDetails'
import type { ProfileDetails } from '@/api/generated/ProfileDetails'
import type { AdvancedProblem } from '@/api/generated/AdvancedProblem'
import type { Slots } from '@/api/generated/Slots'
import type { AssignOutcome } from '@/api/generated/AssignOutcome'
import type { SaveOutcome } from '@/api/generated/SaveOutcome'
import type { ProfileView } from '@/api/generated/ProfileView'
import type { FirmwareImagesView } from '@/api/generated/FirmwareImagesView'
import type { UpdateOutcome } from '@/api/generated/UpdateOutcome'
import type { RestoreOffer } from '@/api/generated/RestoreOffer'
import type { GridOp } from '@/api/generated/GridOp'
import type { SheetVocabulary } from '@/api/generated/SheetVocabulary'
import type { Platform } from '@/api/platform'
import { keysWithProblem, groupProblems, groupOwnValues } from '@/logic/advanced'
import { coverKey, createCoverLoader } from '@/logic/covers'
import type { Loader } from '@/logic/loader'
import { groupPrefs, prefLabel } from '@/logic/prefs'
import { createTelemetrySource, listenOnDemand, type TelemetrySource } from '@/logic/telemetry'
import { capitalize } from '@/logic/text'
import { chooseLanguage as applyLanguage, formatters, texts, takeLanguageNotices, type Texts } from '@/i18n/state'
import type { LanguageCode } from '@/i18n/languages'
import { inputsLabelOf, outputLabelOf } from '@/logic/labels'
import { rowsOf } from '@/logic/gesture-rows'
import { modeSetting, modeSettingName } from '@/logic/capabilities'
import { allRows } from '@/logic/view'

export type ScreenId = 'games' | 'editor' | 'advanced' | 'controller'

/**
 * What a notice says: a function of the catalog, composed when the notice is painted (so a notice already showing follows a
 * language change: translations plan §3.4), or a fixed text, which does not depend on the language (the core's raw text,
 * until phase 5 of that plan turns it into codes). Read it with `composeNotice`. The error messages the store hands to a
 * field or a row (`PrefResult`, `setAdvanced`, `advancedError`) are this same type, and are composed when painted too.
 */
export type NoticeText = string | ((t: Texts) => string)

/** The words of a notice in the catalog `t` (the active one: `useTexts()` in a component, `texts()` elsewhere). */
export const composeNotice = (text: NoticeText, t: Texts): string => (typeof text === 'string' ? text : text(t))

/** A button in a notice that does something about what it says (`Deshacer`). */
export interface NoticeAction {
  label: NoticeText
  /** What it does. The notice stays: whatever it does brings its own notice. */
  run(): void
  /** The keyboard shortcut that does the same, as `aria-keyshortcuts` writes it (`Control+Z`); shown beside the words. */
  keys?: string
}

export interface Notice {
  kind: 'error' | 'success' | 'info'
  text: NoticeText
  /** Changes with every notice, so the screen announces it even if the text repeats. */
  id: number
  /** The screen that was showing when it appeared. An error goes away when leaving it. */
  screen: ScreenId
  action?: NoticeAction
  /**
   * The edit the notice speaks of (the store's count of edits when it appeared). If another edit comes after it, the notice
   * goes: what it says, and its action, no longer describe the last change.
   */
  forEdit?: number
}

/** The keys of undo and redo, as `aria-keyshortcuts` writes them (data, not language). */
export const UNDO_KEYS = 'Control+Z'
export const REDO_KEYS = 'Control+Y'

export type OpenDialog =
  | { kind: 'close' }
  /**
   * Replacing the controller's profile, or another version of this one: `reason` is the core's (`ConfirmReason`). `pcOnly`: the
   * question came from «Save on the PC» (a file changed outside the app), so confirming saves on the PC alone.
   */
  | { kind: 'replace'; replaces: string; reason: ConfirmReason; pcOnly?: boolean }
  /**
   * The controller has different default sensitivity values from the ones changed here (`needs_confirmation` with
   * `controller_prefs`): `conflicts` are the core's, one by one (the dialog writes them). **Empty**
   * (`unusable_controller_prefs`): the controller's `prefs.csv` cannot be used as it is and is replaced whole (another
   * text and no «Keep the controller’s values»).
   * `replaceConfirmed`: the question arrived after confirming the one about replacing the controller's profile (a `save(true)`), so
   * continuing to save after «Keep the controller’s values» is also `save(true)`; otherwise it is `save(false)` and the core
   * asks again about the profile if there is now one to replace.
   */
  | { kind: 'controllerPrefs'; conflicts: PrefConflict[]; replaceConfirmed: boolean }
  | { kind: 'noController' }
  | { kind: 'change' }
  /** «Discard» in the changes bar: it throws away what is unsaved and cannot be undone, so it asks first. */
  | { kind: 'discard' }
  /** Resetting advanced settings that have own values: `group` is the group (`null`, everything); the dialog writes its title from the catalog. */
  | { kind: 'reset'; scope: ResetScope; own: number; group: Group | null }
  /** The sensor 1 triggers preset would overwrite thresholds that had already been changed: it asks first. */
  | { kind: 'triggerPreset' }

/**
 * What the «Profile details» dialog holds while it is open: the name, the platform and the cover. `coverPath` is an image
 * chosen in it (`chooseCoverImage`), still to be copied; `removeCover`, that the profile's own cover goes (only when editing).
 * A chosen image wins over `removeCover`.
 */
export interface DetailsDraft {
  name: string
  /** `null` only when editing a profile that has none yet: creating and importing always preselect one. */
  platform: GamePlatform | null
  coverPath: string | null
  removeCover: boolean
}

/**
 * The «Profile details» dialog, open (`profileDetails`): to create a profile without a game, to import a file with nothing
 * open (`importPath`, the file chosen), or to edit the details of the profile `file`. `initial` is what it starts with.
 */
export type ProfileDetailsRequest = { initial: DetailsDraft } & (
  | { mode: 'create'; file: null; importPath: null }
  | { mode: 'import'; file: null; importPath: string }
  | { mode: 'edit'; file: string; importPath: null }
)

/** What choosing an image for the cover gives: the image and its preview, or why the core refuses it. */
export type CoverChoice = { path: string; url: string } | { error: CoreError }

/** A log line with a stable identifier (for the screen's list). */
export type LogLine = LogEntry & { id: number }

/**
 * When the firmware B of the connected controller was installed, from its event log (`firmwareUpdateDate`): being read, the
 * instant (ms since 1970, UTC), or not known (the log does not say, the firmware keeps none, or the read failed).
 */
export type UpdateDate = { kind: 'reading' } | { kind: 'known'; instant: number } | { kind: 'unknown' }

/** What happened to a preference change that was waiting its turn. */
export type PrefResult = { kind: 'done' } | { kind: 'error'; text: NoticeText } | { kind: 'canceled' }

/**
 * What happened to a «Reset»: something was removed (`done`), the core accepted it but there was nothing own to remove and the
 * preference stays the same (`no_changes`: whatever problem it had comes from other values), or the core refused it (`error`).
 */
export type ResetResult = { kind: 'done' } | { kind: 'no_changes' } | { kind: 'error'; text: NoticeText }

/**
 * What `needs_confirmation.replaces` says when what must be confirmed is not replacing the controller's profile but its default
 * sensitivity values (`prefs.csv`): the core sets it and it is the only signal of that case.
 */
export const PREFS_FILE = 'prefs.csv'

/** The wait between the last change to a preference and its test on the controller. */
export const PREF_WAIT_MS = 150

const MAX_LOG = 500

/** How the Editor shows the open profile: the visual view (drawings, live pressure, sensitivity) or the CSV sheet. */
export type EditorSurface = 'visual' | 'sheet'
/** Where the Editor's surface is remembered on this computer. */
export const SURFACE_KEY = 'editor-surface'

/**
 * Where the CSV sheet takes the focus the next time it paints: a CSV row and, if given, its column (from 0; without one, the
 * row's number), or a mode's sheet (its tab). `seq` tells two requests for the same place apart.
 */
export type SheetTarget = ({ kind: 'row'; row: number; col: number | null } | { kind: 'mode'; mode: number }) & { seq: number }

/** The surface chosen last on this computer: the visual view unless the sheet was. */
function rememberedSurface(): EditorSurface {
  try {
    return localStorage.getItem(SURFACE_KEY) === 'sheet' ? 'sheet' : 'visual'
  } catch {
    return 'visual'
  }
}
/** The events listened to on start-up: all but telemetry, which is listened to on demand. */
const FIXED_EVENTS = EVENTS.filter((e): e is Exclude<EventName, 'telemetry'> => e !== 'telemetry')
const RECENT_SAME_ENTRY = 30

export interface AppData {
  screen: ScreenId
  /** `null` until the core's first response. */
  controller: ControllerState | null
  /** `null` while they load. */
  games: GameView[] | null
  standaloneProfiles: StandaloneProfileView[]
  view: ProfileView | null
  /**
   * The view of what was last saved, to mark the changed rows. `null` if unknown (an
   * import into a new profile). See the invariant above.
   */
  base: ProfileView | null
  /** The open profile's file (`Okami_HD.csv`). */
  openProfile: string | null
  /** The name shown: the game's, or the file's without `.csv` or `_`. */
  profileName: string | null
  /** The open profile's game, if it was opened from «Games». */
  openAppid: number | null
  /**
   * How the Editor shows the open profile (`setSurface`). Remembered on this computer (`localStorage`, `editor-surface`); the
   * visual view the first time.
   */
  surface: EditorSurface
  /** Where the sheet takes the focus the next time it paints (`openSheetAt`, `openSheetOfMode`); the sheet clears it once there. */
  sheetTarget: SheetTarget | null
  /**
   * The words each column of the CSV sheet offers as suggestions (`loadSheetVocabulary`): the same for every profile,
   * asked for once. `null` until it arrives, or if the core could not give it (the cells then offer none).
   */
  sheetVocabulary: SheetVocabulary | null
  /**
   * An edit that can move the rows' numbers is on its way or waiting its turn (undo, adding or removing a row…): the row
   * numbers on screen are about to change, and an edit that names rows by their number is not sent until it is back.
   */
  rowsMoving: boolean
  /**
   * How many views came on screen whose rows may have another number than in the one before: every one but those of an edit
   * that moves no row (a cell). With it the same in two views, row 6 of one is row 6 of the other, whatever it holds.
   */
  rowsMoved: number
  hasChanges: boolean
  log: LogLine[]
  report: ImportReport | null
  /** It was converted to Xbox names after importing: the report is from before. */
  convertedReport: boolean
  /** The game whose profile is being opened (so the card says so right away). */
  opening: number | null
  saving: boolean
  discarding: boolean
  /** The profile is being sent to the controller to test it (the «Try this profile on the controller» button). */
  trying: boolean
  importing: boolean
  /** The open profile's advanced settings; `null` until the core's first response. */
  advanced: AdvancedView | null
  /** Why the advanced settings did not arrive the first time (without them, the screen offers a retry); composed when painted. */
  advancedError: NoticeText | null
  /**
   * What the imported profile brought in advanced settings, as it was when imported: how many own values and which
   * rows were invalid. `null` if nothing has been imported (or it could not be known).
   */
  advancedReport: { own: number; invalid: AdvancedProblem[] } | null
  /** The controller holds something the PC copy does not have (a save where the PC failed). Persistent notice. */
  pcCopyStale: boolean
  /** Why the PC copy failed the last time it was known (the core's cause, as data), if known. */
  copyCause: ErrorCause | null
  retryingCopy: boolean
  /** Some numeric field has something typed and not applied (Save works: leaving the field applies it). */
  unappliedFields: boolean
  /**
   * What is edited in the Editor's sensitivity block: this game's (`game`) or the controller's default value
   * (`controller`). Goes back to `game` when another profile is opened.
   */
  sensitivityScope: PrefScope
  /** The profiles folder and where it comes from; `null` until the core's first response. */
  folder: ProfilesFolderView | null
  /** The folder that was left when it was changed in this session (its profiles have not been moved), if it was changed. */
  previousFolder: string | null
  changingFolder: boolean
  notice: Notice | null
  dialog: OpenDialog | null
  /** The «Profile details» dialog (name, platform and cover), if it is open. */
  profileDetails: ProfileDetailsRequest | null
  /**
   * The app's 5 profile slots (the controller's with the unsaved changes). `null` with no controller or with a controller without slots
   * (older firmware): then they are not shown.
   */
  slots: Slots | null
  /** There are unsaved slot changes (assignments or the gesture). */
  unsavedSlots: boolean
  /** The slot (1 to 5) the controller is running now; `null` with no controller, no slots or all of them empty. */
  activeSlot: number | null
  /**
   * «Save» found all 5 slots taken by other profiles: which one occupies each (`[n, file]`). The screen asks
   * which to replace and answers with `saveToSlot(n)` or `cancelSlotRequest()`. `null` if there is no question.
   */
  slotRequest: { occupied: [number, string][] } | null
  /**
   * The firmware images the app carries, for a controller whose board is not known (the test firmware, one waiting in
   * BOOTSEL): the screen offers the board to choose. `null` until loaded.
   */
  firmwareImages: FirmwareImagesView | null
  /** This window started a firmware update (of the firmware or of the rescue firmware) and is waiting for it to end. */
  updatingFirmware: boolean
  /** How the last firmware update ended, until it is closed. */
  firmwareOutcome: UpdateOutcome | null
  /**
   * What that update was: of the firmware, of the firmware that also moved the controller to the layout of the loader A
   * (`firmware.migrates`, and then its profiles may come back apart), of the loader A (the rescue firmware), or `unknown`: an
   * update this window did not wait for (a reload, another window), whose kind `lastFirmwareUpdate` does not say.
   */
  firmwareOutcomeOf: 'firmware' | 'migration' | 'loader' | 'unknown'
  /**
   * What the screen can say of the controller's profiles after its last firmware update, as the core says it
   * (`profilesAfterUpdate`): `kept` only when the connected controller holds exactly the files of the copy that update made
   * first; `may_be_gone` when the app has that copy and the controller came back without them (the copy is offered) or cannot
   * be read now (rescue mode, BOOTSEL); `unknown` otherwise, and from the start. Only with `kept` does a text say they are kept.
   * Asked again whenever the controller changes and after an update.
   */
  profilesAfterUpdate: 'kept' | 'may_be_gone' | 'unknown'
  /**
   * The copy the app can send back to the connected controller, whose memory came back empty from an update (the core's
   * offer): the screen asks before sending it. `null` if there is none, with no controller, or after «Not now» until it connects
   * again.
   */
  restoreOffer: RestoreOffer | null
  /** That copy is being sent back to the controller. */
  restoringProfiles: boolean
  /** The controller's event log is being read and saved (the first read of each connection takes a few seconds). */
  savingControllerLog: boolean
  /**
   * When the firmware B in use was installed («Fecha actualización»), read once each time a controller connects running B.
   * `null` with no controller running B (none, the rescue mode, BOOTSEL, an update): there is no date to give.
   */
  updateDate: UpdateDate | null
}

/** To cancel a start-up that is no longer needed. */
export interface Signal {
  canceled: boolean
}

export interface AppActions {
  /** Listens to the events and requests the initial state. Returns the function to stop. */
  start(signal?: Signal): Promise<() => void>
  goTo(p: ScreenId): void
  loadGames(): Promise<void>
  nextFreeName(): string
  openGame(j: GameView): Promise<void>
  openStandalone(p: StandaloneProfileView): Promise<void>
  /**
   * Creates a profile without a game with the next free name (`nextFreeName`), PC and no cover, and opens it in the Editor,
   * without asking anything. «New profile» asks for the details first (`openNewProfile`).
   */
  newStandaloneProfile(): Promise<void>
  /** «New profile»: opens the details dialog to create one, with the platform chosen last (PC the first time). */
  openNewProfile(): Promise<void>
  /**
   * Imports a file chosen in the open dialog. With a profile open it goes into it, which keeps its details. With none it
   * creates a profile, so the details dialog opens first, with the file's name; the import happens on submitting it.
   */
  importProfile(): Promise<void>
  /** Opens the details dialog for the profile `file` (a game's or one without a game), allowed with unsaved changes. */
  editProfileDetails(file: string): Promise<void>
  /**
   * The details dialog's «Create», «Import» or «Save»: gives `null` and closes it if the core took them; if it refused,
   * gives its error for the dialog to show (no notice at the top) and keeps it open. After editing, whatever the outcome
   * (the core may write the name and fail on copying the cover), the lists, the controller's state and that card's cover
   * are asked again, and the Editor's title follows if it is the open profile.
   */
  submitProfileDetails(draft: DetailsDraft): Promise<CoreError | null>
  /** Closes the details dialog without doing anything: nothing is created or imported. */
  closeProfileDetails(): void
  /**
   * Deletes the profile `file` (the details dialog, once confirmed): gives `null` and closes the dialog, with a notice saying
   * where its copy is; if the core refused, its error for the dialog to show. If it is the open profile it is closed, and the
   * Editor gives way to Games; `discardChanges`, that its unsaved changes are lost was said in the question.
   */
  deleteProfile(file: string, discardChanges: boolean): Promise<CoreError | null>
  /**
   * The details dialog's «Choose image…»: the open dialog, then the image's preview from the core. `null` if cancelled;
   * the core's refusal (not an image, too large) as `{ error }`, for the dialog to show. Nothing is saved until it submits.
   */
  chooseCoverImage(): Promise<CoverChoice | null>
  /**
   * Changes the profiles folder with the system's folder dialog (cancelling it does nothing). The
   * core closes the open profile and does not move those in the previous folder.
   */
  changeFolder(): Promise<void>
  /** Asks the core again for the profiles folder. */
  refreshFolder(): Promise<void>
  exportProfile(format: Format): Promise<void>
  diagnostics(): Promise<void>
  /**
   * The language selector (translations plan §3.3): the window changes language at once and the choice is saved for next
   * time (`null`: follow the system's). If saving fails, the language stays changed for this session and a notice says so.
   */
  chooseLanguage(choice: LanguageCode | null): Promise<void>
  /**
   * Gives `output` to a gesture: its first row if it has one, otherwise a new row. The action name describes the output: it
   * is kept if the output does not change, or taken from another row of any mode that already has that output with one.
   */
  assign(mode: number, input: string, output: string): Promise<void>
  /**
   * Undoes the last edit of the open profile (Ctrl+Z, or «Deshacer» in the notice that a removal leaves) and says so, with a
   * «Rehacer». With `onlyIf` (a count of edits, `Notice.forEdit`), only if no other edit came after that one: the notice's button
   * belongs to the change it speaks of. It takes its turn like any edit, after what is waiting to be sent: Ctrl+Z twice
   * quickly undoes two steps, the second once the first is back.
   */
  undo(onlyIf?: number): Promise<void>
  /** Redoes what the last undo undid (Ctrl+Y or Ctrl+Shift+Z, or «Redo» in its notice). */
  redo(onlyIf?: number): Promise<void>
  /**
   * Writes what a button does in the game in the mode (optional; empty removes it). `false` if the core refused: the
   * notice is out and `onError` receives its words, to show them next to the field.
   */
  setAction(mode: number, output: string, action: string, onError?: (text: string) => void): Promise<boolean>
  /**
   * The row actions. A gesture can have several rows in a mode, one per output (the controller runs them all): each action
   * takes the row's CSV row (`RowView.row`) with the gesture it carries. Like every edit of the profile they take turns
   * (each one is sent once the one before is back and on screen), and while an edit that can move the rows' numbers is on
   * its way they are not sent: they would carry a row number from the view before it (`rowsMoving`). `setOutputAt` changes
   * that row's output, with the action name `assign` would give it.
   */
  setOutputAt(mode: number, row: number, input: string, output: string): Promise<void>
  /** Changes the function of that row (the `Function` cell, with its parameters). */
  setFunctionAt(mode: number, row: number, input: string, fn: string): Promise<void>
  /**
   * Writes the note of that row (column K; empty clears it). `false` if the core refused: the notice is out and `onError`
   * receives its words, to show them next to the field.
   */
  setNoteAt(mode: number, row: number, input: string, note: string, onError?: (text: string) => void): Promise<boolean>
  /**
   * Removes that row: the gesture keeps its other outputs. It is immediate (nothing asks first): the notice says what went
   * and offers to put it back.
   */
  removeRow(mode: number, row: number, input: string): Promise<void>
  /** Gives the gesture one more output, in a new row after its last one, with the action name `assign` would give it. */
  addOutput(mode: number, input: string, output: string): Promise<void>
  /** Shows the open profile in the visual view or in the CSV sheet, and remembers it on this computer. */
  setSurface(surface: EditorSurface): void
  /** Shows the CSV sheet with the focus on row `row` (its number in the CSV) and, if given, on its column `col` (from 0). */
  openSheetAt(row: number, col?: number): void
  /** Shows the CSV sheet of mode `mode`, with the focus on its tab (a finding about a whole mode). */
  openSheetOfMode(mode: number): void
  /** The sheet took the focus to `sheetTarget`: it is forgotten. */
  sheetTargetReached(): void
  /** Asks the core for the sheet's suggestions, once (`sheetVocabulary`). */
  loadSheetVocabulary(): Promise<void>
  /**
   * An edit of the CSV sheet (a cell, a paste, rows inserted, deleted or moved), done whole or not at all and undone in one
   * step. It names rows by their number, like the row actions: it waits its turn, and is not sent while an edit that can
   * move the rows' numbers is on its way (a notice says so, «not done»). Gives the new view, or `null` if the core refused
   * (the notice is out and `onError` receives its words) or it was not sent. `sent` receives the view it is made on, just
   * before it goes (the one on screen when it was asked for may be older). Deleting rows is immediate: the notice says how
   * many went and offers to put them back.
   */
  editSheet(op: GridOp, onError?: (text: string) => void, sent?: (on: ProfileView | null) => void): Promise<ProfileView | null>
  /** Whether an edit that can move the rows' numbers is on its way or waiting its turn now (`rowsMoving`, without waiting to paint). */
  rowsMayMove(): boolean
  /** Whether `view` is the one on screen now (without waiting to paint): not if another profile has just been opened. */
  isOnScreen(view: ProfileView): boolean
  /** Moves that row (output, function, note and action name) to the gesture `to`, which keeps what it already did. */
  moveRow(mode: number, row: number, input: string, to: string): Promise<void>
  /**
   * The settings a mode changes while it is active (its «Only in this mode» block): `setModeSetting` gives the preference
   * `name` the value `value` in mode `mode` (a row `name,,value` of its sheet, or the one it already has). `false` if the core
   * refused (the notice is out and `onError` receives its words, which name the setting as the sensitivity does). They add
   * and remove rows of the mode: they take their turn, and move the rows' numbers.
   */
  setModeSetting(mode: number, name: string, value: number, onError?: (text: string) => void): Promise<boolean>
  /**
   * Removes the preference `name` from mode `mode`, which runs the profile's value again. It is immediate (nothing asks
   * first): the notice says what went and offers to put it back. `false` if the core refused it, or it was not sent: it
   * removes the row on screen, and is not sent while the rows are moving (a second «Quitar» before the first is back).
   */
  removeModeSetting(mode: number, name: string): Promise<boolean>
  /**
   * Add, duplicate, rename and remove modes. They return the new view, or `null` if the core refused (the notice is already
   * out): the caller leaves things as they were. `onError` receives the words of the core's refusal (the notice is out too), so a
   * dialog can show them next to its field.
   */
  addMode(name: string, onError?: (text: string) => void): Promise<ProfileView | null>
  duplicateMode(mode: number, name: string, onError?: (text: string) => void): Promise<ProfileView | null>
  renameMode(mode: number, name: string, onError?: (text: string) => void): Promise<ProfileView | null>
  removeMode(mode: number): Promise<ProfileView | null>
  /**
   * Tries the preference on the controller when 150 ms pass without another change to it in that `scope` (by default, the
   * game). The same setting in the game and on the controller counts as two distinct changes.
   */
  schedulePref(name: string, value: number, scope?: PrefScope): Promise<PrefResult>
  /** Sends now what is pending for that preference in that scope (if any). */
  flushPref(name: string, scope?: PrefScope): Promise<void>
  /**
   * Removes what is own for that preference in the `scope` (in the game, the profile's row, and it inherits again; on the controller,
   * it goes back to the factory value). Throws away what was waiting its turn for that setting and scope. Says whether something was removed, whether there was
   * nothing to remove (the preference stays as it was: whatever was not met is still not met) or the core's message
   * (composed when painted: `composeNotice`), for the row to show.
   */
  resetPref(name: string, scope?: PrefScope): Promise<ResetResult>
  /** Changes what the sensitivity block edits. What is pending and what is typed is sent first, so nothing is lost on switching. */
  chooseSensitivityScope(scope: PrefScope): Promise<void>
  convertToXbox(): Promise<void>
  /** Asks the core again for the advanced settings (without notifying if it fails: it is a background update). */
  loadAdvanced(): Promise<void>
  /**
   * A numeric field says it has something typed and not applied (`flush` applies it) or that it no longer does (`null`). Before
   * saving, changing profile or closing, what is typed is applied and the commands in flight are awaited.
   */
  registerField(id: string, flush: (() => Promise<void>) | null): void
  /** A numeric field has sent a command: whatever the store does next waits for it to finish. */
  trackApply(command: Promise<unknown>): void
  /**
   * Changes an advanced setting. Gives `null` if it succeeded or the core's message if not (composed when painted:
   * `composeNotice`), so that the field that wrote it shows it.
   */
  setAdvanced(key: string, value: number): Promise<NoticeText | null>
  /** A value goes back to the general one or to the factory one. Gives `null` or the core's message. */
  resetKey(key: string): Promise<NoticeText | null>
  /**
   * The PS1 triggers preset (3/6/12/60). If it would overwrite sensor 1 thresholds that had already been changed (the core says
   * so, `trigger_preset_overwrites_values`), it asks first; otherwise it applies it straight away.
   */
  requestPs1TriggerPreset(): Promise<void>
  confirmPs1TriggerPreset(): Promise<void>
  /** Resets a group or everything: if own values would be lost, it asks first. */
  requestReset(scope: ResetScope): Promise<void>
  confirmReset(): Promise<void>
  /** Retries the PC copy of what the controller already holds (without saving anything new). */
  retryPcCopy(): Promise<void>
  save(): Promise<void>
  /**
   * «Save on the PC», from the no-controller dialog: it writes the open profile, with its advanced settings, to the profiles
   * folder alone (`Api.saveOnPc`). The controller's default values changed here stay unsaved. A switch of profile that was
   * waiting on the save («Save and continue») goes on if nothing is left unsaved.
   */
  saveOnPc(): Promise<void>
  confirmReplace(): Promise<void>
  /**
   * The third way out of the controller's default-values dialog: «Keep the controller’s values». It closes the dialog, leaves
   * those values as the controller has them (the core, `Api.keepControllerValues`) and goes on saving what remains. If the core
   * refuses it, that is reported and nothing is saved.
   */
  keepControllerValues(): Promise<void>
  discard(): Promise<void>
  /**
   * The bar's «Discard» button: it asks before throwing anything away (`confirmDiscard` does). It waits for the
   * command of a field that went out on the click (the click takes the focus off it), so the question speaks of what is really there.
   * «Discard and continue» and «Discard and close» already asked with their own dialog and call `discard` directly.
   */
  requestDiscard(): Promise<void>
  confirmDiscard(): Promise<void>
  /**
   * Sends the open profile to the controller without saving it, so the controller runs what is seen. What was waiting its
   * turn (a setting) is sent first. While it is being sent it is not sent again.
   */
  tryOnController(): Promise<void>
  saveAndContinue(): Promise<void>
  discardAndContinue(): Promise<void>
  /**
   * Closes the dialog without doing anything else. With `kind`, only if the open one is that: the dialogs'
   * buttons close their own when pressed, and their action has already closed it earlier.
   */
  goBack(kind?: OpenDialog['kind']): void
  zero(): Promise<void>
  calibrateJoystick(): Promise<void>
  /**
   * The controller's general LED brightness (`brightness` of its `prefs.csv`, 0 to 100), with or without an open profile:
   * with `save` false the controller only shows it; with `save` true it also saves it. Then the controller's state is read
   * again, so `controller.led_brightness` says what it shows now without waiting for the next poll. `true` if the core took
   * it; `false` if it failed, with the notice already out: a controller that was not at rest (`busy`) has its own notice,
   * and keeps showing the brightness, unsaved.
   */
  setLedBrightness(value: number, save: boolean): Promise<boolean>
  /**
   * The LED brightness slider holds a change that is not saved yet, or a send on its way: `flush` sends the save of what
   * waits at once and resolves when every send has returned. Closing the app awaits it first, as it applies what is typed in a
   * field: the process ends without unmounting anything, and otherwise the last change would stay shown on the controller,
   * unsaved, without a word. It gives how to stop holding it.
   */
  holdLedBrightness(flush: () => Promise<unknown>): () => void
  reloadIfChanged(): Promise<void>
  /**
   * The answer to `close_requested` (the window's X): what is waiting its turn is sent and what is typed is applied, the core is
   * asked again (changes, PC copy, slots) and, with nothing to lose, the app closes; otherwise the close dialog opens.
   */
  onCloseRequested(): Promise<void>
  /**
   * Listens to `close_requested` on its own, for when the app's screens are gone (the error screen of the error boundary):
   * it announces that it listens and acknowledges each request like `start` does. Returns how to stop listening.
   */
  listenForClose(): Promise<Unsubscribe>
  closeAndExit(): Promise<void>
  /**
   * Takes the notice away. If it was an error and an information notice came while it was showing, that one shows now (if it
   * still holds: the same screen, and no other edit after the one it speaks of).
   */
  closeNotice(): void
  /**
   * An information notice from a screen, about something the screen itself is doing: the countdown of «Sensores de presión»
   * and «Joystick» on «Mando» says what is coming and, if it is cancelled, that nothing changed. It goes in the overlaid
   * notice, which takes up no room, like any other. With an error on screen it doesn't show: what it says is about now, and
   * the error stays. With `waits` (it is still worth reading later) it shows when the error is closed.
   */
  inform(text: NoticeText, waits?: boolean): void
  /** Asks the core again for the app's slots (without notifying if it fails: it is a background update). */
  loadSlots(): Promise<void>
  /**
   * Updates the controller's firmware: with the image the app carries or, with `fromFile`, with a `.uf2` chosen in the open
   * dialog. `board` is only for a controller whose board is not known. The steps arrive in the `controller` event; the
   * result stays in `firmwareOutcome`. A second one while another runs does nothing.
   */
  updateFirmware(options?: { board?: string; fromFile?: boolean }): Promise<void>
  /** Cancels the update while it waits for the controller to be plugged in holding BOOTSEL. */
  cancelFirmwareUpdate(): Promise<void>
  /** Closes the result of the last update. */
  closeFirmwareOutcome(): void
  /**
   * Updates the controller's loader A (its rescue firmware) with the app's: only when `firmware.loader_newer` offers it and the
   * user has confirmed (never together with the firmware). The result stays in `firmwareOutcome`, like `updateFirmware`'s.
   */
  updateLoader(): Promise<void>
  /** Sends `restoreOffer` back to the controller (the user has said yes) and says how many files went back. */
  restoreProfiles(): Promise<void>
  /** «Not now»: the offer is no longer shown until the controller connects again (nothing is sent or deleted). */
  dismissRestoreOffer(): void
  /** Saves the controller's event log to a `.txt` chosen in the save dialog, and says how many entries it had. */
  saveControllerLog(): Promise<void>
  /**
   * Puts the profile `file` in slot `n` (1 to 5), without saving. If another profile occupies it and it is not confirmed, gives `needs_confirmation`
   * (with `occupied_by`, its file) without changing anything: the screen asks and repeats with `confirm`. `undefined` if it failed (already
   * reported).
   */
  assignSlot(file: string, n: number, confirm: boolean): Promise<AssignOutcome | undefined>
  /**
   * Changes the side-tube gesture (how long it is held, 500 to 5000 ms, and whether the puff or the sip counts), without saving.
   * Gives `true` if the core took it; `false` if it failed (already reported), so a field can go back to the value there is.
   */
  slotsGesture(holdMs: number, direction: 'puff' | 'sip'): Promise<boolean>
  /**
   * Writes the app's slots to the controller (only `slots.csv`). If the controller has other slots than when the changes were
   * started (another PC), the core gives `needs_confirmation` (with `replaces` = `slots.csv`) and it is returned as is: the screen asks and
   * repeats with `confirm`. `undefined` if it failed (already reported).
   */
  saveSlots(confirm?: boolean): Promise<SaveOutcome | undefined>
  /** Throws away the unsaved slot changes: they go back to the controller's. */
  discardSlots(): Promise<void>
  /** Makes slot `n` the active one on the controller, without saving (on unplugging it goes back to the saved one). */
  activateSlot(n: number): Promise<void>
  /** Answer to `slotRequest`: the open profile goes to slot `n` (the one that was there leaves the controller and stays on the PC) and it is saved. */
  saveToSlot(n: number): Promise<void>
  /** Answer to `slotRequest`: nothing is saved. */
  cancelSlotRequest(): void
}

export type AppState = AppData & AppActions

/** «Okami_HD.csv» → «Okami HD». */
export function fileName(file: string): string {
  return file.replace(/\.csv$/i, '').replaceAll('_', ' ')
}

interface PendingPref {
  name: string
  scope: PrefScope
  value: number
  timer: ReturnType<typeof setTimeout>
  promise: Promise<PrefResult>
  resolve: (r: PrefResult) => void
}

/** The same profile file: the core compares them without case. */
export const sameFile = (a: string | null, b: string | null) => a !== null && b !== null && a.toLowerCase() === b.toLowerCase()

/** A command's rejection as the core's error: a JavaScript error or a Tauri string become an `internal` one. */
function asCoreError(e: unknown): CoreError {
  if (errorKind(e) !== null && typeof (e as { text?: unknown }).text === 'string') return e as CoreError
  return { kind: 'internal', text: rawErrorText(e) }
}

/** The `Api` commands that change the open profile's working copy (what undo and redo step through), and the two steps. */
const EDITS = [
  'assign',
  'setAction',
  'setOutputAt',
  'setFunctionAt',
  'setNoteAt',
  'removeRow',
  'addOutput',
  'moveRow',
  'setModeSetting',
  'removeModeSetting',
  'editSheet',
  'addMode',
  'duplicateMode',
  'renameMode',
  'removeMode',
  'setPref',
  'resetPref',
  'keepControllerValues',
  'convertToXbox',
  'setAdvanced',
  'ps1TriggerPreset',
  'resetAdvanced',
  'undo',
  'redo',
] as const satisfies readonly (keyof Api)[]

/**
 * `api`, counting each edit that goes through (`EDITS`, when its promise resolves). A proxy and not a copy: the demo's `Api` is a
 * class, and a test may replace a method after the store is made.
 */
function countingEdits(api: Api, counted: () => void): Api {
  const edits: readonly string[] = EDITS
  return new Proxy(api, {
    get(target, key, receiver) {
      const value: unknown = Reflect.get(target, key, receiver)
      if (typeof value !== 'function') return value
      const method = value as (...args: unknown[]) => unknown
      if (typeof key !== 'string' || !edits.includes(key)) return method.bind(target)
      return (...args: unknown[]) =>
        (method.apply(target, args) as Promise<unknown>).then((result) => {
          counted()
          return result
        })
    },
  })
}

/**
 * `covers` is the app's covers loader (`createAppContext` shares it with the cards), so that the store forgets a card's cover
 * when it changes.
 */
export function createAppStore(
  platform: Platform,
  telemetry: TelemetrySource,
  covers: Loader<string, string | null> = createCoverLoader(platform.api),
): StoreApi<AppState> {
  const { dialogs } = platform
  /** How many edits of the open profile have gone through: a notice about one change knows whether another came after it. */
  let edits = 0
  /** The number of the last `openSheetAt` or `openSheetOfMode`. */
  let sheetTargets = 0
  /** The sheet's suggestions were asked for (`loadSheetVocabulary`): not again while the answer is on its way. */
  let vocabularyAsked = false
  /** What is done after each edit (set by the store: a notice about an older change goes). */
  let afterEdit = () => {}
  const api = countingEdits(platform.api, () => {
    edits += 1
    afterEdit()
  })
  /** What the user wanted to do when «There are unsaved changes» appeared (open, import…). */
  let pending: (() => Promise<void>) | null = null
  /** What is done when THIS save finishes («Save and continue»); no other save touches it. */
  let afterSave: (() => Promise<void>) | null = null
  /** The save in progress: opening another profile waits for it to finish before asking anything. */
  let saveInProgress: Promise<void> | null = null
  let nextNotice = 1
  let nextLine = 1
  /** The notice «Not saved: the controller was not at rest» of the LED brightness: a later save that goes through takes it away. */
  let ledBusyNotice: number | null = null
  /** What the LED brightness slider still has to save or is saving (`holdLedBrightness`): closing waits for it. */
  const ledFlushes = new Set<() => Promise<unknown>>()
  /** The number of the last «are there changes?» question: an older response does not count. */
  let lastQuery = 0
  /** Bumped by every `controller` event: an `controllerState` answer requested before the last event is stale. */
  let controllerVersion = 0
  const prefs = new Map<string, PendingPref>()
  /** The preference sends already out (their timer fired) and not yet answered. */
  const inFlightPrefs = new Set<Promise<void>>()
  /** Per preference key, its last send: the next send of the same key waits for it, so they reach the core in order. */
  const lastPrefSend = new Map<string, Promise<void>>()
  /** The numeric fields with something typed and not applied: each one knows how to apply it. */
  const dirtyFields = new Map<string, () => Promise<void>>()
  /** The commands the numeric fields have sent and that have not yet returned. */
  const applications = new Set<Promise<unknown>>()

  return createStore<AppState>()((setBase, get) => {
    /** The highest revision of a view put on screen: a view with a lower one is older than what is there (`set`). */
    let shownRevision = -1
    /** The edit running now (`inTurn`) leaves every row with its number: the view it brings doesn't count in `rowsMoved`. */
    let keepsRows = false
    /**
     * `set`, and if what is set brings a view of the profile, the PC-copy notice comes from it: this way
     * none of the places that repaint the view has to remember.
     */
    const set = (partial: Partial<AppState> | ((s: AppState) => Partial<AppState>)) =>
      setBase((s) => {
        let p = typeof partial === 'function' ? partial(s) : partial
        // An error belongs to the screen where it appeared. On moving to another (by hand or because an opening finished well) it goes away with
        // it, unless the very thing that changes screen sets another notice. The other notices go away by themselves after 8 seconds.
        if (
          p.screen !== undefined &&
          p.screen !== s.screen &&
          p.notice === undefined &&
          s.notice?.kind === 'error' &&
          s.notice.screen !== p.screen
        ) {
          p = { ...p, notice: null }
        }
        // The active slot is a datum of the controller: it comes from its latest state, wherever that comes from.
        if (p.controller !== undefined) p = { ...p, activeSlot: p.controller?.kind === 'connected' ? p.controller.active_slot : null }
        if (!p.view) return p
        // A view older than one already on screen came late (a `view` event, the answer to something sent before the last
        // edit): it is dropped, with the rest of what is set left as it is (`ProfileView.revision` never goes back).
        if (p.view.revision < shownRevision) {
          const { view: older, ...rest } = p
          return rest.base === older ? { ...rest, base: s.base } : rest
        }
        shownRevision = p.view.revision
        const stale = p.view.pc_copy_stale
        return { ...p, rowsMoved: s.rowsMoved + (keepsRows ? 0 : 1), pcCopyStale: stale, ...(stale ? {} : { copyCause: null }) }
      })

    afterEdit = () => set((s) => (s.notice?.forEdit !== undefined && s.notice.forEdit !== edits ? { notice: null } : {}))

    /** An information notice that came with an error on screen: the error stays, and this one shows when it is closed (`closeNotice`). */
    let behind: Notice | null = null
    const errorShowing = () => get().notice?.kind === 'error'
    /**
     * Puts a notice on screen. An error stays until it is closed: an information notice never takes its place, it waits
     * behind it (the last one that came). A success does: what was asked for after the error went well. So does another error.
     */
    const warn = (kind: Notice['kind'], text: NoticeText, extra: Pick<Notice, 'action' | 'forEdit'> = {}) => {
      const notice: Notice = { kind, text, id: nextNotice++, screen: get().screen, ...extra }
      if (kind === 'info' && errorShowing()) {
        behind = notice
        return
      }
      behind = null
      set({ notice })
    }

    /**
     * An opening starts (of a profile, of a game, an import) and the previous one's error no longer applies: either this one succeeds and
     * there is nothing to report, or it fails and brings its own. Only errors; a «saved» notice keeps its countdown.
     */
    const releaseError = () => set((s) => (s.notice?.kind === 'error' ? { notice: null } : {}))

    const noteLines = (added: LogEntry[]) =>
      set((s) => ({
        log: [...s.log, ...added.map((e) => ({ ...e, id: nextLine++ }))].slice(-MAX_LOG),
      }))

    /** A log entry that the interface itself notes. */
    const note = (level: 'info' | 'warn' | 'error', text: string) => {
      const d = new Date()
      const time = [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':')
      noteLines([{ time, level, text }])
    }

    /**
     * An error's raw text to the log, always (translations plan, D-10): the alert shows the screen's words (from the
     * cause, with the file or the control that was being touched, or a message by the error's kind) and the technical
     * detail (internal names, the system error) stays where it is looked at when help needs to be asked for.
     */
    const recordError = (e: unknown, context?: ErrorContext) => {
      const raw = rawErrorText(e)
      note('error', context?.file ?? context?.profile ? `${context.file ?? context.profile}: ${raw}` : raw)
    }
    /** Notes the error in the log once now and gives its words to compose when painted (they follow the language). */
    const explainError = (e: unknown, context?: ErrorContext): NoticeText => {
      recordError(e, context)
      return () => errorText(e, context)
    }

    /**
     * Runs a command; if it fails, shows the error (however it comes) and returns `undefined`. `context` is what was being
     * done (the file, the profile being opened): the message names it.
     */
    async function attempt<T>(command: () => Promise<T>, context?: ErrorContext): Promise<T | undefined> {
      try {
        return await command()
      } catch (e) {
        // Noted once now; the notice keeps the error and composes its words when painted.
        recordError(e, context)
        warn('error', () => errorText(e, context))
        return undefined
      }
    }

    /**
     * Sends an edit of the open profile and puts the view it gives on screen; `null` if the core refused (the notice is
     * already out, and `onError` gets its words). `context` is what was being changed (a setting's control), so that the
     * message names it. It runs in its turn (`inTurn`): `refreshChanges` goes after, out of the turn.
     */
    async function sendEdit(
      command: () => Promise<ProfileView>,
      onError?: (text: string) => void,
      context?: ErrorContext,
    ): Promise<ProfileView | null> {
      const view = await attempt(async () => {
        try {
          return await command()
        } catch (e) {
          onError?.(errorText(e, context))
          throw e
        }
      }, context)
      if (view) set({ view })
      return view ?? null
    }

    // ------------------------------------------------------------ the edits take turns

    /**
     * The edits of the open profile take turns: each one is sent once the one before has come back AND its view is on
     * screen, so none runs on a view older than the last edit done. `lane` is the last one's turn; `editsAhead` counts the
     * ones sent or waiting.
     */
    let lane: Promise<void> = Promise.resolve()
    let editsAhead = 0
    /**
     * How many of those (or about to be: an undo sends what was waiting first) can move the rows' numbers: undo and redo,
     * adding or removing a row, a mode or a sheet, a sensitivity value that adds its row, the advanced settings, discarding,
     * reloading. While there is one, the row numbers on screen are about to change.
     */
    let renumberingAhead = 0
    /** Who waits for the rows to stop moving (`rowsSettled`). */
    let settledWaiters: (() => void)[] = []
    const countRenumbering = (by: 1 | -1) => {
      renumberingAhead += by
      const moving = renumberingAhead > 0
      if (moving !== get().rowsMoving) set({ rowsMoving: moving })
      if (!moving) {
        const waiting = settledWaiters
        settledWaiters = []
        for (const go of waiting) go()
      }
    }
    /** Once no edit that can move the rows' numbers is on its way. */
    const rowsSettled = async () => {
      while (renumberingAhead > 0) await new Promise<void>((r) => settledWaiters.push(r))
    }

    /**
     * A row edit not sent (`inTurn`) is said, not dropped in silence. The edit that was on its way posts its own notice when
     * it is back (an undo's «Se ha deshecho…», a row removed): if that covers this one, this one is posted again after it,
     * so the last thing on screen is that what was just asked for was not done. Not if it was closed. With an error on screen
     * it waits behind it, like any information notice (`warn`), and there too it goes last.
     */
    const NOT_DONE: NoticeText = (t) => t.sheet.rowsMoving.notDone
    let notDoneAgain = false
    const sayNotDone = () => {
      warn('info', NOT_DONE)
      if (notDoneAgain) return
      notDoneAgain = true
      void (async () => {
        await rowsSettled()
        // The notices of the edits that were on their way are posted as soon as they are back, in this turn of the event
        // loop: after them.
        await new Promise((r) => setTimeout(r, 0))
        notDoneAgain = false
        const last = errorShowing() ? behind : get().notice
        if (last && last.text !== NOT_DONE) warn('info', NOT_DONE)
      })()
    }

    /**
     * The revision of the view on screen (`ProfileView.revision`). An edit that names a mode or a row by its number takes it
     * when it is asked for, before waiting its turn, since that is the view its numbers come from: if an edit ahead of it
     * changes those numbers, the core refuses it (`stale`) instead of applying it to another mode or row.
     */
    const revisionOnScreen = () => get().view?.revision ?? 0

    /** What an edit is, for its turn: it names rows by their number (`byRow`), it can move their numbers (`renumbers`). */
    interface EditKind {
      byRow?: boolean
      renumbers?: boolean
    }

    /**
     * Runs `run` (the edit and putting its view on screen) in its turn. An edit `byRow` is not sent, and gives `undefined`,
     * while one that can move the rows' numbers is ahead: its numbers come from the view on screen, which that one is about
     * to change, and it could land on another row (a second «Quitar» would remove the next output of the gesture). The
     * others wait their turn. `first` runs before taking the turn, already counted (an undo sends what is waiting first: it
     * must not wait for its own turn).
     *
     * Never call from inside a `run` anything that waits for the edits to be done (`emptyPrefs`, `saveWith`): it would wait
     * for itself.
     */
    async function inTurn<T>(kind: EditKind, run: () => Promise<T>, first?: () => Promise<void>): Promise<T | undefined> {
      if (kind.byRow && renumberingAhead > 0) return undefined
      if (kind.renumbers) countRenumbering(1)
      try {
        if (first) await first()
        // With none ahead it goes at once (in the same turn of the event loop as the click or the key).
        const previous = editsAhead > 0 ? lane : null
        editsAhead++
        let done!: () => void
        lane = new Promise<void>((r) => (done = r))
        try {
          if (previous) await previous
          // (The runs go one at a time: it is about this one alone.)
          keepsRows = !kind.renumbers
          return await run()
        } finally {
          keepsRows = false
          editsAhead--
          done()
        }
      } finally {
        if (kind.renumbers) countRenumbering(-1)
      }
    }

    /** Waits for every edit sent or waiting its turn, including those that start while waiting. */
    const laneIdle = async () => {
      while (editsAhead > 0) await lane
    }

    /**
     * Whether a sheet edit can move the rows' numbers. A cell never does (it may start or end a mode, but moves no row). A
     * paste does if it runs past its sheet's last row (the core adds the rows it needs), and might if an edit is ahead of it
     * (that one may change where the sheet ends). Inserting, deleting and moving rows do.
     */
    const sheetEditRenumbers = (op: GridOp) => {
      if (op.type === 'set_cell') return false
      if (op.type !== 'paste') return true
      if (editsAhead > 0) return true
      const rows = get().view?.sheets.find((sh) => sh.rows.some((r) => r.row === op.row))?.rows
      const last = rows?.at(-1)?.row
      return last === undefined || op.row + op.cells.length - 1 > last
    }

    /**
     * An edit in its turn (`inTurn`), then whether there are changes. The view, `null` if the core refused, `undefined` if
     * it was not sent (an edit by row while the rows are moving).
     */
    async function editInTurn(
      kind: EditKind,
      command: () => Promise<ProfileView>,
      onError?: (text: string) => void,
      context?: ErrorContext,
    ): Promise<ProfileView | null | undefined> {
      const view = await inTurn(kind, () => sendEdit(command, onError, context))
      // Not sent: it names rows by their number, and an edit on its way is about to change them.
      if (view === undefined) sayNotDone()
      else await refreshChanges()
      return view
    }

    /**
     * A setting of a mode as its block shows it (the sensitivity's label and the mode's range), so that a range error
     * speaks of what is on screen. `undefined` if the core does not know the name.
     */
    const modeSettingControl = (name: string): ErrorControl | undefined => {
      const range = modeSetting(name)
      if (range === null) return undefined
      const canonical = modeSettingName(name) ?? name
      const unit = get().view?.prefs.find((p) => p.name === canonical)?.unit ?? ''
      const t = texts()
      return { label: prefLabel(t, canonical), min: range[0], max: range[1], unit }
    }

    /** The rows of the gesture `input` in mode `mode` of the view on screen, in file order (`rowsOf`). */
    const gestureRows = (mode: number, input: string) => rowsOf(get().view?.modes.find((m) => m.n === mode)?.rows ?? [], input)

    /**
     * The action name an output takes when a row gets it (`own`: that row, if it had an output). The name describes the
     * output: it is kept if the row's output does not change, or taken from another row of any mode that already has that
     * output with a name. Otherwise it goes without a name.
     */
    const actionFor = (own: { output: string | null; action: string | null } | undefined, output: string) => {
      if (own?.output === output) return own.action
      return allRows({ modes: get().view?.modes ?? [] }).find((f) => f.output === output && f.action)?.action ?? null
    }

    /** A file's name without its folder, as seen by whoever chose it in the dialog (it is not `fileName`, the exported one: that gives the profile's name, without «.csv»). */
    const fileNoFolder = (path: string) => path.split(/[\\/]/).pop() || path
    /** That name without its extension («Racing_PS4.csv» → «Racing_PS4»), like the core's `file_stem`. */
    const fileStem = (path: string) => {
      const name = fileNoFolder(path)
      const dot = name.lastIndexOf('.')
      return dot > 0 ? name.slice(0, dot) : name
    }

    /**
     * A preference's sensitivity control as it is seen (its full label and its range), so that a range error
     * speaks of what is on screen and not of the preference's internal name. `undefined` if not found.
     */
    const prefControl = (name: string, scope: PrefScope): ErrorControl | undefined => {
      const prefs = get().view?.prefs
      if (!prefs) return undefined
      const g = groupPrefs(prefs, scope)
      const t = texts()
      const fromLevel = (column: string, c: { level?: keyof Texts['sensitivity']['levels'] }) =>
        capitalize(t.sensitivity.controlAria(column, t.sensitivity.levels[c.level ?? 'soft']))
      const rows = [
        ...g.sip.map((c) => ({ c, label: fromLevel(t.sensitivity.sip, c) })),
        ...g.puff.map((c) => ({ c, label: fromLevel(t.sensitivity.puff, c) })),
        ...g.other.map((c) => ({ c, label: prefLabel(t, c.name) })),
      ]
      const found = rows.find((f) => f.c.name === name)
      return found && { label: found.label, min: found.c.min, max: found.c.max, unit: found.c.unit }
    }

    /** The invariant of «Changed»: with no changes, what is saved is what is seen. */
    const setChanges = (has: boolean) => set(has ? { hasChanges: true } : { hasChanges: false, base: get().view })

    /**
     * Asks the core whether there are unsaved changes and notes it. If in the meantime another question has been
     * made, this response arrives expired: it is not noted and `undefined` is returned (unknown), so
     * that an old «no» does not clear the «Changed» marks or disable Save after a new «yes».
     */
    const refreshChanges = async (): Promise<boolean | undefined> => {
      const mine = ++lastQuery
      const has = await attempt(() => api.hasChanges())
      if (has === undefined || mine !== lastQuery) return undefined
      setChanges(has)
      return has
    }

    /** The number of the last advanced-settings request: an older response does not count. */
    let lastAdvanced = 0
    const setAdvanced = (av: AdvancedView) =>
      set((s) => ({
        advanced: av,
        pcCopyStale: av.pc_copy_stale,
        copyCause: av.pc_copy_stale ? s.copyCause : null,
      }))

    /**
     * Requests the advanced settings and notes them. It does not notify if it fails (it is a background update: what was there stays);
     * only if they never arrived does it note it, so the screen says so and allows a retry. Gives the view, or `null` if it failed
     * or a newer request arrived.
     */
    const advancedLoad = async (): Promise<AdvancedView | null> => {
      const mine = ++lastAdvanced
      if (get().advancedError !== null) set({ advancedError: null })
      try {
        const av = await api.advanced()
        if (mine !== lastAdvanced) return null
        setAdvanced(av)
        return av
      } catch (e) {
        if (mine === lastAdvanced && get().advanced === null) set({ advancedError: () => errorText(e) })
        return null
      }
    }

    /**
     * Makes an advanced-settings change: gives `null` if it succeeded or the error, without notifying at the top. It is an
     * edit of the profile (the `Preferences` sheet gets or loses rows): it takes its turn, and moves the rows' numbers.
     */
    const changeAdvancedWithFailure = async (command: () => Promise<AdvancedView>): Promise<{ error: unknown } | null> => {
      const failure = await inTurn({ renumbers: true }, async () => {
        const mine = ++lastAdvanced
        try {
          const av = await command()
          // A change made takes precedence over a background request that went out before it.
          if (mine === lastAdvanced) setAdvanced(av)
          // An advanced setting belongs to the profile: the core counts it in `profile_dirty`, and the view we hold does not know yet.
          const view = await attempt(() => api.view())
          if (view) set({ view })
          return null
        } catch (e) {
          return { error: e }
        }
      })
      if (failure === null) await refreshChanges()
      return failure ?? null
    }

    /** The same, with the error's text (for whoever shows it beside the field, at the moment it fails). */
    const advancedChange = async (command: () => Promise<AdvancedView>): Promise<NoticeText | null> => {
      const failure = await changeAdvancedWithFailure(command)
      return failure && (() => errorText(failure.error))
    }

    /** The same, and if it fails, the notice at the top (composed when painted, like every notice). */
    const changeAdvancedOrWarn = async (command: () => Promise<AdvancedView>) => {
      const failure = await changeAdvancedWithFailure(command)
      if (failure) warn('error', () => errorText(failure.error))
    }

    /**
     * Undoes or redoes one step of the open profile's history, and says what happened, with the opposite step in the notice.
     * It takes its turn like any edit: a second Ctrl+Z waits for the first and its view, and undoes the step before.
     */
    const stepHistory = async (which: 'undo' | 'redo', onlyIf?: number) => {
      // The number of this step, taken as soon as the core answers (the notice offers to take back this one, not a later one).
      let edit = edits
      const view = await inTurn(
        { renumbers: true },
        async () => {
          // Looked at in its turn: the edits ahead of it count.
          if (onlyIf !== undefined && edits !== onlyIf) return undefined
          const v = await attempt(() => (which === 'undo' ? api.undo() : api.redo()))
          edit = edits
          if (v) set({ view: v })
          return v
        },
        // What is typed or waiting its turn goes first: it is an edit too, and the step has to see it.
        emptyPrefs,
      )
      if (view === undefined) return
      if (view === null) {
        warn('info', (t) => (which === 'undo' ? t.notices.nothingToUndo : t.notices.nothingToRedo))
        return
      }
      const back = which === 'undo' ? 'redo' : 'undo'
      warn('info', (t) => (which === 'undo' ? t.notices.undone : t.notices.redone), {
        forEdit: edit,
        action: {
          label: (t) => (back === 'redo' ? t.notices.redo : t.notices.undo),
          keys: back === 'redo' ? REDO_KEYS : UNDO_KEYS,
          run: () => void get()[back](edit),
        },
      })
      // The step may have changed advanced settings too: they are part of the profile.
      if (get().advanced !== null) void advancedLoad()
      await refreshChanges()
    }

    /**
     * The close protocol's acknowledgement (`Api.ackCloseRequest`): it never waits for the core. If it fails there is
     * nothing to do here: the shell then stops holding the window after a few seconds.
     */
    const acknowledgeClose = () => {
      void api.ackCloseRequest().catch(() => {})
    }

    /** The number of the last slots request: an older response does not count. */
    let lastSlots = 0
    const refreshSlots = async () => {
      const mine = ++lastSlots
      try {
        const r = await api.slots()
        if (mine !== lastSlots) return
        set({ slots: r?.slots ?? null, unsavedSlots: r?.unsaved ?? false })
      } catch {
        // It is a background one and is not notified, but nothing old is kept: without a response it is not known which slots there are.
        if (mine === lastSlots) set({ slots: null, unsavedSlots: false })
      }
    }

    /** Runs a slot change and, whether it succeeded or not, requests them again. Gives `true` if it succeeded. */
    const changeSlots = async (command: () => Promise<unknown>): Promise<boolean> => {
      const done = await attempt(async () => {
        await command()
        return true
      })
      await refreshSlots()
      return done === true
    }

    const refreshStandalone = async () => {
      const standalone = await attempt(() => api.standaloneProfiles())
      if (standalone) set({ standaloneProfiles: standalone })
    }

    /**
     * Reads the profiles folder again on coming back to the window: a CSV copied, moved or deleted from outside shows without
     * restarting the app. In the background: a failure is not announced, and the cards are not repainted if nothing changed.
     */
    const rereadStandalone = async () => {
      const standalone = await api.standaloneProfiles().catch(() => null)
      if (standalone && JSON.stringify(standalone) !== JSON.stringify(get().standaloneProfiles)) set({ standaloneProfiles: standalone })
    }

    const refreshGames = async () => {
      const games = await attempt(() => api.games())
      if (games) set({ games })
    }

    /** A profile's card in the lists (a game's or one without a game), if they have it: its name and its platform. */
    const cardOf = (file: string): { name: string; platform: GamePlatform | null } | undefined =>
      get().games?.find((g) => sameFile(g.file, file)) ?? get().standaloneProfiles.find((p) => sameFile(p.file, file))

    /**
     * Gives the open profile `file` the name it has in the index as the Editor's title (spec §5.3), taken from the lists as
     * the cards show it; if they do not have it yet (start-up after a reload, with the Games list not loaded) they are asked
     * for first. Without a card the title stays the one from the file.
     */
    const showIndexName = async (file: string) => {
      if (!cardOf(file)) await Promise.all([refreshGames(), refreshStandalone()])
      const card = cardOf(file)
      if (card && sameFile(file, get().openProfile)) set({ profileName: card.name })
    }

    /**
     * Forgets the covers of the profiles the cards show (Games, its profiles without a game, the controller's slots), when
     * the folder changes: the next folder may have other covers under the same file names. Steam's covers stay.
     */
    const forgetProfileCovers = () => {
      const s = get()
      const files = [...(s.games ?? []).map((g) => g.file), ...s.standaloneProfiles.map((p) => p.file), ...(s.slots?.slots ?? []).map((x) => x.file)]
      for (const file of files) if (file !== null) covers.forget(coverKey({ file, appid: null }))
    }

    /** The platform chosen last, to preselect it when creating or importing; PC the first time (or if it cannot be read). */
    const lastPlatform = async (): Promise<GamePlatform> => (await api.lastPlatform().catch(() => null)) ?? 'pc'

    const refreshFolder = async () => {
      const folder = await attempt(() => api.profilesFolder())
      if (folder) set({ folder })
    }

    const open = (view: ProfileView, file: string | null, name: string | null) => {
      set({
        view,
        base: view,
        openProfile: file,
        profileName: name ?? (file ? fileName(file) : null),
        sensitivityScope: 'game',
      })
      // The advanced settings belong to the open profile: another profile, other values.
      void advancedLoad()
    }

    // ------------------------------------------------------------ creating, importing and a profile's details

    /**
     * Closes the details dialog `request` once its submit has been taken. Only that one: if it was closed while the core
     * worked and another one was opened since (Esc, then a pencil), the new one stays.
     */
    const closeDetails = (request: ProfileDetailsRequest | null) => {
      if (request !== null && get().profileDetails === request) set({ profileDetails: null })
    }

    /**
     * Creates a profile without a game and opens it in the Editor. If the core refuses, its error (already in the log).
     * `request`, the details dialog that asked for it (if any), closes when it is created.
     */
    const createStandalone = async (details: NewProfileDetails, request: ProfileDetailsRequest | null = null): Promise<{ error: unknown } | null> => {
      let view: ProfileView
      try {
        view = await api.newStandaloneProfile(details)
      } catch (e) {
        recordError(e)
        return { error: e }
      }
      // Created: the dialog that asked for its details (if any) has done its job.
      closeDetails(request)
      const file = (await attempt(() => api.openProfile())) ?? null
      if (file !== null) covers.forget(coverKey({ file, appid: null }))
      // The name as the core keeps it: without the spaces around it.
      open(view, file, details.name.trim())
      set({ screen: 'editor', openAppid: null })
      await refreshChanges()
      await refreshStandalone()
      return null
    }

    /**
     * Imports `path` into the open profile (`details` `null`, it keeps its own) or into a new one with `details`, and shows
     * the report. If the core refuses, its error (already in the log). `request`, the details dialog that asked for it (if
     * any), closes when it is imported.
     */
    const importFile = async (
      path: string,
      details: NewProfileDetails | null,
      request: ProfileDetailsRequest | null = null,
    ): Promise<{ error: unknown } | null> => {
      set({ importing: true })
      let report: ImportReport
      try {
        report = await api.importProfile(path, details)
      } catch (e) {
        recordError(e, { file: fileNoFolder(path) })
        return { error: e }
      } finally {
        set({ importing: false })
      }
      // Imported: the dialog that asked for its details (if any) has done its job.
      closeDetails(request)
      const before = get().openProfile
      const [view, file] = (await attempt(() => Promise.all([api.view(), api.openProfile()]))) ?? [null, null]
      if (view) {
        const base = file === before ? get().base : null
        open(view, file, file === before ? get().profileName : (details?.name.trim() ?? null))
        set({ base })
      }
      if (file !== before) set({ openAppid: null })
      if (details && file !== null) covers.forget(coverKey({ file, appid: null }))
      set({ report, convertedReport: false, advancedReport: null, screen: 'games' })
      await refreshChanges()
      await refreshStandalone()
      // The advanced settings of the profile just opened: how many own ones it brings and which rows are invalid.
      const av = await advancedLoad()
      if (av?.open_profile && get().report === report) {
        set({ advancedReport: { own: av.groups.reduce((n, g) => n + groupOwnValues(g), 0), invalid: av.problems } })
      }
      return null
    }

    /**
     * Saves the details of the profile `file` (the index, not the profile: allowed with unsaved changes). Gives the core's
     * error, if it refused. Whatever the outcome, what is shown of the profile is asked again: the core may have written
     * the name and the platform and then failed on copying the cover. `request` is the dialog it came from, which closes
     * if the core took them.
     */
    const saveDetails = async (request: ProfileDetailsRequest, file: string, draft: DetailsDraft): Promise<CoreError | null> => {
      const cover: ProfileDetails['cover'] =
        draft.coverPath !== null ? { kind: 'set', path: draft.coverPath } : draft.removeCover ? { kind: 'remove' } : { kind: 'keep' }
      let error: CoreError | null = null
      try {
        await api.setProfileDetails(file, { name: draft.name, platform: draft.platform, cover })
      } catch (e) {
        recordError(e, { file })
        error = asCoreError(e)
      }
      if (error === null) closeDetails(request)
      covers.forget(coverKey({ file, appid: null }))
      // The cards, the slot row (its names come from the lists and from the controller's state) and the Editor's title.
      await Promise.all([refreshGames(), refreshStandalone(), refreshController()])
      const card = cardOf(file)
      if (card && sameFile(file, get().openProfile)) set({ profileName: card.name })
      return error
    }

    // ------------------------------------------------------------ preferences with a delay

    /** What is pending for a setting in a scope has its own entry: the game and the controller do not get mixed. */
    const prefKey = (name: string, scope: PrefScope) => `${scope}:${name}`

    const sendPref = (key: string, p: PendingPref): Promise<void> => {
      clearTimeout(p.timer)
      prefs.delete(key)
      const previous = lastPrefSend.get(key)
      // Never rejects: the result goes to `p.resolve`.
      const send = (async () => {
        // The previous send of this same key goes first: otherwise the core could apply them in reverse order.
        if (previous) await previous
        // A game value is an edit of the profile, and takes its turn: it moves the rows' numbers if it adds its row (the
        // profile did not have it), or might (an edit ahead may change that). The controller's value is not in the profile.
        const adds = p.scope === 'game' && !(editsAhead === 0 && get().view?.prefs.find((x) => x.name === p.name)?.origin === 'game')
        const failure = await inTurn({ renumbers: adds }, async () => {
          try {
            set({ view: await api.setPref(p.name, p.value, p.scope) })
            return null
          } catch (e) {
            return { error: e }
          }
        })
        if (failure) {
          p.resolve({ kind: 'error', text: explainError(failure.error, { control: prefControl(p.name, p.scope) }) })
          return
        }
        await refreshChanges()
        p.resolve({ kind: 'done' })
      })()
      lastPrefSend.set(key, send)
      inFlightPrefs.add(send)
      void send.then(() => {
        inFlightPrefs.delete(send)
        if (lastPrefSend.get(key) === send) lastPrefSend.delete(key)
      })
      return send
    }

    /** Waits for every preference send already out, including any that starts while waiting. */
    const waitForInFlightPrefs = async () => {
      while (inFlightPrefs.size > 0) await Promise.allSettled([...inFlightPrefs])
    }

    /** Applies what is typed in the numeric fields and waits for their commands to return. */
    const emptyFields = async () => {
      await Promise.allSettled([...dirtyFields.values()].map((empty) => empty()))
      await waitForApplications()
    }

    const waitForApplications = async () => {
      while (applications.size > 0) await Promise.allSettled([...applications])
    }

    /** What was waiting its turn is sent, and what is typed in the fields is applied: this way what is seen is what is saved. */
    const emptyPrefs = async () => {
      await Promise.all([...prefs.entries()].map(([key, p]) => sendPref(key, p)))
      // Also the ones whose timer had already fired: they are out but the core may not have them yet.
      if (inFlightPrefs.size > 0) await waitForInFlightPrefs()
      await emptyFields()
      // And every edit sent or waiting its turn: what is saved, undone or closed is what is on screen.
      await laneIdle()
    }

    const cancelPrefs = () => {
      for (const p of prefs.values()) {
        clearTimeout(p.timer)
        p.resolve({ kind: 'canceled' })
      }
      prefs.clear()
    }

    /** Does `action` if there are no changes; if there are, it asks first. */
    const guarded = async (action: () => Promise<void>) => {
      if (saveInProgress) await saveInProgress
      await emptyPrefs()
      if (get().hasChanges) {
        // With no certain response (an error, or a newer question under way), the user is asked.
        const has = await refreshChanges()
        if (has !== false) {
          pending = action
          set({ hasChanges: true, dialog: { kind: 'change' } })
          return
        }
      }
      await action()
    }

    const proceed = async () => {
      const p = pending
      pending = null
      if (p) await p()
    }

    /** The firmware images the app carries (in the background: a failure only leaves them unknown). */
    const refreshFirmwareImages = async () => {
      try {
        set({ firmwareImages: await api.firmwareImages() })
      } catch {
        // Without them the screen offers no board to choose: nothing to tell.
      }
    }

    /** The result of an update that ended without this window waiting for it (a reload). */
    const recoverFirmwareOutcome = async () => {
      try {
        const outcome = await api.lastFirmwareUpdate()
        if (!outcome || get().updatingFirmware) return
        // The `controller` event that ends this window's own update arrives after its result: that one is already shown,
        // and this window knows what it was (a migration, the rescue firmware's), which `lastFirmwareUpdate` does not say.
        const shown = get().firmwareOutcome
        if (shown !== null && JSON.stringify(shown) === JSON.stringify(outcome)) return
        // Here the kind is unknown: the core keeps only the outcome, not whether it was a migration or the loader A's update
        // (`last_firmware_update`). What is said of the profiles comes from the core, as always.
        set({ firmwareOutcome: outcome, firmwareOutcomeOf: 'unknown', profilesAfterUpdate: 'unknown' })
        void refreshProfiles()
      } catch {
        // It is only a reminder: the log has the result.
      }
    }

    /** The number of the last request for what is said of the profiles: an older answer does not count. */
    let lastOffer = 0
    /**
     * What can be said of the controller's profiles after its last update, from the core (in the background: a failure says
     * nothing). Asked when the controller changes and after an update. The offer of its copy is only kept while a controller is
     * connected; with it, or with the copy kept for a controller that cannot be read now, the profiles may be gone; they are kept
     * only when the core says the controller holds that copy's files.
     */
    const refreshProfiles = async () => {
      const mine = ++lastOffer
      try {
        const p = await api.profilesAfterUpdate()
        if (mine !== lastOffer) return
        const offer = p.kind === 'offer' && get().controller?.kind === 'connected' ? p.offer : null
        // While the profiles go back, the core's `copied` is about the copy that is being sent: nothing can be said yet. Any
        // other answer is about the controller as it is now, so the profiles going back are past: that ends it.
        const copied = p.kind === 'copied' && !sendingBack
        if (p.kind !== 'copied') sendingBack = false
        const profiles = p.kind === 'kept' ? 'kept' : p.kind === 'offer' || copied ? 'may_be_gone' : 'unknown'
        set({ restoreOffer: offer, profilesAfterUpdate: profiles })
      } catch {
        if (mine === lastOffer) set({ restoreOffer: null, profilesAfterUpdate: 'unknown' })
      }
    }
    /** With no controller there is nothing to send back to: the offer goes, and an answer still on its way is dropped. */
    const forgetRestoreOffer = () => {
      lastOffer++
      set({ restoreOffer: null })
    }

    /** The number of the last request for the update date: an older answer is about a controller that is gone. */
    let lastDate = 0
    /** The read of the update date on its way, if any: the next one waits for it (they would share the controller's log). */
    let dateRead: Promise<void> = Promise.resolve()
    /**
     * When the firmware B of the controller that has just connected was installed, from its event log (in the background: a
     * failure only leaves it unknown, and the core's log says why). Once per connection: reading the whole log takes a couple of
     * seconds on a real controller, and two reads at once would share its retries. So a read waits for the previous one to
     * end, and does not start if another connection came meanwhile.
     */
    const refreshUpdateDate = () => {
      const mine = ++lastDate
      set({ updateDate: { kind: 'reading' } })
      const previous = dateRead
      dateRead = (async () => {
        await previous
        if (mine !== lastDate) return
        try {
          const instant = await api.firmwareUpdateDate()
          if (mine === lastDate) set({ updateDate: instant === null ? { kind: 'unknown' } : { kind: 'known', instant } })
        } catch {
          if (mine === lastDate) set({ updateDate: { kind: 'unknown' } })
        }
      })()
    }
    /** With no controller running B there is no date: it goes, and an answer still on its way is dropped. */
    const forgetUpdateDate = () => {
      lastDate++
      if (get().updateDate !== null) set({ updateDate: null })
    }

    /**
     * From the moment the profiles start going back to the controller until the core says anything but `copied` of them
     * (`refreshProfiles`), another kind of controller comes, or nothing was sent. The core reads the controller again
     * (`read_controller_again`) and, with no session in between, says `copied` for the last update's copy: that would say,
     * for a moment, that they may be gone just as they are back.
     */
    let sendingBack = false

    /** Reads the controller's state again (what it holds, its slots and the active one) without waiting for the `controller` event. */
    const refreshController = async () => {
      // A `controller` event that arrives while this request is in flight is newer than its answer: the answer is dropped
      // (events are only sent on change, so nothing would correct a stale one).
      const mine = controllerVersion
      const m = await attempt(() => api.controllerState())
      if (m && mine === controllerVersion) set({ controller: m })
    }

    const handleSaved = async (r: SaveOutcome | undefined, withAdvanced = false, confirmed = false) => {
      if (!r) {
        afterSave = null
        return
      }
      switch (r.kind) {
        case 'done':
        case 'saved_without_pc_copy': {
          // The controller HAS saved. If the PC copy is missing, besides the notice now the persistent one remains
          // (`pcCopyStale`, which goes away by itself when the retry succeeds).
          if (r.kind === 'saved_without_pc_copy') {
            // The first time the persistent notice appears by itself, with its title and reason: another one at the top would repeat it.
            // If it was already there and fails again, nothing changes in view: that one is counted (short, without reason or path).
            if (get().pcCopyStale) warn('error', (t) => t.pcCopy.stillOutOfDate)
            set({ pcCopyStale: true, copyCause: r.cause ?? null })
          } else {
            set({ pcCopyStale: false, copyCause: null })
          }
          // The controller already holds this profile: `save` does not return the view, and its own says where the profile is.
          const view = await attempt(() => api.view())
          if (view) set({ view })
          // With slots, the save may have put the profile in one (the first free). What the controller holds is read
          // now: without waiting for the `controller` event of the next poll, «Controller profiles» would compare the new slots with
          // the controller's old ones («Not saved» too many, «Try» too few).
          // And what is said of its profiles after the last update: its files are no longer that copy's.
          await Promise.all([refreshChanges(), advancedLoad(), refreshSlots(), refreshController(), refreshProfiles()])
          if (r.kind === 'done') {
            const name = get().profileName
            const savedProfile = name !== null && view?.on_controller.kind === 'saved'
            // The review never stops a save: with serious findings left, the notice says how many, on a line of its own.
            const serious = view?.findings.filter((x) => x.severity === 'serious').length ?? 0
            const withReview = (text: (t: Texts) => string) => (t: Texts) =>
              serious === 0 ? text(t) : `${text(t)}\n${t.review.savedWithSerious(serious)}`
            if (savedProfile && withAdvanced) warn('success', withReview((t) => t.notices.savedWithAdvanced(name)))
            else if (savedProfile) warn('success', withReview((t) => t.notices.saved(name)))
            else warn('success', withReview((t) => t.pcCopy.upToDate))
          }
          const after = afterSave
          afterSave = null
          if (after && !get().hasChanges) await after()
          break
        }
        case 'needs_confirmation':
          set({
            dialog:
              r.reason.code === 'controller_prefs'
                ? { kind: 'controllerPrefs', conflicts: r.reason.conflicts, replaceConfirmed: confirmed }
                : r.reason.code === 'unusable_controller_prefs'
                  ? { kind: 'controllerPrefs', conflicts: [], replaceConfirmed: confirmed }
                  : { kind: 'replace', replaces: r.replaces, reason: r.reason },
          })
          break
        case 'no_controller':
          // `afterSave` stays while the dialog is open: «Save on the PC» goes on with it; going back or exporting drops it (`goBack`).
          set({ dialog: { kind: 'noController' } })
          break
        case 'needs_slot':
          // All 5 slots taken by others: nothing has been saved. `afterSave` stays, in case one is chosen.
          set({ slotRequest: { occupied: r.occupied } })
          break
      }
    }

    /**
     * What «Save on the PC» returned. Without the controller it is `saved_on_pc`, or the question about a file changed outside the
     * app (confirming it saves on the PC alone again). If the controller connected in the meantime the core did the usual save,
     * and its result is a usual one.
     */
    const handleSavedOnPc = async (r: SaveOutcome | undefined, withAdvanced: boolean, confirmed: boolean) => {
      if (r?.kind === 'needs_confirmation' && r.reason.code === 'changed_on_pc') {
        set({ dialog: { kind: 'replace', replaces: r.replaces, reason: r.reason, pcOnly: true } })
        return
      }
      if (r?.kind !== 'saved_on_pc') {
        await handleSaved(r, withAdvanced, confirmed)
        return
      }
      const view = await attempt(() => api.view())
      if (view) set({ view })
      // The games list shows the profile as it is now on the PC.
      await Promise.all([refreshChanges(), advancedLoad(), refreshGames(), refreshStandalone()])
      const name = get().profileName
      const pending = get().view?.controller_dirty === true
      // As with «Save»: the review never stops it, and with serious findings left the notice says how many.
      const serious = view?.findings.filter((x) => x.severity === 'serious').length ?? 0
      if (name !== null) {
        warn('success', (t) => {
          const lines = [withAdvanced ? t.notices.savedOnPcWithAdvanced(name) : t.notices.savedOnPc(name)]
          if (pending) lines.push(t.notices.controllerValuesPending)
          if (serious > 0) lines.push(t.review.savedWithSerious(serious))
          return lines.join('\n')
        })
      }
      const after = afterSave
      afterSave = null
      if (after && !get().hasChanges) await after()
    }

    const saveWith = async (confirm: boolean, pcOnly = false) => {
      const work = (async () => {
        set({ saving: true })
        // `saving` lasts until after reviewing what was saved (`handleSaved`: the view, whether changes remain, the advanced
        // settings): if it were switched off when the command returned, a second click in that interval would send another and leave another identical notice. The
        // `finally` switches it off whatever happens.
        try {
          await emptyPrefs()
          // The advanced settings that go in this save (to state properly what was saved).
          const withAdvanced = get().advanced?.saved === false
          let r: SaveOutcome | undefined
          try {
            r = await (pcOnly ? api.saveOnPc(confirm) : api.save(confirm))
          } catch (e) {
            // A `profile` error on saving is the core's refusal (thresholds the controller cannot honour, or badly
            // ordered): it has written nothing, and that is said before its explanation. The others are shown as they come: a link
            // that drops may have saved anyway, and that will be known on reconnecting.
            recordError(e)
            warn('error', (t) => {
              const text = errorText(e)
              return errorKind(e) === 'profile' ? t.notices.saveRefused(capitalize(text.trim().replace(/\.+$/, ''))) : text
            })
          }
          await (pcOnly ? handleSavedOnPc(r, withAdvanced, confirm) : handleSaved(r, withAdvanced, confirm))
        } finally {
          set({ saving: false })
        }
      })()
      saveInProgress = work
      try {
        await work
      } finally {
        if (saveInProgress === work) saveInProgress = null
      }
    }

    const apply = <E extends EventName>(event: E, data: EventPayload[E]) => {
      switch (event) {
        case 'controller': {
          const controller = data as ControllerState
          const before = get().controller
          controllerVersion++
          set({ controller })
          // A controller whose board is not known: the screen offers the images the app carries.
          if (controller.kind === 'bench_firmware' || controller.kind === 'bootloader') void refreshFirmwareImages()
          // An update that another window (or this one before reloading) started has ended: its result is said here too.
          if (before?.kind === 'updating' && controller.kind !== 'updating' && !get().updatingFirmware) void recoverFirmwareOutcome()
          // «Firmware actualizado» (or «cancelada») speaks of the controller that was connected: once it goes, the card goes with it.
          // Not during an update (its reboots disconnect it), nor while the profiles go back after it (the core looks for the
          // controller again, and the card is where it then says they are kept), and not a result that says what to do next
          // (rescue, failure): that one stays until it is closed.
          const shownOutcome = get().firmwareOutcome
          if (
            before?.kind === 'connected' &&
            controller.kind !== 'connected' &&
            controller.kind !== 'updating' &&
            !get().updatingFirmware &&
            !sendingBack &&
            (shownOutcome?.kind === 'stayed' || shownOutcome?.kind === 'cancelled')
          )
            set({ firmwareOutcome: null })
          if (controller.kind !== 'connected') telemetry.clear()
          // With no controller connected there is no offer to answer. Whenever it changes (it connects, possibly back empty from an
          // update; it is in rescue mode or BOOTSEL), what can be said of its profiles is asked again. Not during an update, whose
          // steps say nothing of them.
          if (controller.kind !== 'connected') forgetRestoreOffer()
          // The profiles that went back are on the controller once it connects again (or something else came): the core says.
          if (controller.kind !== 'searching' && controller.kind !== before?.kind) sendingBack = false
          if (controller.kind !== 'updating' && controller.kind !== before?.kind) void refreshProfiles()
          // When its firmware B was installed: once per connection (its other state changes are the same connection). With no B
          // running (no controller, rescue mode, BOOTSEL, an update) there is no date, and none is asked for. A connection the
          // store already holds as `connected` without a date (a command's `refreshController` answered before this event) is
          // read too: `updateDate` is only `null` before the first read of a connection, which sets it at once.
          if (controller.kind !== 'connected') forgetUpdateDate()
          else if (before?.kind !== 'connected' || get().updateDate === null) refreshUpdateDate()
          void refreshChanges()
          // On connecting, what is seen of the advanced settings may be different (the controller takes precedence).
          void advancedLoad()
          // And the slots: another controller, or the same ones after a save or a slot change. With no controller there are no slots or question.
          if (controller.kind === 'connected') {
            void refreshSlots()
          } else {
            lastSlots++
            set({ slots: null, unsavedSlots: false, slotRequest: null })
          }
          break
        }
        case 'log':
          noteLines([data as LogEntry])
          break
        case 'after_reconnect':
          if (data === 'did_save') warn('success', (t) => t.notices.didSave)
          else if (data === 'did_not_save') warn('error', (t) => t.notices.didNotSave)
          void refreshChanges()
          void advancedLoad()
          break
        case 'view':
          set({ view: data as ProfileView })
          void refreshChanges()
          break
        case 'close_requested':
          void get().onCloseRequested()
          break
      }
    }

    return {
      screen: 'games',
      controller: null,
      games: null,
      standaloneProfiles: [],
      view: null,
      base: null,
      openProfile: null,
      profileName: null,
      openAppid: null,
      hasChanges: false,
      log: [],
      report: null,
      convertedReport: false,
      opening: null,
      saving: false,
      discarding: false,
      trying: false,
      importing: false,
      advanced: null,
      advancedError: null,
      advancedReport: null,
      pcCopyStale: false,
      copyCause: null,
      retryingCopy: false,
      unappliedFields: false,
      sensitivityScope: 'game',
      folder: null,
      previousFolder: null,
      changingFolder: false,
      notice: null,
      dialog: null,
      profileDetails: null,
      slots: null,
      unsavedSlots: false,
      activeSlot: null,
      slotRequest: null,
      firmwareImages: null,
      updatingFirmware: false,
      firmwareOutcome: null,
      firmwareOutcomeOf: 'firmware',
      profilesAfterUpdate: 'unknown',
      restoreOffer: null,
      restoringProfiles: false,
      savingControllerLog: false,
      updateDate: null,
      surface: rememberedSurface(),
      sheetTarget: null,
      sheetVocabulary: null,
      rowsMoving: false,
      rowsMoved: 0,

      async start(signal = { canceled: false }) {
        // 1. Listen, keeping what arrives while the data is requested.
        let running = false
        const retained: [EventName, unknown][] = []
        const attempts = await Promise.allSettled(
          FIXED_EVENTS.map((event) =>
            api.listen(event, (data) => {
              if (signal.canceled) return
              // The close protocol: the acknowledgement goes out at once, even if the request is held back below.
              if (event === 'close_requested') acknowledgeClose()
              if (running) apply(event, data as EventPayload[typeof event])
              else retained.push([event, data])
            }),
          ),
        )
        const remove: Unsubscribe[] = attempts.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
        const leave = () => {
          for (const q of remove) q()
          remove.length = 0
        }
        if (signal.canceled) {
          leave()
          return () => {}
        }
        if (remove.length < FIXED_EVENTS.length) warn('error', (t) => t.errors.listenFailed)
        // Only once `close_requested` is really listened to does the shell hand the close requests over (CloseProtocol).
        if (attempts[FIXED_EVENTS.indexOf('close_requested')]?.status === 'fulfilled') acknowledgeClose()

        // 2. What was lost before listening.
        const initial = await attempt(() =>
          Promise.all([api.controllerState(), api.view(), api.openProfile(), api.recentLog(), api.hasChanges()]),
        )
        if (signal.canceled) {
          leave()
          return () => {}
        }
        if (initial) {
          const [controller, view, file, log, has] = initial
          set({
            controller,
            view,
            // If there are already changes at start-up (the interface was reloaded), it is not known what had been saved.
            base: has ? null : view,
            hasChanges: has,
            log: log.map((e) => ({ ...e, id: nextLine++ })).slice(-MAX_LOG),
            openProfile: file,
            // The one from the file until the lists say the one in the index (step 3).
            profileName: file ? fileName(file) : null,
          })
          if (file) set({ screen: 'editor' })
        }
        // What choosing the language at start-up ignored (an unknown `--language`, a code from a newer app…).
        for (const notice of takeLanguageNotices()) note('warn', notice)

        // 3. What was held back, in order, without repeating what the log already brought.
        running = true
        const recent = get().log.slice(-RECENT_SAME_ENTRY)
        for (const [event, data] of retained) {
          if (event === 'log') {
            const r = data as LogEntry
            const repeated = recent.findIndex((x) => x.time === r.time && x.level === r.level && x.text === r.text)
            if (repeated >= 0) {
              recent.splice(repeated, 1)
              continue
            }
          }
          apply(event, data as never)
        }
        // A profile already open (the interface was reloaded) has the name in the index as its title, which the lists have.
        const openAtStart = get().openProfile
        void (openAtStart ? showIndexName(openAtStart) : refreshStandalone())
        void refreshFolder()
        void advancedLoad()
        void refreshSlots()
        void refreshFirmwareImages()
        // The window was reloaded after (or during) an update: its result is still worth saying.
        void recoverFirmwareOutcome()
        void refreshProfiles()
        // A controller already running B at start-up: its connection came with the initial state, not as an event.
        if (get().controller?.kind === 'connected' && get().updateDate === null) refreshUpdateDate()

        const onReturn = () => {
          if (get().openProfile) void get().reloadIfChanged()
          void rereadStandalone()
        }
        window.addEventListener('focus', onReturn)

        // Pressure is listened to only with some screen that draws it and the window in view. What really decides it is
        // the screen counter; visibility is an add-on: WebView2 does not set it to «hidden» on minimising by the app's
        // own code (wry does not do `SetIsVisible(false)`), so it only counts if the browser reports it.
        const onVisibilityChange = () => telemetry.setVisible(document.visibilityState !== 'hidden')
        document.addEventListener('visibilitychange', onVisibilityChange)
        onVisibilityChange()
        const stopTelemetry = listenOnDemand(
          telemetry,
          () =>
            api.listen('telemetry', (data) => {
              if (!signal.canceled) telemetry.publish(data)
            }),
          () => warn('error', (t) => t.errors.listenFailed),
        )
        return () => {
          window.removeEventListener('focus', onReturn)
          document.removeEventListener('visibilitychange', onVisibilityChange)
          stopTelemetry()
          leave()
        }
      },

      goTo(screen) {
        set({ screen })
      },

      async loadGames() {
        const games = await attempt(() => api.games())
        set({ games: games ?? [] })
        await refreshStandalone()
      },

      nextFreeName() {
        // A name (data), so it is composed now, in the active language; `lowercase` with that language's rules.
        const t = texts()
        const f = formatters()
        const used = new Set(get().standaloneProfiles.map((p) => f.lowercase(p.name)))
        let n = 1
        while (used.has(f.lowercase(t.games.noGameName(n)))) n++
        return t.games.noGameName(n)
      },

      async openGame(j) {
        await guarded(async () => {
          releaseError()
          set({ opening: j.appid })
          const view = await attempt(() => api.openGame(j.appid), { profile: j.name })
          if (!view) {
            set({ opening: null })
            return
          }
          const file = (await attempt(() => api.openProfile())) ?? null
          open(view, file, j.name)
          set({ screen: 'editor', openAppid: j.appid, opening: null })
          await refreshChanges()
          // It may have created its profile: «Has a profile» changes.
          await refreshGames()
        })
      },

      async openStandalone(p) {
        await guarded(async () => {
          releaseError()
          const view = await attempt(() => api.openStandaloneProfile(p.file), { profile: p.name, file: p.file })
          if (!view) return
          open(view, p.file, p.name)
          set({ screen: 'editor', openAppid: null })
          await refreshChanges()
        })
      },

      async newStandaloneProfile() {
        await guarded(async () => {
          releaseError()
          const failure = await createStandalone({ name: get().nextFreeName(), platform: 'pc', cover: null })
          if (failure) warn('error', () => errorText(failure.error))
        })
      },

      async openNewProfile() {
        // Creating with unsaved changes fails in the core: it asks about them before the dialog opens.
        await guarded(async () => {
          releaseError()
          const initial: DetailsDraft = { name: '', platform: await lastPlatform(), coverPath: null, removeCover: false }
          set({ profileDetails: { mode: 'create', file: null, importPath: null, initial } })
        })
      },

      async importProfile() {
        await guarded(async () => {
          releaseError()
          const path = await attempt(() => dialogs.chooseProfile())
          if (!path) return
          if (get().openProfile === null) {
            // Nothing open: the import creates a profile, so its details are asked first, with the file's name.
            const initial: DetailsDraft = { name: fileStem(path), platform: await lastPlatform(), coverPath: null, removeCover: false }
            set({ profileDetails: { mode: 'import', file: null, importPath: path, initial } })
            return
          }
          const failure = await importFile(path, null)
          if (failure) warn('error', () => errorText(failure.error, { file: fileNoFolder(path) }))
        })
      },

      async editProfileDetails(file) {
        // The lists may not have it yet (the Editor's button before «Games» was ever shown): they are asked for then.
        if (!cardOf(file)) await Promise.all([refreshGames(), refreshStandalone()])
        const card = cardOf(file)
        const name = card?.name ?? (sameFile(file, get().openProfile) ? get().profileName : null) ?? fileName(file)
        const initial: DetailsDraft = { name, platform: card?.platform ?? null, coverPath: null, removeCover: false }
        set({ profileDetails: { mode: 'edit', file, importPath: null, initial } })
      },

      async submitProfileDetails(draft) {
        const request = get().profileDetails
        if (!request) return null
        if (request.mode === 'edit') return saveDetails(request, request.file, draft)
        // Creating and importing always preselect a platform.
        const details: NewProfileDetails = { name: draft.name, platform: draft.platform ?? 'pc', cover: draft.coverPath }
        const failure =
          request.mode === 'create' ? await createStandalone(details, request) : await importFile(request.importPath, details, request)
        return failure && asCoreError(failure.error)
      },

      closeProfileDetails() {
        set({ profileDetails: null })
      },

      async deleteProfile(file, discardChanges) {
        const request = get().profileDetails
        const name = cardOf(file)?.name ?? fileName(file)
        const wasOpen = sameFile(file, get().openProfile)
        // What was waiting its turn is sent before: afterwards it would have no profile to go to.
        if (wasOpen) await emptyPrefs()
        let copy: string | null
        try {
          copy = await api.deleteProfile(file, discardChanges)
        } catch (e) {
          recordError(e, { file })
          return asCoreError(e)
        }
        closeDetails(request)
        covers.forget(coverKey({ file, appid: null }))
        if (wasOpen) {
          set((s) => ({
            view: null,
            base: null,
            openProfile: null,
            profileName: null,
            openAppid: null,
            // An import report belongs to the profile it was imported into.
            report: null,
            convertedReport: false,
            advancedReport: null,
            screen: s.screen === 'editor' ? 'games' : s.screen,
          }))
          void advancedLoad()
          await refreshChanges()
        }
        await Promise.all([refreshGames(), refreshStandalone(), refreshController()])
        warn('success', (t) => t.profileDetails.deleted(name, copy))
        return null
      },

      async chooseCoverImage() {
        let path: string | null
        try {
          path = await dialogs.chooseImage()
        } catch (e) {
          recordError(e)
          return { error: asCoreError(e) }
        }
        if (path === null) return null
        try {
          return { path, url: await api.coverPreview(path) }
        } catch (e) {
          recordError(e, { file: fileNoFolder(path) })
          return { error: asCoreError(e) }
        }
      },

      refreshFolder,

      async changeFolder() {
        if (get().changingFolder) return
        // What was waiting its 150 ms is sent before looking: if with that there are changes, it does not switch.
        await emptyPrefs()
        if (await refreshChanges()) {
          warn('error', (t) => t.profilesFolder.reasonChanges)
          return
        }
        const path = await attempt(() => dialogs.chooseFolder())
        if (!path) return
        const previous = get().folder?.path ?? null
        const openBefore = get().openProfile
        set({ changingFolder: true })
        const updated = await attempt(() => api.changeProfilesFolder(path))
        set({ changingFolder: false })
        if (!updated) return
        // Own covers belong to each folder: the cards of the one being left are forgotten while their lists are still here.
        forgetProfileCovers()
        set({
          folder: updated,
          previousFolder: previous !== null && previous !== updated.path ? previous : get().previousFolder,
          // An import report belongs to a profile in the previous folder.
          report: null,
          convertedReport: false,
          advancedReport: null,
        })
        // The core closes the open profile (unless the same folder was chosen): it is asked
        // what remains open instead of assuming.
        const [view, file] = (await attempt(() => Promise.all([api.view(), api.openProfile()]))) ?? [null, null]
        if (file === null || file !== openBefore) {
          set({
            view,
            base: view,
            openProfile: file,
            // The one from the file until the lists of this folder say the one in the index (below).
            profileName: file ? fileName(file) : null,
            openAppid: null,
          })
          void advancedLoad()
        }
        await refreshChanges()
        // `has_profile` and the profiles with no game belong to each folder.
        await refreshGames()
        await refreshStandalone()
        if (file !== null && file !== openBefore) await showIndexName(file)
        warn('success', (t) => t.profilesFolder.changed(updated.path))
      },

      async exportProfile(format) {
        const file = get().openProfile
        if (!file) {
          warn('error', (t) => t.importExport.exportNoProfile)
          return
        }
        await emptyPrefs()
        const path = await attempt(() => dialogs.chooseTarget(format, file.replace(/\.csv$/i, '')))
        if (!path) return
        const done = await attempt(
          async () => {
            await api.exportProfile(path, format)
            return true
          },
          { file: fileNoFolder(path) },
        )
        if (done) {
          warn('success', (t) => t.importExport.exported(path))
          note('info', `profile exported to ${path}`)
        }
      },

      async diagnostics() {
        const t = texts()
        const path = await attempt(() => dialogs.chooseTarget('txt', t.diagnostics.fileName))
        if (!path) return
        const done = await attempt(
          async () => {
            await api.diagnostics(path)
            return true
          },
          { file: fileNoFolder(path) },
        )
        if (done) {
          warn('success', (t) => t.diagnostics.done(path))
          note('info', `diagnostics report saved to ${path}`)
        }
      },

      async chooseLanguage(choice) {
        applyLanguage(choice)
        try {
          await api.setLanguage(choice)
        } catch (e) {
          recordError(e)
          warn('error', (t) => t.app.languageSelector.notSaved)
        }
      },

      async assign(mode, input, output) {
        const revision = revisionOnScreen()
        // Its action name from the view on screen in its turn (the edits ahead of it may have changed the gesture's rows).
        await editInTurn({ renumbers: true }, () =>
          api.assign(revision, mode, input, output, actionFor(gestureRows(mode, input)[0], output)),
        )
      },

      async setOutputAt(mode, row, input, output) {
        const revision = revisionOnScreen()
        await editInTurn({ byRow: true }, () =>
          api.setOutputAt(revision, mode, row, input, output, actionFor(gestureRows(mode, input).find((f) => f.row === row), output)),
        )
      },

      async setFunctionAt(mode, row, input, fn) {
        const revision = revisionOnScreen()
        await editInTurn({ byRow: true }, () => api.setFunctionAt(revision, mode, row, input, fn))
      },

      async setNoteAt(mode, row, input, note, onError) {
        const revision = revisionOnScreen()
        const view = await editInTurn(
          { byRow: true },
          () => api.setNoteAt(revision, mode, row, input, note.trim() === '' ? null : note),
          onError,
        )
        // Not sent (`undefined`: the rows are moving) counts as not saved, like a refusal: the field keeps its text.
        return view !== undefined && view !== null
      },

      async removeRow(mode, row, input) {
        const revision = revisionOnScreen()
        await editInTurn({ byRow: true, renumbers: true }, async () => {
          const removed = gestureRows(mode, input).find((f) => f.row === row)
          const next = await api.removeRow(revision, mode, row, input)
          // Removing is immediate (nothing asks first): the notice says what went and offers to put it back. Posted in its
          // turn, as soon as the core answers: it offers to undo this edit, not a later one (`edits`).
          const output = removed?.output
          if (removed && output) {
            const edit = edits
            const inputs = removed.inputs
            warn('info', (t) => t.notices.removed(inputsLabelOf(t, inputs).text, outputLabelOf(t, output).text), {
              forEdit: edit,
              action: { label: (t) => t.notices.undo, keys: UNDO_KEYS, run: () => void get().undo(edit) },
            })
          }
          return next
        })
      },

      async addOutput(mode, input, output) {
        const revision = revisionOnScreen()
        await editInTurn({ renumbers: true }, () => api.addOutput(revision, mode, input, output, actionFor(undefined, output)))
      },

      async moveRow(mode, row, input, to) {
        const revision = revisionOnScreen()
        await editInTurn({ byRow: true, renumbers: true }, () => api.moveRow(revision, mode, row, input, to))
      },

      async setModeSetting(mode, name, value, onError) {
        const revision = revisionOnScreen()
        const view = await editInTurn({ renumbers: true }, () => api.setModeSetting(revision, mode, name, value), onError, {
          control: modeSettingControl(name),
        })
        return view !== undefined && view !== null
      },

      async removeModeSetting(mode, name) {
        const revision = revisionOnScreen()
        // By row: it removes the row on screen, and a second «Quitar» while the first is on its way is not sent.
        const view = await editInTurn({ byRow: true, renumbers: true }, async () => {
          const next = await api.removeModeSetting(revision, mode, name)
          // Removing is immediate (nothing asks first): the notice says what went and offers to put it back. Posted in its
          // turn, as soon as the core answers: it offers to undo this edit, not a later one (`edits`).
          const edit = edits
          warn('info', (t) => t.notices.removedSetting(prefLabel(t, modeSettingName(name) ?? name), mode), {
            forEdit: edit,
            action: { label: (t) => t.notices.undo, keys: UNDO_KEYS, run: () => void get().undo(edit) },
          })
          return next
        })
        return view !== undefined && view !== null
      },

      rowsMayMove: () => renumberingAhead > 0,

      isOnScreen: (view) => get().view === view,

      setSurface(surface) {
        set({ surface })
        try {
          localStorage.setItem(SURFACE_KEY, surface)
        } catch {
          // Not remembered: next time it opens on the visual view.
        }
      },

      openSheetAt(row, col) {
        get().setSurface('sheet')
        set({ sheetTarget: { kind: 'row', row, col: col ?? null, seq: ++sheetTargets } })
      },

      openSheetOfMode(mode) {
        get().setSurface('sheet')
        set({ sheetTarget: { kind: 'mode', mode, seq: ++sheetTargets } })
      },

      sheetTargetReached() {
        if (get().sheetTarget !== null) set({ sheetTarget: null })
      },

      async loadSheetVocabulary() {
        if (get().sheetVocabulary !== null || vocabularyAsked) return
        vocabularyAsked = true
        try {
          set({ sheetVocabulary: await api.sheetVocabulary() })
        } catch {
          // Without suggestions the cells still take any text; it is asked again the next time the sheet shows.
          vocabularyAsked = false
        }
      },

      async editSheet(op, onError, sent) {
        const revision = revisionOnScreen()
        const view = await editInTurn({ byRow: true, renumbers: sheetEditRenumbers(op) }, async () => {
          sent?.(get().view)
          const next = await api.editSheet(revision, op)
          if (op.type === 'delete_rows' && op.rows.length > 0) {
            // Deleting is immediate (nothing asks first): the notice says what went and offers to put it back. Posted in
            // its turn, as soon as the core answers: it offers to undo this edit, not a later one (`edits`).
            const edit = edits
            const count = op.rows.length
            warn('info', (t) => t.notices.deletedRows(count), {
              forEdit: edit,
              action: { label: (t) => t.notices.undo, keys: UNDO_KEYS, run: () => void get().undo(edit) },
            })
          }
          return next
        }, onError)
        // Not sent (`undefined`, and `editInTurn` has said so): an edit on its way is about to change the rows' numbers.
        return view ?? null
      },

      undo(onlyIf) {
        return stepHistory('undo', onlyIf)
      },

      redo(onlyIf) {
        return stepHistory('redo', onlyIf)
      },

      setAction: async (mode, output, action, onError) => {
        const revision = revisionOnScreen()
        const view = await editInTurn({}, () => api.setAction(revision, mode, output, action.trim() === '' ? null : action), onError)
        return (view ?? null) !== null
      },

      addMode: async (name, onError) => (await editInTurn({ renumbers: true }, () => api.addMode(name), onError)) ?? null,
      duplicateMode: async (mode, name, onError) => {
        const revision = revisionOnScreen()
        return (await editInTurn({ renumbers: true }, () => api.duplicateMode(revision, mode, name), onError)) ?? null
      },
      renameMode: async (mode, name, onError) => {
        const revision = revisionOnScreen()
        return (await editInTurn({}, () => api.renameMode(revision, mode, name), onError)) ?? null
      },
      removeMode: async (mode) => {
        const revision = revisionOnScreen()
        return (await editInTurn({ renumbers: true }, () => api.removeMode(revision, mode))) ?? null
      },

      schedulePref(name, value, scope = 'game') {
        const key = prefKey(name, scope)
        const has = prefs.get(key)
        if (has) {
          clearTimeout(has.timer)
          has.value = value
          has.timer = setTimeout(() => void sendPref(key, has), PREF_WAIT_MS)
          return has.promise
        }
        let resolve!: (r: PrefResult) => void
        const promise = new Promise<PrefResult>((r) => {
          resolve = r
        })
        const p: PendingPref = { name, scope, value, promise, resolve, timer: setTimeout(() => {}, 0) }
        clearTimeout(p.timer)
        p.timer = setTimeout(() => void sendPref(key, p), PREF_WAIT_MS)
        prefs.set(key, p)
        return promise
      },

      async flushPref(name, scope = 'game') {
        const key = prefKey(name, scope)
        const p = prefs.get(key)
        if (p) await sendPref(key, p)
        else {
          const inFlight = lastPrefSend.get(key)
          if (inFlight) await inFlight
        }
      },

      async resetPref(name, scope = 'game') {
        // What was waiting its turn in this setting and scope is thrown away: it was going to be removed anyway.
        const key = prefKey(name, scope)
        const pending = prefs.get(key)
        if (pending) {
          clearTimeout(pending.timer)
          pending.resolve({ kind: 'canceled' })
          prefs.delete(key)
        }
        // A send of this preference already out would otherwise land after the reset and set the value again.
        const inFlight = lastPrefSend.get(key)
        if (inFlight) await inFlight
        // A game value is an edit of the profile, in its turn: removing it takes its row out.
        const outcome = await inTurn({ renumbers: scope === 'game' }, async (): Promise<ResetResult> => {
          try {
            const before = get().view?.prefs.find((p) => p.name === name)
            const view = await api.resetPref(name, scope)
            set({ view })
            // No changes: there was nothing own to remove, and the preference is worth the same, comes from where it came from and warns of the same.
            const after = view.prefs.find((p) => p.name === name)
            const equal = before !== undefined && after !== undefined && JSON.stringify(before) === JSON.stringify(after)
            return equal ? { kind: 'no_changes' } : { kind: 'done' }
          } catch (e) {
            return { kind: 'error', text: () => errorText(e) }
          }
        })
        if (outcome!.kind !== 'error') await refreshChanges()
        return outcome!
      },

      async chooseSensitivityScope(scope) {
        await emptyPrefs()
        set({ sensitivityScope: scope })
      },

      async convertToXbox() {
        // It renames outputs, row by row: no row moves.
        const view = await inTurn({}, async () => {
          const v = await attempt(() => api.convertToXbox())
          if (v) set({ view: v, convertedReport: get().report !== null })
          return v
        })
        if (!view) return
        warn('success', (t) => t.notices.converted)
        await refreshChanges()
      },

      async loadAdvanced() {
        await advancedLoad()
      },

      registerField(id, empty) {
        if (empty) dirtyFields.set(id, empty)
        else dirtyFields.delete(id)
        const has = dirtyFields.size > 0
        if (has !== get().unappliedFields) set({ unappliedFields: has })
      },

      trackApply(command) {
        applications.add(command)
        const remove = () => applications.delete(command)
        command.then(remove, remove)
      },

      setAdvanced(key, value) {
        return advancedChange(() => api.setAdvanced(key, value))
      },

      resetKey(key) {
        return advancedChange(() => api.resetAdvanced({ key }))
      },

      async requestPs1TriggerPreset() {
        // The click that arrives here took the focus off a field with something typed: its command goes out at the same time, and without waiting for it the view
        // does not yet have that value (the preset would overwrite it without asking). It is decided with what has already returned.
        await emptyFields()
        const av = get().advanced
        if (!av) return
        if (av.trigger_preset_overwrites_values) {
          set({ dialog: { kind: 'triggerPreset' } })
          return
        }
        await changeAdvancedOrWarn(() => api.ps1TriggerPreset())
      },

      async confirmPs1TriggerPreset() {
        if (get().dialog?.kind !== 'triggerPreset') return
        set({ dialog: null })
        await changeAdvancedOrWarn(() => api.ps1TriggerPreset())
      },

      async requestReset(scope) {
        // Same as in the preset: the count of own values (and with it, whether to ask) has to include what was just typed.
        await emptyFields()
        const av = get().advanced
        if (!av) return
        const bad = keysWithProblem(av)
        const reset = async () => {
          await changeAdvancedOrWarn(() => api.resetAdvanced(scope))
        }
        if ('group' in scope) {
          const g = av.groups.find((x) => x.group.kind === scope.group.kind && (x.group.kind !== 'sensor' || (scope.group.kind === 'sensor' && x.group.n === scope.group.n)))
          const howMany = g ? groupOwnValues(g) : 0
          if (howMany === 0) {
            // With no own values there is nothing to lose; if there are rows that were not valid, they are removed without asking.
            if (g && groupProblems(g, bad) > 0) await reset()
            return
          }
          set({ dialog: { kind: 'reset', scope, own: howMany, group: g?.group ?? null } })
        } else if ('all' in scope) {
          const howMany = av.groups.reduce((n, g) => n + groupOwnValues(g), 0)
          // With no own values or invalid rows, there is nothing to remove.
          if (howMany === 0 && !av.has_own_values && av.problems.length === 0) return
          set({ dialog: { kind: 'reset', scope, own: howMany, group: null } })
        } else {
          await reset()
        }
      },

      async confirmReset() {
        const d = get().dialog
        if (d?.kind !== 'reset') return
        set({ dialog: null })
        await changeAdvancedOrWarn(() => api.resetAdvanced(d.scope))
      },

      async retryPcCopy() {
        if (get().retryingCopy) return
        set({ retryingCopy: true })
        try {
          const r = await attempt(() => api.retryPcCopy())
          if (r && r.kind !== 'done' && r.kind !== 'saved_without_pc_copy') {
            // It should not happen (there is nothing new to save): it is treated as one more save.
            await handleSaved(r)
            return
          }
          if (r?.kind === 'done') {
            set({ pcCopyStale: false, copyCause: null })
            warn('success', (t) => t.pcCopy.upToDate)
          } else if (r?.kind === 'saved_without_pc_copy') {
            set({ pcCopyStale: true, copyCause: r.cause ?? null })
            warn('error', (t) => t.pcCopy.stillOutOfDate)
          }
          // Also after an error: what is seen is what the core says now, not what there was before trying.
          const view = await attempt(() => api.view())
          if (view) set({ view })
          await Promise.all([refreshChanges(), advancedLoad()])
        } finally {
          set({ retryingCopy: false })
        }
      },

      async save() {
        // Neither twice in a row nor while discarding (the buttons are not disabled: see `ChangesBar`).
        if (get().saving || get().discarding) return
        await saveWith(false)
      },

      async saveOnPc() {
        // Like «Save»: neither twice in a row nor while discarding. The dialog closes first, so that closing it does not drop
        // the profile switch that waits on the save (`goBack`).
        if (get().saving || get().discarding) return
        if (get().dialog?.kind === 'noController') set({ dialog: null })
        await saveWith(false, true)
      },

      async confirmReplace() {
        const d = get().dialog
        set({ dialog: null })
        await saveWith(true, d?.kind === 'replace' && d.pcOnly === true)
      },

      async keepControllerValues() {
        // Neither at the same time as a save nor while discarding (the dialog closes on choosing, but a slow command must not be repeated).
        if (get().saving || get().discarding) return
        const d = get().dialog
        const confirmedReplacement = d?.kind === 'controllerPrefs' && d.replaceConfirmed
        set({ dialog: null })
        // An edit of the profile, in its turn (the save, after it, waits for the turns to end).
        const view = await inTurn({ renumbers: true }, async () => {
          const v = await attempt(() => api.keepControllerValues())
          // The controller's default values change what applies in this profile (also its advanced settings).
          if (v) set({ view: v })
          return v
        })
        if (!view) {
          afterSave = null
          return
        }
        await Promise.all([refreshChanges(), advancedLoad()])
        await saveWith(confirmedReplacement)
      },

      async discard() {
        // Neither twice in a row nor while saving. `discarding` is set BEFORE waiting for anything: a second click while
        // a field's command is still in flight already finds it set.
        if (get().discarding || get().saving) return
        set({ discarding: true })
        cancelPrefs()
        // A preference already out (its timer fired) cannot be canceled: it reaches the core before discarding, so the
        // discard throws it away too instead of the preference dirtying the profile afterwards.
        // (Only awaited when there is one: an `await` with nothing to wait for would still delay the discard by a turn.)
        if (inFlightPrefs.size > 0) await waitForInFlightPrefs()
        // A command from a field that went out on the click here (the click takes the focus off it) arrives before discarding.
        await waitForApplications()
        // In its turn: the edits already on their way reach the core first, and are thrown away with the rest.
        const view = await inTurn({ renumbers: true }, async () => {
          const v = await attempt(() => api.discard())
          if (v) set({ view: v })
          return v
        })
        set({ discarding: false })
        // `undefined`: it failed. `null`: there is no open profile, so there was nothing to throw away.
        if (view === undefined) return
        warn('info', (t) => t.notices.discarded)
        await Promise.all([refreshChanges(), advancedLoad()])
      },

      async requestDiscard() {
        // Neither at the same time as a save nor while discarding (like `discard`: the button is not disabled, and a second click does nothing).
        if (get().discarding || get().saving) return
        await waitForApplications()
        if (get().discarding || get().saving) return
        set({ dialog: { kind: 'discard' } })
      },

      async confirmDiscard() {
        if (get().dialog?.kind !== 'discard') return
        set({ dialog: null })
        await get().discard()
      },

      async tryOnController() {
        if (get().trying) return
        set({ trying: true })
        try {
          await emptyPrefs()
          const view = await attempt(() => api.tryOnController())
          if (!view) return
          // `base` does not change: testing changes no row, and what is saved is still the same.
          set({ view })
          await refreshChanges()
        } finally {
          set({ trying: false })
        }
      },

      async saveAndContinue() {
        afterSave = pending
        pending = null
        set({ dialog: null })
        await saveWith(false)
      },

      async discardAndContinue() {
        set({ dialog: null })
        await get().discard()
        if (!get().hasChanges) await proceed()
        else pending = null
      },

      goBack(kind) {
        if (kind && get().dialog?.kind !== kind) return
        pending = null
        afterSave = null
        set({ dialog: null })
      },

      async loadSlots() {
        await refreshSlots()
      },

      async updateFirmware(options = {}) {
        if (get().updatingFirmware) return
        let file: string | null = null
        if (options.fromFile) {
          file = (await attempt(() => dialogs.chooseFirmware())) ?? null
          if (!file) return
        }
        // Known before it starts: during the update the controller is `updating`, and after it, it is no longer on the old layout.
        const before = get().controller
        const of = before?.kind === 'connected' && before.firmware.migrates ? 'migration' : 'firmware'
        // Whatever the update does, nothing is said of the profiles until the core says where they are.
        set({ updatingFirmware: true, firmwareOutcome: null, profilesAfterUpdate: 'unknown' })
        try {
          const chosen = file
          const outcome = await attempt(
            () => api.updateFirmware(options.board ?? null, chosen),
            chosen ? { file: fileNoFolder(chosen) } : undefined,
          )
          if (outcome) set({ firmwareOutcome: outcome, firmwareOutcomeOf: of })
          // Any update may bring the controller back without its profiles (a move to the new layout, a firmware that cannot read
          // them): the core compares what it holds with the copy made first, and offers that copy if its store is empty.
          if (outcome) void refreshProfiles()
        } finally {
          set({ updatingFirmware: false })
        }
      },

      async cancelFirmwareUpdate() {
        await attempt(() => api.cancelFirmwareUpdate())
      },

      closeFirmwareOutcome() {
        set({ firmwareOutcome: null })
      },

      async updateLoader() {
        if (get().updatingFirmware) return
        set({ updatingFirmware: true, firmwareOutcome: null, profilesAfterUpdate: 'unknown' })
        try {
          const outcome = await attempt(() => api.updateLoader())
          if (outcome) set({ firmwareOutcome: outcome, firmwareOutcomeOf: 'loader' })
          if (outcome) void refreshProfiles()
        } finally {
          set({ updatingFirmware: false })
        }
      },

      async restoreProfiles() {
        const offer = get().restoreOffer
        if (!offer || get().restoringProfiles) return
        // Nothing is said of the profiles until the core says where they are (as during an update); an answer asked for
        // before the send is dropped.
        sendingBack = true
        lastOffer++
        set({ restoringProfiles: true, profilesAfterUpdate: 'unknown' })
        try {
          const sent = await attempt(() => api.restoreProfiles(offer.backup_dir))
          // 0: the core no longer offers that copy (another controller came, or it was already sent): nothing went. Sent, the
          // core reads the controller again and says they are kept once it holds them.
          if (sent !== undefined && sent > 0) {
            warn('success', (t) => t.firmware.restore.done(sent))
          } else if (sent === 0) {
            // Nothing failed: that copy had already gone back, or another controller came.
            warn('info', (t) => t.firmware.restore.nothing)
          }
          // Nothing sent: the core still has that copy to speak of as before.
          if (sent === undefined || sent === 0) sendingBack = false
        } finally {
          set({ restoringProfiles: false })
        }
        // Sent, it is no longer offered; if it failed (a busy controller), the core still offers it.
        await refreshProfiles()
      },

      dismissRestoreOffer() {
        forgetRestoreOffer()
      },

      async saveControllerLog() {
        if (get().savingControllerLog) return
        const t = texts()
        const path = await attempt(() =>
          dialogs.chooseTarget('txt', t.controller.log.fileName, { title: t.controller.log.fileTitle, filter: t.controller.log.fileFilter }),
        )
        if (!path) return
        set({ savingControllerLog: true })
        try {
          const entries = await attempt(() => api.saveControllerLog(path), { file: fileNoFolder(path) })
          if (entries !== undefined) {
            warn('success', (t) => t.controller.log.done(entries, path))
            note('info', `controller log saved to ${path} (${entries} entries)`)
          }
        } finally {
          set({ savingControllerLog: false })
        }
      },

      async assignSlot(file, n, confirm) {
        const r = await attempt(() => api.assignSlot(file, n, confirm))
        await refreshSlots()
        return r
      },

      slotsGesture(holdMs, direction) {
        return changeSlots(() => api.setGesture(holdMs, direction === 'sip' ? 'sip' : 'puff'))
      },

      async saveSlots(confirm = false) {
        const r = await attempt(() => api.saveSlots(confirm))
        // Saved, the controller's files are no longer the last update's copy: what is said of its profiles is asked again.
        await Promise.all([refreshSlots(), refreshController(), ...(r?.kind === 'done' ? [refreshProfiles()] : [])])
        if (r?.kind === 'done' && get().unsavedSlots) {
          // The core writes only what it can: a slot whose profile is not on the controller yet stays as the controller
          // has it (and pending in the app), and the command still says `done`. Saying «saved» would be false.
          const { slots, controller } = get()
          const fromController = controller?.kind === 'connected' ? controller.slots : null
          const pending = (slots?.slots ?? [])
            .filter((x, i) => x.file !== null && x.file.toLowerCase() !== (fromController?.slots[i]?.file ?? '').toLowerCase())
            .map((x) => fileName(x.file!))
          warn('info', (t) => t.slots.savedExceptNotOnController(pending))
        } else if (r?.kind === 'done') warn('success', (t) => t.slots.saved)
        else if (r?.kind === 'no_controller') set({ dialog: { kind: 'noController' } })
        return r
      },

      async discardSlots() {
        await changeSlots(() => api.discardSlots())
      },

      async activateSlot(n) {
        // The active slot comes from the controller's state: it is read now, without waiting for the `controller` event of the next poll.
        await attempt(() => api.activateSlot(n))
        await refreshController()
      },

      async saveToSlot(n) {
        const file = get().openProfile
        set({ slotRequest: null })
        if (file === null) {
          afterSave = null
          return
        }
        const r = await attempt(() => api.assignSlot(file, n, true))
        if (r === undefined) {
          afterSave = null
          await refreshSlots()
          return
        }
        await saveWith(false)
        // The assignment already changed the app's slots: they are requested again even if the save did not go through.
        await refreshSlots()
      },

      cancelSlotRequest() {
        // Already answered (choosing a slot closes it before the dialog reports it has closed): there is nothing to cancel, and the pending
        // «Save and continue» belongs to that save.
        if (get().slotRequest === null) return
        afterSave = null
        set({ slotRequest: null })
      },

      async zero() {
        const done = await attempt(async () => {
          await api.zero()
          return true
        })
        if (done) warn('success', (t) => t.notices.zeroDone)
      },

      async calibrateJoystick() {
        const done = await attempt(async () => {
          await api.calibrateJoystick()
          return true
        })
        if (done) warn('success', (t) => t.notices.calibrateDone)
      },

      async setLedBrightness(value, save) {
        let busy: unknown = null
        const done = await attempt(async () => {
          try {
            await api.setLedBrightness(value, save)
            return true
          } catch (e) {
            // Not at rest: the controller wrote nothing and keeps showing it. Said with its own words, not the raw rejection.
            if (!controllerBusy(e)) throw e
            busy = e
            return false
          }
        })
        if (busy !== null) {
          recordError(busy)
          warn('error', (t) => t.controller.ledBrightnessBusy)
          ledBusyNotice = get().notice?.id ?? null
        } else if (done && save && ledBusyNotice !== null) {
          // Saved now: the earlier «not saved» no longer applies (only that one: another notice stays).
          const old = ledBusyNotice
          ledBusyNotice = null
          set((s) => (s.notice?.id === old ? { notice: null } : {}))
        }
        // The controller's state travels with the next poll (about a second): it is read now, so the slider does not wait for it.
        const reads: Promise<unknown>[] = [refreshController()]
        // Saved, `prefs.csv` is no longer the last update's copy: what is said of the profiles is asked again.
        if (done && save) reads.push(refreshProfiles())
        if (done && save && get().view !== null) {
          // Saved, the brightness is the controller's `prefs.csv`, and the core rebuilt the open profile on it («LED
          // brightness» in «Sensitivity», from the controller, and any conflict). The view we hold does not know, and no
          // `controller` event will say it: the controller's state after the save is the one the preview already announced.
          const view = await attempt(() => api.view())
          if (view) set({ view })
          reads.push(refreshChanges(), advancedLoad())
        }
        await Promise.all(reads)
        return done === true
      },

      holdLedBrightness(flush) {
        // Its own entry each time: the same slider may hold it again (StrictMode mounts twice) before the last hold stops.
        const entry = () => flush()
        ledFlushes.add(entry)
        return () => void ledFlushes.delete(entry)
      },

      async reloadIfChanged() {
        // In its turn: the file read again may have other rows.
        const view = await inTurn({ renumbers: true }, async () => {
          const v = await attempt(() => api.reloadIfChanged())
          // Only reloads without changes: what was read is what is saved.
          if (v) set({ view: v, base: v })
          return v
        })
        if (!view) return
        warn('info', (t) => t.notices.reloaded)
        await refreshChanges()
      },

      async onCloseRequested() {
        // What was waiting its 150 ms (also a send already out) is sent, and what is typed in a field is applied,
        // before looking: otherwise it would be silently lost. And if with that there are changes, it asks as with
        // any other change. The same with the LED brightness: what waits for its 600 ms is saved, and what is on its way
        // returns, before the app closes.
        await Promise.all([emptyPrefs(), Promise.allSettled([...ledFlushes].map((flush) => flush()))])
        // Besides unsaved changes, closing with the PC copy behind asks (the last thing saved is only on the controller),
        // and so do unsaved slots. The core is asked again, since it is the one that knows.
        const [has] = await Promise.all([refreshChanges(), advancedLoad(), refreshSlots()])
        if (has === false && !get().pcCopyStale && !get().unsavedSlots) {
          await attempt(() => api.closeAndExit())
          return
        }
        set(has === false ? { dialog: { kind: 'close' } } : { hasChanges: true, dialog: { kind: 'close' } })
      },

      async listenForClose() {
        const leave = await api.listen('close_requested', () => {
          acknowledgeClose()
          void get().onCloseRequested()
        })
        acknowledgeClose()
        return leave
      },

      async closeAndExit() {
        cancelPrefs()
        set({ dialog: null })
        await attempt(() => api.closeAndExit())
      },

      closeNotice() {
        const next = errorShowing() ? behind : null
        behind = null
        const holds = next !== null && next.screen === get().screen && (next.forEdit === undefined || next.forEdit === edits)
        set({ notice: holds ? next : null })
      },

      inform(text, waits = false) {
        if (waits || !errorShowing()) warn('info', text)
      },
    }
  })
}

// --------------------------------------------------------------------------- React

export interface AppContextValue {
  store: StoreApi<AppState>
  telemetry: TelemetrySource
  platform: Platform
  /** The cards' covers, keyed by `coverKey` (logic/covers.ts), at most two at a time (see logic/loader.ts). */
  covers: Loader<string, string | null>
}

/** Everything the app needs, created once per window. */
export function createAppContext(platform: Platform, telemetry: TelemetrySource = createTelemetrySource()): AppContextValue {
  // The store and the cards share it: the store forgets a card's cover when it changes.
  const covers = createCoverLoader(platform.api)
  return { platform, telemetry, store: createAppStore(platform, telemetry, covers), covers }
}

export const AppContext = createContext<AppContextValue | null>(null)

function useAppContext(): AppContextValue {
  const c = useContext(AppContext)
  if (!c) throw new Error('falta AppContext')
  return c
}

/** A part of the state; the component repaints only if that part changes. */
export function useAppState<T>(selector: (e: AppState) => T): T {
  return useStore(useAppContext().store, selector)
}

export function useTelemetrySource(): TelemetrySource {
  return useAppContext().telemetry
}

/**
 * What a numeric field needs from the store: to note what it has typed and not applied, and the commands it sends.
 * `null` outside the app (a loose field in a test): then it notes nothing.
 */
export function useFieldRegistry(): { register: AppActions['registerField']; track: AppActions['trackApply'] } | null {
  const context = useContext(AppContext)
  return useMemo(() => {
    if (!context) return null
    const { registerField, trackApply } = context.store.getState()
    return { register: registerField, track: trackApply }
  }, [context])
}

export function usePlatform(): Platform {
  return useAppContext().platform
}

export function useCoverLoader(): Loader<string, string | null> {
  return useAppContext().covers
}
