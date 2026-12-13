// @vitest-environment jsdom
//
// «Mando» with the loader A (the rescue firmware): which firmware is in use (B, or A in rescue mode) and the rescue firmware's
// version, the rescue mode's notice with its reason and «Actualizar firmware», saving the controller's event log, the
// offer to send the profiles back after moving a controller to the new flash layout (it asks first, with the copy's date and
// files), and the update of A, offered apart, asked every time and never done with B. The demo plays the core (`demo.ts`):
// `setLoader`, `setNextUpdateInRescue` and `setState('rescue')`.
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/i18n/catalogs/en'
import { es } from '@/i18n/catalogs/es'
import { backupDate } from '@/logic/firmware-date'
import { capitalize } from '@/logic/text'
import type { CoreError } from '@/api/generated/CoreError'
import { goTo, makeAChange, mountApp, openTree, updateAndConfirm } from './helpers'

afterEach(() => cleanup())

const c = es.controller
const f = es.firmware

async function onController(options: Parameters<typeof mountApp>[0] = {}) {
  const app = await mountApp(options)
  await goTo(app.user, es.nav.controller)
  await screen.findByRole('heading', { level: 1, name: es.controller.title })
  return app
}

const status = () => document.querySelector<HTMLElement>('[data-region="firmware"]')!
/** The value of a row of the «Estado» card, by its label. */
const field = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling

describe('Mando with the rescue firmware', () => {
  it('shows_firmware_in_use_and_rescue_versions', async () => {
    const { demo } = await onController()
    expect(field(c.board)).toHaveTextContent('rev04b')
    expect(field(c.firmwareInUse)).toHaveTextContent('B · 0.5.0')
    expect(field(c.rescueFirmware)).toHaveTextContent('0.1.0')

    // In rescue mode the loader A is the one in use.
    act(() => demo.setState('rescue'))
    await waitFor(() => expect(field(c.firmwareInUse)).toHaveTextContent(c.inUseRescue('0.1.0')))
    expect(field(c.rescueFirmware)).toHaveTextContent('0.1.0')
    expect(field(c.board)).toHaveTextContent('rev04b')

    // A controller on the flash layout of before the loader A: B and its version, no rescue firmware yet, and the update
    // that adds it.
    act(() => demo.setState('connected'))
    act(() => demo.setLoader(null))
    await waitFor(() => expect(field(c.rescueFirmware)).toHaveTextContent(c.noRescueFirmware))
    expect(field(c.firmwareInUse)).toHaveTextContent('B · 0.5.0')
    expect(screen.getByRole('button', { name: f.update('0.6.0') })).toBeInTheDocument()
    expect(screen.getByText(f.migrateHelp)).toBeInTheDocument()
  })

  it('rescue_banner_with_reason_and_reflash', async () => {
    const { user, demo } = await onController()
    // An update whose firmware does not start: the result says why and offers to update it, once.
    act(() => demo.setNextUpdateInRescue('b_failed'))
    await updateAndConfirm(user, f.update('0.6.0'))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.rescue.title })).toBeInTheDocument())
    expect(status()).toHaveTextContent(f.rescueMode.reasons.b_failed)
    // Not a migration, but its store cannot be read in rescue mode: the app has the copy it made first, and promises nothing.
    await waitFor(() => expect(status()).toHaveTextContent(f.profilesCopied))
    expect(status()).not.toHaveTextContent(f.profilesKept)
    expect(within(status()).getByRole('button', { name: f.rescueMode.update })).toBeEnabled()
    expect(screen.getAllByRole('button', { name: f.rescueMode.update })).toHaveLength(1)
    expect(field(c.firmwareInUse)).toHaveTextContent(c.inUseRescue('0.1.0'))

    // Closing the result leaves the rescue notice, with the same reason and the same option.
    await user.click(within(status()).getByRole('button', { name: f.close }))
    const banner = screen.getByRole('region', { name: f.rescueMode.title })
    expect(banner).toHaveTextContent(f.rescueMode.reasons.b_failed)
    expect(within(banner).getByText(f.rescueMode.updateHelp('0.6.0'))).toBeInTheDocument()
    expect(within(banner).getByRole('button', { name: f.fromFile })).toBeEnabled()
    await user.click(within(banner).getByRole('button', { name: f.rescueMode.update }))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.stayed.title })).toBeInTheDocument())
    expect(field(c.firmwareInUse)).toHaveTextContent('B · 0.6.0')
    expect(screen.queryByRole('region', { name: f.rescueMode.title })).not.toBeInTheDocument()

    // A controller found in rescue mode: its reason, in plain words.
    act(() => demo.setState('rescue'))
    expect(await screen.findByRole('region', { name: f.rescueMode.title })).toHaveTextContent(f.rescueMode.reasons.b_invalid)
  })

  it('save_controller_log_writes_the_file', async () => {
    const { user, api, demo } = await onController()
    // The first read of each connection takes a few seconds: here it lasts until `release`, then the demo saves it.
    let release!: () => void
    const reading = new Promise<void>((resolve) => (release = resolve))
    const saveInDemo = api.saveControllerLog.bind(api)
    const save = vi.spyOn(api, 'saveControllerLog').mockImplementationOnce(async (p) => {
      await reading
      return saveInDemo(p)
    })
    await user.click(screen.getByRole('button', { name: c.log.button }))
    // Meanwhile the button says so and cannot be pressed again.
    expect(await screen.findByRole('button', { name: c.log.saving })).toBeDisabled()
    act(() => release())
    const path = `C:\\Users\\demo\\Documents\\Configurator\\${c.log.fileName}.txt`
    expect(await screen.findByText(c.log.done(4, path))).toBeInTheDocument()
    expect(save).toHaveBeenCalledExactlyOnceWith(path)
    expect(screen.getByRole('button', { name: c.log.button })).toBeEnabled()

    // A firmware without a log says so, and the button can be pressed again.
    const noLog: CoreError = {
      kind: 'controller_log',
      text: 'the controller has no event log',
      cause: { kind: 'controller_log', reason: 'not_supported' },
    }
    save.mockRejectedValueOnce(noLog)
    await user.click(screen.getByRole('button', { name: c.log.button }))
    expect(await screen.findByText(capitalize(es.errors.cause.controller_log.not_supported))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: c.log.button })).toBeEnabled()

    // In rescue mode the log is there too.
    act(() => demo.setState('rescue'))
    expect(await screen.findByRole('button', { name: c.log.button })).toBeEnabled()

    // On the flash layout of before the loader A there is no log to save.
    act(() => demo.setState('connected'))
    act(() => demo.setLoader(null))
    await waitFor(() => expect(field(c.rescueFirmware)).toHaveTextContent(c.noRescueFirmware))
    expect(screen.queryByRole('button', { name: c.log.button })).not.toBeInTheDocument()
  })

  it('restore_offer_asks_before_sending', async () => {
    const { user, api, demo, store } = await onController()
    const restore = vi.spyOn(api, 'restoreProfiles')
    act(() => demo.setLoader(null))
    await updateAndConfirm(user, f.update('0.6.0'))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.stayed.title })).toBeInTheDocument())
    expect(status()).toHaveTextContent(f.outcome.migrated.text('0.6.0'))
    expect(status()).not.toHaveTextContent(f.profilesKept)

    // The controller came back with its memory empty: the app asks, with the copy's date and its files.
    const offer = await screen.findByRole('region', { name: f.restore.title })
    const dir = store.getState().restoreOffer!.backup_dir
    expect(offer).toHaveTextContent(f.restore.made(backupDate(dir)!))
    expect(offer).toHaveTextContent(f.restore.files(2))
    for (const file of ['El_Faro_del_Norte.csv', 'prefs.csv']) expect(within(offer).getByText(file)).toBeInTheDocument()
    expect(offer).toHaveTextContent(f.restore.check)
    expect(restore).not.toHaveBeenCalled()

    // «Ahora no» sends nothing, and the offer comes back when the controller connects again.
    await user.click(within(offer).getByRole('button', { name: f.restore.notNow }))
    expect(screen.queryByRole('region', { name: f.restore.title })).not.toBeInTheDocument()
    act(() => demo.setState('searching'))
    act(() => demo.setState('connected'))
    const again = await screen.findByRole('region', { name: f.restore.title })
    expect(restore).not.toHaveBeenCalled()

    await user.click(within(again).getByRole('button', { name: f.restore.send }))
    expect(await screen.findByText(f.restore.done(2))).toBeInTheDocument()
    expect(restore).toHaveBeenCalledExactlyOnceWith(dir)
    await waitFor(() => expect(screen.queryByRole('region', { name: f.restore.title })).not.toBeInTheDocument())
  })

  it('a_migration_that_ends_in_rescue_promises_no_kept_profiles', async () => {
    const { user, demo } = await onController()
    const topNotice = () => document.querySelector<HTMLElement>('[data-region="controller"]')!
    act(() => demo.setLoader(null))
    act(() => demo.setNextUpdateInRescue('b_failed'))
    await updateAndConfirm(user, f.update('0.6.0'))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.rescue.title })).toBeInTheDocument())
    // The migration emptied the store whatever its end: the result, the way out and the notice at the top say there is a copy,
    // and none promises the profiles are kept.
    expect(status()).toHaveTextContent(f.profilesCopied)
    expect(status()).not.toHaveTextContent(f.profilesKept)
    expect(topNotice()).toHaveTextContent(f.profilesCopied)
    expect(topNotice()).not.toHaveTextContent(f.profilesKept)
    await user.click(within(status()).getByRole('button', { name: f.close }))
    const banner = screen.getByRole('region', { name: f.rescueMode.title })
    expect(banner).toHaveTextContent(f.profilesCopied)
    expect(banner).not.toHaveTextContent(f.profilesKept)

    // Updated, the firmware starts with the store still empty: no promise, and the offer to send the copy back.
    await user.click(within(banner).getByRole('button', { name: f.rescueMode.update }))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.stayed.title })).toBeInTheDocument())
    expect(status()).toHaveTextContent(f.outcome.stayed.text('0.6.0'))
    expect(status()).not.toHaveTextContent(f.profilesKept)
    const offer = await screen.findByRole('region', { name: f.restore.title })
    await user.click(within(offer).getByRole('button', { name: f.restore.send }))
    expect(await screen.findByText(f.restore.done(2))).toBeInTheDocument()
    // Back on the controller, it holds the copy's files: they are kept.
    await waitFor(() => expect(status()).toHaveTextContent(f.profilesKept))

    // In rescue mode they cannot be read: the copy is still the app's, and nothing says they are kept.
    act(() => demo.setState('rescue'))
    const rescue = await screen.findByRole('region', { name: f.rescueMode.title })
    await waitFor(() => expect(rescue).toHaveTextContent(f.profilesCopied))
    expect(rescue).not.toHaveTextContent(f.profilesKept)
  })

  it('a_migration_that_fails_before_copying_promises_nothing', async () => {
    const { user, api, demo } = await onController()
    const topNotice = () => document.querySelector<HTMLElement>('[data-region="controller"]')!
    act(() => demo.setLoader(null))
    // The copy to the PC fails first, so nothing was copied to the PC nor to the controller.
    vi.spyOn(api, 'updateFirmware').mockResolvedValueOnce({ kind: 'failed', failure: { code: 'backup_failed', detail: 'disk full' } })
    await updateAndConfirm(user, f.update('0.6.0'))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.failed.title })).toBeInTheDocument())
    expect(status()).toHaveTextContent(f.failures.backup_failed)
    // Found later in BOOTSEL: no copy to speak of, so neither «kept» nor «may no longer be on the controller».
    act(() => demo.setState('bootloader'))
    await waitFor(() => expect(topNotice()).not.toBeEmptyDOMElement())
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    expect(topNotice()).not.toHaveTextContent(f.profilesCopied)
    expect(topNotice()).not.toHaveTextContent(f.profilesKept)
  })

  it('a_manual_migration_says_how_and_what_becomes_of_the_profiles', async () => {
    const { demo } = await onController()
    const help = () => document.getElementById(screen.getByRole('button', { name: f.update('0.6.0') }).getAttribute('aria-describedby')!)!
    // An update that restarts by itself. Before any update the app has nothing to compare the controller's files with: it
    // does not promise they are kept.
    expect(help()).toHaveTextContent(f.updateHelp)
    expect(help()).not.toHaveTextContent(f.profilesKept)

    // A firmware older than 0.2.0 on the layout of before the loader A: how to plug it in, and that the profiles are copied
    // first and offered back (not that they are kept).
    act(() => demo.setLoader(null))
    act(() => demo.setRestartsByItself(false))
    await waitFor(() => expect(help()).toHaveTextContent(f.manualHelp))
    expect(help()).toHaveTextContent(f.migrateHelp)
    expect(help()).not.toHaveTextContent(f.updateHelp)
    expect(help()).not.toHaveTextContent(f.profilesKept)
  })

  it('a_recovered_outcome_replaces_the_shown_one_and_promises_no_kept_profiles', async () => {
    const { user, api, demo } = await onController()
    await updateAndConfirm(user, f.update('0.6.0'))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.stayed.title })).toBeInTheDocument())
    // The controller came back with the files of the copy made first: they are kept.
    await waitFor(() => expect(status()).toHaveTextContent(f.profilesKept))

    // Another window updates it and the firmware does not start. This window did not wait for that update: its result replaces
    // the shown one, and of the profiles it says what the core says (the copy that update made, the store unreadable).
    act(() => demo.setNextUpdateInRescue('b_failed'))
    await act(async () => {
      await api.updateFirmware()
    })
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.rescue.title })).toBeInTheDocument())
    expect(within(status()).queryByRole('heading', { name: f.outcome.stayed.title })).not.toBeInTheDocument()
    expect(status()).toHaveTextContent(f.rescueMode.reasons.b_failed)
    expect(status()).not.toHaveTextContent(f.profilesKept)
    await waitFor(() => expect(status()).toHaveTextContent(f.profilesCopied))
  })

  it('the_requested_and_unknown_reasons_in_plain_words', async () => {
    const { demo } = await onController()
    act(() => demo.setState('rescue'))
    act(() => demo.setRescueReason('requested'))
    const banner = () => screen.getByRole('region', { name: f.rescueMode.title })
    await waitFor(() => expect(banner()).toHaveTextContent(f.rescueMode.reasons.requested))
    act(() => demo.setRescueReason('unknown'))
    await waitFor(() => expect(banner()).toHaveTextContent(f.rescueMode.reasons.unknown))
    expect(field(c.firmwareInUse)).toHaveTextContent(c.inUseRescue('0.1.0'))
  })

  it('a_copy_no_longer_offered_sends_nothing_and_is_not_an_error', async () => {
    const { user, api, demo, store } = await onController()
    act(() => demo.setLoader(null))
    await updateAndConfirm(user, f.update('0.6.0'))
    const offer = await screen.findByRole('region', { name: f.restore.title })
    // Another window sends the copy back first: the core no longer offers it, and gives 0.
    const dir = store.getState().restoreOffer!.backup_dir
    await act(async () => {
      expect(await api.restoreProfiles(dir)).toBe(2)
    })
    await user.click(within(offer).getByRole('button', { name: f.restore.send }))
    const notices = () => document.querySelector<HTMLElement>('[data-region="notices"]')!
    await waitFor(() => expect(notices()).toHaveTextContent(f.restore.nothing))
    expect(document.querySelector('[data-region="errors"]')).toBeEmptyDOMElement()
    await waitFor(() => expect(screen.queryByRole('region', { name: f.restore.title })).not.toBeInTheDocument())
  })

  it('loader_update_is_offered_not_automatic', async () => {
    const { user, api, demo } = await onController()
    const updateLoader = vi.spyOn(api, 'updateLoader')
    // The controller's rescue firmware is the app's: nothing is offered.
    expect(screen.queryByText(f.loader.available('0.1.0'))).not.toBeInTheDocument()

    act(() => demo.setLoader('0.0.9'))
    expect(await screen.findByRole('button', { name: f.loader.update('0.1.0') })).toBeEnabled()
    expect(screen.getByText(f.loader.available('0.1.0'))).toBeInTheDocument()

    // Updating the firmware leaves the rescue firmware as it was.
    await updateAndConfirm(user, f.update('0.6.0'))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.stayed.title })).toBeInTheDocument())
    expect(updateLoader).not.toHaveBeenCalled()
    expect(field(c.rescueFirmware)).toHaveTextContent('0.0.9')

    // It asks every time: going back sends nothing.
    await user.click(screen.getByRole('button', { name: f.loader.update('0.1.0') }))
    const question = await screen.findByRole('alertdialog', { name: f.loader.confirmTitle('0.1.0') })
    await user.click(within(question).getByRole('button', { name: f.loader.goBack }))
    expect(updateLoader).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: f.loader.update('0.1.0') }))
    const again = await screen.findByRole('alertdialog', { name: f.loader.confirmTitle('0.1.0') })
    await user.click(within(again).getByRole('button', { name: f.loader.confirm }))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.loaderStayed.title })).toBeInTheDocument())
    expect(status()).toHaveTextContent(f.outcome.loaderStayed.text('0.1.0'))
    expect(updateLoader).toHaveBeenCalledOnce()
    expect(field(c.rescueFirmware)).toHaveTextContent('0.1.0')
    expect(screen.queryByRole('button', { name: f.loader.update('0.1.0') })).not.toBeInTheDocument()
  })
})

// The owner's texts (plan `2026-11-30-app-pendientes-cargador.md`, «Global Constraints»), as they are.
const UPDATE = 'Actualizar firmware'
const RESCUE_NOTICE = 'Hay que actualizar su firmware en «Mando». Mientras tanto la app no puede enviarle ni guardarle nada.'
const RESCUE_CALIBRATE = 'En el modo rescate no se puede calibrar ni cambiar el brillo: primero hay que actualizar el firmware.'
const RESCUE_CARD = 'El mando está en modo rescate. Se puede actualizar el firmware, o instalarlo desde un archivo.'
const topNotice = () => document.querySelector<HTMLElement>('[data-region="controller"]')!

describe('Mando: what the rescue mode and the profile notes say', () => {
  it('rescue_button_says_update_firmware', async () => {
    const { user, demo } = await onController()
    // The result of an update whose firmware does not start: its text, and the way out, «Actualizar firmware».
    act(() => demo.setNextUpdateInRescue('b_failed'))
    await updateAndConfirm(user, f.update('0.6.0'))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.rescue.title })).toBeInTheDocument())
    expect(status()).toHaveTextContent(RESCUE_CARD)
    expect(within(status()).getByRole('button', { name: UPDATE })).toBeEnabled()
    expect(topNotice()).toHaveTextContent(RESCUE_NOTICE)

    // The rescue notice, once the result is closed: the same button, and nothing «vuelve a grabar» any more.
    await user.click(within(status()).getByRole('button', { name: f.close }))
    const banner = screen.getByRole('region', { name: f.rescueMode.title })
    expect(within(banner).getByRole('button', { name: UPDATE })).toBeEnabled()
    expect(within(banner).getByText(f.rescueMode.updateHelp('0.6.0'))).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent(/volver a grabar/i)

    // In English, the same: the button says what it does.
    expect(en.firmware.rescueMode.update).toBe('Update the firmware')
    expect(en.controllerNotice.rescue.text).toBe('Update its firmware in “Controller”. Until then, the app can’t send or save anything to it.')

    // And it does it: the firmware starts again.
    await user.click(within(banner).getByRole('button', { name: UPDATE }))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.stayed.title })).toBeInTheDocument())
  })

  it('rescue_calibrate_says_why', async () => {
    const { demo } = await onController()
    const card = () => screen.getByRole('heading', { level: 2, name: c.calibrationTitle }).closest('section')!
    // In the rescue mode the controller is there, but its firmware is not: it says why it cannot be calibrated.
    act(() => demo.setState('rescue'))
    await waitFor(() => expect(card()).toHaveTextContent(RESCUE_CALIBRATE))
    expect(card()).not.toHaveTextContent(c.noController)
    expect(within(card()).getByRole('button', { name: c.calibrate })).toBeDisabled()
    expect(within(card()).getByRole('button', { name: c.zero })).toBeDisabled()

    // With no controller at all, what it said before.
    act(() => demo.setState('searching'))
    await waitFor(() => expect(card()).toHaveTextContent(c.noController))
    expect(card()).not.toHaveTextContent(RESCUE_CALIBRATE)

    // Connected, neither.
    act(() => demo.setState('connected'))
    await waitFor(() => expect(within(card()).getByRole('button', { name: c.calibrate })).toBeEnabled())
    expect(card()).not.toHaveTextContent(RESCUE_CALIBRATE)
    expect(card()).not.toHaveTextContent(c.noController)
  })

  it('no_boot_card_says_profiles_once', async () => {
    const { user, demo } = await onController()
    act(() => demo.setNextUpdateInRescue('b_failed'))
    await updateAndConfirm(user, f.update('0.6.0'))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.rescue.title })).toBeInTheDocument())
    const card = within(status()).getByRole('heading', { name: f.outcome.rescue.title }).closest('section')!
    // «El firmware nuevo no arranca» says once that the profiles may be gone: not again under its buttons.
    await waitFor(() => expect(card).toHaveTextContent(f.profilesCopied))
    expect(within(card).getAllByText(f.profilesCopied)).toHaveLength(1)

    // The rescue notice that stays when it is closed, once too.
    await user.click(within(card).getByRole('button', { name: f.close }))
    const banner = screen.getByRole('region', { name: f.rescueMode.title })
    expect(within(banner).getAllByText(f.profilesCopied)).toHaveLength(1)
  })

  it('migration_card_says_profiles_kept', async () => {
    const { user, api, demo } = await onController()
    act(() => demo.setLoader(null))
    // The move to the layout of the loader A left the controller's files as the copy made first (as the rev05b's did): the
    // core says they are kept, and the card says so, as after any other update.
    vi.spyOn(api, 'profilesAfterUpdate').mockResolvedValue({ kind: 'kept' })
    await updateAndConfirm(user, f.update('0.6.0'))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.stayed.title })).toBeInTheDocument())
    expect(status()).toHaveTextContent(f.outcome.migrated.text('0.6.0'))
    await waitFor(() => expect(status()).toHaveTextContent(f.profilesKept))
    expect(status()).not.toHaveTextContent(f.profilesCopied)
  })

  it('profiles_note_goes_after_a_save', async () => {
    const { user, api, store } = await onController()
    await updateAndConfirm(user, f.update('0.6.0'))
    await waitFor(() => expect(within(status()).getByRole('heading', { name: f.outcome.stayed.title })).toBeInTheDocument())
    await waitFor(() => expect(status()).toHaveTextContent(f.profilesKept))

    // A profile saved on the controller: its files are no longer the copy's, and the core no longer says they are kept.
    await goTo(user, es.nav.games)
    await openTree(user)
    await makeAChange(user)
    await user.click(screen.getByRole('button', { name: es.changesBar.save }))
    // This controller keeps one profile: «Árbol de Cristal» replaces the one it had.
    const replace = await screen.findByRole('alertdialog', { name: es.dialogs.replace.title })
    await user.click(within(replace).getByRole('button', { name: es.dialogs.replace.replace }))
    // The tree profile keeps a serious finding of its review: the notice says it on a line of its own.
    expect(await screen.findByText(es.review.savedWithSerious(1), { exact: false })).toHaveTextContent(es.notices.saved('Árbol de Cristal'))
    await goTo(user, es.nav.controller)
    await screen.findByRole('heading', { level: 1, name: c.title })
    await waitFor(() => expect(store.getState().profilesAfterUpdate).toBe('unknown'))
    expect(status()).not.toHaveTextContent(f.profilesKept)

    // The other saves on the controller ask the core again too: the LED brightness…
    const asked = vi.spyOn(api, 'profilesAfterUpdate')
    await act(async () => {
      await store.getState().setLedBrightness(40, true)
    })
    expect(asked).toHaveBeenCalled()
    // …but only showing it, without saving, changes nothing on the controller: nothing to ask.
    asked.mockClear()
    await act(async () => {
      await store.getState().setLedBrightness(50, false)
    })
    expect(asked).not.toHaveBeenCalled()

    // …and the slots, on a controller that has them.
    cleanup()
    const withSlots = await onController({ slots: true })
    const again = vi.spyOn(withSlots.api, 'profilesAfterUpdate')
    let saved: Awaited<ReturnType<typeof withSlots.api.saveSlots>> | undefined
    await act(async () => {
      saved = await withSlots.store.getState().saveSlots()
    })
    expect(saved?.kind).toBe('done')
    expect(again).toHaveBeenCalled()
  })

  it('profiles_note_is_not_copied_while_they_go_back', async () => {
    const { user, api, demo, store } = await onController()
    act(() => demo.setLoader(null))
    await updateAndConfirm(user, f.update('0.6.0'))
    const offer = await screen.findByRole('region', { name: f.restore.title })
    // As the core does (`read_controller_again`): once the files are back, the controller is looked for again, and the next
    // poll connects it. Meanwhile the core, with no session, says `copied` for the last update's copy.
    const restore = api.restoreProfiles.bind(api)
    vi.spyOn(api, 'restoreProfiles').mockImplementationOnce(async (dir) => {
      const sent = await restore(dir)
      demo.setState('searching')
      return sent
    })
    const whileSearching: string[] = []
    const stop = store.subscribe((s) => {
      if (s.controller?.kind === 'searching') whileSearching.push(s.profilesAfterUpdate)
    })
    try {
      await user.click(within(offer).getByRole('button', { name: f.restore.send }))
      expect(await screen.findByText(f.restore.done(2))).toBeInTheDocument()
      await waitFor(() => expect(store.getState().controller?.kind).toBe('searching'))
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      // Not even for a moment that they may be gone: they were just sent back.
      expect(whileSearching.length).toBeGreaterThan(0)
      expect(whileSearching).not.toContain('may_be_gone')
      expect(document.body).not.toHaveTextContent(f.profilesCopied)
    } finally {
      stop()
    }
    // Connected again with the copy's files: they are kept.
    act(() => demo.setState('connected'))
    await waitFor(() => expect(status()).toHaveTextContent(f.profilesKept))
  })

  it('the_guard_of_the_profiles_going_back_ends_with_the_next_answer', async () => {
    const { user, demo, store } = await onController()
    act(() => demo.setLoader(null))
    await updateAndConfirm(user, f.update('0.6.0'))
    const offer = await screen.findByRole('region', { name: f.restore.title })
    // The demo's controller stays connected after the send (no reconnection, so no change of kind): the core's answer, kept,
    // is what ends the guard.
    await user.click(within(offer).getByRole('button', { name: f.restore.send }))
    expect(await screen.findByText(f.restore.done(2))).toBeInTheDocument()
    await waitFor(() => expect(store.getState().profilesAfterUpdate).toBe('kept'))
    // Unplugged later, with the copy still on the PC: what the core says of it counts again, as before the restore.
    act(() => demo.setState('searching'))
    await waitFor(() => expect(store.getState().profilesAfterUpdate).toBe('may_be_gone'))
  })
})
