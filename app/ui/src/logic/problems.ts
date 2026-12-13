// The sentence of a profile problem (`Problem`), written from the catalog in the active language: the core sends its code
// and its parameters (phase 5 R2), never the sentence. Used by the import report and anything else that shows a `Problem`.
import type { UnreadableReason } from '@/api/generated/UnreadableReason'
import type { PrefsReason } from '@/api/generated/PrefsReason'
import type { Problem } from '@/api/generated/Problem'
import type { Texts } from '@/i18n/state'
import { advancedReasonsText } from './advanced'

/** Why the controller would not use a sensitivity file (`problems.prefs_csv_unusable`), as the catalog writes it. */
export function reasonText(t: Texts, m: PrefsReason): string {
  const r = t.prefsReasons
  switch (m.kind) {
    case 'row_too_long':
      return r.row_too_long(m.row, m.max, m.length)
    case 'no_recognised_sheet':
      return r.no_recognised_sheet
    case 'device_reads_sheet':
      return r.device_reads_sheet(m.row, m.cell_text)
    case 'app_reads_sheet':
      return r.app_reads_sheet(m.row, m.cell_text)
    case 'device_ends_sheet':
      return r.device_ends_sheet(m.row, m.end, m.cell_text)
  }
}

/** Why a profile or the controller settings can't be used (the core's `UnreadableReason`), when there is no profile to name. */
export function unreadableReasonText(t: Texts, m: UnreadableReason): string {
  if (m.code === 'prefs_unusable') return t.errors.cause.unreadable.prefs_unusable(m.reasons.map((r) => reasonText(t, r)).join('; '))
  return t.errors.cause.unreadable[m.code]
}

/** What a problem says, in the active language. A code with no parameters is a plain entry of `problems`. */
export function problemText(t: Texts, p: Problem): string {
  const tp = t.problems
  switch (p.code) {
    case 'unknown':
      return tp.unknown(p.is_error, p.message)
    case 'row_too_long':
      return tp.row_too_long(p.row, p.max, p.length)
    case 'device_prefs_sheet_only':
      return tp.device_prefs_sheet_only(p.row, p.cell_text, p.seen_as)
    case 'app_prefs_sheet_only':
      return tp.app_prefs_sheet_only(p.row, p.cell_text)
    case 'prefs_sheet_ends_early':
      return tp.prefs_sheet_ends_early(p.row, p.start, p.cell_text, p.opens)
    case 'mode1_channel':
      return tp.mode1_channel(p.row, p.channel)
    case 'mode1_earlier_sheet':
      return tp.mode1_earlier_sheet(p.row, p.cell_text, p.seen_row)
    case 'mode1_read_as_other_sheet':
      return tp.mode1_read_as_other_sheet(p.row, p.cell_text, p.opens, p.other_row)
    case 'mode1_misread':
      return tp.mode1_misread(p.row, p.other_row)
    case 'mode1_unrecognized':
      return tp.mode1_unrecognized(p.row, p.cell_text, p.other_row)
    case 'mode1_ends_early':
      return tp.mode1_ends_early(p.row, p.cell_text, p.opens)
    case 'mode_numbering':
      return tp.mode_numbering(p.row, p.app_mode, p.controller_mode)
    case 'prefs_csv_unusable':
      return tp.prefs_csv_unusable(reasonText(t, p.reason))
    case 'advanced_row':
      return tp.advanced_row(p.key, advancedReasonsText(t, p.key, p.reasons))
    case 'own_sensitivity':
      return tp.own_sensitivity(p.count)
    case 'helper_tab_skipped':
      return tp.helper_tab_skipped(p.tab)
    case 'tab_not_mode':
      return tp.tab_not_mode(p.tab)
    case 'too_many_tabs':
      return tp.too_many_tabs(p.max)
    case 'tab_too_many_rows':
      return tp.tab_too_many_rows(p.tab, p.max)
    case 'book_too_many_rows':
      return tp.book_too_many_rows(p.max)
    default:
      // The validator's codes and the Excel repair: no parameters. (If a code with parameters were missing above, this would not compile.)
      return t.problems[p.code]
  }
}
