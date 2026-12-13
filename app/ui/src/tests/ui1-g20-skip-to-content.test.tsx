// There was no «skip to content» link. The first element of `main` was the seventh Tab stop
// (the five sections and «Informe de diagnóstico» of the sidebar come first), and every screen change by keyboard, switch or
// eye tracking cost six key presses (WCAG 2.4.1, repeated blocks).
//
// Fix: «Ir al contenido» is the FIRST element Tab reaches; it is only visible with focus (`sr-only` and `focus:not-sr-only`) and, when activated,
// moves focus to the screen title (where the section change already leaves it), so the next Tab enters the content.
import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { mountApp } from './helpers'

afterEach(() => cleanup())

describe('G-20: «Skip to content» link', () => {
  it('it is the first Tab stop, and it is only seen with focus', async () => {
    const { user } = await mountApp()
    const link = screen.getByRole('link', { name: es.nav.skipToContent })
    await user.tab()
    expect(link).toHaveFocus()
    const classes = link.className.split(/\s+/)
    expect(classes).toEqual(expect.arrayContaining(['sr-only', 'focus:not-sr-only']))
    // It comes before the sidebar in document order.
    expect(link.compareDocumentPosition(screen.getByRole('navigation', { name: es.nav.title })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('on activating it, focus goes to the title of the screen and the next Tab enters the content', async () => {
    const { user } = await mountApp()
    await user.tab()
    await user.keyboard('{Enter}')
    const title = screen.getByRole('heading', { level: 1 })
    expect(title.closest('main')).not.toBeNull()
    expect(title).toHaveFocus()
    await user.tab()
    expect(document.activeElement!.closest('main')).not.toBeNull()
    expect(document.activeElement).not.toBe(title)
  })
})
