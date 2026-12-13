// What sits behind the interface: the real core (Tauri) or the in-memory demo.

import type { Api } from './api'
import type { Dialogs } from './dialogs'
import type { FolderNotice } from './generated/FolderNotice'
import type { PrefConflict } from './generated/PrefConflict'
import type { ControllerState } from './generated/ControllerState'
import type { FolderOrigin } from './generated/FolderOrigin'
import type { PrefProblem } from './generated/PrefProblem'
import type { RescueReason } from './generated/RescueReason'

/**
 * What the controller stores in its flash, to see each case of «where the profile is» in the mock-up: another
 * game's profile, another version of this one, that of a game with a very long name, none, or this very one.
 */
export type SavedOption = 'other' | 'other_version' | 'long' | 'none' | 'this'

/** The mock-up panel's controls (demo only). */
export interface DemoControl {
  setState(kind: ControllerState['kind']): void
  /** What the window's X does while the UI listens: emits `close_requested` (always; the UI decides whether to ask). */
  simulateClose(): void
  /** The open profile's CSV changes «in Excel»: the next `reloadIfChanged` will see it. */
  simulateExcel(): void
  withSteam(): boolean
  setSteam(on: boolean): void
  /** Where the profiles folder comes from: `argument` or `environment` set it and the screen does not let it be changed. */
  setFolder(origin: FolderOrigin): void
  /**
   * What the core says about the stored folder choice (damaged settings, a path that is not valid, a
   * choice that is not used because `--profiles` takes precedence): shown in the folder section. `null` removes it.
   */
  setFolderNotice(notice: FolderNotice | null): void
  /**
   * The cable is cut halfway through a «Save»: the controller disappears. `arrived` says whether the save
   * actually happened; on reconnecting `after_reconnect` comes out with `did_save` or `did_not_save`.
   */
  cutSave(arrived: boolean): void
  /**
   * Changes what the controller has stored (as if it had been plugged in with something else): the open profile's view
   * says where it stands relative to it. With unsaved changes or while being tested, it always says «testing».
   */
  setSaved(what: SavedOption): void
  /**
   * The controller runs the built-in factory profile (`status.factory`): the open profile's view says so
   * in `controller_runs_factory_profile`. `false` by default; with no controller connected, the view always says `false`.
   */
  setControllerAtFactory(on: boolean): void
  /**
   * The active profile sets its LED brightness (a `brightness` row, `pct` %): the controller state says so in
   * `led_brightness.own`, and its event comes out. `null` removes it. With no controller it does nothing.
   */
  setLedBrightnessOwn(pct: number | null): void
  /**
   * Something is being tried on the controller without saving (a profile, or a slot switched from the app): the controller
   * state says `led_brightness.blocked` = `under_test`, its event comes out, and `setLedBrightness` is refused with
   * `under_test` without touching anything, as in the core. `false` by default.
   */
  setLedBrightnessUnderTest(on: boolean): void
  /**
   * The controller is not at rest: `setLedBrightness` with `save` shows the brightness but the `commit` is refused with
   * `busy` (the core's `link` error), so it stays shown, unsaved, until it is unplugged. `false` by default.
   */
  setControllerBusy(on: boolean): void
  /**
   * The controller's loader A (its rescue firmware). `null` puts it on the flash layout of before A (a 0.2.x firmware, no event
   * log): updating its firmware moves it to A's, comes back with its store empty and offers the copy back. A version older
   * than the mock-up's (`0.1.0`) makes the app offer A's update. The `controller` event comes out. `0.1.0` by default.
   */
  setLoader(version: string | null): void
  /** The next firmware update does not start: the controller stays in rescue mode with this reason. `null` removes it. */
  setNextUpdateInRescue(reason: RescueReason | null): void
  /** Why the loader A is in its rescue mode (`setState('rescue')` starts with `b_invalid`); in rescue mode, its event comes out. */
  setRescueReason(reason: RescueReason): void
  /**
   * The controller's firmware goes into BOOTSEL by itself (`firmware.automatic`). `false` = a firmware older than 0.2.0: the
   * update asks to plug it in holding BOOTSEL. `true` by default, and again after any update. Its event comes out.
   */
  setRestartsByItself(on: boolean): void
  /**
   * The PC profiles folder's copy is out of date relative to what the controller stores: the views say so in
   * `pc_copy_stale` and `save` returns `saved_without_pc_copy` instead of `done`. `false` by default.
   */
  setPcCopyStale(on: boolean): void
  /**
   * The open profile has this sensitivity preference's row wrong (`cell` is what it says, for example `abc`): the
   * view shows it in `problems` and the controller ignores it. `null` removes it. Resetting the preference in the game, or
   * writing a value to it, also removes it. With no open profile it does nothing.
   */
  setBadPrefRow(name: string, cell: string | null): void
  /**
   * The core warns about this preference with `problem` (in `PrefView.problems`) without it being a bad row: thresholds that
   * do not fit together (which value clashes with which and where each comes from). It is not removed by resetting or writing a value:
   * only with `null`. With no open profile it does nothing.
   */
  setPrefProblem(name: string, problem: PrefProblem | null): void
  /**
   * The open profile's outputs that have a PlayStation name go back to it, as in a profile that reached the folder without
   * being imported (the import converts them). It is what «Convert to Xbox names» is for. With no open profile it does nothing.
   */
  setPlayStationNames(): void
  /**
   * The controller has different sensitivity defaults than the ones changed in the open profile: `save` asks to
   * confirm (`needs_confirmation` with `replaces` = `prefs.csv` and `changes` in `name`, for example ««Hard threshold»: 50 on the
   * controller, 45 here») and only saves on confirming; `discard` and saving remove it. `null` removes it. With no open profile it does nothing.
   * If the controller also stores another game's profile, there are two questions in a row as in the core: first replacing that profile
   * and, once confirmed, `prefs.csv`; only the second confirmation saves, and each `save(false)` starts over.
   *
   * `names` are the conflicting preferences (QuadStick's names, for example `sip_puff_threshold`): «Keep the controller's»
   * (`Api.keepControllerValues`) returns them to what the controller has (the last saved in the mock-up) and leaves everything else
   * changed here. Without them, that command just marks the conflict as resolved.
   */
  setPrefsConflict(changes: readonly PrefConflict[] | null, names?: readonly string[]): void
  /**
   * The PC profiles folder cannot be written (or can be again): with it broken, saving returns
   * `saved_without_pc_copy`, and the next «Save» or retry, once it is fixed, brings it up to date. It removes the
   * stale-copy flag only when a retry succeeds.
   */
  setPcDiskFails(fails: boolean): void
  /**
   * The controller changes slot on its own (the side-tube gesture, the firmware's `slot` event): the `controller` event comes out with
   * the new active slot. Only with a controller that has slots; an empty slot does nothing (the controller skips it).
   */
  simulateSlotGesture(n: number): void
  /** The controller's 5 slots become occupied (the empty ones, with made-up profiles): the next «Save» asks which one is replaced. */
  fillSlots(): void
  /** Another PC stores other slots on the controller: the next «Save the slots» without confirming returns `needs_confirmation` (`slots.csv`). */
  changeControllerSlots(): void
}

export interface Platform {
  api: Api
  dialogs: Dialogs
  /** Demo only. */
  demo: DemoControl | null
  /** Puts the window title (Tauri only; without it, nothing is done). */
  setTitle?: (title: string) => Promise<void>
}

/** We are inside the Tauri window (not in a browser). */
export function inTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}
