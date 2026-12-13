// The error of a sensitivity value typed in the field was painted INSIDE the
// field wrapper (`shrink-0`, 4 rem of field width): the wrapper took the width of the text on a single line
// (373 to 513 px), left the row and the message fell on top of the label and the slider of the neighbouring column.
//
// Fix: the error of a compact field is not a child of the field wrapper; it is painted by whoever puts it in a row (`PrefControl`),
// BELOW the whole slider-field row, at the control's full width, as it already did with the slider's own error.
// jsdom does not measure, so the structure is tested: the notice hangs from the whole control (which contains the slider) and from no
// `shrink-0` element; and the field still announces it (`aria-describedby`). The real measurement, with the window, is repeated by the
// `tools/size-matrix.mjs` script with a provoked error (see `pista-UI1.md`).
import { cleanup, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { openTree, mountApp } from './helpers'

afterEach(() => cleanup())

const row = (name: string) => document.querySelector<HTMLElement>(`[data-sensitivity="${name}"]`)!
const field = (name: string) => within(row(name)).getByRole('textbox')

async function write(user: Awaited<ReturnType<typeof mountApp>>['user'], name: string, text: string) {
  await user.clear(field(name))
  await user.type(field(name), `${text}{Enter}`)
}

describe('G-03: the error of a value typed in the sensitivity field', () => {
  it('appears below the whole slider row, not inside the narrow wrapper of the field', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await write(user, 'sip_threshold_soft', '999')
    const alert = await within(row('sip_threshold_soft')).findByRole('alert')
    expect(alert).toHaveTextContent(/999/)

    const input = field('sip_threshold_soft')
    const slider = within(row('sip_threshold_soft')).getByRole('slider')
    // It is not a descendant of anything fixed to its width (`shrink-0`): neither the field wrapper nor the slider row.
    expect(alert.closest('.shrink-0')).toBeNull()
    expect(input.closest('.shrink-0')).not.toBeNull()
    expect(input.closest('.shrink-0')!.contains(alert)).toBe(false)
    // Its box contains the slider and the field at once: it goes with the whole control, at its full width, below the row.
    const control = alert.parentElement!
    expect(control.contains(slider)).toBe(true)
    expect(control.contains(input)).toBe(true)
    // The slider-and-field row is the previous sibling: the notice goes AFTER it.
    const sliderRow = slider.parentElement!
    expect(sliderRow.parentElement).toBe(control)
    expect(sliderRow.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('the field is still marked as invalid and described by that notice, and there is only one', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await write(user, 'sip_threshold_soft', '999')
    const alert = await within(row('sip_threshold_soft')).findByRole('alert')
    const input = field('sip_threshold_soft')
    expect(input).toBeInvalid()
    expect(input.getAttribute('aria-describedby')!.split(' ')).toContain(alert.id)
    expect(within(row('sip_threshold_soft')).getAllByRole('alert')).toHaveLength(1)
    expect(screen.getAllByRole('alert').filter((a) => a.id === alert.id)).toHaveLength(1)
  })

  it('on typing another value the notice goes away', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await write(user, 'sip_threshold_soft', '999')
    await within(row('sip_threshold_soft')).findByRole('alert')
    await user.clear(field('sip_threshold_soft'))
    await user.type(field('sip_threshold_soft'), '9')
    expect(within(row('sip_threshold_soft')).queryByRole('alert')).toBeNull()
  })
})
