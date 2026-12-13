// The controller's firmware on the «Controller» screen: the update the app offers (only when its image for that board is
// newer), «Install from a file…», the step while an update runs, and how it ended. For a controller whose board is not
// known (the test firmware, or one waiting in BOOTSEL) it offers the boards the app carries, to choose the right one.
//
// With the loader A (the rescue firmware): its rescue mode, with why it stayed there and «Update the firmware»; the update
// of A itself, offered apart (only when the app carries a newer one), asked every time and never done together with the
// firmware's; and, after moving a controller to A's layout, the offer to send its profiles back, which asks first.
//
// The update itself is the core's (`app/crates/core/src/firmware.rs`): this only asks for it and shows what the
// `controller` event says (`updating` and its step). The live region (`status`) is always on the page, so each step is read.
import { useState } from 'react'
import { CircleCheck, Download, FileUp, Info, LoaderCircle, TriangleAlert, Undo2 } from 'lucide-react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import type { RestoreOffer as Offer } from '@/api/generated/RestoreOffer'
import type { UpdateOutcome } from '@/api/generated/UpdateOutcome'
import type { UpdateStep } from '@/api/generated/UpdateStep'
import { backupDate } from '@/logic/firmware-date'
import { useProfilesNote } from '@/components/useProfilesNote'
import { useAppState } from '@/state'
import { useTexts } from '@/i18n/state'

export function FirmwarePanel() {
  const controller = useAppState((e) => e.controller)
  const outcome = useAppState((e) => e.firmwareOutcome)
  const offer = useAppState((e) => e.restoreOffer)
  const shown = outcome !== null && controller?.kind !== 'updating'
  return (
    <div className="mt-4 grid gap-3">
      {/* The offer to send the profiles back goes in the live region too: it is a question that appears by itself, after an
          update or when the controller connects. */}
      <div role="status" data-region="firmware" className="grid gap-3">
        {controller?.kind === 'updating' && <Progress step={controller.step} />}
        {shown && <Outcome outcome={outcome} />}
        {controller?.kind === 'connected' && offer && <RestoreOffer offer={offer} />}
      </div>
      {/* After an update that left it in rescue mode, the result already says why and offers to update it: once. */}
      {controller?.kind === 'rescue' && !(shown && outcome.kind === 'rescue') && <ForRescue />}
      {controller?.kind === 'connected' && <ForConnected />}
      {(controller?.kind === 'bench_firmware' || controller?.kind === 'bootloader') && <ForUnknownBoard manual={controller.kind === 'bench_firmware'} />}
    </div>
  )
}

/** The step the update is at; while it waits for BOOTSEL, what to do and how to cancel. */
function Progress({ step }: { step: UpdateStep }) {
  const t = useTexts()
  const cancel = useAppState((e) => e.cancelFirmwareUpdate)
  return (
    <section aria-labelledby="firmware-progress" className="rounded-lg border border-info-text/40 bg-info-surface px-4 py-3 text-info-text">
      <h3 id="firmware-progress" className="text-sm font-semibold">
        {t.firmware.stepsTitle}
      </h3>
      <p className="mt-1 flex items-center gap-2 text-sm">
        <LoaderCircle aria-hidden="true" className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />
        <span>{t.firmware.steps[step]}</span>
      </p>
      {step === 'waiting_for_bootsel' ? (
        <>
          <p className="mt-2 text-sm">{t.firmware.holdBootsel}</p>
          <Button variant="secondary" className="mt-3" onClick={() => void cancel()}>
            {t.firmware.cancel}
          </Button>
        </>
      ) : (
        <p className="mt-2 text-sm font-medium">{t.firmware.doNotUnplug}</p>
      )}
    </section>
  )
}

/** How the last update ended, until it is closed. In rescue mode, why and the way out. */
function Outcome({ outcome }: { outcome: UpdateOutcome }) {
  const t = useTexts()
  const close = useAppState((e) => e.closeFirmwareOutcome)
  const of = useAppState((e) => e.firmwareOutcomeOf)
  const kept = useAppState((e) => e.profilesAfterUpdate === 'kept')
  const note = useProfilesNote()
  type Shown = { title: string; reason?: string; text: string; profiles?: string | null; tone: 'success' | 'info' | 'pending' }
  const { title, reason, text, profiles, tone } = ((): Shown => {
    switch (outcome.kind) {
      case 'stayed':
        if (of === 'loader' && outcome.loader !== null)
          return { title: t.firmware.outcome.loaderStayed.title, text: t.firmware.outcome.loaderStayed.text(outcome.loader), tone: 'success' }
        // The firmware started: if its profiles may be gone, the offer to send them back (below) says so, not a sentence here;
        // if the core says they are kept (it compared them with the copy made first), so does this card, after moving to the
        // layout of the loader A too.
        if (of === 'migration') {
          return {
            title: t.firmware.outcome.stayed.title,
            text: t.firmware.outcome.migrated.text(outcome.fw),
            profiles: kept ? t.firmware.profilesKept : null,
            tone: 'success',
          }
        }
        return {
          title: t.firmware.outcome.stayed.title,
          text: t.firmware.outcome.stayed.text(outcome.fw),
          profiles: kept ? t.firmware.profilesKept : null,
          tone: 'success',
        }
      case 'rescue':
        return {
          title: t.firmware.outcome.rescue.title,
          reason: t.firmware.rescueMode.reasons[outcome.reason],
          text: t.firmware.outcome.rescue.text,
          profiles: note,
          tone: 'pending',
        }
      case 'no_image_boots':
        return { title: t.firmware.outcome.no_image_boots.title, text: t.firmware.outcome.no_image_boots.text, profiles: note, tone: 'pending' }
      case 'failed':
        return { title: of === 'loader' ? t.firmware.outcome.loaderFailed.title : t.firmware.outcome.failed.title, text: t.firmware.failures[outcome.failure.code], tone: 'pending' }
      case 'cancelled':
        return { title: t.firmware.outcome.cancelled.title, text: t.firmware.outcome.cancelled.text, tone: 'info' }
    }
  })()
  const Icon = tone === 'success' ? CircleCheck : tone === 'info' ? Info : TriangleAlert
  return (
    <section
      aria-labelledby="firmware-outcome"
      className={cn(
        'flex items-start gap-3 rounded-lg border px-4 py-3',
        tone === 'success' && 'border-success-text/40 bg-success-surface text-success-text',
        tone === 'info' && 'border-info-text/40 bg-info-surface text-info-text',
        tone === 'pending' && 'border-pending-text/40 bg-pending-surface text-pending-text',
      )}
    >
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="grid min-w-0 gap-1">
        <h3 id="firmware-outcome" className="text-sm font-semibold wrap-anywhere">
          {title}
        </h3>
        {reason && <p className="text-sm wrap-anywhere">{reason}</p>}
        <p className="text-sm wrap-anywhere">{text}</p>
        {profiles && <p className="text-sm wrap-anywhere">{profiles}</p>}
        {outcome.kind === 'rescue' && <RescueActions />}
        <Button variant="secondary" className="mt-1 w-fit" onClick={close}>
          {t.firmware.close}
        </Button>
      </div>
    </section>
  )
}

/** The loader A's rescue mode: why it stayed there, what can be said of its profiles, and the way out. */
function ForRescue() {
  const t = useTexts()
  const controller = useAppState((e) => e.controller)
  const note = useProfilesNote()
  if (controller?.kind !== 'rescue') return null
  return (
    <section
      aria-labelledby="firmware-rescue"
      className="flex items-start gap-3 rounded-lg border border-pending-text/40 bg-pending-surface px-4 py-3 text-pending-text"
    >
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="grid min-w-0 gap-1">
        <h3 id="firmware-rescue" className="text-sm font-semibold wrap-anywhere">
          {t.firmware.rescueMode.title}
        </h3>
        <p className="text-sm wrap-anywhere">{t.firmware.rescueMode.reasons[controller.reason]}</p>
        {note && <p className="text-sm wrap-anywhere">{note}</p>}
        <RescueActions />
      </div>
    </section>
  )
}

/**
 * «Update the firmware» (the image the app carries for the board, through the same update) and «Install from a file…», for a
 * controller in rescue mode. Drawn in one place only: the result of the update that left it there, or the rescue notice, each
 * of which says once, in its own text, what can be said of the profiles.
 */
function RescueActions() {
  const t = useTexts()
  const controller = useAppState((e) => e.controller)
  const updating = useAppState((e) => e.updatingFirmware)
  const update = useAppState((e) => e.updateFirmware)
  if (controller?.kind !== 'rescue' || !controller.firmware.can_update) return null
  const { image } = controller.firmware
  return (
    <>
      <div className="mt-1 flex flex-wrap gap-3">
        {image !== null && (
          <Button disabled={updating} aria-describedby="firmware-rescue-update-help" onClick={() => void update()}>
            <Download aria-hidden="true" />
            {t.firmware.rescueMode.update}
          </Button>
        )}
        <Button variant="secondary" disabled={updating} onClick={() => void update({ fromFile: true })}>
          <FileUp aria-hidden="true" />
          {t.firmware.fromFile}
        </Button>
      </div>
      {image !== null && (
        <p id="firmware-rescue-update-help" className="text-xs wrap-anywhere">
          {t.firmware.rescueMode.updateHelp(image)}
        </p>
      )}
    </>
  )
}

/**
 * The controller came back with its memory empty after moving to the layout of the loader A, and the app has the copy it made
 * first. It is matched by board only, so it asks, with the copy's date and its files: nothing is sent until the user says so.
 */
function RestoreOffer({ offer }: { offer: Offer }) {
  const t = useTexts()
  const tr = t.firmware.restore
  const restoring = useAppState((e) => e.restoringProfiles)
  const restore = useAppState((e) => e.restoreProfiles)
  const dismiss = useAppState((e) => e.dismissRestoreOffer)
  const date = backupDate(offer.backup_dir)
  return (
    <section
      aria-labelledby="firmware-restore"
      className="flex items-start gap-3 rounded-lg border border-info-text/40 bg-info-surface px-4 py-3 text-info-text"
    >
      <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="grid min-w-0 gap-1">
        <h3 id="firmware-restore" className="text-sm font-semibold wrap-anywhere">
          {tr.title}
        </h3>
        <p className="text-sm wrap-anywhere">{tr.text}</p>
        <p className="text-sm font-medium wrap-anywhere">{date !== null ? tr.made(date) : tr.folder(offer.backup_dir)}</p>
        <p id="firmware-restore-files" className="text-sm">
          {tr.files(offer.files.length)}
        </p>
        <ul aria-labelledby="firmware-restore-files" className="list-disc pl-5 font-mono text-xs">
          {offer.files.map((file) => (
            <li key={file} className="wrap-anywhere">
              {file}
            </li>
          ))}
        </ul>
        <p className="text-sm wrap-anywhere">{tr.check}</p>
        <div className="mt-1 flex flex-wrap gap-3">
          <Button disabled={restoring} onClick={() => void restore()}>
            {restoring ? <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> : <Undo2 aria-hidden="true" />}
            {restoring ? tr.sending : tr.send}
          </Button>
          <Button variant="secondary" disabled={restoring} onClick={dismiss}>
            {tr.notNow}
          </Button>
        </div>
      </div>
    </section>
  )
}

/**
 * A connected controller: the app's newer image, if it carries one, and «Install from a file…»; and, apart, the update of its
 * rescue firmware when the app carries a newer one.
 */
function ForConnected() {
  const t = useTexts()
  const controller = useAppState((e) => e.controller)
  const updating = useAppState((e) => e.updatingFirmware)
  const update = useAppState((e) => e.updateFirmware)
  const kept = useAppState((e) => e.profilesAfterUpdate === 'kept')
  const [asking, setAsking] = useState(false)
  if (controller?.kind !== 'connected' || !controller.firmware.can_update) return null
  const { image, newer, automatic, migrates, loader_image: loader, loader_newer: loaderNewer } = controller.firmware
  return (
    <section aria-labelledby="firmware-title" className="grid gap-2">
      <h3 id="firmware-title" className="text-sm font-semibold">
        {t.firmware.title}
      </h3>
      {image !== null && newer && <p className="text-sm">{t.firmware.available(image)}</p>}
      {image !== null && !newer && <p className="text-sm text-muted-foreground">{t.firmware.upToDate}</p>}
      <div className="flex flex-wrap gap-3">
        {image !== null && newer && (
          <Button disabled={updating} aria-describedby="firmware-update-help" onClick={() => setAsking(true)}>
            <Download aria-hidden="true" />
            {t.firmware.update(image)}
          </Button>
        )}
        <Button variant="secondary" disabled={updating} onClick={() => void update({ fromFile: true })}>
          <FileUp aria-hidden="true" />
          {t.firmware.fromFile}
        </Button>
      </div>
      {image !== null && newer && (
        // How it goes (by itself, or holding BOOTSEL once), and what becomes of the profiles: a migration copies them first and
        // offers them back; any other update keeps them, if they are known to be there.
        <div id="firmware-update-help" className="grid gap-0.5 text-xs text-muted-foreground">
          <p>{automatic ? t.firmware.updateHelp : t.firmware.manualHelp}</p>
          {migrates ? <p>{t.firmware.migrateHelp}</p> : kept && <p>{t.firmware.profilesKept}</p>}
        </div>
      )}
      {loader !== null && loaderNewer && <LoaderUpdate version={loader} />}
      {image !== null && (
        <ConfirmUpdate
          open={asking}
          title={t.firmware.confirmTitle(image)}
          lines={[
            automatic ? t.firmware.updateHelp : t.firmware.manualHelp,
            t.firmware.whileUpdating,
            ...(migrates ? [t.firmware.migrateHelp] : kept ? [t.firmware.profilesKept] : []),
          ]}
          confirm={t.firmware.update(image)}
          onConfirm={() => void update()}
          onClose={() => setAsking(false)}
        />
      )}
    </section>
  )
}

/**
 * Asks before an update starts: a single click on the button (a pointer that slips) must not leave the controller restarting for a
 * minute, out of the game. «Instalar desde un archivo…» does not need it: the file dialog that comes first is already the second step.
 */
function ConfirmUpdate({
  open,
  title,
  lines,
  confirm,
  onConfirm,
  onClose,
}: {
  open: boolean
  title: string
  lines: readonly string[]
  confirm: string
  onConfirm(): void
  onClose(): void
}) {
  const t = useTexts()
  return (
    <AlertDialog open={open} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription asChild className="text-foreground">
            <div className="grid gap-2">
              {lines.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="secondary">{t.firmware.goBack}</Button>
          </AlertDialogCancel>
          <AlertDialogAction asChild>
            <Button onClick={onConfirm}>{confirm}</Button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** The update of the loader A, offered apart: it is seldom needed, so it asks every time before starting. */
function LoaderUpdate({ version }: { version: string }) {
  const t = useTexts()
  const tl = t.firmware.loader
  const updating = useAppState((e) => e.updatingFirmware)
  const updateLoader = useAppState((e) => e.updateLoader)
  const [asking, setAsking] = useState(false)
  return (
    <div className="mt-2 grid gap-2">
      <p className="text-sm">{tl.available(version)}</p>
      <div className="flex flex-wrap gap-3">
        <Button variant="secondary" disabled={updating} onClick={() => setAsking(true)}>
          <Download aria-hidden="true" />
          {tl.update(version)}
        </Button>
      </div>
      <AlertDialog open={asking} onOpenChange={(o) => !o && setAsking(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tl.confirmTitle(version)}</AlertDialogTitle>
            <AlertDialogDescription className="text-foreground">{tl.confirmText}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button variant="secondary">{tl.goBack}</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button onClick={() => void updateLoader()}>{tl.confirm}</Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/** The test firmware or a controller waiting in BOOTSEL: the board has to be chosen (it is printed on it). */
function ForUnknownBoard({ manual }: { manual: boolean }) {
  const t = useTexts()
  const images = useAppState((e) => e.firmwareImages)
  const updating = useAppState((e) => e.updatingFirmware)
  const update = useAppState((e) => e.updateFirmware)
  const boards = images?.boards ?? []
  const proposed = boards.find((b) => b.board === images?.last_board)?.board ?? boards[0]?.board ?? null
  const [chosen, setChosen] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const board = chosen !== null && boards.some((b) => b.board === chosen) ? chosen : proposed
  if (!images?.can_update || board === null) return null
  const image = boards.find((b) => b.board === board)?.image ?? ''
  return (
    <section aria-labelledby="firmware-title" className="grid gap-2">
      <h3 id="firmware-title" className="text-sm font-semibold">
        {t.firmware.title}
      </h3>
      <p className="text-sm">{t.firmware.unknownBoard}</p>
      <fieldset className="grid gap-1.5">
        <legend className="mb-1 text-sm font-medium">{t.firmware.board}</legend>
        {boards.map((b) => (
          <label key={b.board} className="inline-flex min-h-6 cursor-pointer items-center gap-2 text-sm">
            <input
              type="radio"
              name="firmware-board"
              value={b.board}
              checked={board === b.board}
              disabled={updating}
              className="size-4 accent-primary"
              onChange={() => setChosen(b.board)}
            />
            {b.board}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap gap-3">
        <Button disabled={updating} aria-describedby={manual ? 'firmware-manual-help' : undefined} onClick={() => setAsking(true)}>
          <Download aria-hidden="true" />
          {t.firmware.install(image)}
        </Button>
        <Button variant="secondary" disabled={updating} onClick={() => void update({ board, fromFile: true })}>
          <FileUp aria-hidden="true" />
          {t.firmware.fromFile}
        </Button>
      </div>
      {manual && (
        <p id="firmware-manual-help" className="help">
          {t.firmware.manualHelp}
        </p>
      )}
      <ConfirmUpdate
        open={asking}
        title={t.firmware.confirmInstallTitle(image, board)}
        lines={[manual ? t.firmware.manualHelp : t.firmware.updateHelp, t.firmware.whileUpdating]}
        confirm={t.firmware.install(image)}
        onConfirm={() => void update({ board })}
        onClose={() => setAsking(false)}
      />
    </section>
  )
}
