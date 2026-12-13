// Two chained alert dialogs (one opens when the other is answered): when the last one closes, focus returns to where it was before
// the first, not lost with the first one's button nor left inside it.
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

afterEach(() => cleanup())

/** `releaseFirst`: the first one closes when the second opens (as in the app); otherwise both are open at once. */
function Chain({ releaseFirst }: { releaseFirst: boolean }) {
  const [step, setStep] = useState(0)
  return (
    <>
      <button onClick={() => setStep(1)}>Save</button>
      <AlertDialog open={step === 1 || (step === 2 && !releaseFirst)} onOpenChange={(o) => !o && setStep(0)}>
        <AlertDialogContent>
          <AlertDialogTitle>First</AlertDialogTitle>
          <AlertDialogDescription>One</AlertDialogDescription>
          <button onClick={() => setStep(2)}>Next</button>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={step === 2} onOpenChange={(o) => !o && setStep(0)}>
        <AlertDialogContent>
          <AlertDialogTitle>Second</AlertDialogTitle>
          <AlertDialogDescription>Two</AlertDialogDescription>
          <AlertDialogCancel>Back</AlertDialogCancel>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

describe('chained alert dialogs', () => {
  for (const releaseFirst of [true, false]) {
    it(`on coming back from the second, focus returns to the button that opened the first (the first ${releaseFirst ? 'closes' : 'stays open'})`, async () => {
      const user = userEvent.setup()
      render(<Chain releaseFirst={releaseFirst} />)
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await user.click(await screen.findByRole('button', { name: 'Next' }))
      await user.click(await screen.findByRole('button', { name: 'Back' }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
      await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toHaveFocus())
    })
  }

  it('with a single dialog it returns all the same', async () => {
    const user = userEvent.setup()
    render(<Chain releaseFirst />)
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toHaveFocus())
  })
})
