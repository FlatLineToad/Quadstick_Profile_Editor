// In «Avanzado», with the font at 200 % and the window at 900 px, the preset button («Tubo izquierdo como gatillo
// proporcional») does not allow a line break (buttons carry `whitespace-nowrap`), measures 645 px and the card above, with 571 px of
// usable width, pushes it until the screen widens: `main` scrolls sideways a few pixels (the matrix failure, 2 combinations).
// Fix: that button (the only one with a long sentence) wraps into lines, does not leave its box and grows in height with the text.
// jsdom does no layout: the classes are tested; the real width is measured by the `tools/size-matrix.mjs` script with the window.
import '@testing-library/jest-dom/vitest'
import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { openAdvanced, mountApp } from './helpers'

afterEach(() => cleanup())

describe('Batch 3: the preset button of «Advanced» wraps into lines', () => {
  it('it carries `whitespace-normal`, `max-w-full` and a minimum height (not fixed), so as not to widen the screen with large font', async () => {
    const { user } = await mountApp()
    await openAdvanced(user)
    const button = await screen.findByRole('button', { name: es.advanced.preset.button })
    const classes = button.className.split(/\s+/)
    expect(classes).toEqual(expect.arrayContaining(['whitespace-normal', 'max-w-full', 'min-h-9', 'h-auto', 'text-left']))
    // It no longer has the fixed 2.25 rem height of the default size (a two-line text would not fit).
    expect(classes).not.toContain('h-9')
    expect(classes).not.toContain('whitespace-nowrap')
  })
})
