// Errors that arrive from the core, in either of their two forms.
//
// - Commands reject with an `CoreError` ({kind, text, cause?}).
// - Tauri errors when reading the arguments (a missing one, wrong type, a command that does not exist)
//   arrive as a string (app/src-tauri/README.md).
//
// The core's `text` is the raw one: it carries internal preference names, the operating-system error («os error N»)
// and the vocabulary of the profile format. It goes to the log and is **never shown** (translations plan, D-10). What
// the person is shown comes from the `cause` (data) plus what the interface knows about what was being done (the file,
// the control): one message per cause, with the name and what to do. Without a cause the screen can explain, a message
// by the error's kind (`kind`); without a kind (a Tauri string, a JavaScript error), the generic one.
// Decisions are never made by comparing texts.

import { texts } from '@/i18n/state'
import { settingReasonText, orderReasonText, advancedOutOfRangeText } from '@/logic/advanced'
import { unreadableReasonText, problemText } from '@/logic/problems'
import { prefProblemDetail } from '@/logic/prefs'
import type { FolderNotice } from './generated/FolderNotice'
import type { ErrorCause } from './generated/ErrorCause'
import type { FolderReason } from './generated/FolderReason'
import type { LinkReason } from './generated/LinkReason'
import type { FrameReason } from './generated/FrameReason'
import type { SlotsReason } from './generated/SlotsReason'
import type { FirmwareReason } from './generated/FirmwareReason'
import type { ProfileDataReason } from './generated/ProfileDataReason'
import type { CoreErrorKind } from './generated/CoreErrorKind'
import type { GridReason } from './generated/GridReason'

function isObject(e: unknown): e is Record<string, unknown> {
  return typeof e === 'object' && e !== null
}

/** The control being touched, as seen: its label and its range. */
export interface ErrorControl {
  label: string
  min: number
  max: number
  /** `percent`, `milliseconds` or empty (that of `PrefView`). */
  unit: string
}

/** What the interface knows about what was being done when it failed. */
export interface ErrorContext {
  /** The file being read or written, as the person sees it («Workbook.xlsx»). Without it, a disk failure talks about the profiles folder. */
  file?: string
  /** The profile being opened, as seen on screen («Árbol de Cristal», «Puff tests»). If missing, `file` is used. */
  profile?: string
  /** The sensitivity control being written. */
  control?: ErrorControl
}

/** The error's class (`profile`, `io`…) if it comes from the core, to decide without comparing texts; `null` if it does not carry one. */
export function errorKind(e: unknown): string | null {
  return isObject(e) && typeof e.kind === 'string' ? e.kind : null
}

/** The cause as data, if the core sends it. */
export function errorCause(e: unknown): ErrorCause | null {
  if (!isObject(e) || !isObject(e.cause) || typeof e.cause.kind !== 'string') return null
  return e.cause as unknown as ErrorCause
}

/**
 * The controller refused the command because it was not at rest (the protocol's `busy`, `app/PROTOCOL.md` §2): a `commit`
 * that wrote nothing and left what is provisional as it was. Decided on the code the controller sent, not on a text.
 */
export function controllerBusy(e: unknown): boolean {
  const cause = errorCause(e)
  return errorKind(e) === 'link' && cause?.kind === 'link' && cause.reason.code === 'device_rejected' && cause.reason.err === 'busy'
}

/** The core's raw text (the one noted in the log), however the error comes. */
export function rawErrorText(e: unknown): string {
  let text = ''
  if (typeof e === 'string') {
    text = e
  } else if (isObject(e) && typeof e.text === 'string') {
    text = e.text
  } else if (e instanceof Error) {
    text = e.message
  }
  const t = texts()
  return text.trim() === '' ? t.errors.unknown : text
}

/** The character code of column A: the sheet names column `n` (from 0) with the letter `n` places after it. */
const COLUMN_A = 65

/** Why an edit of the sheet view was refused (`GridReason`), with its columns and cells named as the sheet shows them. */
function gridReasonText(reason: GridReason): string {
  const t = texts()
  const g = t.errors.cause.grid
  const column = (col: number) => String.fromCharCode(COLUMN_A + col)
  switch (reason.code) {
    case 'no_such_row':
      return g.no_such_row(reason.row)
    case 'row_moved':
      return g.row_moved(reason.row)
    case 'no_such_column':
      return g.no_such_column(column(reason.col))
    case 'protected_cell':
      return g.protected_cell(`${column(reason.col)}${reason.row}`)
    case 'already_there':
      return g.already_there(reason.row)
    case 'would_not_open':
      return g.would_not_open
    case 'stale':
      return g.stale
  }
}

/** The message for a known cause, or `null` if it cannot be explained (then the error's kind is used). */
export function causeMessage(cause: ErrorCause, context: ErrorContext = {}): string | null {
  const file = context.file ?? null
  const profile = context.profile ?? file
  const t = texts()
  const tc = t.errors.cause
  switch (cause.kind) {
    case 'io':
      switch (cause.reason) {
        case 'already_exists':
          return tc.ioAlreadyExists(file)
        case 'not_found':
          return tc.ioNotFound(file)
        case 'permission_denied':
          return tc.ioNoPermission(file)
        case 'other':
          return tc.ioOther(file)
        default:
          return null
      }
    case 'game_not_found':
      return tc.gameNotFound(cause.appid)
    case 'folder':
      return folderReasonText(cause.reason)
    case 'slots':
      return slotsReasonText(cause.reason)
    case 'internal':
      return t.errors.cause.internal[cause.reason.code]
    case 'link':
      return linkReasonText(cause.reason)
    case 'frame':
      return t.errors.cause.unreadableReply(frameReasonText(cause.reason))
    case 'search_failed_retrying':
      return t.controllerNotice.causes.search_failed_retrying
    case 'port_busy':
      return t.controllerNotice.causes.port_busy(cause.port)
    case 'pc_copy_outdated':
      return tc.pc_copy_outdated(cause.file)
    case 'firmware':
      return firmwareReasonText(cause.reason)
    case 'controller_log':
      return t.errors.cause.controller_log[cause.reason]
    case 'not_a_profile':
      // The core uses this error for a file that is not a profile, but also for controller settings that cannot be used
      // or a sheet that is missing when editing. When opening a profile it is named and both possibilities are stated; without
      // a profile to name (an edit, a save) its reason says what the problem is.
      return profile === null ? unreadableReasonText(t, cause.reason) : tc.notAProfile(profile)
    case 'unsupported_format':
      return tc.unsupportedFormat(cause.extension)
    case 'invalid_profile_name':
      return tc.invalidProfileName(cause.name)
    case 'invalid_input':
      return tc.invalidInput(cause.input)
    case 'invalid_output':
      return tc.invalidOutput(cause.output)
    case 'action':
      return t.errors.cause.action[cause.reason.code](cause.reason.name)
    case 'note':
      return cause.reason.code === 'too_long' ? t.errors.cause.note.too_long(cause.reason.fits) : t.errors.cause.note[cause.reason.code]
    case 'function':
      return cause.reason.code === 'no_output' ? t.errors.cause.function.no_output : t.errors.cause.function.invalid_function(cause.reason.cell)
    case 'mode': {
      const m = t.errors.cause.mode
      const reason = cause.reason
      switch (reason.code) {
        case 'not_found':
          return m.not_found(reason.mode)
        case 'too_many':
          return m.too_many(reason.max)
        case 'only_one':
          return m.only_one
        case 'invalid_name':
          return m.invalid_name
        case 'could_not_change':
          return m.could_not_change(reason.mode)
      }
      return null
    }
    case 'profile_data':
      return profileDataReasonText(cause.reason)
    case 'unknown_setting':
      return tc.unknownSetting(cause.name)
    case 'setting':
      return settingReasonText(t, cause.reason)
    case 'setting_out_of_range':
      return advancedOutOfRangeText(t, cause.key, cause.value, cause.min, cause.max)
    case 'order':
      return orderReasonText(t, cause.reason)
    case 'mode_order':
      // The core says which values clash in the mode (`chain`); any other reason already reads as a whole sentence.
      return cause.reason.code === 'chain'
        ? tc.mode_order(cause.mode, prefProblemDetail(t, cause.reason.problem))
        : orderReasonText(t, cause.reason)
    case 'grid':
      return gridReasonText(cause.reason)
    case 'format':
      return cause.problems.map((p) => problemText(t, p)).join(' ')
    case 'not_text':
      return tc.notText(profile)
    case 'too_large':
      return tc.tooLarge(profile, cause.max_kib)
    case 'xlsx':
      return tc.xlsx(file ?? profile)
    case 'out_of_range': {
      // With the control at hand, its label and the range shown (that of the row, which may be narrower than the core's);
      // without it, the core's range and no name: the internal name is never shown.
      const c = context.control
      if (c === undefined) return tc.outOfRange(cause.value, null, cause.min, cause.max, '')
      return tc.outOfRange(cause.value, c.label, c.min, c.max, t.sensitivity.units[c.unit] ?? '')
    }
    default:
      return null
  }
}

/**
 * What a «Detail» line says about an error: the screen's message for one from the core (its raw text is never shown),
 * and the raw text for one that does not come from the core (a JavaScript error, a string from Tauri), which is the
 * only thing known about it.
 */
export function errorDetail(e: unknown): string {
  return errorKind(e) === null ? rawErrorText(e) : errorText(e)
}

/** Why a profile's details (name, platform, own cover) cannot be changed, in the screen's words. */
export function profileDataReasonText(m: ProfileDataReason): string {
  const t = texts()
  switch (m.code) {
    case 'empty_name':
      return t.errors.cause.profile_data.empty_name
    case 'name_too_long':
      return t.errors.cause.profile_data.name_too_long(m.max)
    case 'cover_not_image':
      return t.errors.cause.profile_data.cover_not_image
    case 'cover_too_large':
      // The core gives the limit in bytes; the screen, in MiB.
      return t.errors.cause.profile_data.cover_too_large(Math.round(m.max / (1024 * 1024)))
    case 'platform_removed':
      return t.errors.cause.profile_data.platform_removed
  }
}

/** Why the profiles folder cannot be used or changed, in the screen's words. */
export function folderReasonText(m: FolderReason): string {
  const t = texts()
  switch (m.code) {
    case 'not_a_folder':
      return t.errors.cause.folder.not_a_folder(m.path)
    case 'pc_copy_outdated':
      return t.errors.cause.folder.pc_copy_outdated(m.file ?? null)
    default:
      return t.errors.cause.folder[m.code]
  }
}

/** What the folder section says about the saved choice (the core's `FolderNotice`), in the screen's words. */
export function folderNoticeText(a: FolderNotice): string {
  const t = texts()
  switch (a.code) {
    case 'unreadable':
      return t.profilesFolder.notice.unreadable(a.default_used)
    case 'invalid':
      return t.profilesFolder.notice.invalid(a.path, folderReasonText(a.reason), a.default_used)
    case 'not_used':
      return t.profilesFolder.notice.not_used(a.path)
  }
}

/** Why a slot datum is not valid, in the screen's words. */
function slotsReasonText(m: SlotsReason): string {
  const t = texts()
  switch (m.code) {
    case 'file_not_slot_name':
      return t.errors.cause.slots.file_not_slot_name(m.file, m.max)
    case 'slot_out_of_range':
      return t.errors.cause.slots.slot_out_of_range(m.n, m.max)
    case 'hold_out_of_range':
      return t.errors.cause.slots.hold_out_of_range(m.value, m.min, m.max)
    case 'unknown_on_controller':
      return t.errors.cause.slots.unknown_on_controller(m.file)
  }
}

/** Why a firmware update cannot start, in the screen's words. The system's or the parser's text (`detail`) is not shown. */
export function firmwareReasonText(m: FirmwareReason): string {
  const t = texts()
  switch (m.code) {
    case 'no_image':
      return t.errors.cause.firmware.no_image(m.board)
    case 'no_table':
      return t.errors.cause.firmware.no_table(m.board)
    case 'wrong_board':
      return t.errors.cause.firmware.wrong_board(m.board, m.image_board)
    default:
      return t.errors.cause.firmware[m.code]
  }
}

/** Why the link with the controller failed, in the screen's words. The controller's `msg` (`detail`) is not shown. */
function linkReasonText(m: LinkReason): string {
  const t = texts()
  switch (m.code) {
    case 'protocol_version_mismatch':
      return t.errors.cause.link.protocol_version_mismatch(m.device, m.app)
    case 'device_rejected':
      return t.errors.cause.link.device_rejected(m.err)
    default:
      return t.errors.cause.link[m.code]
  }
}

/** What is wrong with an unreadable reply, in the screen's words. A library's text (`detail`) is not shown. */
function frameReasonText(m: FrameReason): string {
  const t = texts()
  switch (m.code) {
    case 'line_too_long':
      return t.errors.cause.frame.line_too_long(m.max)
    case 'unknown_event':
      return t.errors.cause.frame.unknown_event(m.ev)
    default:
      return t.errors.cause.frame[m.code]
  }
}

/**
 * The untranslated detail a cause carries (the operating system's text, what the controller says, a library's text),
 * for «Technical details»; `null` if it carries none.
 */
export function technicalCauseDetail(cause: ErrorCause): string | null {
  const d =
    'detail' in cause
      ? cause.detail
      : 'reason' in cause && typeof cause.reason === 'object' && 'detail' in cause.reason
        ? cause.reason.detail
        : null
  return typeof d === 'string' && d.trim() !== '' ? d : null
}

/** The text shown to the user, however the error comes: never the core's raw text (phase 5 R6.9: every kind carries a cause or is explained by its kind). */
export function errorText(e: unknown, context: ErrorContext = {}): string {
  const cause = errorCause(e)
  const explained = cause === null ? null : causeMessage(cause, context)
  if (explained !== null) return explained
  const kind = errorKind(e)
  const t = texts()
  if (kind !== null && Object.hasOwn(t.errors.kind, kind)) return t.errors.kind[kind as CoreErrorKind]
  return t.errors.unknown
}
