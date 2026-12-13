// The slider of a threshold with two overlapping sends. An old send that finishes
// while a newer change is waiting touches nothing: it neither returns it to the core's value (if it failed) nor
// to the old value (if it succeeded), nor shows an error that no longer applies.
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProfileView } from '@/api/generated/ProfileView'
import { openTree, mountApp } from './helpers'

afterEach(() => cleanup())

describe('PrefControl with two overlapping sends', () => {
  it('the old one fails while the new one waits: the slider stays on the new one and the old error does not come out', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    const soft = screen.getByRole('slider', { name: /^Umbral del sorbo suave$/ })
    let failOld!: () => void
    const set = vi.spyOn(api, 'setPref').mockImplementationOnce(
      () =>
        new Promise<ProfileView>((_, reject) => {
          failOld = () => reject({ kind: 'profile', text: 'error of the old send' })
        }),
    )

    fireEvent.change(soft, { target: { value: '10' } })
    await waitFor(() => expect(set).toHaveBeenCalledTimes(1)) // 150 ms passed, in flight
    fireEvent.change(soft, { target: { value: '12' } }) // another change, waiting
    await act(async () => failOld())

    expect(soft).toHaveValue('12')
    // The old error goes to the log (D-10: every error is noted), but no alert says it.
    expect(screen.queryAllByRole('alert').some((a) => /error of the old send/i.test(a.textContent ?? ''))).toBe(false)
    await waitFor(() => expect(set).toHaveBeenLastCalledWith('sip_threshold_soft', 12, 'game'))
    await waitFor(() => expect(soft).toHaveValue('12'))
  })

  it('the old one succeeds while the new one waits: the slider does not return to the old value', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    const soft = screen.getByRole('slider', { name: /^Umbral del sorbo suave$/ })
    const real = api.setPref.bind(api)
    let finishOld!: () => void
    const set = vi.spyOn(api, 'setPref').mockImplementationOnce(
      (name, value) =>
        new Promise<ProfileView>((resolve) => {
          finishOld = () => void real(name, value).then(resolve)
        }),
    )

    fireEvent.change(soft, { target: { value: '10' } })
    await waitFor(() => expect(set).toHaveBeenCalledTimes(1))
    fireEvent.change(soft, { target: { value: '12' } })
    await act(async () => finishOld())
    await act(async () => {}) // the view with the 10 has already reached the store

    expect(soft).toHaveValue('12')
    await waitFor(() => expect(set).toHaveBeenLastCalledWith('sip_threshold_soft', 12, 'game'))
    await waitFor(() => expect(soft).toHaveValue('12'))
  })
})
