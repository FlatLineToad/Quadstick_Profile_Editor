// Data and saving:
// - closing with the PC copy behind asks even if there are no changes (the last thing saved is only on the controller), and
//   saving when what is replaced is ANOTHER VERSION OF THE SAME profile says what it is and where it is;
// - «Retry the copy» is also shown with unsaved changes (for another profile there is no other way out).
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDemo } from '@/api/demo'
import { createAppStore } from '@/state'
import { createTelemetrySource } from '@/logic/telemetry'
import { es } from '@/i18n/catalogs/es'
import { openTree, openAdvanced, makeAChange, mountApp } from './helpers'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function prepare() {
  const p = createDemo({ delay: 0, coverDelay: 0, telemetry: false })
  const source = createTelemetrySource((f) => {
    f(0)
    return 1
  })
  const store = createAppStore(p, source)
  return { ...p, store, s: () => store.getState() }
}

describe('C-2: closing with the PC copy outdated', () => {
  it('with no changes but with the copy outdated, it asks instead of closing', async () => {
    const p = prepare()
    const end = await p.s().start()
    await p.s().newStandaloneProfile()
    p.demo.setPcCopyStale(true)
    await p.s().loadAdvanced()
    expect(p.s().hasChanges).toBe(false)
    expect(p.s().pcCopyStale).toBe(true)
    const close = vi.spyOn(p.api, 'closeAndExit')
    await p.s().onCloseRequested()
    expect(p.s().dialog).toEqual({ kind: 'close' })
    expect(close).not.toHaveBeenCalled()
    // «Close anyway» no longer asks again: it closes.
    await p.s().closeAndExit()
    expect(close).toHaveBeenCalledTimes(1)
    end()
  })

  it('with the copy up to date and no changes, it closes without asking (as always)', async () => {
    const p = prepare()
    const end = await p.s().start()
    await p.s().newStandaloneProfile()
    const close = vi.spyOn(p.api, 'closeAndExit')
    await p.s().onCloseRequested()
    expect(p.s().dialog).toBeNull()
    expect(close).toHaveBeenCalledTimes(1)
    end()
  })

  it('the close dialog says it is the PC copy, not the changes, and offers «Close anyway»', async () => {
    const { user, demo, api } = await mountApp()
    await act(async () => demo.setPcCopyStale(true))
    const close = vi.spyOn(api, 'closeAndExit')
    await act(async () => demo.simulateClose())
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(es.dialogs.close.pcCopyTitle)).toBeVisible()
    expect(within(dialog).getByText(es.dialogs.close.pcCopyText)).toBeVisible()
    // The unsaved-changes part is not what happens here.
    expect(within(dialog).queryByText(es.dialogs.close.title)).toBeNull()
    expect(within(dialog).queryByRole('button', { name: es.dialogs.close.discardAndClose })).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: es.dialogs.close.goBack }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(close).not.toHaveBeenCalled()
    await act(async () => demo.simulateClose())
    const other = await screen.findByRole('alertdialog')
    await user.click(within(other).getByRole('button', { name: es.dialogs.close.closeAnyway }))
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1))
  })

  it('with changes besides the outdated copy, the usual dialog and a line that adds it', async () => {
    const { user, demo } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    await act(async () => demo.setPcCopyStale(true))
    await act(async () => demo.simulateClose())
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(es.dialogs.close.title)).toBeVisible()
    expect(within(dialog).getByText(es.dialogs.close.pcCopyToo)).toBeVisible()
    expect(within(dialog).getByRole('button', { name: es.dialogs.close.discardAndClose })).toBeVisible()
  })
})

describe('C-2 and C-14: saving when what is replaced is another version of the same profile', () => {
  /** An open profile with a change, and the core answers `save` with the «same version, other place» question. */
  async function asking(where: 'version_on_controller' | 'changed_on_pc') {
    const p = prepare()
    const end = await p.s().start()
    await p.s().newStandaloneProfile()
    await p.s().assign(1, 'mp_center_puff', 'Y')
    const file = p.s().openProfile!
    vi.spyOn(p.api, 'save').mockResolvedValueOnce({ kind: 'needs_confirmation', replaces: file, reason: { code: where } })
    await p.s().save()
    return { ...p, end, file }
  }

  it('the question says it is another version of this profile and where it is (controller or PC), in other words than the one for another game', async () => {
    // `where` is the core's value (`reason` of `needs_confirmation`); `key`, the catalog entry that says it.
    for (const [where, key] of [['version_on_controller', 'controller'], ['changed_on_pc', 'pc']] as const) {
      const { user, api } = await mountApp()
      await openTree(user)
      await makeAChange(user)
      const file = (await api.openProfile())!
      vi.spyOn(api, 'save').mockResolvedValueOnce({ kind: 'needs_confirmation', replaces: file, reason: { code: where } })
      await user.click(screen.getByRole('button', { name: es.changesBar.save }))
      const dialog = await screen.findByRole('alertdialog')
      expect(within(dialog).getByText(es.dialogs.otherVersion.title)).toBeVisible()
      expect(within(dialog).getByText(es.dialogs.otherVersion[key]('Árbol de Cristal'))).toBeVisible()
      expect(within(dialog).getByText(es.dialogs.otherVersion.note)).toBeVisible()
      // It is not the «the controller has another game's profile» question.
      expect(within(dialog).queryByText(es.dialogs.replace.title)).toBeNull()
      await user.click(within(dialog).getByRole('button', { name: es.dialogs.otherVersion.cancel }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
      cleanup()
    }
  })

  it('with the controller holding the profile of ANOTHER game the usual question remains', async () => {
    const { user, api } = await mountApp()
    await openTree(user)
    await makeAChange(user)
    vi.spyOn(api, 'save').mockResolvedValueOnce({ kind: 'needs_confirmation', replaces: 'Other.csv', reason: { code: 'other_profile', name: 'Other game' } })
    await user.click(screen.getByRole('button', { name: es.changesBar.save }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(es.dialogs.replace.title)).toBeVisible()
    expect(within(dialog).getByText(es.dialogs.replace.text('Other game', 'Árbol de Cristal'))).toBeVisible()
  })

  it('in the store it stays as a replace question, with the name of where it is', async () => {
    const p = await asking('version_on_controller')
    expect(p.s().dialog).toEqual({ kind: 'replace', replaces: p.file, reason: { code: 'version_on_controller' } })
    p.end()
  })
})

describe('F-02: retrying the copy with unsaved changes', () => {
  const region = () => document.querySelector<HTMLElement>('[data-region="pc-copy"]')!

  it('with changes to save the «Retry the copy» button is there too', async () => {
    const { user, demo } = await mountApp()
    await act(async () => demo.setPcCopyStale(true))
    await openAdvanced(user)
    await user.click(screen.getByRole('button', { name: es.advanced.preset.button }))
    await waitFor(() => expect(within(region()).getByText(es.pcCopy.withChanges)).toBeVisible())
    // Retrying only writes the stale copy: it touches neither the controller nor what is unsaved.
    const button = within(region()).getByRole('button', { name: es.pcCopy.retry })
    expect(button).toBeEnabled()
    await act(async () => demo.setPcDiskFails(false))
    await user.click(button)
    expect(await screen.findByText(es.pcCopy.upToDate)).toBeVisible()
    await waitFor(() => expect(region()).toBeEmptyDOMElement())
  })
})
