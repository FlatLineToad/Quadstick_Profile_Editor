import '@testing-library/jest-dom/vitest'
// jsdom does not compute the layout: here the STRUCTURE that makes it possible (the classes) is pinned down, and what
// is actually measured (the dialog fits in a 900 px window with the text at 200 %; each «Sin asignar» measures 2 rem high and wide or more) is
// measured by the smoke test in the window (`dialogAndChipSizes` in `tools/smoke.mjs`).
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { openTree, gesture, mountApp } from './helpers'

afterEach(() => cleanup())

/** With large system text, a dialog taller than the window overflowed at the top and bottom without scrolling. */
const MAX_HEIGHT = ['max-h-[calc(100vh-2rem)]', 'overflow-y-auto']

describe('the dialogs do not exceed the window height: what does not fit scrolls inside', () => {
  it('the choosing one (`Dialog`)', () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>One</DialogTitle>
          <DialogDescription>Text</DialogDescription>
        </DialogContent>
      </Dialog>,
    )
    expect(screen.getByRole('dialog')).toHaveClass(...MAX_HEIGHT)
  })

  it('the alert one (`AlertDialog`)', () => {
    render(
      <AlertDialog open>
        <AlertDialogContent>
          <AlertDialogTitle>One</AlertDialogTitle>
          <AlertDialogDescription>Text</AlertDialogDescription>
        </AlertDialogContent>
      </AlertDialog>,
    )
    expect(screen.getByRole('alertdialog')).toHaveClass(...MAX_HEIGHT)
  })

  it('and the editor «What does … do?» carries them (whoever uses it does not take them away)', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await user.click(within(await gesture(user, 'Sorbo fuerte · tubo central')).getByRole('button', { name: /Cambiar/ }))
    expect(await screen.findByRole('dialog')).toHaveClass(...MAX_HEIGHT)
  })
})
