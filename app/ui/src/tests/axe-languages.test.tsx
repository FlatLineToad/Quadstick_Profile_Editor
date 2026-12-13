// V4 (translations plan §4.6): axe on every screen, in every registered language and in the pseudo-language.
//
// What axe can say in jsdom: names of controls, roles, `lang` of the document and of the parts, duplicate ids, labels of forms.
// What it cannot (and the test turns off): colour contrast, which needs a layout engine; that is measured in the real window
// (`tools/smoke.mjs`) and by `contrast.test.tsx`. Not covered here at all, because it needs eyes or a person: captures at three
// text sizes and a real screen reader (listed in the plan, V4).
import { act, cleanup, screen, within } from '@testing-library/react'
import axe from 'axe-core'
import { afterEach, describe, expect, it } from 'vitest'
import { setLanguage } from '@/i18n/state'
import { LANGUAGES, type LanguageCode } from '@/i18n/languages'
import { enablePseudoLanguage } from '@/i18n/pseudo-language'
import { es } from '@/i18n/catalogs/es'
import type { ScreenId } from '@/state'
import { openTree, makeAChange, goTo, mountApp } from './helpers'

afterEach(() => {
  cleanup()
})

const SCREENS: ScreenId[] = ['games', 'editor', 'advanced', 'controller']

type Language = LanguageCode | 'qps'
const LANGUAGES_TO_TEST: Language[] = [...LANGUAGES.map((i) => i.code), 'qps']

describe.each(LANGUAGES_TO_TEST)('axe in %s', (code) => {
  it('finds nothing on any of the four screens, with an open profile and an unsaved change', { timeout: 120_000 }, async () => {
    const { user, store } = await mountApp()
    await goTo(user, es.nav.games)
    await openTree(user)
    await makeAChange(user)
    act(() => (code === 'qps' ? enablePseudoLanguage() : setLanguage(code)))
    for (const p of SCREENS) {
      act(() => store.getState().goTo(p))
      const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })
      expect(
        r.violations.map((v) => `${code}/${p}: ${v.id} ${v.nodes.map((n) => n.html.slice(0, 120)).join(' | ')}`),
      ).toEqual([])
    }
    expect(document.documentElement.lang, 'lang follows the language').not.toBe('')
  })

  // The «Datos del perfil» dialog, editing a profile that is in a slot, with an error under its name (spec 2026-12-04 §7):
  // the radio group, the cover group and the preview hidden from screen readers.
  it('finds nothing in the «Datos del perfil» dialog', { timeout: 60_000 }, async () => {
    const { user } = await mountApp({ slots: true })
    await goTo(user, es.nav.games)
    await user.click(await screen.findByRole('button', { name: es.profileDetails.editAria('Árbol de Cristal') }))
    const details = await screen.findByRole('dialog', { name: es.profileDetails.title })
    await user.clear(within(details).getByRole('textbox', { name: es.profileDetails.name }))
    await user.click(within(details).getByRole('button', { name: es.profileDetails.save }))
    await within(details).findByRole('alert')
    expect(details.querySelector('[data-corner="slot"]'), 'the preview shows the slot').not.toBeNull()
    act(() => (code === 'qps' ? enablePseudoLanguage() : setLanguage(code)))
    const r = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })
    expect(r.violations.map((v) => `${code}: ${v.id} ${v.nodes.map((n) => n.html.slice(0, 120)).join(' | ')}`)).toEqual([])
  })

  // WCAG 2.5.3 (label in name): a voice-control user says what is seen. The compact side-tube gesture field of the
  // Controller bench showed «Time» and was named «How long to hold it» in English (UIC-03). Its rule is experimental in
  // axe, so it is turned on here, on the screen with that field (a controller with slots).
  it('the accessible name starts with what is seen, on the Controller screen with slots', { timeout: 60_000 }, async () => {
    const { store } = await mountApp({ slots: true })
    act(() => (code === 'qps' ? enablePseudoLanguage() : setLanguage(code)))
    act(() => store.getState().goTo('controller'))
    const fields = [...document.querySelectorAll<HTMLInputElement>('input[type="text"]')]
    expect(fields.length, 'the bench shows the gesture time field').toBeGreaterThan(0)
    const r = await axe.run(document.body, {
      runOnly: { type: 'rule', values: ['label-content-name-mismatch', 'label', 'label-title-only'] },
      rules: { 'label-content-name-mismatch': { enabled: true } },
    })
    expect(r.violations.map((v) => `${code}: ${v.id} ${v.nodes.map((n) => n.html.slice(0, 160)).join(' | ')}`)).toEqual([])
    // axe applies its rule only to names that come from the content; a field named by `aria-label` beside a visible
    // `<label>` is checked here directly: every word of the visible label has to be in its name, in the same order
    // (by words, so the pseudo-language's padding does not count as a mismatch).
    const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
    const inOrder = (subset: string[], sequence: string[]) => {
      let i = 0
      for (const p of sequence) if (p === subset[i]) i++
      return i === subset.length
    }
    const bad = fields.flatMap((c) => {
      const visible = c.id ? document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(c.id)}"]`) : null
      const name = c.getAttribute('aria-label')
      if (!visible || visible.classList.contains('sr-only') || name === null) return []
      // The name must start with the label's first word (best practice for voice control), and contain the rest in order.
      const v = words(visible.textContent!)
      const n = words(name)
      return n[0] === v[0] && inOrder(v, n) ? [] : [`${code}: «${visible.textContent}» vs «${name}»`]
    })
    expect(bad).toEqual([])
  })
})
