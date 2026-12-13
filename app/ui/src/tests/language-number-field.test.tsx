// @vitest-environment jsdom
//
// Changing the language rewrites the decimal fields in the new format and leaves nothing «typed but not applied»
// (finding UIC-01 of the 2026-11-12 review): before, a field kept «0,25» in English and counted as unapplied, which
// enabled «Save» and «Discard» with nothing to save.
import { act, cleanup, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { setLanguageForTests } from '@/i18n/state'
import { en } from '@/i18n/catalogs/en'
import { openAdvanced, openAdvancedGroup, mountApp } from './helpers'

afterEach(cleanup)

it('changing the language rewrites the decimal fields and leaves none unapplied', async () => {
  const { user, store } = await mountApp()
  await openAdvanced(user)
  await openAdvancedGroup(user, 'Tubo izquierdo')
  const withComma = [...document.querySelectorAll<HTMLInputElement>('input[type="text"]')].filter((i) => /^\d+,\d+$/.test(i.value))
  expect(withComma.length, 'the screen shows decimal fields').toBeGreaterThan(0)
  const before = withComma.map((i) => i.value)
  expect(store.getState().unappliedFields).toBe(false)

  act(() => setLanguageForTests('en'))

  expect(withComma.map((i) => i.value)).toEqual(before.map((v) => v.replace(',', '.')))
  expect(store.getState().unappliedFields).toBe(false)
  expect(store.getState().hasChanges).toBe(false)
  const save = screen.getAllByRole('button').find((b) => b.textContent === en.changesBar.save)
  if (save) expect(save.getAttribute('aria-disabled') === 'true' || save.hasAttribute('disabled')).toBe(true)

  // And back.
  act(() => setLanguageForTests('es'))
  expect(withComma.map((i) => i.value)).toEqual(before)
  expect(store.getState().unappliedFields).toBe(false)
})

it('a field with something typed keeps what was typed when the language changes', async () => {
  const { user, store } = await mountApp()
  await openAdvanced(user)
  await openAdvancedGroup(user, 'Tubo izquierdo')
  const field = [...document.querySelectorAll<HTMLInputElement>('input[type="text"]')].find((i) => /^\d+,\d+$/.test(i.value))!
  await user.clear(field)
  await user.type(field, '0,3')
  expect(store.getState().unappliedFields).toBe(true)
  act(() => setLanguageForTests('en'))
  expect(field.value).toBe('0,3')
  expect(store.getState().unappliedFields).toBe(true)
})
