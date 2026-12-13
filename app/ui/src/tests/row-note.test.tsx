// The note of each row (column K of the profile): a one-line field under each gesture of a button's panel, saved on
// leaving the field or with Enter.
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { es } from '@/i18n/catalogs/es'
import { inputsLabel } from '@/logic/labels'
import { rowsOf } from '@/logic/gesture-rows'
import { mountApp, openTree, startOnXbox } from './helpers'

afterEach(() => cleanup())
// These tests work on the Xbox drawing; the editor opens on the mouthpiece unless the last choice was Xbox.
beforeEach(startOnXbox)

const drawing = () => screen.getByRole('group', { name: es.xboxController.title })
const drawingButton = (output: string) => drawing().querySelector<SVGGElement>(`[data-output="${output}"]`)!
/** The accessible name of the note of A's gesture in the demo profile: it says whose gesture it is. */
const noteName = () => es.outputDetail.noteOf(inputsLabel(['mp_center_puff']).text)
/** The row of the file that A's gesture is on: the note is saved on that row. */
const rowOfA = (app: Awaited<ReturnType<typeof mountApp>>) => rowsOf(app.store.getState().view!.modes[0].rows, 'mp_center_puff')[0].row

describe('the note of a row', () => {
  it('written under a gesture and left, it is saved with the mode, the row, the gesture and the text', async () => {
    const app = await mountApp()
    const { user } = app
    const setNote = vi.spyOn(app.api, 'setNoteAt')
    await openTree(user)
    await user.click(drawingButton('A'))
    const panel = screen.getByRole('region', { name: 'A' })
    const field = within(panel).getByRole('textbox', { name: noteName() })
    expect(field).toHaveAccessibleDescription(es.outputDetail.noteHelp)
    await user.type(field, 'jump over the wall')
    await user.tab()
    await waitFor(() => expect(setNote).toHaveBeenCalledWith(expect.any(Number), 1, rowOfA(app), 'mp_center_puff', 'jump over the wall'))
    await waitFor(() => expect(within(panel).getByRole('textbox', { name: noteName() })).toHaveValue('jump over the wall'))
  })

  it('a note that does not fit says how many bytes fit, and the focus stays in the field', async () => {
    const app = await mountApp()
    const { user } = app
    const setNote = vi.spyOn(app.api, 'setNoteAt')
    await openTree(user)
    await user.click(drawingButton('A'))
    const panel = screen.getByRole('region', { name: 'A' })
    const field = within(panel).getByRole('textbox', { name: noteName() })
    await user.click(field)
    await user.paste('x'.repeat(1100))
    await user.keyboard('{Enter}')
    await waitFor(() => expect(setNote).toHaveBeenCalledTimes(1))
    const refused: unknown = await setNote.mock.results[0].value.catch((e: unknown) => e)
    const cause = (refused as { cause?: { kind: string; reason?: { code: string; fits?: number } } }).cause
    expect(cause?.kind).toBe('note')
    expect(cause?.reason?.code).toBe('too_long')
    const fits = cause!.reason!.fits!
    expect(fits).toBeGreaterThan(0)
    expect(fits).toBeLessThan(1023)
    const alert = await within(panel).findByRole('alert')
    expect(alert).toHaveTextContent(es.errors.cause.note.too_long(fits))
    expect(alert).toHaveTextContent(String(fits))
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveFocus()
  })

  it('saved with Enter, the focus stays in the field', async () => {
    const app = await mountApp()
    const { user } = app
    const setNote = vi.spyOn(app.api, 'setNoteAt')
    await openTree(user)
    await user.click(drawingButton('A'))
    const panel = screen.getByRole('region', { name: 'A' })
    const field = within(panel).getByRole('textbox', { name: noteName() })
    await user.type(field, 'short{Enter}')
    await waitFor(() => expect(setNote).toHaveBeenCalledWith(expect.any(Number), 1, rowOfA(app), 'mp_center_puff', 'short'))
    await waitFor(() => expect(within(panel).getByRole('textbox', { name: noteName() })).toHaveFocus())
  })

  it('the field is named after its gesture, under the visible label «Nota»', async () => {
    const { user } = await mountApp()
    await openTree(user)
    await user.click(drawingButton('A'))
    const panel = screen.getByRole('region', { name: 'A' })
    const field = within(panel).getByRole('textbox', { name: noteName() })
    expect(document.querySelector(`label[for="${field.id}"]`)).toHaveTextContent(es.outputDetail.note)
    expect(within(panel).queryByRole('textbox', { name: es.outputDetail.note })).toBeNull()
  })

  it('a refused note is not sent again on leaving the field unchanged, and is once it changes', async () => {
    const app = await mountApp()
    const { user } = app
    const setNote = vi.spyOn(app.api, 'setNoteAt')
    await openTree(user)
    await user.click(drawingButton('A'))
    const panel = screen.getByRole('region', { name: 'A' })
    const field = within(panel).getByRole('textbox', { name: noteName() })
    await user.click(field)
    await user.paste('x'.repeat(1100))
    await user.keyboard('{Enter}')
    await within(panel).findByRole('alert')
    expect(setNote).toHaveBeenCalledTimes(1)
    await user.tab()
    await user.click(field)
    await user.tab()
    expect(setNote).toHaveBeenCalledTimes(1)
    expect(within(panel).getByRole('alert')).toBeInTheDocument()
    await user.click(field)
    await user.keyboard('{Backspace}{Enter}')
    await waitFor(() => expect(setNote).toHaveBeenCalledTimes(2))
  })
})
