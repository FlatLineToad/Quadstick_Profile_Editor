// THE SOURCE CATALOG: the interface texts in US English. Its shape is `Texts` (end of this file): every other language
// is a translation with `satisfies Texts`, so a key that is missing or left over, or a function with other parameters,
// does not compile. It was born as a translation of the Spanish catalog (`es.ts`) and became the source in task F2.2;
// until phase 7 the app still shows `es`.
//
// Rules, glossary and what is never translated: `README.md` in this folder. In short: sentence case, buttons start with
// a verb, no “please” and no “you”, “ ” quotes, a no-break space between number and unit, metric units, plurals with
// the language's plural rules (`f.plural`, from `../format.ts`). The CSV names, the Advanced keys and the protocol codes are data and stay as they are.
//
// Review status: reviewed on 2026-11-11 by Fable 5.2 (task E3, D-8), entry by entry against the Spanish catalog, the glossary
// and the rules, on the app of branch `rev05`. Not checked: screenshots at 3 text scales and a screen reader (NVDA),
// which need the catalog wired into the app (phase 2 onward).
// The entries of phase 5 (what the core sends as codes: `params`, `problems`, `errors.cause`, `errors.kind`…) were reviewed
// on 2026-11-11 by Fable 5.2, against `es.ts`, the glossary and the rules.
// Final review (phase 8, V4) on 2026-11-11 by Fable 5.2: the entries of phases 6 to 8 (`app.languageSelector`, `app.windowTitle`,
// `sensitivity.prefs`) and a pass over the whole catalog against `es.ts` for one name per concept, case, punctuation and plurals.
// Still not checked: screenshots at 3 text scales and a screen reader.

import type { FolderNotice } from '../../api/generated/FolderNotice'
import type { PrefsChain } from '../../api/generated/PrefsChain'
import type { ParamCode } from '../../api/generated/ParamCode'
import type { Direction } from '../../api/generated/Direction'
import type { Group } from '../../api/generated/Group'
import type { OpenedSheet } from '../../api/generated/OpenedSheet'
import type { RowField } from '../../api/generated/RowField'
import type { ActionReason } from '../../api/generated/ActionReason'
import type { NoteReason } from '../../api/generated/NoteReason'
import type { SettingReason } from '../../api/generated/SettingReason'
import type { AdvancedReason } from '../../api/generated/AdvancedReason'
import type { FolderReason } from '../../api/generated/FolderReason'
import type { LinkReason } from '../../api/generated/LinkReason'
import type { ControllerLogReason } from '../../api/generated/ControllerLogReason'
import type { RescueReason } from '../../api/generated/RescueReason'
import type { RowReason } from '../../api/generated/RowReason'
import type { ModeState } from '../../api/generated/ModeState'
import type { FunctionReason } from '../../api/generated/FunctionReason'
import type { ModeReason } from '../../api/generated/ModeReason'
import type { GridReason } from '../../api/generated/GridReason'
import type { ProfileDataReason } from '../../api/generated/ProfileDataReason'
import type { UnreadableReason } from '../../api/generated/UnreadableReason'
import type { OrderReason } from '../../api/generated/OrderReason'
import type { InternalReason } from '../../api/generated/InternalReason'
import type { SlotsReason } from '../../api/generated/SlotsReason'
import type { PrefsReason } from '../../api/generated/PrefsReason'
import type { PrefName } from '../../api/generated/PrefName'
import type { PrefOrigin } from '../../api/generated/PrefOrigin'
import type { FrameReason } from '../../api/generated/FrameReason'
import type { Problem } from '../../api/generated/Problem'
import type { Finding } from '../../api/generated/Finding'
import type { CoreErrorKind } from '../../api/generated/CoreErrorKind'
import type { Threshold } from '../../api/generated/Threshold'
import type { SeenAs } from '../../api/generated/SeenAs'
import type { FirmwareReason } from '../../api/generated/FirmwareReason'
import type { UpdateStep } from '../../api/generated/UpdateStep'
import type { UpdateFailure } from '../../api/generated/UpdateFailure'
import { createFormatters } from '../format'

/** The name of the section where the profiles folder is chosen: it appears in the menu, in its title and in the messages that point there. */
const IMPORT_AND_EXPORT = 'Import and export'

/** The «no open profile» state, worded the same in the header, the Editor and Advanced. */
const NO_PROFILE_TITLE = 'No profile open'
const NO_PROFILE_HINT = 'Choose a game, create a profile with no game or import one.'

/** The three origins of a value (glossary §2.3 of `README.md`). */
const FROM_THIS_GAME = 'From this game'
const FROM_CONTROLLER = 'From the controller'
const FACTORY = 'Factory'

/** How the app sees a sheet that the controller reads as preferences (`problems.device_prefs_sheet_only`), by the core's `SeenAs`. */
const SEEN_AS: Record<SeenAs, string> = {
  mode: 'which here shows as a mode',
  other_sheet: 'which here shows as another sheet',
  not_a_sheet: 'which here isn’t a sheet',
}
/** The sheet that the controller opens on a row, by the core's `OpenedSheet`. */
const SHEET: Record<OpenedSheet, string> = { preferences: 'a preferences sheet', infrared: 'an infrared sheet', other_mode: 'another mode' }
/** What the controller does when it doesn't find mode 1 where the app sees it: another sheet's row, or the factory profile. */
const consequence = (other: number | null): string =>
  other === null ? 'the controller doesn’t use this profile and runs the factory one' : `the controller runs the sheet on row ${other}, which isn’t the one that shows here`
/** What happens when the controller numbers the modes differently from the app (`problems.mode_numbering`). */
const DIFFERENT_MODE = 'a row that changes mode would take the controller to a different mode from the one that shows'
/** What the import report adds after a workbook limit. */
const SPLIT_HINT = 'The Excel file can be split into smaller profiles.'

/** Sip or puff in running text, by the core's `Direccion`. */
const DIRECTION: Record<Direction, string> = { puff: 'puff', sip: 'sip' }

/** «left tube» (in running text) of the board's sensor `n`: PS1 the left, PS2 the center, PS3 the right, PS4 the side one. */
const tubeOf = (n: number): string => `${['left', 'center', 'right', 'side'][n - 1] ?? ''} tube`.trim()

/** The thresholds of a chain, by the core's `Threshold`, on their own (after “below the”). */
const THRESHOLD: Record<Threshold, string> = { release: 'release threshold', soft: 'soft threshold', hard: 'hard threshold', maximum: 'maximum' }
/** Which chain of the sensitivity preferences, by the core's `PrefsChain`. */
const CHAIN: Record<PrefsChain, string> = { general: 'sip and puff', sip: 'sip', puff: 'puff' }
/** Why the soft threshold can't go lower: what follows the colon. */
const HALF_OF_SOFT = 'the release threshold is half the soft one and needs a margin of one point below it'
/**
 * A threshold with whose it is, the level first as in the labels (glossary: “soft sip”): “soft sip threshold”,
 * “sip release threshold”, “sip maximum”; for the shared chain, “soft threshold for sip and puff”.
 */
const thresholdOf = (u: Threshold, who: string, shared: boolean): string =>
  shared
    ? `${THRESHOLD[u] ?? u} for ${who}`
    : u === 'soft' || u === 'hard'
      ? `${u} ${who} threshold`
      : u === 'release'
        ? `${who} release threshold`
        : `${who} ${THRESHOLD[u] ?? u}`

/** The name of a preference and, if it has a row of its own on the screen, the help under it (`sensitivity.prefs`). */
type Pref = { name: string; help?: string }

/** The formatters of this catalog's language (plurals and case): `Intl` only lives in `../format.ts`. */
const f = createFormatters('en-US')
/** Whether `n` takes the singular form in English. */
const isOne = (n: number): boolean => f.plural(n, { one: true, other: false })

/** The buttons of a list, quoted: “A”, “B” and “X”. */
const listOf = (items: readonly string[]): string => {
  const q = items.map((x) => `“${x}”`)
  return q.length < 2 ? q.join('') : `${q.slice(0, -1).join(', ')} and ${q[q.length - 1]}`
}

/** The text with its first letter in upper case («left» → «Left»). */
const capitalize = (s: string): string => f.uppercase(s.charAt(0)) + s.slice(1)

/** The text with its first letter in lower case, for running text, unless it starts an acronym («LED brightness» stays). */
const uncapitalize = (s: string): string => (/^\p{Lu}{2}/u.test(s) ? s : f.lowercase(s.charAt(0)) + s.slice(1))

export const en = {
  app: {
    name: 'Quadstick Profile Editor',
    // The window title, by the core's `controller_mode`: it says when the controller isn’t a real one.
    windowTitle: (mode: 'real' | 'simulated' | 'silent'): string =>
      mode === 'simulated' ? 'Quadstick Profile Editor (simulated controller)' : mode === 'silent' ? 'Quadstick Profile Editor (test controller that doesn’t respond)' : 'Quadstick Profile Editor',
    /** The language selector, under the name in the sidebar (plan §3.3). */
    languageSelector: {
      /** Its accessible name: the same in every language, so it can be found in a language one does not read. */
      label: 'Language · Idioma',
      /** Said by the screen reader after changing, already in the new language. */
      changed: (name: string): string => `Interface language: ${name}`,
      notSaved: 'The language changed, but it couldn’t be saved for next time.',
    },
  },

  nav: {
    title: 'Sections',
    controller: 'Controller',
    games: 'Games',
    editor: 'Editor',
    advanced: 'Advanced',
    skipToContent: 'Skip to content',
  },

  shortStatus: {
    searching: 'No controller',
    connected: 'Controller connected',
    bench_firmware: 'Controller needs an update',
    incompatible: 'Incompatible controller',
    original_quadstick: 'Original QuadStick',
    bootloader: 'Controller waiting for its firmware',
    rescue: 'Controller in rescue mode',
    updating: 'Updating the firmware',
    error: 'No connection to the controller',
  },

  controllerNotice: {
    searching: {
      title: 'No controller connected',
      text: 'Plug it in over USB and the app will find it automatically.',
    },
    bench_firmware: {
      title: 'This controller has the test firmware and needs an update',
      text: 'Until then, the app can’t send or save anything to it. Profiles can still be edited and exported.',
    },
    incompatible: {
      title: 'This controller and the app can’t work together',
      text: 'Their versions don’t match: update the app or the controller. Until then, the app won’t send it anything.',
    },
    // An original QuadStick plugged in, and none of ours (`ControllerState.original_quadstick`): recognised by its USB
    // id, never configured.
    original_quadstick: {
      title: 'This is an original QuadStick',
      text: 'This app doesn’t configure it, so it won’t send or save anything to it. Profiles can still be edited and exported.',
    },
    // No controller port, but its BOOTSEL drive (`ControllerState.bootloader`): an update whose firmware does not start, three
    // crashes in a row, or held while plugging it in. BOOTSEL is the name printed on the board: not translated.
    bootloader: {
      title: 'A controller is waiting for its firmware',
      text: 'Install it in “Controller”. Until then, the app can’t send or save anything to it.',
    },
    // The rescue mode of the loader A (`ControllerState.rescue`): its firmware doesn’t start, or it was asked to stay
    // there. “Controller” says why (`firmware.rescueMode`) and offers to update it. What becomes of its profiles comes
    // after it, apart (`firmware.profilesKept` / `profilesCopied`), as for `bootloader`: a migration may have left them behind.
    rescue: {
      title: 'The controller is in rescue mode',
      text: 'Update its firmware in “Controller”. Until then, the app can’t send or save anything to it.',
    },
    updating: {
      title: 'Updating the controller’s firmware',
      text: 'Don’t unplug the controller until it finishes. It takes about a minute.',
    },
    error: {
      title: 'Can’t connect to the controller',
      text: 'The app keeps trying automatically. If that doesn’t fix it, unplug the controller and plug it back in.',
    },
    protocolDetails: (proto: number) => `Controller protocol version: ${proto}`,
    usbDetails: (id: string) => `USB identifier: ${id}`,
    details: (text: string) => `Details: ${text}`,
    // Why the connection failed when it isn’t the link’s fault (`ErrorCause` of `ControllerState.error`); the link’s own
    // causes use `errors.cause.link` and `errors.cause.frame`.
    causes: {
      search_failed_retrying: 'the search for the controller failed; the app will try again',
      port_busy: (port: string) =>
        `the controller is plugged in (${port}), but another program has its port open: close the test web page, the serial monitor or the program using it`,
    },
  },

  technicalDetails: 'Technical details',

  changesBar: {
    region: 'Profile status',
    noProfile: NO_PROFILE_TITLE,
    noProfileText: NO_PROFILE_HINT,
    includesAdvanced: 'includes advanced settings',
    saved: 'All saved',
    savedOnPc: 'Saved on the PC',
    controller: {
      noController: 'No controller connected.',
      none: 'The controller has no saved profile.',
      other: (name: string) => `The controller has the profile “${name}” saved.`,
      otherVersion: 'The controller has a different version of this profile saved.',
    },
    pcCopy: 'Saved on the controller, PC copy missing',
    pending: 'Unsaved changes',
    pendingWithController:
      'They’re already being tried on the controller. “Save” makes them permanent; “Discard” goes back to the last saved state.',
    pendingWithoutController: 'Without the controller they can’t be tried or saved on it. “Save” offers to keep them on the PC.',
    // Without the controller and only the controller values changed: they live on the controller, not in the profile.
    pendingControllerValuesWithoutController: 'They’re controller values: they’re only saved on the controller, with it connected.',
    save: 'Save',
    saving: 'Saving…',
    discard: 'Discard',
    discarding: 'Discarding…',
  },

  onController: {
    trying: 'This profile is being tried on the controller (not saved).',
    saved: 'This profile is saved on the controller.',
    otherVersion: (name: string) =>
      `The controller has a different version of “${name}” saved. What lights up in the drawing is that version.`,
    other: (name: string) =>
      `The controller is using the profile “${name}” (the one it has saved), not this one. What lights up in the drawing is that profile.`,
    none:
      'The controller has no saved profile and uses the factory one. What lights up in the drawing isn’t this profile.',
    noSlot:
      'This profile isn’t in any controller slot. When saved, it goes to the first free slot; what lights up in the drawing is the profile in the active slot.',
    try: 'Try this profile on the controller',
    tryInProgress: 'Trying…',
  },

  slots: {
    saved: 'Slots saved on the controller.',
    /** After «Save the slots»: the slots of profiles the controller does not have yet stay unsaved (`names`, their names). */
    savedExceptNotOnController: (names: string[]): string => {
      const cited = names.map((n) => `“${n}”`)
      const list = cited.length < 2 ? (cited[0] ?? '') : `${cited.slice(0, -1).join(', ')} and ${cited[cited.length - 1]}`
      if (cited.length === 0) return 'Some slots stay unsaved: their profiles aren’t on the controller yet. Open each one and save it.'
      return isOne(cited.length)
        ? `${list} isn’t on the controller yet, so its slot stays unsaved. Open that profile and save it.`
        : `${list} aren’t on the controller yet, so their slots stay unsaved. Open each profile and save it.`
    },
    optionWithFile: (name: string, file: string) => `“${name}” (${file})`,
    noSlot: 'No slot',
    emptyChip: '—',
    pending: 'There are unsaved changes to the controller slots.',
    save: 'Save the slots to the controller',
    saving: 'Saving…',
    discard: 'Discard the slot changes',
    discarding: 'Discarding…',
    changedOnController: {
      title: 'The controller slots have changed',
      text:
        'What the controller stores in its slots was changed from another PC. Saving the slots from here replaces the ones on the controller.',
      goBack: 'Go back',
      replace: 'Save and replace',
    },
    needsSlot: {
      title: 'All 5 controller slots are taken',
      text: (name: string) =>
        `To save “${name}” to the controller, its profile has to replace another one. The profile that leaves the controller stays on the PC.`,
      replace: (n: number, name: string) => `Replace slot ${n}: ${name}`,
      goBack: 'Go back without saving',
    },
    /** The «On the controller» row of Games: one tile per slot, with a small menu to choose its profile. */
    controller: {
      title: 'On the controller',
      text:
        'The controller stores up to 5 profiles, one per slot. When it switches to a slot, the LED with that number lights up yellow.',
      slot: (n: number) => `Slot ${n}`,
      free: 'Free',
      slotProfile: (n: number) => `Profile in slot ${n}`,
      nowIn: (n: number) => `now in slot ${n}`,
      unsaved: 'Not saved',
      active: 'In use',
      try: 'Try on the controller',
      offline: 'Connect the controller to choose which profile goes in each slot.',
      noSlots: 'This controller’s firmware stores a single profile, with no slots.',
      notReady: 'Slots can be chosen once the controller is ready.',
    },
    editor: {
      choose: 'Change slot in Games',
    },
    bar: {
      region: 'Active controller slot',
      active: (n: number) => `Active controller slot: ${n}`,
    },
    gesture: {
      title: 'Profile switch with the side tube',
      explanation: (direction: 'puff' | 'sip') =>
        `To switch profiles without the PC: ${direction === 'puff' ? 'a hard puff' : 'a hard sip'} on the side tube (PS4), held for the time set here, moves to the next slot with a profile. The LED with the slot number lights up yellow. It only moves forward: after slot 5 it goes back to 1, and empty slots are skipped.`,
      time: 'How long to hold it',
      timeShort: 'Time',
      /** The accessible name of the compact field: it starts with its visible label (`timeShort`, WCAG 2.5.3). */
      timeCompactName: 'Time: how long to hold it',
      timeHelp: 'It must be longer than the time any sip or puff, soft or hard, has to be held in the profiles.',
      unit: 'ms',
      tooShort: (ms: number) => `${ms} ms is too short: the minimum is 500 ms.`,
      tooLong: (ms: number) => `${ms} ms is too long: the maximum is 5000 ms.`,
      direction: 'Gesture',
      puff: 'Hard puff',
      sip: 'Hard sip',
    },
  },

  field: {
    empty: 'Enter a number.',
    notANumber: (text: string) => `“${text}” isn’t a number: use digits, with a decimal comma or point.`,
    notAWholeNumber: (text: string) => `“${text}” isn’t a whole number: no decimals here.`,
    range: (min: string, max: string, unit: string) =>
      unit === '' ? `From ${min} to ${max}` : `From ${min} to ${max} ${unit}`,
    // A typed value outside what the control takes (the LED brightness checks it before sending anything).
    outOfRange: (min: string, max: string, unit: string) =>
      unit === '' ? `It has to be from ${min} to ${max}.` : `It has to be from ${min} to ${max} ${unit}.`,
    // The «−» and «+» beside a field (on «Avanzado»), with what it changes in lower case: “Lower soft puff threshold…”.
    lower: (what: string) => `Lower ${what}`,
    raise: (what: string) => `Raise ${what}`,
  },

  pcCopy: {
    title: 'Saved on the controller, PC copy missing',
    text:
      'The last save is on the controller, but it couldn’t be copied to this PC’s profiles folder. The copy is tried again on saving, when the controller reconnects and when the app closes.',
    reason: (reason: string) => `Reason: ${reason}`,
    retry: 'Retry the copy',
    retrying: 'Retrying…',
    withChanges:
      'Saving the current changes also tries again; if they belong to another profile, the copy has to be brought up to date first.',
    upToDate: 'The PC copy is up to date with the controller again.',
    stillOutOfDate: 'It still can’t be copied to the PC. The reason is in the notice above.',
  },

  factory: {
    title: 'The controller is using the factory profile',
    text:
      'It isn’t any game’s profile: while a game’s profile is being edited, the changes aren’t tried live, because the controller isn’t running that profile. The controller leaves the factory profile as soon as a profile is tried or saved on it.',
  },

  log: {
    title: 'Log',
    show: 'Show the log',
    hide: 'Hide the log',
    empty: 'Nothing has happened yet.',
    level: {
      info: 'Information',
      warn: 'Warning',
      error: 'Error',
    } as Record<string, string>,
  },

  diagnostics: {
    button: 'Diagnostics report',
    help: 'Saves to a file what’s needed to ask for help. It isn’t sent anywhere.',
    done: (path: string) => `Diagnostics report saved to ${path}`,
    fileName: 'diagnostics',
  },

  // The dialog of the sidebar with the notice of the third-party code the app carries (MIT asks for it in every copy).
  credits: {
    button: 'Credits and licenses',
    title: 'Credits and licenses',
    statement: 'All the application’s code is GPL-3.0-or-later; the libraries it uses and some images keep their license and author.',
    app: 'The app is free software under the GNU General Public License, version 3 or any later version, which allows sharing and changing it on its terms. This is its notice, and below it the license:',
    close: 'Close',
    iconsTitle: 'Icons',
    icons: 'The D-pad icons in “Controller” are by Mustofa Bayu, from Noun Project, which asks for this attribution:',
    firmwareTitle: 'Controller firmware',
    firmware:
      'The app carries the controller’s firmware, to install it when the firmware is updated. It is a separate program, free software under the GNU General Public License, version 3 or any later version, which allows sharing and changing it on its terms. This is its notice, and below it the license:',
    firmwareOthers: (count: number) =>
      `The firmware carries in turn ${count} open-source libraries, each one under its license. These are their texts:`,
    othersTitle: 'Other libraries',
    others: (count: number) =>
      `The app also carries ${count} open-source libraries, each one under its license. These are their texts:`,
    source: (place: string) => `Source code: ${place}`,
  },

  notices: {
    close: 'Close the notice',
    saved: (name: string) => `“${name}” is saved on the controller.`,
    savedWithAdvanced: (name: string) => `“${name}” and its advanced settings are saved on the controller.`,
    // «Save on the PC», without the controller.
    savedOnPc: (name: string) => `“${name}” is saved on the PC.`,
    savedOnPcWithAdvanced: (name: string) => `“${name}” and its advanced settings are saved on the PC.`,
    controllerValuesPending: 'The controller values that were changed are still unsaved: they’re saved on the controller, with it connected.',
    discarded: 'Changes discarded: the controller is back to the last saved state.',
    reloaded: 'The profile changed outside the app and was reloaded.',
    didSave: 'The interrupted save did go through: the profile is saved.',
    didNotSave: 'The interrupted save didn’t reach the controller. The changes are still unsaved.',
    // `reason` comes from the core capitalized and without a final period.
    saveRefused: (reason: string) => `Nothing was saved. ${reason}. Change one of the conflicting values and save again.`,
    zeroDone: 'Done: the controller takes the current pressure as zero.',
    calibrateDone: 'Done: the controller takes the current position as the joystick center.',
    converted: 'Done: the PlayStation outputs now have their Xbox names.',
    // A gesture's assignment was removed (`Quitar`); the notice offers to undo it.
    removed: (gesture: string, output: string) => `Removed “${gesture}” from ${output}.`,
    // A setting was removed from a mode’s «Only in this mode» block; the notice offers to undo it.
    removedSetting: (setting: string, mode: number) => `Removed “${setting}” from mode ${mode}.`,
    // Rows deleted from the CSV sheet («Delete rows»); the notice offers to undo it.
    deletedRows: (count: number) => f.plural(count, { one: 'Deleted 1 row.', other: `Deleted ${count} rows.` }),
    undo: 'Undo',
    redo: 'Redo',
    undone: 'The last change was undone.',
    redone: 'The undone change was redone.',
    nothingToUndo: 'There’s no change to undo.',
    nothingToRedo: 'There’s no change to redo.',
  },

  errors: {
    screenTitle: 'Something went wrong on this screen',
    screenText: 'The app ran into a problem and can’t show this screen. Nothing saved on the controller or the PC is lost.',
    startupTitle: 'The app couldn’t start',
    reload: 'Reload',
    details: (text: string) => `Details: ${text}`,
    noDemo: 'This version only works inside the Quadstick Profile Editor app.',
    listenFailed:
      'The app isn’t receiving notices from the controller, so the screen won’t update by itself. Close the app and open it again.',
    unknown:
      'Something went wrong and the app doesn’t know what. Try again; if it keeps happening, save a diagnostics report.',
    cause: {
      ioAlreadyExists: (file: string | null) =>
        file === null
          ? `The profiles folder can’t be used: there’s a file at that path instead of a folder. Choose another folder in “${IMPORT_AND_EXPORT}”, at the bottom of “Games”.`
          : `“${file}” can’t be used: there’s already another file or folder with that name. Choose another name or another folder.`,
      ioNotFound: (file: string | null) =>
        file === null
          ? `The profiles folder can’t be found. It may have been moved or deleted: choose another one in “${IMPORT_AND_EXPORT}”, at the bottom of “Games”.`
          : `“${file}” can’t be found. It may have been moved or deleted: go back to Games to see what’s there.`,
      ioNoPermission: (file: string | null) =>
        file === null
          ? `The system doesn’t allow access to the profiles folder: permission is missing. Choose another folder in “${IMPORT_AND_EXPORT}”, at the bottom of “Games”.`
          : `The system doesn’t allow access to “${file}”: permission is missing. Choose another folder or change its permissions.`,
      ioOther: (file: string | null) =>
        file === null
          ? `The profiles folder couldn’t be read or written. Check that it exists and that there’s space on the disk, or choose another one in “${IMPORT_AND_EXPORT}”, at the bottom of “Games”. The details are in the log.`
          : `“${file}” couldn’t be read or written. Check that it exists, that it isn’t protected and that there’s space on the disk. The details are in the log.`,
      // The PC copy of another profile is still behind what the controller holds: it has to be fixed before saving this one.
      pc_copy_outdated: (file: string) =>
        `The PC doesn’t have the latest version of ${file}, which the controller already has: this has to be fixed before saving another profile. Press “Retry the copy” in the notice above; if it keeps failing, close whatever has that file open.`,
      notAProfile: (file: string) =>
        `“${file}” can’t be opened: the profile, or the settings the controller stores, can’t be used. The file may be empty, damaged or from another program. Import the original again or choose another profile; the details are in the log.`,
      notText: (file: string | null) =>
        `${file === null ? 'The file' : `“${file}”`} isn’t text, so it can’t be a profile. It may be damaged: import the original again.`,
      tooLarge: (file: string | null, maxKib: number) =>
        `${file === null ? 'The file' : `“${file}”`} is too large to be a profile (over ${maxKib} KiB). Check that it’s the right file.`,
      xlsx: (file: string | null) =>
        `The Excel workbook${file === null ? '' : ` “${file}”`} couldn’t be used. Open it in Excel, save it as .csv and try again.`,
      outOfRange: (value: number, label: string | null, min: number, max: number, unit: string) =>
        `${value} isn’t valid${label === null ? '' : ` for “${label}”`}: it must be between ${min} and ${max}${unit}.`,
      gameNotFound: (appid: number) => `game ${appid} isn’t among the Steam games installed on this PC`,
      // Why the profiles folder can’t be used or changed (`FolderReason`). The operating system’s text stays in the log.
      folder: {
        bad_chars: 'the path has characters the app can’t save',
        none_chosen: 'no folder was chosen',
        network_path: 'network folders (\\\\server\\folder) aren’t supported yet: choose a folder on one of the PC’s drives',
        not_absolute: 'the path must be complete, starting with the drive letter (for example, C:\\Profiles)',
        colon_misplaced: 'the path has a “:” where it can’t go (it’s only used right after the drive letter)',
        not_a_folder: (path: string) => `${path} isn’t a folder`,
        inside_backups: 'that folder can’t be inside the app’s backup folder',
        not_writable: 'the app can’t write to that folder; the details are in the log',
        fixed_by_installer: 'the profiles folder was set by whoever installed the app: it can’t be changed from here',
        pending_save_unknown:
          'a save was interrupted and it isn’t known yet whether the controller completed it. To change the folder, first connect the controller (the app then checks) or close the app and open it again (the app then forgets the interrupted save); if not, the profile could end up in the new folder',
        pc_copy_outdated: (file: string | null) =>
          `the PC copy of ${file ?? 'what was saved last'} is out of date: the controller has it, but it couldn’t be written to the current profiles folder. Fix that folder and try again, or close the app and open it again (what’s on the controller is kept, but the app forgets this copy); if the folder were changed now, the copy would end up in the new one`,
      } satisfies Record<FolderReason['code'], unknown>,
      // Why a slot datum isn’t valid (`SlotsReason`).
      slots: {
        file_not_slot_name: (file: string, max: number) =>
          `“${file}” can’t go in a slot: the name must be valid for the controller (up to ${max} characters: letters without accents, digits, “_”, “.” or “-”, ending in .csv, and not one of the names the controller reserves for its files)`,
        slot_out_of_range: (n: number, max: number) => `slot ${n} doesn’t exist: the controller has slots 1 to ${max}`,
        hold_out_of_range: (value: number, min: number, max: number) =>
          `${value} ms isn’t valid for the gesture: it must be between ${min} and ${max} ms`,
        unknown_on_controller: (file: string) =>
          `the app doesn’t know what the controller has stored for ${file}, so it isn’t removed from the controller. Unplug the controller and plug it back in so the app can read it`,
      } satisfies Record<SlotsReason['code'], unknown>,
      // Why a profile or the controller settings can't be used (`UnreadableReason`), when there is no profile to name.
      unreadable: {
        not_quadstick_profile: 'it isn’t a QuadStick profile: it has no “Profile” sheet',
        profile_without_profile_sheet: 'the profile has no “Profile” sheet',
        file_without_profile_sheet: 'the file has no QuadStick “Profile” sheet',
        no_preferences_sheet: 'the “Preferences” sheet is missing',
        preferences_sheet_not_added: 'the “Preferences” sheet couldn’t be added to the profile',
        prefs_not_quadstick: 'the controller preferences aren’t a QuadStick sensitivity file: the “Preferences” sheet is missing',
        // `reasons`, the reasons already written (`prefsReasons`), joined.
        prefs_unusable: (reasons: string) => reasons,
      } satisfies Record<UnreadableReason['code'], unknown>,
      // Only .csv and .xlsx can be imported (`extension`, empty if the file has none).
      unsupportedFormat: (extension: string) =>
        extension === '' ? 'the file has no extension; a .csv or .xlsx file is needed' : `.${extension} files can’t be imported; a .csv or .xlsx file is needed`,
      invalidProfileName: (name: string) =>
        `“${name}” isn’t valid as a profile name for the controller (up to 31 characters: letters without accents, digits, “_”, “.” or “-”, ending in .csv)`,
      invalidInput: (input: string) => `“${input}” isn’t one of this controller’s inputs`,
      invalidOutput: (output: string) => `“${output}” isn’t one of this controller’s outputs`,
      unknownSetting: (name: string) => `“${name}” isn’t a setting that can be changed from here`,
      // Why an action name can't be set (`ActionReason`).
      action: {
        invalid_name: (name: string) => `“${name}” isn’t valid as an action name (up to 40 characters, and it can’t be the name of an output)`,
        name_taken: (name: string) => `there’s already another action called “${name}” with a different output`,
        could_not_set: (name: string) => `“${name}” couldn’t be set as the action name`,
        no_gesture: (name: string) => `“${name}” can’t be set: no gesture of this mode triggers that button`,
      } satisfies Record<ActionReason['code'], unknown>,
      // Why a row's note can't be set (`NoteReason`).
      note: {
        no_row: 'that gesture has no row in this mode: choose what it does first, then write its note',
        line_break: 'a note has to fit on one line: remove the line breaks',
        too_long: (fits: number) =>
          `the note is too long for the controller: this row has room for ${fits} bytes (an accented letter takes 2, and commas and quotes take extra)`,
      } satisfies Record<NoteReason['code'], unknown>,
      // Why an output function can't be set (`FunctionReason`).
      function: {
        invalid_function: (cell: string) =>
          `“${cell}” isn’t valid as a function: the name isn’t one of this controller’s, or a parameter isn’t a whole number within its range`,
        no_output: 'that input has no output: choose what it does first',
      } satisfies Record<FunctionReason['code'], unknown>,
      // Why an operation on a profile's modes can't be done (`ModeReason`).
      mode: {
        not_found: (mode: number) => `Mode ${mode} doesn’t exist in this profile.`,
        too_many: (max: number) => `A profile can have ${max} modes at most.`,
        only_one: 'A profile needs at least one mode.',
        invalid_name: 'Mode names can be up to 40 characters, with no line breaks.',
        could_not_change: (mode: number) => `Mode ${mode} couldn’t be changed.`,
      } satisfies Record<ModeReason['code'], unknown>,
      // A change that would leave the thresholds a mode sets unusable together with the profile’s (`mode_order`).
      // `detail` is which values clash (`sensitivity.problems`), lowercase and without a period.
      mode_order: (mode: number, detail: string) =>
        `That would leave the thresholds of mode ${mode} unusable together with the profile’s: ${detail}. Nothing was changed: change that mode’s values first.`,
      // Why an edit of the sheet view can’t be done (`GridReason`); nothing is changed. `column` and `cell` arrive
      // as the sheet names them (“M”, “A3”).
      grid: {
        no_such_row: (row: number) =>
          `Row ${row} isn’t in the profile anymore, so nothing was changed. Check the sheet and try again.`,
        row_moved: (row: number) =>
          `Row ${row} isn’t that gesture’s row anymore, so nothing was changed. Check the sheet and try again.`,
        no_such_column: (column: string) => `Column ${column} can’t be edited: the sheet goes from A to L. Nothing was changed.`,
        protected_cell: (cell: string) =>
          `Cell ${cell} holds the profile’s file name, which the app takes care of: it can’t be changed, and its row can’t be deleted or moved. Nothing was changed.`,
        already_there: (row: number) => `That gesture already triggers the same thing, in row ${row}, so nothing was changed.`,
        would_not_open:
          'With that change the app couldn’t open the profile again (for example, if no mode were left). Nothing was changed.',
        // An edit that names a row or a mode by its number, refused because an edit before it moved rows or modes (a
        // double click, or a second edit asked for before the first one was done).
        stale:
          'Nothing was changed: rows or modes moved while this change was on its way, and it could have gone to the wrong place. Check the profile and try again.',
      } satisfies Record<GridReason['code'], unknown>,
      // Why a profile's details (name, platform, own cover) can't be changed (`ProfileDataReason`). The cover's limit
      // arrives in bytes: `errors.ts` gives it here in MiB.
      profile_data: {
        empty_name: 'The name can’t be empty: write one.',
        name_too_long: (max: number) => `The name can be up to ${max} characters long: shorten it.`,
        cover_not_image: 'The cover has to be a JPEG or PNG image: choose another file.',
        cover_too_large: (mib: number) => `The cover image can be up to ${mib} MiB: choose a smaller one.`,
        platform_removed: 'A profile that has a platform can’t be left without one: choose one.',
      } satisfies Record<ProfileDataReason['code'], unknown>,
      // Why an advanced setting can't be changed (`SettingReason`; `value` is written with `advancedReasons`).
      setting: {
        sensor_out_of_range: (n: number, max: number) => `tube ${n} doesn’t exist: tubes go from 1 to ${max}`,
        no_threshold_value: (sensor: number, direction: Direction) =>
          `no value was given for the ${DIRECTION[direction] ?? direction} thresholds of the ${tubeOf(sensor)}`,
        reset_all_needs_true: '“all” only works with true: to reset everything, it has to be asked for that way',
      } satisfies Record<Exclude<SettingReason['code'], 'value'>, unknown>,
      // The values already carry their unit; `name` is the setting’s full name.
      settingOutOfRange: (value: string, name: string, min: string, max: string) =>
        `${value} isn’t valid for “${name}”: it must be between ${min} and ${max}`,
      // Thresholds in the wrong order (`OrderReason`; `chain` is written with `sensitivity.problems`).
      order: {
        soft_below_minimum: (chain: PrefsChain, value: number, minimum: number) =>
          `The ${thresholdOf('soft', CHAIN[chain] ?? chain, chain === 'general')} (${value} %) must be ${minimum} % or more: ${HALF_OF_SOFT}`,
        not_below: (lower: Threshold, chain: PrefsChain, a: number, gap: number, greater: Threshold, b: number) =>
          `The ${thresholdOf(lower, CHAIN[chain] ?? chain, chain === 'general')} (${a}) must stay at least ${gap} ${isOne(gap) ? 'point' : 'points'} below the ${THRESHOLD[greater] ?? greater} (${b})`,
        advanced_soft_below_minimum: (direction: Direction, sensor: number, value: string, minimum: number) =>
          `The ${thresholdOf('soft', DIRECTION[direction] ?? direction, false)} of the ${tubeOf(sensor)} (${value} %) must be ${minimum} % or more: ${HALF_OF_SOFT}`,
        advanced_not_below: (lower: Threshold, direction: Direction, sensor: number, a: string, greater: Threshold, b: string) =>
          `The ${thresholdOf(lower, DIRECTION[direction] ?? direction, false)} of the ${tubeOf(sensor)} (${a} %) must stay at least 1 point below the ${THRESHOLD[greater] ?? greater} (${b} %)`,
      } satisfies Record<Exclude<OrderReason['code'], 'chain'>, unknown>,
      // A failure of the app itself (`InternalReason`). The runtime’s text stays in the log.
      internal: {
        slots_not_read: 'internal app error: the controller slots haven’t been read',
        thread_failed:
          'internal app error: a background task of the app failed while working with the controller and the profiles, and what’s in memory may be half done. Close the app and open it again (nothing saved on the controller or the PC is lost)',
        command_failed: 'internal app error: an app command failed unexpectedly. Close the app and open it again',
      } satisfies Record<InternalReason['code'], string>,
      // Why the link with the controller failed (`LinkReason`). What the controller says (its `msg`) stays in the log.
      link: {
        firmware_bank_too_old: 'the controller has the old test firmware: update it before configuring it',
        not_a_controller_protocol: 'what’s connected doesn’t speak the controller’s protocol',
        protocol_version_mismatch: (device: number, app: number) =>
          `the controller speaks version ${device} of the protocol and this app only knows version ${app}`,
        no_reply_in_time: 'the controller didn’t respond in time',
        disconnected: 'the controller was disconnected',
        device_no_room:
          'the controller has no room for this, or it already has another profile (or as many as it can store): the profile and the sensitivity settings together must fit in the 64 KiB it can store, and it stores at most 5 profiles (only one with firmware from before slots). Remove assignments or advanced settings from the profile, or use a smaller profile, and try again',
        device_rejected: (err: string) => `the controller rejected the command: ${err}`,
      } satisfies Record<LinkReason['code'], unknown>,
      // Why a firmware update cannot start (`FirmwareReason`). The system's or the file's own text stays in the log.
      firmware: {
        not_available: 'this connection can’t update the firmware',
        no_controller: 'there’s no controller to update: connect it and try again',
        update_in_progress: 'a firmware update is already running: wait for it to finish',
        search_in_progress: 'the app is looking for the controller right now: try again in a moment',
        board_unknown: 'the controller doesn’t say which board it is: choose it (it’s printed on the board) and try again',
        no_image: (board: string) => `the app has no firmware for the ${board}: install one from a file`,
        no_table: (board: string) => `the app is missing part of what this ${board} needs for the update: update the app`,
        not_an_image: 'the file isn’t a firmware image for this controller: choose a .uf2 file built for it',
        wrong_board: (board: string, imageBoard: string | null) =>
          imageBoard === null
            ? `the file isn’t a firmware image for the ${board}: choose one built for it`
            : `the file is the firmware for the ${imageBoard}, and this controller is a ${board}: choose the one for the ${board}`,
        file_unreadable: 'the file couldn’t be read: check that it’s still there and try again',
        old_layout_image:
          'the file is firmware older than 0.3.0, which this app no longer installs: choose firmware 0.3.0 or later',
        loader_image: 'the file is the controller’s rescue firmware, which the app installs by itself: choose the firmware',
        loader_not_newer: 'the app has no newer rescue firmware for this controller',
        loader_needs_healthy_b: 'the rescue firmware can only be updated while the controller is working normally',
      } satisfies Record<FirmwareReason['code'], unknown>,
      // Why the controller’s event log can’t be read (`ControllerLogReason`).
      controller_log: {
        not_supported: 'this controller’s firmware has no event log: update it first',
        unavailable: 'the controller couldn’t read its event log: unplug it, plug it back in and try again',
      } satisfies Record<ControllerLogReason, string>,
      /** A reply of the controller that can’t be read: “unreadable reply from the controller: ” and what’s wrong with it (`frame`). */
      unreadableReply: (text: string) => `unreadable reply from the controller: ${text}`,
      // What’s wrong with an unreadable reply (`FrameReason`), after `unreadableReply`. A library’s text stays in the log.
      frame: {
        line_too_long: (max: number) => `the line is longer than ${max} bytes`,
        empty_line: 'empty line',
        not_json: 'it isn’t a message the app can read',
        malformed: 'malformed message',
        unknown_event: (ev: string) => `unknown event: ${ev}`,
        crc_bad_format: 'malformed message: the CRC must be 8 lowercase hexadecimal digits',
        crc_invalid: 'malformed message: the CRC can’t be read',
        not_object: 'malformed message: the line isn’t a message',
        ev_not_string: 'malformed message: “ev” isn’t a string',
        ok_not_0_or_1: 'malformed message: “ok” isn’t 0 or 1',
        ok_not_bool: 'malformed message: “ok” isn’t a boolean',
        no_ev_no_ok: 'malformed message: neither “ev” nor “ok”',
        id_not_u32: 'malformed message: “id” isn’t a u32',
        error_without_err: 'malformed message: error reply without “err”',
        chunk_too_big: 'malformed message: the controller returned a chunk of more than 512 bytes',
        file_too_big_device: 'malformed message: the controller returned a file of more than 64 KiB',
        empty_chunk: 'malformed message: the controller returned an empty chunk before reaching the end',
        file_too_big_local: 'malformed message: the file is too large',
      } satisfies Record<FrameReason['code'], unknown>,
    },
    // An error without a cause the screen can explain, by its kind (`CoreError.kind`): the raw text of the core goes
    // to the log. The fixed errors say exactly what happened; the others are a generic message for their kind.
    kind: {
      pending_changes: 'there are unsaved changes: save or discard them before continuing',
      no_open_profile: 'no profile is open',
      no_controller: 'no controller that can be configured is connected',
      game_not_found: 'the game isn’t among the Steam games installed on this PC',
      not_confirmed: 'the controller says it saved, but what it has isn’t what was sent to it: nothing was saved on the PC',
      profile: 'The profile couldn’t be used. The details are in the log.',
      link: 'Something went wrong while talking to the controller. Unplug it and plug it back in; the details are in the log.',
      folder: `The profiles folder couldn’t be used. Choose another one in “${IMPORT_AND_EXPORT}”, at the bottom of “Games”; the details are in the log.`,
      io: 'A file couldn’t be read or written. Check that there’s space on the disk and try again; the details are in the log.',
      no_slots: 'the connected controller has no profile slots: its firmware stores a single profile',
      no_free_slot: 'all 5 controller slots are taken by other profiles: choose which one to replace',
      slots: 'The controller slots couldn’t be changed. Try again; the details are in the log.',
      internal:
        'Something went wrong inside the app. Close the app and open it again (nothing saved on the controller or the PC is lost).',
      firmware: 'The firmware couldn’t be updated. The details are in the log.',
      controller_log: 'The controller’s event log couldn’t be read. The details are in the log.',
      under_test:
        'Something is being tried on the controller without saving (a profile, or a slot switched from the app): save or discard it, or unplug the controller, to change the brightness.',
    } satisfies Record<CoreErrorKind, string>,
  },

  // ---------------------------------------------------------------------- screens

  controller: {
    title: 'Controller',
    noController: 'The controller needs to be connected.',
    // Under “Calibrate” and the LED brightness in the rescue mode of the loader A: the controller is there, but not its firmware.
    rescueNoCalibration: 'In rescue mode the controller can’t be calibrated and its brightness can’t be changed: update the firmware first.',
    description: 'Check that the controller is connected and that the tubes respond.',
    statusTitle: 'Status',
    board: 'Board',
    // The chip's unique id (the USB serial number of its port, 16 hexadecimal digits): it tells one unit of a board from
    // another. The value is never translated.
    chipId: 'Chip id',
    // Which firmware runs: B, the one in use with the profiles, or the loader A in its rescue mode. “A” and “B” are the names
    // of their partitions: not translated.
    firmwareInUse: 'Firmware in use',
    inUseFirmware: (fw: string) => `B · ${fw}`,
    inUseRescue: (loader: string) => `A (rescue) · ${loader}`,
    // When the firmware B in use was installed (`firmwareUpdateDate`, from the controller’s own log), in local time; the value
    // is written as `formatters().updateDate` does, the same in every language. Meanwhile it is read, and when the log doesn’t
    // say (or the firmware keeps none), that it isn’t known. Never the build date (`hello.built`).
    updateDate: {
      label: 'Update date',
      reading: 'Reading…',
      unknown: 'Not known',
    },
    // The loader A’s version (`loader`). A controller on the flash layout of before A has none: updating its firmware adds it.
    rescueFirmware: 'Rescue firmware',
    noRescueFirmware: 'None yet: updating the firmware adds it',
    // “Save the controller’s log” (`save_controller_log`): the controller’s own event log, not the app’s. The first read of
    // each connection takes a few seconds.
    log: {
      button: 'Save the controller’s log',
      saving: 'Reading the controller’s log…',
      help: 'Saves to a text file what the controller noted when starting, updating and failing. The first time it takes a few seconds. It isn’t sent anywhere.',
      done: (entries: number, path: string) =>
        isOne(entries) ? `Controller log saved to ${path} (${entries} entry)` : `Controller log saved to ${path} (${entries} entries)`,
      fileName: 'controller-log',
      fileTitle: 'Save the controller’s log',
      fileFilter: 'Controller log (.txt)',
    },
    testBenchTitle: 'Test bench',
    testBench: {
      mouthpiece: 'Mouthpiece seen from above',
      puffing: 'Puffing',
      sipping: 'Sipping',
      pressed: 'Pressed',
      lip: 'Lip',
      externalSwitch: (n: number) => `Switch ${n}`,
      // Where each switch plugs in: the tip (switch 1) or the ring (switch 2) of the IN jack.
      inJackContact: (n: number): string => (n === 1 ? 'IN jack, tip' : 'IN jack, ring'),
      noSignal: 'No signal',
      // The jack has no plug in it.
      unplugged: 'Nothing plugged in',
      // The lip jack reads as empty: no plug, or a sensor whose ground does not reach the jack (a 4-pole plug, a broken cable).
      lipUnplugged: 'Nothing plugged in, or no ground',
      // A mono plug in the IN jack grounds the ring: switch 2 cannot be read.
      monoPlug: 'Mono plug: not read',
      leftStick: 'Left stick',
      rightStick: 'Right stick',
      dpad: 'D-pad',
      dpadUp: 'up',
      dpadDown: 'down',
      dpadLeft: 'left',
      dpadRight: 'right',
      dpadAtRest: 'D-pad not pressed',
      profile: 'Profile',
      mode: 'Mode',
      modeGesturePending: 'Not available yet: for now the mode changes only with the profile’s “Go to the next mode” and “Go back to the previous mode” rows.',
      activeProfile: (n: number) => `Profile ${n} in use`,
      activeMode: (n: number) => `Mode ${n} in use`,
      maximumRange: 'Maximum range',
      maximumRangeText: 'Full joystick travel.',
      activeRange: 'Active range',
      activeRangeText: 'Area where input is detected.',
      deadZone: 'Dead zone',
      deadZoneText: 'Small center area that’s ignored to avoid accidental input.',
      position: 'Joystick position',
      ofTravel: (n: number) => `${n} % of travel`,
    },
    sensor: (n: number) => `PS${n}`,
    mounted: 'Mounted',
    notMounted: 'Not mounted',
    pressureTitle: 'Live pressure',
    pressureHelp: 'Sip or puff on each tube to check that it responds.',
    calibrationTitle: 'Calibrate',
    zero: 'Pressure sensors',
    zeroHelp: 'With the mouthpiece at rest, without sipping or puffing: the controller takes that pressure as zero.',
    calibrate: 'Joystick',
    calibrateHelp: 'Let go of the joystick so it’s centered, then press the button.',
    // Both take the reading a few seconds after the click, so the mouth can leave the mouthpiece (or the hand the joystick)
    // after clicking: the button counts down and cancels until then.
    cancelCountdown: (seconds: number) => `Cancel (${seconds})`,
    zeroCountdown: (seconds: number) => `Zero in ${seconds} s: leave the mouthpiece at rest, without sipping or puffing.`,
    calibrateCountdown: (seconds: number) => `Joystick center in ${seconds} s: let go of the joystick.`,
    countdownCanceled: 'Canceled: nothing was changed.',
    // The controller’s general LED brightness (`brightness` of its `prefs.csv`), under the two buttons of “Calibrate”.
    ledBrightness: 'LED brightness',
    ledBrightnessHelp: 'Saved on the controller for every game. A warning never goes below 10 %.',
    ledBrightnessUnderTest:
      'Something is being tried on the controller without saving (a profile, or a slot switched from the app): save or discard it, or unplug the controller, to change the brightness.',
    ledBrightnessOwn: (pct: string) => `This game uses the brightness it sets (${pct} %), not the controller’s: change it in “Sensitivity”.`,
    ledBrightnessBusy:
      'Not saved: the controller was not at rest. It shows this brightness until the app closes or the controller is unplugged. To save it, change it again.',
    noData: 'No data from the controller.',
  },

  // The firmware block of “Controller” and the update without buttons (`firmware/partitions/LEEME.md`). BOOTSEL is the
  // name printed next to the button on the board: not translated. A is the rescue firmware (the loader A, which always starts
  // first) and B the firmware in use, with the profiles: each one has its partition.
  firmware: {
    title: 'Firmware',
    available: (version: string) => `Firmware ${version} is available for this controller.`,
    upToDate: 'The firmware is up to date.',
    update: (version: string) => `Update the firmware to ${version}`,
    updateHelp: 'The controller restarts and the update takes about a minute. Don’t unplug it until it finishes.',
    // A controller without the loader A (`firmware.migrates`): the update also writes the new flash layout and A, and the
    // controller may come back without its files (`restore`).
    migrateHelp:
      'The update also adds the rescue firmware. The app copies its profiles to the PC first and, if the controller comes back without them, offers to send them back.',
    // What the screen can say of the profiles after an update (`profilesAfterUpdate` in `state.ts`, from the core): kept (the
    // controller holds the copy made first), or maybe gone (the app has that copy). A separate sentence, so it is left out when
    // neither can be said.
    profilesKept: 'Its profiles are kept.',
    profilesCopied: 'Its profiles may no longer be on the controller: the app has a copy and offers to send it back once its firmware starts.',
    manualHelp:
      'This controller’s firmware can’t restart by itself for the update: the app will ask to unplug it and plug it back in holding the BOOTSEL button, only this once.',
    fromFile: 'Install from a file…',
    fileTitle: 'Install a firmware image',
    fileFilter: 'Firmware image (.uf2)',
    unknownBoard: 'The controller doesn’t say which board it is. Choose the one printed on the board.',
    board: 'Board',
    install: (version: string) => `Install firmware ${version}`,
    // The update asks first (the button alone would leave the controller restarting for a minute on a slipped click).
    confirmTitle: (version: string) => `Update the firmware to ${version}?`,
    confirmInstallTitle: (version: string, board: string) => `Install firmware ${version} on board ${board}?`,
    whileUpdating: 'While it updates, the controller doesn’t work in games.',
    goBack: 'Go back',
    stepsTitle: 'Updating the firmware',
    doNotUnplug: 'Don’t unplug the controller until it finishes.',
    steps: {
      backing_up: 'Copying the controller’s files to the PC',
      restarting: 'Restarting the controller',
      waiting_for_bootsel: 'Waiting for the controller in BOOTSEL',
      writing_table: 'Preparing the controller’s memory',
      writing_loader: 'Copying the rescue firmware',
      writing_image: 'Copying the firmware',
      verifying: 'Checking that the new firmware starts',
    } satisfies Record<UpdateStep, string>,
    holdBootsel:
      'Unplug the controller, hold down its BOOTSEL button and plug it back in while holding it. The update continues by itself.',
    cancel: 'Cancel',
    // The loader A’s rescue mode (`ControllerState.rescue`) and why it stayed there (`RescueReason`), in plain words.
    rescueMode: {
      title: 'The controller is in rescue mode',
      reasons: {
        b_invalid: 'The controller has no firmware that can start: it’s missing or damaged.',
        b_failed: 'Its firmware didn’t start in three attempts in a row.',
        requested: 'It was asked to stay in rescue mode.',
        unknown: 'The rescue firmware doesn’t say why.',
      } satisfies Record<RescueReason, string>,
      update: 'Update the firmware',
      updateHelp: (version: string) => `The app writes firmware ${version} and the controller restarts with it.`,
    },
    // The update of the loader A: offered apart, only when the app carries a newer one and the firmware is working
    // (`firmware.loader_newer`), and it asks every time. Never together with the firmware’s.
    loader: {
      available: (version: string) => `Rescue firmware ${version} is available. It’s seldom needed.`,
      update: (version: string) => `Update the rescue firmware to ${version}`,
      confirmTitle: (version: string) => `Update the rescue firmware to ${version}?`,
      confirmText:
        'The rescue firmware starts the controller and repairs it when its firmware doesn’t start. The controller restarts and the update takes about a minute. If it’s cut halfway, the controller still starts its firmware and the update can be tried again. Its profiles are kept.',
      confirm: 'Update the rescue firmware',
      goBack: 'Go back',
    },
    // After moving a controller to the layout of the loader A its memory came back empty, and the app has the copy it made
    // first (`RestoreOffer`). The copy is matched by board only: its date and its files tell whether it’s this controller’s.
    restore: {
      title: 'Send the profiles back to the controller?',
      text: 'The controller’s memory is empty, and the app has a copy of its files from before a firmware update.',
      made: (date: string) => `Copy made on ${date}`,
      folder: (name: string) => `Copy: ${name}`,
      files: (n: number) => (isOne(n) ? `It holds ${n} file:` : `It holds ${n} files:`),
      check: 'It’s the copy of the last controller of this board the app updated: send it back only if it’s this one.',
      send: 'Send the profiles back',
      sending: 'Sending the profiles back…',
      notNow: 'Not now',
      done: (n: number) => (isOne(n) ? 'The controller has its file back.' : `The controller has its ${n} files back.`),
      nothing: 'That copy is no longer offered: nothing was sent.',
    },
    outcome: {
      stayed: {
        title: 'Firmware updated',
        text: (fw: string) => `The controller now has firmware ${fw}.`,
      },
      // The update that moved the controller to the layout of the loader A: its profiles are offered apart (`restore`).
      migrated: { text: (fw: string) => `The controller now has firmware ${fw} and the rescue firmware.` },
      loaderStayed: {
        title: 'Rescue firmware updated',
        text: (version: string) => `The controller now has rescue firmware ${version}. Its profiles are kept.`,
      },
      rescue: {
        title: 'The new firmware doesn’t start',
        text: 'The controller is in rescue mode. Update the firmware, or install it from a file.',
      },
      no_image_boots: {
        title: 'The controller has no firmware that starts',
        text: 'It’s waiting in BOOTSEL for its firmware: install it again.',
      },
      failed: { title: 'The firmware wasn’t updated' },
      loaderFailed: { title: 'The rescue firmware wasn’t updated' },
      cancelled: { title: 'Update canceled', text: 'Nothing was copied to the controller.' },
    },
    failures: {
      backup_failed:
        'The controller’s files couldn’t be copied to the PC first, so nothing was touched. Check that there’s space on the disk and try again.',
      no_drive: 'The controller didn’t restart for the update. Unplug it, plug it back in holding the BOOTSEL button and try again.',
      table_not_taken: 'The controller didn’t accept the preparation of its memory. Unplug it, plug it back in and try again.',
      image_refused: 'The controller didn’t accept the firmware: it may be for another board. Check the board and try again.',
      drive_did_not_return:
        'The controller didn’t restart to take the next part of the update. Unplug it, plug it back in holding the BOOTSEL button and try again.',
      loader_did_not_start: 'The new rescue firmware doesn’t start. The controller still works: try again.',
      copy_failed: 'The firmware couldn’t be copied to the controller. Unplug it, plug it back in and try again.',
      controller_did_not_return: 'The controller didn’t come back after the update. Unplug it and plug it back in.',
      internal: 'Something went wrong inside the app. Close the app and open it again.',
    } satisfies Record<UpdateFailure['code'], string>,
    close: 'Close',
  },

  games: {
    title: 'Games',
    noGameName: (n: number) => `Profile ${n}`,
    hasProfile: 'Has a profile',
    open: 'Currently open',
    opening: 'Opening…',
    loading: 'Looking for Steam games…',
    emptyTitle: 'No Steam games on this PC',
    emptyText: 'The app looks for games installed with Steam. Without Steam, create a profile with no game or import one.',
    gameList: 'Games and profiles',
    search: 'Search for a game or a profile',
    noMatch: 'No game or profile with that name.',
    noGame: 'No game',
    inSlot: (n: number) => `In slot ${n}`,
    newProfile: 'New profile',
  },

  // The platform of a profile (`GamePlatform`): written under the card's name in Games. The same in every language.
  platforms: {
    pc: 'PC',
    ps5: 'PS5',
    switch: 'Switch',
    xbox: 'Xbox',
  },

  // The «Profile details» dialog (spec 2026-12-04 §5.1): the name a profile shows, its platform and its own cover. It
  // creates a profile («New profile» in Games), imports a file with nothing open, or changes them (the pencil next to a
  // card in Games, the button next to the name in the Editor). `editAria` names that pencil.
  profileDetails: {
    title: 'Profile details',
    name: 'Name',
    nameHelp: (max: number) => `Up to ${max} characters.`,
    platform: 'Platform',
    cover: 'Cover',
    coverHelp: (mib: number) => `A JPEG or PNG image, up to ${mib} MiB.`,
    chooseImage: 'Choose image…',
    removeCover: 'Remove cover',
    coverStatus: {
      none: (game: boolean): string => (game ? 'No image: the game’s Steam cover is used.' : 'No image.'),
      own: 'It has an image.',
      chosen: (file: string) => `Image chosen: ${file}.`,
      removed: 'The image is removed on saving.',
      // A new profile with no image chosen: on creating it, the app looks for its game's cover on Steam (`core::cover_search`).
      searchOnCreate: 'No image: on creating it, the game’s cover is looked for on Steam.',
      searching: 'Looking for the game’s cover on Steam…',
    },
    inGames: 'How it looks in Games',
    create: 'Create profile',
    import: 'Import',
    save: 'Save',
    cancel: 'Cancel',
    editAria: (name: string) => `Edit the details of “${name}”`,
    // Deleting the profile, only when editing: the button of the dialog, its question and the notice once it is done.
    delete: 'Delete profile',
    deleteTitle: (name: string) => `Delete “${name}”?`,
    deleteText: 'Its file leaves the profiles folder, and a copy is kept in the app’s backups folder.',
    /** Only for a game's profile. */
    deleteGame: 'The game stays in the list, without a profile.',
    /** Only for the open profile with unsaved changes. */
    deleteChanges: 'The unsaved changes are lost.',
    /** Only if the controller has it in a slot. */
    deleteSlot: (slot: number) => `The controller keeps its copy, in slot ${slot}.`,
    deleted: (name: string, copy: string | null) =>
      copy === null ? `“${name}” has been deleted.` : `“${name}” has been deleted. There is a copy in ${copy}`,
  },

  editor: {
    title: 'Editor',
    noProfileTitle: NO_PROFILE_TITLE,
    noProfileText: NO_PROFILE_HINT,
    goToGames: 'Go to Games',
    details: 'Profile details',
    groups: {
      left: 'Left tube',
      center: 'Center tube',
      right: 'Right tube',
      side: 'Side tube',
      leftCenter: 'Left + center tubes',
      centerRight: 'Center + right tubes',
      leftRight: 'Left + right tubes',
      triple: 'All three tubes',
      lip: 'Lip',
      inJack: 'IN jack',
      joystick: 'Joystick',
      other: 'Rows this version can’t edit',
    },
    arrow: '→',
    nothing: 'Nothing',
    changed: 'Changed',
    inputDetail: (x: string) => `Input: ${x}`,
    outputDetail: (x: string) => `Output: ${x}`,
    playstationTitle: 'This profile uses PlayStation names',
    playstationText: 'The controller doesn’t run those rows until they’re converted to their Xbox equivalents.',
    convert: 'Convert to Xbox names',
    file: (f: string) => `File: ${f}`,
    mode: (n: number) => `Mode ${n}`,
    // At the top of the editor when the controller would replace the open profile with the factory one. The editor lists
    // no file errors: they come when saving.
    factoryProfile:
      'The controller wouldn’t use this profile: it would run the factory one. Until it’s fixed the profile can’t be saved, and the error says which cell to check.',
    modes: {
      tabsLabel: 'Modes',
      onController: 'On the controller',
      add: 'Add mode',
      addLimit: (max: number) => `A profile can have ${max} modes at most.`,
      rename: 'Rename',
      duplicate: 'Duplicate',
      remove: 'Remove',
      nameTitleAdd: 'New mode',
      nameTitleRename: (mode: string) => `Rename ${mode}`,
      nameTitleDuplicate: (mode: string) => `Duplicate ${mode}`,
      nameLabel: 'Name (optional)',
      nameHelp: 'Up to 40 characters.',
      copyOf: (name: string) => `${name} (copy)`,
      accept: 'OK',
      cancel: 'Cancel',
      removeTitle: (mode: string) => `Remove ${mode}?`,
      removeText: (rows: number) => `Its ${rows} ${isOne(rows) ? 'row leaves' : 'rows leave'} the profile. “Discard” brings it back until it’s saved.`,
      lightsElsewhere: (n: number) => `The controller is in mode ${n}: the map lights up on that tab.`,
      warning: 'Warning',
      /** The same mark, for a mode nothing leads to or with no way out: the review panel explains it. */
      flaws: {
        mode_unreachable: 'Warning: never reached',
        mode_no_exit: 'Warning: no way out',
      },
    },
  },

  xboxController: {
    title: 'The Xbox controller the game sees',
    help:
      'Next to each button is the gesture that triggers it; it lights up green while it’s being sent. Press a button to change it. With the keyboard: Tab enters the map, the arrow keys move from one button to the next (Home and End go to the first and the last) and Enter or Space chooses the button.',
    leftStick: 'Left stick',
    rightStick: 'Right stick',
    dpad: 'D-pad',
    unassigned: 'Unassigned',
    /** A button's name with what it does in the game, when the profile says it («Y - Jump»). */
    nameWithAction: (name: string, action: string) => `${name} - ${action}`,
    /** The line below a direction's pill on the sticks and the d-pad: what it does in the game and, if any, the note («proportional»). */
    actionBelow: (action: string, note: string | null) => (note ? `${action} · ${note}` : action),
    /**
     * A pressure gesture in its label on the map: the tube, the direction arrow and the words, in the order of the language
     * («Center ▲ hard puff»). `tube` 1 to 4 (PS1 left … PS4 side).
     */
    gesture: (tube: number, direction: 'sip' | 'puff', level: 'soft' | 'hard') =>
      [['Left', 'Center', 'Right', 'Side'][tube - 1], direction === 'sip' ? '▼' : '▲', level === 'soft' ? 'soft' : 'hard', direction === 'sip' ? 'sip' : 'puff']
        .filter(Boolean)
        .join(' '),
    proportional: 'proportional',
    notMounted: 'not mounted',
    doesNotRun: 'doesn’t run',
    doesNotRunAria: (reason: string | null) => (reason ? `doesn’t run: ${reason}` : 'doesn’t run'),
    moreGestures: (n: number) => `and ${n} more`,
    parts: {
      left_stick: 'Click',
      right_stick: 'Click',
      left_joy_up: '↑',
      left_joy_down: '↓',
      left_joy_left: '←',
      left_joy_right: '→',
      right_joy_up: '↑',
      right_joy_down: '↓',
      right_joy_left: '←',
      right_joy_right: '→',
      dpad_N: '↑',
      dpad_S: '↓',
      dpad_W: '←',
      dpad_E: '→',
    } as Record<string, string | undefined>,
    buttonAria: (output: string, gestures: string | null) =>
      gestures ? `${output}: triggered by ${gestures}` : `${output}: unassigned`,
    legend: {
      tube: 'Tube:',
      level: 'Level:',
      directions: '▼ sip · ▲ puff',
    },
  },

  /** The editor's other drawing: the mouthpiece controller, with what each gesture does. */
  deviceView: {
    drawing: 'Drawing',
    xbox: 'Xbox controller',
    mouthpiece: 'Mouthpiece',
    title: 'Button mapping',
    photoAlt: 'The mouthpiece controller seen from the front: four tubes in a row, the lip plate below them and the joystick behind.',
    free: 'free',
    notFitted: 'not fitted',
    empty: 'Pick a part of the controller to see and change what it does.',
    combinations: 'Tube combinations',
    noCombinations: 'None in use',
  },

  /**
   * The other two controllers the game can see, by the profile's platform (the Xbox one is `xboxController` and
   * `deviceView.xbox`): what the drawing's button calls it, the map's title, a note after the map's help (`null` if none)
   * and the names of its buttons where they are not the Xbox ones (`outputs` long, `briefOutputs` short, like those of the
   * same name). The profile still says the Xbox output (`A`, `left_bumper`).
   */
  gameControllers: {
    dualsense: {
      name: 'PS5 controller',
      title: 'The PS5 controller the game sees',
      note: null as string | null,
      outputs: {
        A: 'Cross (✕)',
        B: 'Circle (○)',
        X: 'Square (□)',
        Y: 'Triangle (△)',
        left_bumper: 'L1',
        right_bumper: 'R1',
        left_trigger: 'L2',
        right_trigger: 'R2',
        left_stick: 'L3 (left stick click)',
        right_stick: 'R3 (right stick click)',
        back: 'Create button',
        start: 'Options button',
        guide: 'PS button',
      } as Record<string, string | undefined>,
      briefOutputs: {
        A: '✕',
        B: '○',
        X: '□',
        Y: '△',
        left_bumper: 'L1',
        right_bumper: 'R1',
        left_trigger: 'L2',
        right_trigger: 'R2',
        left_stick: 'L3',
        right_stick: 'R3',
        back: 'Create',
        start: 'Options',
        guide: 'PS',
      } as Record<string, string | undefined>,
    },
    switch: {
      name: 'Switch controller',
      title: 'The Switch controller the game sees',
      note: 'The buttons go by position, as the console sees them: the bottom one is B, which the profile calls A.' as string | null,
      outputs: {
        A: 'B',
        B: 'A',
        X: 'Y',
        Y: 'X',
        left_bumper: 'L',
        right_bumper: 'R',
        left_trigger: 'ZL',
        right_trigger: 'ZR',
        back: '− button',
        start: '+ button',
        guide: 'HOME button',
      } as Record<string, string | undefined>,
      briefOutputs: {
        A: 'B',
        B: 'A',
        X: 'Y',
        Y: 'X',
        left_bumper: 'L',
        right_bumper: 'R',
        left_trigger: 'ZL',
        right_trigger: 'ZR',
        back: '−',
        start: '+',
        guide: 'HOME',
      } as Record<string, string | undefined>,
    },
  },

  outputDetail: {
    triggeredBy: 'This button is triggered by:',
    noGesture: 'No gesture triggers this button yet.',
    chooseGesture: 'Choose a gesture',
    anotherGesture: 'Add another gesture',
    /** Under a gesture that already does something, in the panel of a part: it gives the gesture one more output. */
    anotherOutput: 'Add another output',
    anotherOutputAria: (gesture: string) => `Add another output to “${gesture}”`,
    /** A gesture with several outputs names each one's fields with its output, so that no two read the same. */
    withOutput: (gesture: string, output: string) => `${gesture} (${output})`,
    /** The drop-downs of a gesture that triggers the button: their group and each one's name. */
    gestureAria: (gesture: string) => `Gesture “${gesture}”`,
    tube: 'Tube or other input',
    direction: 'Sip or puff',
    strength: 'Strength',
    which: 'Direction or switch',
    sip: 'Sip',
    puff: 'Puff',
    hard: 'Hard',
    soft: 'Soft',
    /**
     * The chosen gesture already does something: it is not given this button until confirmed, and once confirmed it does
     * both (what it did is kept).
     */
    takenBy: (output: string) => `That gesture already triggers ${output}, and it will keep doing so.`,
    takenHere: 'That gesture already triggers this button.',
    /** Under the gesture picker when the gesture is a tube combination: what happens to the single tubes meanwhile. */
    combinationNote: (tubes: 2 | 3): string =>
      tubes === 3
        ? 'While the three tubes are used at once, the gestures of each single tube don’t count.'
        : 'While two tubes are used at once, the gestures of each single tube don’t count.',
    take: 'Use it here too',
    keep: 'Leave it as it was',
    remove: 'Remove',
    removeAria: (gesture: string, output: string) => `Remove “${gesture}” from ${output}`,
    close: 'Close',
    /** The optional field with what the button does in the game (the profile's action name). */
    action: 'What it does in the game',
    /** The same field in the panel of a part of the mouthpiece, where there is one per gesture: it says whose it is. */
    actionOf: (output: string) => `What ${output} does in the game`,
    actionPlaceholder: 'For example, jump',
    actionHelp: 'Optional. It is shown on both drawings, next to the button’s name.',
    actionNoGesture: 'Give this button a gesture first: the name is kept with its gesture.',
    /** The optional one-line note of each gesture's row (column K of the profile). */
    note: 'Note',
    /** The accessible name of a gesture's note field: there is one per gesture in the panel, so it says whose it is. */
    noteOf: (gesture: string) => `Note for “${gesture}”`,
    noteHelp: 'Optional. It is kept in the profile with this gesture; the controller ignores it.',
    /** In the column beside the controller drawing while no button is chosen. */
    empty: 'Pick a button on the controller to see and change what triggers it.',
  },

  functions: {
    label: 'Behavior',
    labelAria: (gesture: string) => `Behavior of “${gesture}”`,
    controllerValue: (v: number) => `Controller value: ${v}`,
    outOfRange: (min: number, max: number) => `A whole number from ${min} to ${max}.`,
    names: {
      normal: 'Normal (while the gesture lasts)',
      toggle: 'Toggle (one gesture turns it on, the next turns it off)',
      pulse: 'Pulse',
      repeat: 'Repeat (while the gesture lasts)',
      force_off: 'Force off when the gesture is held',
      delay_on: 'Delay before turning on',
      tap: 'Quick tap',
      delay_off: 'Delay before turning off',
      delayed_latch: 'Latch when the gesture is held',
      greater_than: 'Above a percentage',
      less_than: 'Below a percentage',
      duty: 'Duty cycle (by pressure)',
    },
    help: {
      normal: 'The output is on while the gesture lasts.',
      toggle: 'Each time the gesture is made, the output switches between on and off.',
      pulse: 'When the gesture is made, the output gives the set number of pulses, each of the set length, even if the gesture ends sooner.',
      repeat: 'While the gesture lasts, the output turns on and off the set number of times per second, after an initial wait.',
      force_off: 'If the gesture is held for the set time, it forces the output off, even if it was toggled on.',
      delay_on: 'The output only turns on if the gesture lasts longer than the delay; releasing it earlier cancels it.',
      tap: 'A gesture shorter than the set time counts as a tap and turns the output on for a while; a long one does nothing.',
      delay_off: 'The output stays on for the set time after the gesture is released.',
      delayed_latch: 'Holding the gesture for the set time latches the output on; another gesture releases it.',
      greater_than: 'The output turns on when the pressure goes above the set percentage and turns off when it drops below the second one.',
      less_than: 'The output is on while the pressure is below the set percentage.',
      duty: 'The output turns on and off with the set period; the more pressure, the longer it stays on.',
    },
    /**
     * Said under the help of «Toggle»: a game that already toggles the action and a profile that toggles it too need two
     * gestures for each change.
     */
    toggleTwice: 'If the game itself can already toggle this action, turn toggling on in only one of the two places: with both, each change takes two gestures.',
    /**
     * The behaviour in a few words, on the controller drawings: under the pill of a button and after the outputs of a
     * mouthpiece gesture. One per function except `normal`, which shows nothing.
     */
    short: {
      toggle: 'Toggle',
      pulse: 'Pulse',
      repeat: 'Repeat',
      force_off: 'Force off',
      delay_on: 'Delay on',
      tap: 'Tap',
      delay_off: 'Delay off',
      delayed_latch: 'Latch',
      greater_than: 'Above %',
      less_than: 'Below %',
      duty: 'Duty cycle',
    } as Record<string, string>,
    params: {
      pulse: ['Length of each pulse (ms)', 'Number of pulses'],
      repeat: ['Times per second', 'Initial wait (ms)'],
      force_off: ['How long the gesture is held (ms)'],
      delay_on: ['Delay (ms)', 'After the delay (empty = while the gesture lasts, 1 = toggle, any other value = pulse length in ms)'],
      tap: ['Maximum tap length (ms)', 'Output (ms; 1 = toggle)'],
      delay_off: ['How long it stays on (ms)'],
      delayed_latch: ['How long the gesture is held (ms)'],
      greater_than: ['Turns on above (%)', 'Turns off below (%; 0 = the same value)'],
      less_than: ['Turns on below (%)'],
      duty: ['Period (ms)'],
    } as Record<string, string[]>,
    /**
     * The behavior guide: the «?» next to the selector opens it (`BehaviorGuide`), and `tools/behaviors-doc.mjs` writes the
     * same texts into the README. One entry per function: what it does, when it helps, an example (a game action, never a
     * game title), what its drawing shows (the drawing's text alternative, through `guideTimeline`) and one explanation per
     * parameter, in the order of `params`. The «Toggle» entry is followed by `toggleTwice` on screen and in the README.
     */
    guide: {
      normal: {
        what: 'The output is on while the gesture lasts and turns off as soon as it ends, like a button held down.',
        when: 'For most actions: the game sees the button pressed for exactly as long as the gesture lasts.',
        example: 'Aim down the sights for as long as a sip lasts.',
        drawing: 'In every case, the output turns on when the gesture starts and turns off when it ends.',
        params: [],
      },
      toggle: {
        what: 'Each gesture switches the output: the first one turns it on and the next one turns it off. Between gestures, the output stays as it is, so nothing has to be held.',
        when: 'For an action that stays on for a long time, so the gesture does not have to be held all along.',
        example: 'Crouch with one puff and stand up again with the next.',
        drawing: 'A short gesture and a long gesture each turn the output on, and it stays on. With two short gestures, the first turns it on and the second turns it off.',
        params: [],
      },
      pulse: {
        what: 'Each gesture gives a set number of presses, each of a set length, with a pause of the same length between them. The presses start with the gesture and go on even if it ends sooner; holding the gesture longer does not add more.',
        when: 'For games that want a quick press rather than a held button, or a double press that is hard to time.',
        example: 'One puff that gives two quick presses, for a double jump.',
        drawing: 'Every gesture, short or long, gives one press of 0.1 s when it starts.',
        params: ['How long each press lasts, and also the pause between two presses.', 'How many presses each gesture gives.'],
      },
      repeat: {
        what: 'While the gesture lasts, the output turns on and off again and again, a set number of times per second, and it stops when the gesture ends. With an initial wait, the output first stays on for that time, like a held button, and then starts repeating.',
        when: 'For an action that needs many quick presses in a row.',
        example: 'Keep firing a single-shot weapon for as long as a puff lasts.',
        drawing: 'The short gesture gives two presses. The long gesture gives a press every 0.1 s until it ends.',
        params: ['The number of presses in each second.', 'How long the output stays on before it starts repeating; with 0, it repeats from the start.'],
      },
      force_off: {
        what: 'Once the gesture has been held for the set time, the output stays off for as long as it lasts, whatever the other gestures of that output do, and a toggle that had left it on is canceled. It only acts on the gestures that come before it in the profile, and it never turns the output on. Its drawing has one more row, “Other gestures”, which keeps the output on the whole time, so the effect can be seen.',
        when: 'To make sure an action is off, for example to cancel a toggle without having to remember whether it is on.',
        example: 'Stop sprinting with a sip, even if sprinting was toggled on with another gesture.',
        drawing: 'One more row, “Other gestures”, keeps the output on the whole time. The output turns off while each gesture lasts, and comes back on when it ends.',
        params: ['How long the gesture has to be held before the output is forced off; with 0, it is forced off at once.'],
      },
      delay_on: {
        what: 'The output only turns on if the gesture lasts longer than the delay; releasing it sooner cancels it, so a short gesture does nothing. After the delay, the output can stay on while the gesture lasts, toggle, or give one press of a set length.',
        when: 'For an action that must not happen by accident: a short or stray gesture does nothing.',
        example: 'Throw a grenade only after a puff held for one second.',
        drawing: 'The short gestures do nothing. The long gesture turns the output on 1 s after it starts, until it ends.',
        params: [
          'How long the gesture has to last before the output turns on.',
          'What the output does after the delay: with 0, it stays on while the gesture lasts; with 1, it toggles; with any other value, it gives one press of that many milliseconds.',
        ],
      },
      tap: {
        what: 'A gesture shorter than the set time counts as a tap: when it ends, the output gives one press of a set length. A longer gesture does nothing, so the same gesture held longer can do something else.',
        when: 'To share one gesture between two actions: a quick tap for one, and the same gesture held, with “Delay before turning on”, for the other.',
        example: 'A quick sip reloads, and a long sip opens the map.',
        drawing: 'Each short gesture gives a press of 0.1 s just after it ends. The long gesture gives nothing.',
        params: ['The longest a gesture can last and still count as a tap.', 'How long the press lasts after the tap; with 1, it toggles the output instead.'],
      },
      delay_off: {
        what: 'The output turns on with the gesture and stays on for the set time after it ends. A new gesture within that time keeps it on.',
        when: 'For an action that has to last a little longer than the gesture, or to join quick gestures into one long press.',
        example: 'Keep sprinting for one second after a puff ends.',
        drawing: 'The output stays on 1 s longer than each gesture. With two short gestures close together, it stays on from the first one until 1 s after the second.',
        params: ['How long the output stays on after the gesture ends.'],
      },
      delayed_latch: {
        what: 'The output is on while the gesture lasts. If the gesture is held for the set time, the output latches and stays on after it ends. The next gesture unlatches it: the output turns off when that gesture ends.',
        when: 'To make one gesture do two things: short, it works as a held button; long, it leaves the action on.',
        example: 'A short puff walks forward while it lasts, and a long one keeps walking until the next puff.',
        drawing: 'The short gestures work as usual. The long gesture latches the output, which stays on until the end of the drawing.',
        params: ['How long the gesture has to be held for the output to latch.'],
      },
      greater_than: {
        what: 'The output turns on when the gesture goes above the set percentage and turns off when it falls back. With a second, lower percentage, it only turns off below that one, so a pressure that wavers around the first one does not switch it on and off again and again. For a tube, 0 % is the hard threshold and 100 % is the maximum; for the joystick, it is how far it is pushed.',
        when: 'To give a second action to a strong gesture, or to the end of the joystick travel.',
        example: 'Sprint only when the joystick is pushed past 90 %.',
        drawing: 'The pressure rises from 0 to 100 % and falls back. The output is on while the pressure is above 50 %.',
        params: ['The percentage above which the output turns on.', 'The percentage below which it turns off again; with 0, the first one is used.'],
      },
      less_than: {
        what: 'The output is on while the gesture stays below the set percentage, and turns off when it reaches it. It is on at rest too, with no gesture at all. For a tube, 0 % is the hard threshold and 100 % is the maximum; for the joystick, it is how far it is pushed.',
        when: 'For an action that has to be on except when the gesture is strong, or the joystick is pushed far.',
        example: 'Hold the walk key while the joystick is pushed less than halfway, so small pushes walk and big ones run.',
        drawing: 'The pressure rises from 0 to 100 % and falls back. The output is on at rest, turns off when the pressure reaches 50 %, and comes back on when it falls below it.',
        params: ['The percentage below which the output is on.'],
      },
      duty: {
        what: 'While the gesture lasts, the output turns on once in every period and stays on for part of it: the stronger the gesture, the longer, from 0.1 s up to the whole period. A key that is only on or off then has a gradual effect, like a trigger.',
        when: 'To get a gradual effect from a button or a key that can only be on or off.',
        example: 'Press the move-forward key for longer in each period the stronger the puff is, so a light puff moves slowly and a strong one faster.',
        drawing: 'The pressure rises from 0 to 100 % and falls back. With a period of 1 s, only three periods fit: the output is on for 0.1 s in the first, for most of the second and for less than half of the third.',
        params: ['How long each period lasts.'],
      },
    } as Record<string, { what: string; when: string; example: string; drawing: string; params: string[] }>,
    guideTitle: 'How each behavior works',
    guideIntro: 'The behavior of a gesture says what its output does over time. Each drawing shows a gesture above and what the output does below.',
    /** Under the guide's intro, in the dialog only: the guide opens from a row of the profile and must not seem to edit it. */
    guideReadOnly: 'This only explains: nothing here changes the profile.',
    /** The accessible name of the «?» button next to the «Behavior» selector. */
    guideOpen: 'Explain the behaviors',
    /** The accessible name of the list of behaviors in the guide. */
    guideList: 'Behaviors',
    guideWhat: 'What it does',
    guideWhen: 'When it helps',
    guideExample: 'Example',
    guideSettings: 'Settings',
    guideNoSettings: 'It has no settings.',
    /** Under each setting of the guide: what the controller uses if its box is left empty. `unit` carries its no-break space. */
    guideDefault: (value: string, unit: string) => `Left empty, the controller uses ${value}${unit}.`,
    /** The rows of a drawing: the gesture above, the output below, and for «Force off» a row that keeps the output on. */
    guideGesture: 'Gesture',
    guideOutput: 'Output',
    guideOthers: 'Other gestures',
    /** The cases each drawing shows, by the name of `behavior-timelines.json`. */
    guideScenarios: {
      short: 'Short gesture (0.2 s)',
      long: 'Long gesture (1.5 s)',
      double: 'Two short gestures',
      ramp: 'Pressure from 0 to 100 % and back',
    } as Record<string, string>,
    /** A mark of the time axis of the drawings. */
    guideSeconds: (seconds: number) => `${seconds} s`,
    /** The text alternative of a drawing: its behavior's name and what the drawing shows (`guide[…].drawing`). */
    guideTimeline: (name: string, drawing: string) => `Drawing of “${name}” over 3 seconds, with the gesture above and the output below. ${drawing}`,
    guideClose: 'Close',
  },

  gestureSelector: {
    title: (output: string) => `Which gesture triggers ${output}?`,
    description: 'Choose a gesture. If it already does something else, it keeps doing that too.',
    free: 'Free',
    current: (output: string) => `Currently: ${output}`,
    alreadyTriggers: 'Already triggers this button',
    /** The categories of the compact gesture selector (a small window or large text): the tubes, the lip, the joystick. */
    groupsAria: 'Tube, lip or joystick',
    cancel: 'Cancel',
  },

  /** The rows of a profile the editor doesn't change, under the drawing. */
  fixedRows: {
    title: 'Rows this version can’t edit',
    help: 'Profile rows that aren’t edited here, such as joystick zones, mouse, keyboard or sequences. They’re kept as they are, and the ones the controller doesn’t run say why. The CSV sheet edits them too.',
    /** The button of each row: it opens the CSV sheet with the focus on that row. */
    editInSheet: 'Edit in the sheet',
    /** Its accessible name: the visible text first (WCAG 2.5.3), then the row's number in the CSV. */
    editInSheetAria: (row: number) => `Edit in the sheet: row ${row}`,
  },

  /**
   * The editor's «CSV sheet» view: the open profile as a spreadsheet, every row of its CSV with its number and its cells A
   * to L. Its edits change the same profile as the visual view (undo steps through both). What the cells hold is the
   * profile's, never translated.
   */
  sheet: {
    /** The switch at the top of the editor, next to the profile’s name. */
    surface: {
      label: 'How the profile is shown',
      visual: 'Visual',
      sheet: 'CSV sheet',
    },
    help: 'Every row of the profile as the CSV file holds it. A change here changes the same profile as the visual view, and undo takes it back (Ctrl+Z).',
    tabsLabel: 'Sheets of the profile',
    /** The tab of the `Preferences` sheet. */
    preferences: 'Preferences',
    /** Above the grid of a sheet that is neither a mode nor the preferences (`Infrared`). */
    otherSheet: 'This controller doesn’t run this sheet: it’s kept as it is.',
    /** Why the toolbar’s buttons do nothing and the cells don’t open in the mock-up. */
    readOnly: 'In the mock-up the sheet can only be looked at.',
    /** Why an edit of the sheet was not made: an edit that changes the rows’ numbers (an undo, rows added…) was still on its way. */
    rowsMoving: {
      /** A paste, a deletion or a change of rows asked for meanwhile: it was not sent. */
      notDone: 'Not done: the rows were still changing. Try again.',
      /** A cell confirmed meanwhile: its field stays open, with what was typed, on its row. */
      confirmAgain: 'The rows are still changing: confirm the cell again.',
      /** The row of the cell being edited was taken out (by an undo, say): its field closes. `text`: what was typed, not written. */
      rowGone: (cell: string, text: string) =>
        text === '' ? `The row of ${cell} is no longer there.` : `The row of ${cell} is no longer there: “${text}” wasn’t written.`,
      /** The sheet was left with a cell being edited while the rows were changing: what was typed was not written. */
      notWritten: (cell: string, text: string) =>
        text === '' ? `${cell} wasn’t emptied: the rows were still changing.` : `“${text}” wasn’t written in ${cell}: the rows were still changing.`,
    },
    grid: {
      /** The accessible name of the grid: the sheet on screen. */
      label: (sheet: string) => `Rows of ${sheet}`,
      help: 'Arrow keys move between cells. To edit a cell: Enter, F2 or “Edit cell”. Enter confirms and goes down; Tab confirms and goes right; Esc cancels. A row number selects its row (with Ctrl or Shift, several). Ctrl+C copies the selected rows or the cell; Ctrl+V pastes from the cell with the focus.',
      /** The header of the column of row numbers. */
      rowColumn: 'Row',
      /** The accessible name of a column’s letter (the letter is what shows). */
      column: (letter: string) => `Column ${letter}`,
      /** The accessible name of a row header: the row’s number in the CSV. */
      rowHeader: (row: number) => `Row ${row}`,
      /** The accessible name of a cell: its column, its CSV row and what it holds. */
      cell: (letter: string, row: number, value: string) => (value === '' ? `${letter}${row}, empty` : `${letter}${row}: ${value}`),
      /** The file-name cell, which the app manages. */
      readOnlyCell: (letter: string, row: number, value: string) => `${letter}${row}: ${value}, read-only`,
      fileName: 'The app names the file: the profile’s name is changed in “Profile details”.',
      editLabel: (letter: string, row: number) => `Edit ${letter}${row}`,
      suggestions: (letter: string) => `Suggestions for column ${letter}`,
      noRows: 'This sheet has no rows.',
      selection: (count: number) => f.plural(count, { one: `${count} row selected`, other: `${count} rows selected` }),
    },
    /** What each column holds, under its letter (C to J share «Inputs»). */
    columns: {
      output: 'Output',
      function: 'Function',
      inputs: 'Inputs',
      notes: 'Notes',
      action: 'Action',
    },
    toolbar: {
      label: 'Cell and rows',
      /** Opens the cell with the focus, like F2. */
      editCell: 'Edit cell',
      insertRow: 'Insert row',
      deleteRows: 'Delete rows',
      moveUp: 'Move up',
      moveDown: 'Move down',
    },
    marks: {
      /** The description of a row the controller doesn’t run; `why` is the row’s reason (`rowReasons`). */
      notRun: (why: string) => `This controller doesn’t run this row: ${why}`,
      /** Above the grid, next to the mark’s icon, when the sheet has such rows. */
      legendNotRun: 'Rows this controller doesn’t run',
      /** The description of a row whose output the controller is sending now (it lights up green). */
      live: 'Being sent now',
      /** Next to a word of the suggestions that this controller doesn’t run. */
      notRunWord: 'not run by this controller',
      /**
       * The description of a row number or a cell with a finding of the review: its severity (`review.serious`…), then what it
       * says and why, as the review shows them (each a sentence with its period).
       */
      finding: (severity: string, what: string, why: string) => `${severity}. ${what} ${why}`,
    },
  },

  /**
   * The «Only in this mode» block of a mode’s tab: the settings the mode changes while it is active (rows `name,,value` of
   * its sheet), each named as the sensitivity names it (`sensitivity.prefs`). It shows when the mode has any, or while
   * one is being added; otherwise only `add` shows.
   */
  modeSettings: {
    title: 'Only in this mode',
    help: 'Settings that change while this mode is active. The other modes use the profile’s value.',
    // The accessible name of a setting’s field: the sensitivity block has one with the same label, for the whole profile.
    inModeAria: (setting: string, mode: number) => `${setting} in mode ${mode}`,
    // After the field: what the rest of the profile runs (the profile’s value, with its unit or its option).
    elsewhere: (value: string) => `elsewhere in the profile: ${value}`,
    remove: 'Remove',
    removeAria: (setting: string, mode: number) => `Remove “${setting}” from mode ${mode}`,
    // Opens the list of the settings the mode doesn’t have yet. Its name carries the mode: the block may not show.
    add: 'Add a setting',
    addAria: (mode: number) => `Add a setting only for mode ${mode}`,
    setting: 'Setting',
    confirmAdd: 'Add',
    // The accessible names of that list and of its button: each starts with what is seen.
    settingAria: (mode: number) => `Setting for mode ${mode}`,
    confirmAddAria: (mode: number) => `Add to mode ${mode}`,
    cancel: 'Cancel',
    // A value in the file that isn’t a whole number: the field shows the profile’s value instead.
    written: (text: string) => `The file says “${text}”.`,
    // Under the sip thresholds and the puff thresholds (not the shared ones): there 0 is a value with a meaning.
    zeroUsesShared: 'With 0 the mode takes the value shared by sip and puff.',
  },

  /** The button with what a gesture does, in the panel of a mouthpiece part. */
  gestureOutput: {
    /**
     * What screen readers announce after what is seen in a cell («LB (cambiar de arma)»):
     * the output's long name if the visible one is short, and what the button does.
     */
    wideCell: (long: string | null, gesture: string) =>
      long ? `— ${long}. Change what “${gesture}” does` : `— Change what “${gesture}” does`,
  },

  live: {
    tube: (n: number) => ['Left', 'Center', 'Right', 'Side'][n - 1] ?? '',
    barName: (n: number) => ['Left', 'Center', 'Right', 'Side'][n - 1] ?? '',
    board: (n: number) => `(PS${n})`,
    sensorTube: (n: number, tube: string) => `${tube} (PS${n})`,
    sipScale: 'sip −100 %',
    puffScale: 'puff +100 %',
    soft: 'soft',
    hard: 'hard',
    notMounted: 'Not mounted on this controller',
    noSignal: 'No signal: no controller connected.',
    joystick: 'Left analog stick',
    rightStick: 'Right analog stick',
  },

  outputSelector: {
    title: (input: string) => `What does “${input}” do?`,
    /** The same selector opened with «Add another output»: what it chooses is added to what the gesture does. */
    addTitle: (input: string) => `What else does “${input}” do?`,
    description: 'Choose the output type and then the output. No typing needed.',
    categoriesAria: 'Output type',
    outputsAria: 'Output',
    categories: {
      buttons: 'Buttons',
      triggers: 'Triggers',
      leftStick: 'Left stick',
      rightStick: 'Right stick',
      dpad: 'D-pad',
      mode: 'Mode',
    },
    nothing: 'Nothing',
    remove: 'Do nothing',
    removeHelp: 'This gesture won’t do anything in the profile.',
    current: 'Current',
    inGame: (action: string) => `In the game: ${action}`,
    cancel: 'Cancel',
  },

  sensitivity: {
    live: 'Live pressure',
    sameInAllModes: 'The same in every mode.',
    // Instead of `sameInAllModes` when a mode changes one of the preferences (its row says which and to what).
    exceptInModes: 'The same in every mode, except what a mode changes in “Only in this mode”.',
    sip: 'Sip',
    puff: 'Puff',
    levels: {
      soft: 'Soft',
      hard: 'Hard',
      maximum: 'Maximum',
    },
    // The name of a threshold's slider: it contains what is seen in its row («Soft sip»).
    controlAria: (column: string, level: string) => `${level.toLowerCase()} ${column.toLowerCase()} threshold`,
    lower: (what: string) => `Lower ${what}`,
    raise: (what: string) => `Raise ${what}`,
    valueAria: (what: string) => `${what}: value`,
    block: {
      lip: 'Lip',
      lightsAndSound: 'Lights and sound',
      missingPart: {} as Record<string, string | undefined>,
      link: 'Link travel between directions',
      links: { none: 'None', horizontal: 'Left and right', vertical: 'Up and down', all: 'All four' },
      options: {
        mouse_response_curve: ['Linear', 'Mixed', 'Progressive'],
        joystick_dead_zone_shape: ['Square', 'Round'],
        enable_swap_inputs: ['Off', 'On'],
        digital_out_1: ['Off', 'On'],
        digital_out_2: ['Off', 'On'],
      } as Record<string, string[] | undefined>,
      title: 'Sensitivity',
      controllerTitle: 'Controller sensitivity',
      controllerHelp:
        'This is the value used by every game that doesn’t set one. Values a game has already set don’t change. It’s saved on the controller, not in the profile: an exported profile doesn’t include it.',
      origin: { game: FROM_THIS_GAME, controller: FROM_CONTROLLER, factory: FACTORY },
      shared: 'Shared by sip and puff',
      sharedHelp: '“Shared by sip and puff”: sip and puff share this value until one of them is changed.',
      reset: 'Reset',
      useFactory: 'Use factory value',
      resetAria: (what: string) => `Reset ${uncapitalize(what)}`,
      useFactoryAria: (what: string) => `Use factory value for ${uncapitalize(what)}`,
      controllerAtFactory: 'The controller has no saved values yet: the factory ones are shown until one is changed.',
      controllerNotConnected:
        'With no controller connected, its values aren’t known: the factory ones are shown until it’s connected. Anything changed here stays in the app and is only saved to the controller when saving with the controller connected.',
      overridden: (value: string) => `This game uses the value it sets (${value}), not the controller’s.`,
      // Under a preference that a mode changes while it is active: one line per mode («Only in this mode» of its tab).
      inMode: (mode: number, value: string) => `In mode ${mode} it’s ${value}.`,
      cannotBeUsed: 'Can’t be used',
      problem: (text: string) => `${text}.`,
      problemsWithoutRowTitle: 'Values the controller can’t use in this sensitivity',
      noRowToRemove: (what: string) =>
        `This game has no “${what}” row to remove, so nothing changed. To fix it, change one of the conflicting values: here (it becomes this game’s value) or in “${FROM_CONTROLLER}”.`,
      noGameRow: (what: string) =>
        `This game has no “${what}” row to remove. To fix it, change one of the conflicting values: here (it becomes this game’s value) or in “${FROM_CONTROLLER}”.`,
    },
    // The ONE name of each of the 28 preferences, by its QuadStick name (`PrefName`, a CSV identifier that is never
    // translated; `logic/prefs.ts`, `prefLabel`): the row in Advanced and in the sensitivity block, and the messages that
    // name it (a shared one, a range error, a clash). The owner's rule (2026-11-11): the name seen in Advanced. The thresholds
    // have no row of their own (the block shows the level under «Sip» or «Puff»), so they have no help.
    prefs: ({
      sip_puff_threshold_soft: { name: 'Soft threshold (sip and puff)' },
      sip_puff_threshold: { name: 'Hard threshold (sip and puff)' },
      sip_puff_maximum: { name: 'Maximum (sip and puff)' },
      sip_threshold_soft: { name: 'Soft sip threshold' },
      sip_threshold: { name: 'Hard sip threshold' },
      sip_maximum: { name: 'Sip maximum' },
      puff_threshold_soft: { name: 'Soft puff threshold' },
      puff_threshold: { name: 'Hard puff threshold' },
      puff_maximum: { name: 'Puff maximum' },
      sip_puff_delay_soft: {
        name: 'Soft gesture delay',
        help: 'How long a soft gesture has to last before it counts. A longer delay avoids accidental gestures.',
      },
      joystick_deflection_minimum: {
        name: 'Joystick minimum travel',
        help: 'How far it has to move to count. A higher value avoids accidental movement.',
      },
      joystick_deflection_maximum: {
        name: 'Joystick travel',
        help: 'How far it has to move to reach the end. Lower is more sensitive.',
      },
      deflection_multiplier_up: {
        name: 'Up gain',
        help: 'Multiplies the joystick travel upward. 100 is neutral.',
      },
      deflection_multiplier_down: {
        name: 'Down gain',
        help: 'Multiplies the joystick travel downward. 100 is neutral.',
      },
      deflection_multiplier_left: {
        name: 'Left gain',
        help: 'Multiplies the joystick travel to the left. 100 is neutral.',
      },
      deflection_multiplier_right: {
        name: 'Right gain',
        help: 'Multiplies the joystick travel to the right. 100 is neutral.',
      },
      joystick_D_Pad_inner: {
        name: 'D-pad inner ring',
        help: 'How far the joystick moves without pressing the D-pad. Lower is more sensitive.',
      },
      joystick_D_Pad_outer: {
        name: 'D-pad outer ring',
        help: 'The point from which the D-pad is pressed firmly. Lower is more sensitive.',
      },
      mouse_speed: {
        name: 'Mouse speed',
        help: 'How fast the pointer moves with the joystick. 100 is neutral.',
      },
      mouse_response_curve: {
        name: 'Mouse curve',
        help: 'How the pointer speed grows with the joystick travel.',
      },
      brightness: {
        name: 'LED brightness',
        help: 'How bright the controller LEDs are. At 0 they’re off; a warning never goes below 10 %.',
      },
      volume: {
        name: 'Buzzer volume',
        help: 'How loud the buzzer’s beeps are. At 0 it’s silent.',
      },
      digital_out_1: {
        name: 'Digital output 1',
        help: 'Closes the contact of the OUT 1 jack while the controller is running.',
      },
      digital_out_2: {
        name: 'Digital output 2',
        help: 'Closes the contact of the OUT 2 jack while the controller is running.',
      },
      lip_position_minimum: {
        name: 'Lip: minimum travel',
        help:
          'How far the lip piece has to move to count. Raising it keeps it from triggering when the lip rests on it. Needs the lip sensor.',
      },
      enable_swap_inputs: {
        name: 'Swap the lip for another input',
        help:
          'With the side tube, a long gesture in the opposite direction to the profile switch starts the swap: the next mouthpiece or joystick input that activates is swapped with the lip. The same gesture undoes it. Needs the lip sensor.',
      },
      lip_position_maximum: {
        name: 'Lip: maximum travel',
        help:
          'How far the lip piece moves to give the full signal. Lowering it helps if reaching the end is hard. It must stay at least 5 points above the minimum.',
      },
      joystick_dead_zone_shape: {
        name: 'Dead zone shape',
        help: 'The round one feels the same in any direction; the square one works axis by axis.',
      },
    } satisfies Record<PrefName, Pref>) as Record<PrefName, Pref>,
    units: {
      percent: ' %',
      milliseconds: ' ms',
    } as Record<string, string | undefined>,
    // What is wrong with a preference (the core's `PrefProblem`), composed by `prefProblemText` (`logic/prefs.ts`):
    // a profile row that isn't valid, or a threshold chain the controller can't use.
    problems: {
      // Where a value comes from, in running text.
      origins: { game: 'from this game', controller: 'from the controller', factory: 'factory' } satisfies Record<PrefOrigin, string>,
      // A value of the chain: its label, what it is worth and where it comes from.
      value: (label: string, value: number, origin: string) => `“${label}” (${value} %, ${origin})`,
      invalidRow: (text: string, min: number, max: number) =>
        `this profile’s row says “${text}”, which isn’t valid (it must be a whole number from ${min} to ${max}): the controller ignores it`,
      softBelowMinimum: (who: string, minimum: number) =>
        `${who} must be ${minimum} % or more (the release threshold is half the soft one and needs a margin of one point)`,
      notBelow: (lower: string, greater: string, gap: number) =>
        `${lower} must be below ${greater} (at least ${gap} ${isOne(gap) ? 'point' : 'points'} apart)`,
      over100: (who: string) => `${who} can’t go above 100 %`,
      // What the controller does with a chain it can't use.
      chain: (detail: string) => `${detail}; because of that, the controller discards this sensitivity’s thresholds and uses the factory ones`,
    },
  },

  advanced: {
    title: 'Advanced',
    outputJack: 'Output jack',
    titleFor: (name: string) => `Advanced settings for “${name}”`,
    noProfileTitle: NO_PROFILE_TITLE,
    noProfile: NO_PROFILE_HINT,
    noProfileNote: 'Each game has its settings, and they’re saved inside its profile, so a game has to be chosen first.',
    goToGames: 'Go to Games',
    loading: 'Loading the advanced settings…',
    loadError: 'The advanced settings couldn’t be loaded',
    retry: 'Retry',
    noController:
      'Without the controller connected they can still be viewed and changed, and “Save” offers to keep them on the PC, in the profile. With the controller connected, “Save” makes them permanent on it.',
    warningsTitle: 'Thresholds out of order',
    warningsText:
      'They can’t be saved until they’re in order: release, soft, hard and maximum, each at least one point above the previous one.',
    problemsTitle: (n: number) =>
      isOne(n) ? `${n} setting in this profile isn’t valid` : `${n} settings in this profile aren’t valid`,
    problemsText:
      'They aren’t valid, so not even a controller that reads these settings would apply them: it would use the sensitivity or the factory value instead. Resetting them removes them from the profile.',
    notAppliedTitle: 'The connected controller doesn’t apply these settings yet',
    notApplied:
      'They’re saved in the profile, but the controller doesn’t read them yet: it keeps using the sensitivity (this game’s or, if it doesn’t set one, the controller’s) or the factory values. Shown here is the profile’s value and, for the settings changed in this game, the one the controller uses.',
    notAppliedRow: (value: string, origin: string) =>
      `The controller doesn’t apply it yet: it uses ${value} (${uncapitalize(origin)}).`,
    problem: (name: string, reason: string) => `${name}: ${reason}`,
    notValid: 'Not valid',
    fullName: (label: string, direction: Direction | null, sensor: number | null) =>
      sensor === null
        ? label
        : direction === null
          ? `${label} (${tubeOf(sensor)})`
          : `${label} (${tubeOf(sensor)}, ${DIRECTION[direction] ?? direction})`,
    fieldAria: (name: string) => `${name}: value`,
    group: {
      fromThisGame: (n: number) =>
        n === 0 ? 'All factory' : isOne(n) ? `${n} value from this game` : `${n} values from this game`,
      unsaved: 'Not saved',
      reset: 'Reset this group',
      resetAria: (group: string) => `Reset this group: ${group}`,
      tube: (n: number) => `(PS${n})`,
    },
    sections: {
      general: 'Whole tube',
      puff: 'Puff',
      sip: 'Sip',
    },
    // The keys are the core's (`own`, `general`, `factory`); what is seen follows the glossary.
    origin: {
      own: FROM_THIS_GAME,
      general: 'From the sensitivity',
      factory: FACTORY,
    },
    unsavedField: 'Not saved',
    reset: 'Reset',
    resetAria: (name: string) => `Reset ${name}`,
    resetAll: 'Reset all',
    kpa: (value: string) => `≈ ${value} kPa`,
    yes: 'Yes',
    no: 'No',
    preset: {
      button: 'Set the left tube as a proportional trigger',
      text:
        'This is a preset: it sets the left tube as a proportional trigger (release 3, soft 6, hard 12 and maximum 60 %), for both sip and puff. From the factory, the controller uses 8/40/70 on all four tubes.',
    },
  },

  /**
   * The name and the description of each Advanced setting, by the core's code (`ParamCode`, phase 5 R1): one entry for the
   * four tubes and for sip and puff. The description is the help under the field; the CSV keeps its own, in English.
   */
  params: {
    max_pressure: { label: 'Maximum pressure', description: 'Pressure taken as 100 %' },
    gesture_margin: { label: 'Gesture margin', description: 'Keeps the gesture from flickering on release' },
    release_threshold: { label: 'Release threshold', description: 'Below this, the inputs are released' },
    soft_threshold: { label: 'Soft threshold', description: 'From here, the soft input turns on' },
    hard_threshold: { label: 'Hard threshold', description: 'From here, the hard input turns on' },
    maximum: { label: 'Maximum', description: 'At this point, the proportional output is at its maximum' },
    soft_delay: { label: 'Soft delay', description: 'Wait before the soft input turns on' },
    useful_travel: { label: 'Useful travel', description: 'How much of the joystick’s travel is used, from the center to the end' },
    dead_zone: { label: 'Dead zone', description: 'Center part of the travel that doesn’t move the axis' },
    curve: { label: 'Curve', description: 'Shape of the curve (1 = straight)' },
    invert_x: { label: 'Invert the X axis', description: 'Inverts the X axis (left ↔ right)' },
    invert_y: { label: 'Invert the Y axis', description: 'Inverts the Y axis (up ↔ down)' },
    startup_samples: { label: 'Startup samples', description: 'Samples used to work out the zero at startup' },
    max_zero_distance: { label: 'Maximum distance from the saved zero', description: 'A new zero farther than this from the saved one is rejected' },
    flat_band: { label: 'Flat reading band', description: 'How much the reading can move and still count as flat' },
    flat_time: { label: 'Flat reading time', description: 'Time the reading stays flat before the zero is worked out again' },
    max_rezero_step: { label: 'Maximum re-zero step', description: 'The most the zero can change in one re-zero' },
  } satisfies Record<ParamCode, { label: string; description: string }>,
  /** The words for the units of the Advanced settings (`ParamView.unit`) that change with the language; kPa, ms and % are written as they are. */
  paramUnits: {
    counts: 'counts',
    samples: 'samples',
  },
  /** The title of each Advanced group, by the core's `Grupo.kind`: a pressure group is named after its tube (the screen adds «(PS2)»). */
  groups: {
    sensor: (n: number) => capitalize(tubeOf(n)),
    joystick: 'Joystick',
    auto_zero: 'Auto-zero',
  } satisfies Record<Group['kind'], unknown>,
  /**
   * What is wrong in a profile, by the core's code (`Problem.code`, phase 5 R2): the import report and the controller's
   * format checks. The validator's warnings say what is wrong and, when possible, what to do; one the app has no code for
   * comes out as `unknown`, with the validator's original message (in English). `logic/problems.ts` puts the parameters in.
   */
  /**
   * What the controller does with a mode that it doesn’t simply run, by the core's `ModeState.code` (`logic/labels.ts`,
   * `modeStateText`): in the import report and the other modes of the editor, next to the mode's name. `channel` is cell C
   * of the mode as the controller reads it (empty if it has none).
   */
  modeStates: {
    not_usb: (channel: string) =>
      `${channel === '' ? 'It has no channel' : `Its channel is “${channel}”, not usb or both`}: the controller enters this mode when a row changes mode, but runs none of its rows, not even the one that changes mode. To leave it, switch to another slot or unplug the controller.`,
    ignored: (max: number) => `The controller only loads ${max} modes: it never reaches this one.`,
    misread:
      'From here on the controller numbers the modes differently: what shows isn’t what it runs. Until it’s fixed the profile can’t be saved, and the error says which cell to check.',
  } satisfies Record<Exclude<ModeState['code'], 'runs'>, unknown>,
  /** Why the controller doesn’t run a row, or why it isn’t available on this board, by the core's `RowReason.code` (`logic/labels.ts`, `rowReasonText`). */
  rowReasons: {
    unsupported_setting: 'profile setting not supported in this version',
    // The range of the setting's value, both ends included, as integers.
    invalid_setting_value: (min: number, max: number) => `value not valid: the controller accepts a whole number from ${min} to ${max}`,
    unsupported_sequence: 'input sequence not supported in this version',
    unsupported_input: 'input not supported in this version',
    unsupported_function: 'function not supported in this version',
    unsupported_output: 'output not supported in this version',
    // `xbox` is the Xbox output's name on screen (or its CSV name if it has none).
    playstation_output: (xbox: string) => `PlayStation output; on this controller it’s the same as “${xbox}”`,
    // The board's pressure sensor of that tube: «left tube (PS1)».
    sensor_not_fitted: (sensor: number) => `${tubeOf(sensor)} (PS${sensor}) not mounted`,
    lip_not_fitted: 'lip sensor not mounted',
    joystick_not_fitted: 'joystick not mounted',
    in_jack_not_fitted: 'this board has no IN jack',
    // The reasons of the mode, in each of its rows (the mode's own warning is in `modeStates`).
    mode_not_usb: 'this mode isn’t for USB: the controller doesn’t run its rows',
    mode_ignored: (max: number) => `the controller only loads ${max} modes: it doesn’t run this one`,
    mode_misread: 'the controller numbers the modes differently from here: until it’s fixed the profile can’t be saved',
    // `row` is where the controller ends the mode, earlier than the app.
    mode_ends_early: (row: number) => `the controller ends this mode at row ${row}: it doesn’t read this row as part of it`,
    too_many_rows: (max: number) => `the controller loads at most ${max} rows per mode: this one is past the limit`,
    row_too_long: (max: number) => `the row is longer than ${max} bytes: the controller doesn’t read it`,
  } satisfies Record<RowReason['code'], unknown>,
  /**
   * What happens with an advanced-settings row or a sensitivity row, by the core's `AdvancedReason.code` (`logic/advanced.ts`,
   * `advancedReasonText`). `name` is the setting's full name; the numbers come already formatted.
   */
  advancedReasons: {
    unknown_setting: 'this version of the app doesn’t know this setting: it’s left as it is',
    repeated_key: 'this key appears more than once: the last row counts',
    looks_like_fraction: (value: string, percentage: string) => `it looks like a fraction (${value}) and not a percentage (${percentage})`,
    value_edge_space: (name: string, space: string, atStart: boolean) =>
      `the value of “${name}” has ${space} ${atStart ? 'at the start' : 'at the end'}, which the controller doesn’t trim, so it doesn’t read the value as a number; delete that space`,
    ambiguous_thousands: (text: string, name: string, digits: string) =>
      `“${text}” is ambiguous in “${name}”: it could be a number in the thousands or one with three decimal places; write it without separators (${digits})`,
    not_a_number: (text: string, name: string) => `“${text}” isn’t a number (in “${name}”)`,
    not_finite: (name: string) => `“${name}” must be a number`,
    out_of_range: (value: string, name: string, min: string, max: string) => `${value} isn’t valid for “${name}”: it must be between ${min} and ${max}`,
    not_integer: (name: string) => `“${name}” must be a whole number`,
    not_zero_or_one: (name: string) => `“${name}” must be 0 or 1`,
    repeated_rows: (times: number) => `the key appeared ${times} ${isOne(times) ? 'time' : 'times'}: only the last row is kept`,
    name_had_spaces: 'the name had extra spaces',
    name_saved_as: (name: string, key: string) => `the name “${name}” is saved as ${key}`,
    value_had_spaces: 'the value had extra spaces',
    value_saved_as: (value: string, saved: string) => `the value “${value}” is saved as ${saved}`,
    edge_space_not_sent: (field: string, space: string, atStart: boolean) =>
      `${field} had ${space} ${atStart ? 'at the start' : 'at the end'}, which the controller wouldn’t trim, but that space never reaches the controller: ${field} is sent and saved without it`,
    sent_as: (field: string, text: string) => `${field} is sent and saved as “${text}”`,
    // The pieces: which cell of the row, the space by its code point, and a value with its unit.
    fields: { name: 'the name', value: 'the value' } satisfies Record<RowField, string>,
    space: (code: number) =>
      code === 0xa0 ? 'a no-break space (U+00A0)' : `a whitespace character (U+${code.toString(16).toUpperCase().padStart(4, '0')})`,
    withUnit: (value: string, unit: string) => (unit === '' ? value : `${value} ${unit}`),
  } satisfies Record<AdvancedReason['code'] | 'fields' | 'space' | 'withUnit', unknown>,
  problems: {
    filename_missing: 'The file name is missing from cell A2 of the first sheet.',
    filename_unsafe: 'The file name in cell A2 isn’t valid: it has to end in .csv and can’t have spaces, double quotes, slashes, backslashes, colons, asterisks, question marks, angle brackets or vertical bars.',
    filename_reserved: 'The file name in cell A2 is reserved by Windows (CON, NUL, COM1…): choose another one.',
    filename_too_long: 'The file name in cell A2 is longer than 31 characters, the most the controller accepts.',
    filename_is_prefs: 'The file name in cell A2 is the name of the file where the controller stores its sensitivity: a profile can’t have that name.',
    filename_is_default: 'The file name in cell A2 is the name of the QuadStick fallback profile: it’s better to give this profile another name.',
    too_many_modes: 'The profile has more than 16 modes: from this one on, they never run.',
    too_many_rows: 'This mode has more than 128 rows: from this one on, the controller doesn’t read them.',
    channel_inexact: 'The mode’s channel (cell C) isn’t exactly usb, bluetooth, both or none.',
    channel_both_needs_newer_firmware: 'The “both” channel only works on a newer version of the QuadStick.',
    mouse_keyboard_usb_only: 'On a QuadStick, the mouse and the keyboard only work on the USB channel: in this mode they would do nothing.',
    setting_has_no_effect: 'The QuadStick stores this setting but does nothing with it.',
    value_meaning_changed: 'This value doesn’t mean the same thing on old versions of the QuadStick as on new ones.',
    boot_usb_hides_drive: 'With this USB mode at startup, the QuadStick no longer shows up as a disk drive.',
    mode_usb_hides_drive: 'While this mode is active, the QuadStick doesn’t show up as a disk drive.',
    row_without_output: 'This row has no output in column A: it does nothing.',
    legacy_output_name: 'This output uses an old QuadStick name: its firmware still accepts it, though it isn’t in the official program’s list.',
    unknown_output: 'This output (column A) isn’t one the QuadStick knows.',
    reset_quadstick_bootloader: 'This output restarts the QuadStick and, if the button is held down, leaves it in update mode.',
    legacy_input_name: 'This input uses an old QuadStick name: its firmware still accepts it, though it isn’t in the official program’s list.',
    unknown_input: 'This input isn’t one the QuadStick knows: correct it or leave it blank.',
    empty_function: 'The function in column B is empty: it’s taken as “normal”.',
    inexact_function: 'The function in column B doesn’t exactly match any the QuadStick knows.',
    extra_function_numbers: 'The function in column B has more numbers than it uses: the extra ones don’t count.',
    function_number_not_integer: 'A number in the function in column B isn’t a whole number.',
    function_number_negative: 'A number in the function in column B is negative, and the function doesn’t accept negative numbers.',
    function_number_too_large: 'The first number of the function in column B is over 16383, the most that fits.',
    function_number_out_of_range: 'A number in the function in column B is outside the range known to work.',
    mode_setting_in_wrong_column: 'This mode setting has its value in column B, and it has to go in column C.',
    mode_setting_without_value: 'This mode setting has no value in column C.',
    mode_setting_not_integer: 'The value of this mode setting has to be a whole number.',
    setting_too_large: 'The value of this setting is too large a number for the controller.',
    unknown_setting: 'This setting isn’t one the QuadStick knows.',
    setting_in_wrong_column: 'In the preferences the value goes in column B, and this one is in column C.',
    setting_without_value: 'This setting has no value in column B.',
    setting_not_integer: 'The value of this setting has to be a whole number.',
    setting_out_of_range: 'The value is outside the range the official QuadStick program accepts.',
    toggle_not_zero_or_one: 'This is a yes-or-no setting: its value has to be 0 or 1.',
    newer_choice: 'This value is newer than the ones this app knows: the controller may not understand it.',
    unknown_choice: 'This value isn’t one of the setting’s options.',
    paired_settings_too_close: 'This value has to be above the setting it’s paired with (for example, the hard threshold above the soft one), with some margin.',
    thresholds_too_close: 'The sip or puff thresholds have to be at least 2 points apart: the soft one below the hard one, and the hard one below the maximum.',
    no_device_sheet: 'There’s no QuadStick sheet: the file has to start with a “Profile Name”, “Preferences” or “Infrared” sheet.',
    rows_before_first_sheet: 'The rows before the first sheet aren’t read: they can be removed or moved.',
    inexact_sheet_keyword: 'The word that opens this sheet in column A isn’t exactly the one the QuadStick expects, so it would skip the whole sheet.',
    row_after_mode_end: 'This row comes after the blank line that ends the mode, so it isn’t read: move it above that line.',
    cell_line_break: 'A cell has a line break, which the controller would read as another row: the text has to be on a single line.',
    row_too_long_for_device: 'This row is over 1023 bytes, the most the controller reads at once: shorten it.',
    cell_too_long: 'This cell is over 63 characters and the controller only reads the beginning: shorten it.',
    unsupported_character: 'This cell has a character the controller doesn’t read, and it stops reading there: it’s better to use only letters without accents, digits and simple symbols.',
    row_too_long: (row: number, max: number, length: number) =>
      `Row ${row} is over ${max} bytes (${length}), the most the controller reads at once, so the controller doesn’t use this profile and runs the factory one instead: shorten that row in the profile file (for example, the note in column K).`,
    device_prefs_sheet_only: (row: number, cellText: string, seenAs: SeenAs) =>
      `The controller reads the sheet on row ${row} (cell A${row}: “${cellText}”) as preferences, ${SEEN_AS[seenAs] ?? seenAs}: it applies its values even though they don’t show in this game’s sensitivity. If it’s the preferences sheet, put “Preferences” in cell A${row} of the profile file; if not, change what it says so it doesn’t start with “Preferences”.`,
    app_prefs_sheet_only: (row: number, cellText: string) =>
      `The controller doesn’t read the sheet on row ${row} (cell A${row}: “${cellText}”) as preferences: its values show in this game’s sensitivity, but the controller doesn’t apply them. It only recognizes it if the cell says exactly “Preferences”, capitalized that way: fix it in the profile file.`,
    prefs_sheet_ends_early: (row: number, start: number, cellText: string, opens: OpenedSheet | null) =>
      `The controller ends the preferences sheet that starts on row ${start} at row ${row}, ${opens === null ? 'which it reads as a blank line' : `where it reads cell A${row} (“${cellText}”) as the start of ${SHEET[opens] ?? opens}`}: it doesn’t apply the values below as they show in this game’s sensitivity. Change what cell A${row} says in the profile file.`,
    mode1_channel: (row: number, channel: string) =>
      `The channel of mode 1 (cell C${row}) ${channel === '' ? 'is empty' : `is “${channel}”`}, and the controller only runs mode 1 on usb or both: with another channel it doesn’t use this profile and runs the factory one. Put “usb” in that cell of the profile file.`,
    mode1_earlier_sheet: (row: number, cellText: string, seenRow: number) =>
      `The controller runs the sheet on row ${row} (cell A${row}: “${cellText}”) as mode 1, and here mode 1 shows on row ${seenRow}: what shows isn’t what the controller runs. Change what cell A${row} says in the profile file, or remove that sheet.`,
    mode1_read_as_other_sheet: (row: number, cellText: string, opens: OpenedSheet, otherRow: number | null) =>
      `The controller doesn’t read row ${row} as mode 1: it reads cell A${row} (“${cellText}”) as the start of ${SHEET[opens] ?? opens}, not of a mode, and ${consequence(otherRow)}. Change that cell in the profile file so it starts with “Profile” (for example, “Profile Name”).`,
    mode1_misread: (row: number, otherRow: number | null) =>
      `The controller doesn’t read the mode 1 sheet on row ${row}, where the app sees it: an earlier row makes it read the file differently (for example, another sheet without the blank line that ends it), and ${consequence(otherRow)}. Check the earlier rows in the profile file.`,
    mode1_unrecognized: (row: number, cellText: string, otherRow: number | null) =>
      `The controller doesn’t recognize the mode 1 sheet: cell A${row} says “${cellText}” and has to start exactly with “Profile”, capitalized that way (for example, “Profile Name”). Because of this, ${consequence(otherRow)}: fix it in the profile file.`,
    mode1_ends_early: (row: number, cellText: string, opens: OpenedSheet | null) =>
      opens === null
        ? `The controller ends mode 1 at row ${row}, which it reads as a blank line: it doesn’t run that row or the ones below, even though here they show in mode 1. Change what cell A${row} says in the profile file.`
        : `The controller ends mode 1 at row ${row}: it reads cell A${row} (“${cellText}”) as the start of ${SHEET[opens] ?? opens}, so it doesn’t run that row or the ones below, even though here they show in mode 1. Change what cell A${row} says in the profile file.`,
    /**
     * From mode 2 on, the controller numbers the modes differently from the app, on one side only: either the app has mode
     * `appMode` on row `row` and the controller doesn't read that row as its start (`controllerMode` is `null`), or the
     * controller reads mode `controllerMode` there and the app has none (`appMode` is `null`). The core never sets both;
     * if it did, the app side's sentence is the one that holds.
     */
    mode_numbering: (row: number, appMode: number | null, controllerMode: number | null) =>
      appMode !== null
        ? `The controller doesn’t read row ${row} as the start of mode ${appMode}, where it shows here: cell A${row} has to start exactly with “Profile”, capitalized that way (for example, “Profile Name”), and the rows above it mustn’t make the controller read it differently. Because of this, ${DIFFERENT_MODE}: fix it in the profile file.`
        : controllerMode !== null
          ? `The controller reads the sheet on row ${row} as mode ${controllerMode}, and here it isn’t a mode, so ${DIFFERENT_MODE}. Change what cell A${row} says in the profile file so it doesn’t start with “Profile”.`
          : `The controller numbers the modes differently from row ${row} on, so ${DIFFERENT_MODE}. Check cell A${row} and the words that start the sheets above it in the profile file.`,
    /** `reason` is one of `prefsReasons`, already written. */
    prefs_csv_unusable: (reason: string) => `The controller wouldn’t use the sensitivity file that would be sent the way it shows here: ${reason}.`,
    /** `reason` is still the core's sentence (Spanish) until phase 5 R4 turns it into a code. */
    advanced_row: (key: string, reason: string) => `${key}: ${reason}`,
    own_sensitivity: (count: number) =>
      `This profile sets this game’s sensitivity (${count} ${isOne(count) ? 'preference' : 'preferences'}): it’s used instead of the controller’s.`,
    helper_tab_skipped: (tab: string) =>
      `The “${tab}” tab is a help tab (“Inputs”, “Outputs”…) and wasn’t imported. Nothing needs to be done: it isn’t a mode.`,
    tab_not_mode: (tab: string) =>
      `The “${tab}” tab looks like it has assignments, but its cell A1 doesn’t say it’s a mode, so it wasn’t imported. To import it, write “Profile Name” in its cell A1.`,
    too_many_tabs: (max: number) => `The Excel file has more than ${max} tabs: only the first ones were read. ${SPLIT_HINT}`,
    tab_too_many_rows: (tab: string, max: number) => `The “${tab}” tab has more than ${max} rows: only the first ones were read. ${SPLIT_HINT}`,
    book_too_many_rows: (max: number) => `The Excel file has more than ${max} rows in all: the tabs up to there were read. ${SPLIT_HINT}`,
    excel_columns_rejoined:
      'Excel had put each row into a single column when the file was opened with a double-click: the rows with quotes were split again, and nothing is missing.',
  } satisfies Record<Problem['code'], unknown>,
  /**
   * The review of the open profile, by the core's `Finding.code` (`logic/findings.ts`, `findingText`): «what» the controller
   * will do differently from what the profile says, and «why» it matters. `gesture` and the buttons come already named;
   * `what` has a variant for a finding with no editable gesture (`whatAny`) or with only its file row (`whatRow`).
   */
  findings: {
    // Its why is the mode's own warning (`modeStates`).
    mode_not_running: { what: 'The controller runs none of the rows of this mode.' },
    row_not_runnable: {
      what: (gesture: string) => `The controller doesn’t run the row of “${gesture}”.`,
      whatRow: (row: number) => `The controller doesn’t run row ${row} of the profile.`,
      whatAny: 'The controller doesn’t run one of the rows of this mode.',
      // `reason` is the row's reason (`rowReasons`), lowercase and without a period.
      why: (reason: string) => `That row does nothing on the controller: ${reason}.`,
    },
    // Its what is the problem itself (`problems`), as the import report shows it.
    validator: {
      why: (isError: boolean): string =>
        isError
          ? 'It’s an error of the QuadStick format: the profile isn’t valid like this on a QuadStick.'
          : 'It’s a warning of the QuadStick format: worth a look, although it may be on purpose.',
    },
    mode_no_exit: {
      what: 'No gesture of this mode changes mode on the controller.',
      // Another mode: unplugging the controller starts it again in mode 1.
      why: 'Once the controller is in this mode it stays there: the only way out is to switch to another slot or unplug the controller.',
      // Mode 1, where the controller starts: unplugging it brings it back here.
      whyFirst: 'The controller starts in this mode and never leaves it: the other modes of the profile can never be used.',
    },
    mode_unreachable: {
      what: 'The controller can never get to this mode.',
      why: 'Starting from mode 1, the gestures that change mode never get here: the controller never runs this mode.',
    },
    mode_change_differs: {
      what: 'The gestures that change mode here aren’t the ones of the first mode that has them.',
      why: 'It works, but it’s easy to get lost: the same gesture doesn’t change mode the same way in every mode.',
    },
    force_off_nothing_latched: {
      what: (gesture: string, button: string) => `“${gesture}” turns off “${button}”, but nothing in this mode leaves it on.`,
      whatAny: (button: string) => `A row turns off “${button}”, but nothing in this mode leaves it on.`,
      why: 'The “Force off” behavior only releases a button that another row of this mode left on (“Toggle”, “Latch”…) or one that an earlier row of this mode presses. Here there’s neither, so the row does nothing.',
    },
    gesture_twice: {
      what: (gesture: string, buttons: readonly string[]) =>
        `“${gesture}” is on ${buttons.length} rows of this mode: ${listOf(buttons)}.`,
      whatAny: (buttons: readonly string[]) => `The same gesture is on ${buttons.length} rows of this mode: ${listOf(buttons)}.`,
      why: 'The controller runs all of them at once. It may be on purpose, like a key combination; if not, remove the rows left over.',
    },
    // The thresholds (or the D-pad rings) a mode sets can't be used together with the profile's: while the mode is
    // active, the controller keeps the profile's.
    mode_thresholds_ignored: {
      what: 'The controller doesn’t use the thresholds this mode sets: it keeps the profile’s.',
      whatRings: 'The controller doesn’t use the D-pad rings this mode sets: it keeps the profile’s.',
      // `detail` is which values clash (`sensitivity.problems`), lowercase and without a period.
      why: (detail: string) => `The controller can’t use them together with the profile’s values: ${detail}.`,
    },
  } satisfies Record<Finding['code'], unknown>,
  /** The review panel of the editor (`components/ReviewPanel.tsx`) and its counter next to the profile’s name. */
  review: {
    title: 'Review',
    // On the counter: how many findings the review has.
    count: (n: number) => (isOne(n) ? 'Review: 1 finding' : `Review: ${n} findings`),
    none: 'Review: no findings',
    // Under the first 50 findings: shows the rest.
    more: (n: number) => `And ${n} more`,
    goTo: 'Go to it',
    remove: 'Remove this row',
    close: 'Close the review',
    serious: 'Serious',
    warning: 'Warning',
    note: 'Note',
    // Where a finding is.
    inMode: (mode: number) => `Mode ${mode}`,
    inModeRow: (mode: number, row: number) => `Mode ${mode}, row ${row}`,
    atRow: (row: number) => `Row ${row}`,
    // The button that copies the plain-text summary of the profile, and what the live region says after.
    copySummary: 'Copy what this profile does',
    copied: 'Copied to the clipboard.',
    copyFailed: 'Couldn’t copy to the clipboard.',
    // The counts after «Review:» in that summary.
    summarySerious: (n: number) => `${n} serious`,
    summaryWarning: (n: number) => (isOne(n) ? '1 warning' : `${n} warnings`),
    summaryNote: (n: number) => (isOne(n) ? '1 note' : `${n} notes`),
    // After the «saved» notice, when the saved profile still has serious findings.
    savedWithSerious: (n: number) =>
      isOne(n)
        ? 'The review still has 1 serious finding: the controller won’t do everything the profile says.'
        : `The review still has ${n} serious findings: the controller won’t do everything the profile says.`,
  },
  /** Why the controller wouldn’t use a sensitivity file, by the core's `PrefsReason.kind`: what goes after the colon of `problems.prefs_csv_unusable`. */
  prefsReasons: {
    row_too_long: (row: number, max: number, length: number) =>
      `its row ${row} is over ${max} bytes (${length}), the most the controller reads at once, so the controller runs the factory profile`,
    no_recognised_sheet:
      'it has no sheet the controller recognizes (one that starts with “Preferences”, capitalized that way), so the controller runs the factory profile',
    device_reads_sheet: (row: number, cellText: string) =>
      `the controller reads its sheet on row ${row} (“${cellText}”) as preferences, but the app doesn’t`,
    app_reads_sheet: (row: number, cellText: string) =>
      `the app reads its sheet on row ${row} (“${cellText}”) as preferences, but the controller doesn’t`,
    device_ends_sheet: (row: number, end: number, cellText: string) =>
      `the controller ends its preferences sheet that starts on row ${row} at row ${end} (“${cellText}”), but the app doesn’t`,
  } satisfies Record<PrefsReason['kind'], unknown>,

  importExport: {
    title: IMPORT_AND_EXPORT,
    importTitle: 'Import a profile',
    importText:
      'Open a QuadStick profile (.csv or .xlsx). The controller tries it live; it isn’t saved until “Save” is pressed.',
    intoOpenProfile: (name: string) => `It will be loaded into the open profile, “${name}”, replacing what it has now.`,
    intoNewProfile: 'A profile with no game will be created with the file’s name.',
    choose: 'Choose file…',
    importing: 'Importing…',
    reportTitle: 'Import report',
    // The modes the controller loads (those it runs and those it enters without running their rows), and their rows.
    summary: (does: number, total: number, modes: number) =>
      `This controller runs ${does} of ${total} ${isOne(total) ? 'row' : 'rows'}, in ${modes} ${isOne(modes) ? 'mode' : 'modes'}.`,
    factorySummary: 'The controller wouldn’t use this profile: it would run the factory one until the errors below are fixed.',
    // Instead of the count, when the controller misreads mode 1 and so loads none of the modes that show (and doesn’t
    // fall back to the factory profile either).
    misreadSummary:
      'The controller doesn’t number the modes the way they show here: none of them would run as it shows. The errors below say which cell to fix.',
    // After a mode's name: how many of its rows the controller runs.
    modeCount: (does: number, total: number) => `${does} of ${total}`,
    supportedTitle: 'What this controller runs',
    unsupportedTitle: 'What it doesn’t run, and why',
    problemsTitle: 'File warnings',
    error: 'Error',
    warning: 'Warning',
    cell: (c: string) => `Cell ${c}`,
    none: 'None.',
    convertedNote: 'The report is from before converting. The editor shows the result.',
    convertedOnImport: (n: number) =>
      `${n} ${isOne(n) ? 'output came' : 'outputs came'} with a PlayStation name and now ${isOne(n) ? 'has' : 'have'} the Xbox one: the controller only reads Xbox names.`,
    advancedTitle: 'Advanced settings in the profile',
    advancedRead: (n: number) =>
      n === 0
        ? 'The file has no advanced settings.'
        : isOne(n)
          ? `${n} advanced setting was read from the file. It’s unsaved, like the rest of the profile.`
          : `${n} advanced settings were read from the file. They’re unsaved, like the rest of the profile.`,
    advancedDiscarded: (n: number) =>
      isOne(n)
        ? `${n} row isn’t valid and the controller ignores it (it doesn’t count among the settings read):`
        : `${n} rows aren’t valid and the controller ignores them (they don’t count among the settings read):`,
    goToEditor: 'View in the editor',
    exportTitle: 'Export the open profile',
    exportText:
      'Saves a copy to a text file (.csv), to edit by hand or to share. To open it in Excel, “Export for Excel (.xlsx)” is better: depending on the regional settings of Windows, a .csv opened with a double-click gets garbled.',
    exportCsv: 'Export CSV',
    exportXlsx: 'Export for Excel (.xlsx)',
    exportNoProfile: 'Open a profile to export it.',
    exported: (path: string) => `Profile exported to ${path}`,
  },

  profilesFolder: {
    title: 'Profiles folder',
    text:
      'Profiles are saved here, one .csv file per game. They open in a text editor; for Excel, it’s better to export an .xlsx.',
    origin: {
      setting: 'Chosen in the app',
      argument: 'Set when the app is opened, by whoever installed it',
      environment: 'Set when the app is opened, by whoever installed it',
      default: 'Factory folder',
    },
    change: 'Change folder…',
    changing: 'Changing…',
    loading: 'Looking for the folder…',
    reasonLocked: 'It can’t be changed here: the folder is set by the way the app is opened.',
    reasonChanges: 'Save or discard the changes to the open profile before changing the folder.',
    // No final period: next to a long path it would look like part of it.
    changed: (path: string) => `Profiles will be saved in ${path}`,
    stayBehind: (previous: string) => `Profiles in the previous folder stay where they were: ${previous}`,
    // What there is to say about the saved choice (the core's `FolderNotice`). `byDefault`: the factory folder is used
    // instead; `reason`, why the saved path isn’t valid, already written (`errors.cause.folder`).
    notice: {
      unreadable: (byDefault: boolean) =>
        `The saved folder choice couldn’t be read (the settings file is damaged or from another version)${byDefault ? '; the factory folder is used instead' : ''}.`,
      invalid: (path: string, reason: string, byDefault: boolean) =>
        `The saved choice (${path}) isn’t valid: ${reason}${byDefault ? '; the factory folder is used instead' : ''}.`,
      not_used: (path: string) =>
        `The saved choice is ${path}; it isn’t used now because whoever installed the app set another folder.`,
    } satisfies Record<FolderNotice['code'], unknown>,
  },

  // ----------------------------------------------------------------------- dialogs

  dialogs: {
    files: {
      importTitle: 'Import a profile',
      folderTitle: 'Choose the profiles folder',
      importFilter: 'QuadStick profiles (.csv, .xlsx)',
      imageTitle: 'Choose a cover image',
      imageFilter: 'Images (.png, .jpg)',
      exportTitle: {
        csv: 'Export the profile to CSV',
        xlsx: 'Export the profile for Excel',
        txt: 'Save the diagnostics report',
      },
      exportFilter: {
        csv: 'CSV profile (.csv)',
        xlsx: 'Excel workbook (.xlsx)',
        txt: 'Diagnostics report (.txt)',
      },
    },
    reset: {
      groupTitle: (group: string) => `Reset ${group}?`,
      allTitle: 'Reset all advanced settings?',
      groupText: (own: number) =>
        `${isOne(own) ? `${own} value from this game will be lost` : `${own} values from this game will be lost`} in this group. The settings go back to the sensitivity (this game’s or, if it doesn’t set one, the controller’s) or to the factory ones.`,
      allText: (own: number) =>
        own === 0
          ? 'The settings go back to the sensitivity (this game’s or, if it doesn’t set one, the controller’s) or to the factory ones.'
          : `${isOne(own) ? `${own} value from this game will be lost` : `${own} values from this game will be lost`}. The settings go back to the sensitivity (this game’s or, if it doesn’t set one, the controller’s) or to the factory ones.`,
      note: 'Nothing is saved until “Save” is pressed; “Discard” undoes it.',
      reset: 'Reset',
      cancel: 'Cancel',
    },
    triggerPreset: {
      title: 'Replace the left tube thresholds with the preset?',
      text:
        'The left tube already has other thresholds set in this game that don’t match the preset. They’ll be replaced with release 3, soft 6, hard 12 and maximum 60 %, for both sip and puff.',
      note: 'Nothing is saved until “Save” is pressed; “Discard” undoes it.',
      apply: 'Apply the preset',
      cancel: 'Cancel',
    },
    discard: {
      title: 'Discard the unsaved changes?',
      text: (name: string, fromProfile: boolean, withAdvanced: boolean, fromController: boolean) =>
        `The unsaved changes to ${[fromProfile ? `“${name}”${withAdvanced ? ' (with its advanced settings)' : ''}` : null, fromController ? 'the controller values' : null].filter((x) => x !== null).join(' and to ')} will be lost.`,
      note: 'The profile and the controller go back to the last saved state. This can’t be undone.',
      discard: 'Discard the changes',
      goBack: 'Go back',
    },
    close: {
      title: 'Close without saving?',
      text: 'There are unsaved changes. If the app closes now, they’re lost and the controller goes back to the last saved state.',
      discardAndClose: 'Discard and close',
      goBack: 'Go back',
      pcCopyTitle: 'Close with the PC copy out of date?',
      pcCopyText:
        'The controller has the latest version, but it couldn’t be copied to this PC’s profiles folder (it may be open in another program). On closing, the copy is tried again for a few seconds; if that fails, the PC keeps the previous version and the latest one is only on the controller.',
      pcCopyToo: 'The PC copy is also out of date: the last save is only on the controller.',
      closeAnyway: 'Close anyway',
      slotsTitle: 'Close without saving the slots?',
      slotsText:
        'The changes to the controller slots aren’t saved. If the app closes now, they’re lost and the controller keeps the slots it has.',
      slotsToo: 'The changes to the controller slots aren’t saved either.',
    },
    replace: {
      title: 'Replace the controller’s profile?',
      text: (replaces: string, name: string) =>
        `The controller already has the profile “${replaces}”. It will be replaced with “${name}”.`,
      note: 'In this version the controller stores only one profile.',
      replace: 'Replace',
      cancel: 'Cancel',
    },
    otherVersion: {
      title: 'Replace the other version of the profile?',
      controller: (profile: string) =>
        `The controller has another version of “${profile}” that this PC doesn’t have. It will be replaced with the one here.`,
      pc: (profile: string) => `The file for “${profile}” changed outside the app. It will be replaced with the one here.`,
      note: 'The version being replaced is kept separately as a backup.',
      replace: 'Replace',
      cancel: 'Cancel',
    },
    controllerPrefs: {
      title: 'Use the values from here on the controller?',
      text: (changes: string) => `The controller has different sensitivity values from the ones changed here: ${changes}.`,
      // One of the values in `text`: the preference, what the controller has and what is here (the core's `PrefConflict`).
      conflict: (pref: string, controller: number, here: number) => `“${pref}”: ${controller} on the controller, ${here} here`,
      note: 'If the values from here are used, the controller saves them in place of the ones it has, and the other games that inherit them start using them. If the controller’s are kept, the values from here are discarded and the rest is saved. Going back saves nothing, and the values from here stay unsaved.',
      useHere: 'Use the values from here',
      keepController: 'Keep the controller’s values',
      goBack: 'Go back',
    },
    unreadablePrefs: {
      title: 'Replace the controller values?',
      text:
        'The sensitivity values the controller stores can’t be used as they’re written. On saving, they’re replaced with the ones from here, written correctly.',
      note: 'The other games that inherit the controller values start using these. Going back saves nothing.',
      replace: 'Replace them',
      goBack: 'Go back',
    },
    noController: {
      title: 'Save without the controller?',
      text:
        'To save on the controller, it has to be connected. Without it, the profile can be saved on the PC, with its advanced settings, and “Games” shows it as it is now. It can also be exported to a file.',
      // Only if the controller's values have been changed (they live on the controller, not in the profile).
      controllerValues:
        'The controller values that were changed don’t go on the PC or in the file: they’re only saved on the controller, with the controller connected.',
      savePc: 'Save on the PC',
      export: 'Export CSV',
      goBack: 'Go back',
      // Only the controller's values were changed: there is nothing of the profile to save on the PC.
      onlyControllerTitle: 'Can’t save without the controller',
      onlyControllerText: 'Only the controller values were changed, and they’re only saved on the controller: connect it and save.',
      ok: 'OK',
    },
    switchProfile: {
      title: 'There are unsaved changes',
      text: (name: string, fromProfile: boolean, fromController: boolean) =>
        `Before continuing, save or discard the changes to ${[fromProfile ? `“${name}”` : null, fromController ? 'the controller values' : null].filter((x) => x !== null).join(' and to ')}.`,
      saveAndContinue: 'Save and continue',
      discardAndContinue: 'Discard and continue',
      goBack: 'Go back',
    },
  },

  // --------------------------------------------------------------- controller names

  /** The controller's inputs (column C of the profile). */
  inputs: {
    mp_left_sip: 'Hard sip · left tube',
    mp_left_sip_soft: 'Soft sip · left tube',
    mp_left_puff: 'Hard puff · left tube',
    mp_left_puff_soft: 'Soft puff · left tube',
    mp_center_sip: 'Hard sip · center tube',
    mp_center_sip_soft: 'Soft sip · center tube',
    mp_center_puff: 'Hard puff · center tube',
    mp_center_puff_soft: 'Soft puff · center tube',
    mp_right_sip: 'Hard sip · right tube',
    mp_right_sip_soft: 'Soft sip · right tube',
    mp_right_puff: 'Hard puff · right tube',
    mp_right_puff_soft: 'Soft puff · right tube',
    right_sip: 'Hard sip · side tube',
    right_sip_soft: 'Soft sip · side tube',
    right_puff: 'Hard puff · side tube',
    right_puff_soft: 'Soft puff · side tube',
    lip: 'Lip',
    left: 'Joystick left',
    right: 'Joystick right',
    up: 'Joystick up',
    down: 'Joystick down',
    digital_in_1: 'Button 1 · IN jack (tip)',
    digital_in_2: 'Button 2 · IN jack (ring)',
    // Tube combinations: several mouthpiece tubes at once.
    mp_left_center_sip: 'Hard sip · left and center tubes',
    mp_left_center_sip_soft: 'Soft sip · left and center tubes',
    mp_left_center_puff: 'Hard puff · left and center tubes',
    mp_left_center_puff_soft: 'Soft puff · left and center tubes',
    mp_right_center_sip: 'Hard sip · center and right tubes',
    mp_right_center_sip_soft: 'Soft sip · center and right tubes',
    mp_right_center_puff: 'Hard puff · center and right tubes',
    mp_right_center_puff_soft: 'Soft puff · center and right tubes',
    mp_left_right_sip: 'Hard sip · left and right tubes',
    mp_left_right_sip_soft: 'Soft sip · left and right tubes',
    mp_left_right_puff: 'Hard puff · left and right tubes',
    mp_left_right_puff_soft: 'Soft puff · left and right tubes',
    mp_triple_sip: 'Hard sip · all three tubes',
    mp_triple_sip_soft: 'Soft sip · all three tubes',
    mp_triple_puff: 'Hard puff · all three tubes',
    mp_triple_puff_soft: 'Soft puff · all three tubes',
    // The joystick zones (the D-pad rings): all the way to the outer ring, or part way to the inner one and held a
    // moment. And the inputs with no gesture of their own.
    N: 'Joystick all the way · up',
    NE: 'Joystick all the way · up and right',
    E: 'Joystick all the way · right',
    SE: 'Joystick all the way · down and right',
    S: 'Joystick all the way · down',
    SW: 'Joystick all the way · down and left',
    W: 'Joystick all the way · left',
    NW: 'Joystick all the way · up and left',
    N_inner: 'Joystick part way · up',
    NE_inner: 'Joystick part way · up and right',
    E_inner: 'Joystick part way · right',
    SE_inner: 'Joystick part way · down and right',
    S_inner: 'Joystick part way · down',
    SW_inner: 'Joystick part way · down and left',
    W_inner: 'Joystick part way · left',
    NW_inner: 'Joystick part way · up and left',
    any_direction: 'Joystick in any direction',
    center: 'Joystick at the center',
    constant: 'Always, with no gesture',
    lip_soft: 'Lip part way',
  } as Record<string, string | undefined>,
  unknownInput: 'Input this controller doesn’t have',
  shortInputs: {
    mp_left_sip: 'Hard sip · left',
    mp_left_sip_soft: 'Soft sip · left',
    mp_left_puff: 'Hard puff · left',
    mp_left_puff_soft: 'Soft puff · left',
    mp_center_sip: 'Hard sip · center',
    mp_center_sip_soft: 'Soft sip · center',
    mp_center_puff: 'Hard puff · center',
    mp_center_puff_soft: 'Soft puff · center',
    mp_right_sip: 'Hard sip · right',
    mp_right_sip_soft: 'Soft sip · right',
    mp_right_puff: 'Hard puff · right',
    mp_right_puff_soft: 'Soft puff · right',
    right_sip: 'Hard sip · side',
    right_sip_soft: 'Soft sip · side',
    right_puff: 'Hard puff · side',
    right_puff_soft: 'Soft puff · side',
    lip: 'Lip',
    left: 'Joystick ←',
    right: 'Joystick →',
    up: 'Joystick ↑',
    down: 'Joystick ↓',
    digital_in_1: 'Button 1 · IN',
    digital_in_2: 'Button 2 · IN',
    mp_left_center_sip: 'Hard sip · left + center',
    mp_left_center_sip_soft: 'Soft sip · left + center',
    mp_left_center_puff: 'Hard puff · left + center',
    mp_left_center_puff_soft: 'Soft puff · left + center',
    mp_right_center_sip: 'Hard sip · center + right',
    mp_right_center_sip_soft: 'Soft sip · center + right',
    mp_right_center_puff: 'Hard puff · center + right',
    mp_right_center_puff_soft: 'Soft puff · center + right',
    mp_left_right_sip: 'Hard sip · left + right',
    mp_left_right_sip_soft: 'Soft sip · left + right',
    mp_left_right_puff: 'Hard puff · left + right',
    mp_left_right_puff_soft: 'Soft puff · left + right',
    mp_triple_sip: 'Hard sip · all three',
    mp_triple_sip_soft: 'Soft sip · all three',
    mp_triple_puff: 'Hard puff · all three',
    mp_triple_puff_soft: 'Soft puff · all three',
  } as Record<string, string | undefined>,
  /** Joins the steps of a sequence («a, then b»). */
  thenSeparator: ', then ',

  /** The Xbox 360 controller's outputs, with their full name. */
  outputs: {
    A: 'A',
    B: 'B',
    X: 'X',
    Y: 'Y',
    left_bumper: 'LB (left bumper)',
    right_bumper: 'RB (right bumper)',
    left_trigger: 'LT (left trigger)',
    right_trigger: 'RT (right trigger)',
    left_stick: 'Left stick click',
    right_stick: 'Right stick click',
    back: 'Back',
    start: 'Start',
    guide: 'Xbox button',
    dpad_N: 'D-pad up',
    dpad_E: 'D-pad right',
    dpad_S: 'D-pad down',
    dpad_W: 'D-pad left',
    left_joy_left: 'Left stick left',
    left_joy_right: 'Left stick right',
    left_joy_up: 'Left stick up',
    left_joy_down: 'Left stick down',
    right_joy_left: 'Right stick left',
    right_joy_right: 'Right stick right',
    right_joy_up: 'Right stick up',
    right_joy_down: 'Right stick down',
    // Outputs the controller runs and the editor does not assign (`EXTRA_OUTPUTS`): the diagonal D-pad, the mode change
    // and the mouse. The keys (`kb_…`) are in `keyboard`.
    dpad_NE: 'D-pad up and right',
    dpad_SE: 'D-pad down and right',
    dpad_SW: 'D-pad down and left',
    dpad_NW: 'D-pad up and left',
    increment_mode: 'Go to the next mode',
    decrement_mode: 'Go back to the previous mode',
    mouse_left: 'Mouse left',
    mouse_right: 'Mouse right',
    mouse_up: 'Mouse up',
    mouse_down: 'Mouse down',
    mouse_wheel_up: 'Mouse wheel up',
    mouse_wheel_down: 'Mouse wheel down',
    mouse_pan_left: 'Mouse wheel left',
    mouse_pan_right: 'Mouse wheel right',
    mouse_back: 'Mouse back button',
    mouse_forward: 'Mouse forward button',
    mouse_left_button: 'Left click',
    mouse_right_button: 'Right click',
    mouse_middle_button: 'Wheel click',
    // The PlayStation ones (case-sensitive: `x` is the cross, `X` the Xbox button).
    left_1: 'L1',
    left_2: 'L2',
    left_3: 'L3',
    right_1: 'R1',
    right_2: 'R2',
    right_3: 'R3',
    x: 'Cross',
    circle: 'Circle',
    square: 'Square',
    triangle: 'Triangle',
    select: 'Select',
    ps3: 'PS button',
    touch: 'Touchpad',
  } as Record<string, string | undefined>,
  unknownOutput: 'Output this controller doesn’t have',

  /**
   * The keyboard keys the controller sends (`kb_` and the key, `KEYBOARD`): «A key», «Left Ctrl key». The letters, the
   * digits and the F keys are written as on the key cap, with no text of their own here.
   */
  keyboard: {
    key: (name: string) => `${name} key`,
    /** A key of the numeric keypad: its digit or symbol, or the name of the key it repeats («Enter»). */
    keypad: (key: string) => `Keypad ${key}`,
    /** A key the controller sends and the interface has no name for (`kb_international1`…). */
    other: 'Another keyboard key',
    names: {
      enter: 'Enter',
      escape: 'Esc',
      backspace: 'Backspace',
      tab: 'Tab',
      space: 'Space',
      minus: 'Minus (-)',
      equal: 'Equals (=)',
      opening_bracket: 'Left bracket ([)',
      closing_bracket: 'Right bracket (])',
      backslash: 'Backslash (\\)',
      semicolon: 'Semicolon (;)',
      apostrophe: 'Apostrophe',
      grave_accent_and_tilde: 'Grave accent',
      comma: 'Comma (,)',
      dot: 'Period (.)',
      slash: 'Slash (/)',
      non_us_backslash_and_pipe: 'Less than (<)',
      caps_lock: 'Caps Lock',
      printscreen: 'Print Screen',
      roll_lock: 'Scroll Lock',
      pause: 'Pause',
      insert: 'Insert',
      home: 'Home',
      page_up: 'Page Up',
      delete: 'Delete',
      end: 'End',
      page_down: 'Page Down',
      right_arrow: 'Right arrow',
      left_arrow: 'Left arrow',
      down_arrow: 'Down arrow',
      up_arrow: 'Up arrow',
      num_lock: 'Num Lock',
      application: 'Menu',
      mute: 'Mute',
      volume_up: 'Volume up',
      volume_down: 'Volume down',
      left_control: 'Left Ctrl',
      left_shift: 'Left Shift',
      left_alt: 'Left Alt',
      left_gui: 'Left Windows',
      right_control: 'Right Ctrl',
      right_shift: 'Right Shift',
      right_alt: 'Right Alt (AltGr)',
      right_gui: 'Right Windows',
    } as Record<string, string | undefined>,
  },

  /**
   * A row of a mode sheet that sets a preference while the mode is active (`mouse_speed,normal,550`): its column C is the
   * value, not a gesture. `name` is the preference's (`sensitivity.prefs`) or `otherSetting`.
   */
  modeSettingRow: (name: string, value: string) => `${name}: ${value} in this mode`,
  /** A QuadStick setting this version does not run (`enable_rumble`). */
  otherSetting: 'QuadStick setting',

  /** The outputs in very short form, for the editor table and the bars («LB», «D-pad ↑»). */
  briefOutputs: {
    left_bumper: 'LB',
    right_bumper: 'RB',
    left_trigger: 'LT',
    right_trigger: 'RT',
    left_stick: 'Left stick click',
    right_stick: 'Right stick click',
    guide: 'Xbox',
    dpad_N: 'D-pad ↑',
    dpad_E: 'D-pad →',
    dpad_S: 'D-pad ↓',
    dpad_W: 'D-pad ←',
    left_joy_left: 'Left stick ←',
    left_joy_right: 'Left stick →',
    left_joy_up: 'Left stick ↑',
    left_joy_down: 'Left stick ↓',
    right_joy_left: 'Right stick ←',
    right_joy_right: 'Right stick →',
    right_joy_up: 'Right stick ↑',
    right_joy_down: 'Right stick ↓',
    increment_mode: 'Next mode',
    decrement_mode: 'Previous mode',
  } as Record<string, string | undefined>,

  /** The short name of the directions within their selector category. */
  shortOutputs: {
    dpad_N: 'Up',
    dpad_E: 'Right',
    dpad_S: 'Down',
    dpad_W: 'Left',
    left_joy_left: 'Left',
    left_joy_right: 'Right',
    left_joy_up: 'Up',
    left_joy_down: 'Down',
    right_joy_left: 'Left',
    right_joy_right: 'Right',
    right_joy_up: 'Up',
    right_joy_down: 'Down',
  } as Record<string, string | undefined>,

  /** A sensor's pressure, in the editor and Controller screen bar. */
  pressure: {
    atRest: 'at rest',
    softSip: 'soft sip',
    hardSip: 'hard sip',
    softPuff: 'soft puff',
    hardPuff: 'hard puff',
    kpa: (n: string) => `${n} kPa`,
  },

  // --------------------------------------------------------------------- the mock-up

  demo: {
    title: 'Mock-up panel',
    show: 'Demo',
    hide: 'Close the demo',
    notice: 'Made-up data: there’s no real controller.',
    status: 'Controller status',
    statuses: {
      searching: 'Searching',
      connected: 'Connected',
      bench_firmware: 'Test firmware',
      incompatible: 'Incompatible',
      original_quadstick: 'Original QuadStick',
      bootloader: 'Waiting in BOOTSEL',
      rescue: 'Rescue mode',
      updating: 'Updating',
      error: 'Error',
    },
    stores: 'The controller stores',
    storesOptions: {
      other: 'Another profile',
      other_version: 'Another version of this one',
      long: 'Another one, with a long name',
      none: 'None',
      this: 'This one',
    },
    atFactory: 'Controller with the factory profile',
    pcCopyOutOfDate: 'PC copy missing',
    fixDisk: 'Fix the PC disk',
    badRow: 'Bad row in the hard sip threshold',
    thresholdsDontFit: 'Thresholds that don’t fit together',
    otherControllerValues: 'Other values on the controller',
    simulateClose: 'Simulate closing the window',
    simulateExcel: 'Simulate a change in Excel',
    cutSaveArrives: 'Cut off a save (it gets through)',
    cutSaveLost: 'Cut off a save (it doesn’t get through)',
    withSteam: 'With Steam games',
    withoutSteam: 'Without Steam',
    lockFolder: 'Lock the profiles folder',
    unlockFolder: 'Unlock the profiles folder',
    damagedSettings: 'Simulate damaged settings',
    fixSettings: 'Fix the settings',
    // The controller on the flash layout of before the loader A, or with an older A than the mock-up’s (`setLoader`).
    noRescueFirmware: 'Controller without rescue firmware',
    olderRescueFirmware: 'Older rescue firmware',
    closedTitle: 'The window has closed',
    closedText: 'In the real app, it would close here. This is the mock-up.',
    reopen: 'Open again',
  },
}

/** The shape every catalog has: the keys and the function signatures of the source. */
export type Texts = typeof en
