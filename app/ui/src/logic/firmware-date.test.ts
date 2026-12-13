import { describe, expect, it } from 'vitest'
import { formatters } from '@/i18n/state'
import { backupDate } from './firmware-date'

describe('backupDate', () => {
  it('reads the UTC stamp of the folder name and gives it in local time, with or without the «-n» after it', () => {
    const local = formatters().localDateTime(Date.UTC(2026, 10, 28, 10, 15, 0))
    expect(backupDate('before-firmware-update.20261128T101500Z')).toBe(local)
    expect(backupDate('before-firmware-update.20261128T101500Z-2')).toBe(local)
    expect(local).toMatch(/^\d{1,2} de noviembre de 2026 · \d{2}:15$/)
  })
  it('with another name, or a stamp that is not a date, it says nothing', () => {
    expect(backupDate('')).toBeNull()
    expect(backupDate('before-firmware-update')).toBeNull()
    expect(backupDate('before-firmware-update.2026-11-28')).toBeNull()
    expect(backupDate('prefs.20261128T101500Z')).toBeNull()
    expect(backupDate('before-firmware-update.20261128T101500')).toBeNull()
    expect(backupDate('before-firmware-update.20261328T101500Z')).toBeNull()
    expect(backupDate('before-firmware-update.20260231T101500Z')).toBeNull()
    expect(backupDate('before-firmware-update.20261128T251500Z')).toBeNull()
  })
})
