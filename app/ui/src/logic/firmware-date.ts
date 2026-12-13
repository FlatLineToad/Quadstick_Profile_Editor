// The date of the copy an update made before touching the controller, which its folder name carries. (When the firmware in
// use was installed comes from the controller's own log, already as an instant: `formatters().updateDate`.)

import { formatters } from '@/i18n/state'

/** `before-firmware-update.<stamp>`, the stamp `%Y%m%dT%H%M%SZ` (UTC), and `-<n>` if that second already had a copy. */
const BACKUP = /^before-firmware-update\.(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z(?:-\d+)?$/

/**
 * When the copy in the backups folder `dir` was made (`RestoreOffer.backup_dir`), in this computer's local time and the
 * active language: `before-firmware-update.20261128T101500Z` → «28 de noviembre de 2026 · 11:15» in Madrid. `null` if the
 * name carries no such date.
 */
export function backupDate(dir: string): string | null {
  const m = BACKUP.exec(dir)
  if (!m) return null
  const [year, month, day, hour, minute, second] = m.slice(1).map(Number)
  const instant = Date.UTC(year, month - 1, day, hour, minute, second)
  const d = new Date(instant)
  // A date that does not exist (month 13, 31 February, 25:00) would roll over into another one: it is not a date.
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day ||
    d.getUTCHours() !== hour ||
    d.getUTCMinutes() !== minute ||
    d.getUTCSeconds() !== second
  ) {
    return null
  }
  return formatters().localDateTime(instant)
}
