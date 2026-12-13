// The save dialogs:
// - the controller holds another game's profile: it is named and asked about before replacing it;
// - the controller has different default sensitivity values from the ones changed here: they are stated and the question is whether to use
//   the ones here, keep the controller's (the ones here are discarded and the rest is saved) or go back without saving;
// - the default values the controller holds cannot be used as they are (the core says so with the same question and
//   no changes to name): it asks whether to replace them with the ones here or go back; there is nothing of the controller's to keep;
// - there is no controller: it cannot save on it. «Save on the PC» writes the profile (with its advanced settings) to the profiles
//   folder, so «Games» has it as it is now, and exporting it to a file is offered too. The controller's default values changed here
//   are not saved by either (they live on the controller): the dialog says so. With only those changed there is nothing of the
//   profile to save on the PC: it just says they need the controller;
// - another profile is about to be opened with unsaved changes: save, discard or go back;
// - with slots, all 5 on the controller hold other profiles: it asks which one to replace (the one that leaves stays on the PC) or to go back without
//   saving. It goes here, and not on a screen, because «Guardar» is pressed from the profile bar, which all of them share.
import { useMemo } from 'react'
import { SlotChip } from '@/components/SlotChip'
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
import { useAppState } from '@/state'
import { unsavedChanges, prefsConflictsText } from '@/logic/prefs'
import { SLOT_COLOR, profileName } from '@/logic/slots'
import { useTexts } from '@/i18n/state'

export function SaveDialogs() {
  const dialog = useAppState((e) => e.dialog)
  const name = useAppState((e) => e.profileName) ?? ''
  // What is unsaved (the profile, the controller's default values or both), to say it with just the right
  // words: the core states it in the view, the interface compares nothing.
  const view = useAppState((e) => e.view)
  const unsaved = useMemo(() => unsavedChanges(view), [view])
  const goBack = useAppState((e) => e.goBack)
  const confirm = useAppState((e) => e.confirmReplace)
  const keepControllerOnes = useAppState((e) => e.keepControllerValues)
  const runExport = useAppState((e) => e.exportProfile)
  const saveOnPc = useAppState((e) => e.saveOnPc)
  const saveAndContinue = useAppState((e) => e.saveAndContinue)
  const discardAndContinue = useAppState((e) => e.discardAndContinue)
  const asksForSlot = useAppState((e) => e.slotRequest)
  const games = useAppState((e) => e.games)
  const standalone = useAppState((e) => e.standaloneProfiles)
  const saveToSlot = useAppState((e) => e.saveToSlot)
  const cancelAsksForSlot = useAppState((e) => e.cancelSlotRequest)
  const t = useTexts()
  const pr = t.slots.needsSlot
  const closeIf = (kind: 'replace' | 'controllerPrefs' | 'noController' | 'change') => (o: boolean) => !o && goBack(kind)
  // With no changes to name, the controller's `prefs.csv` cannot be used and is replaced whole.
  const unreadable = dialog?.kind === 'controllerPrefs' && dialog.conflicts.length === 0
  const p = t.dialogs.controllerPrefs
  const pi = t.dialogs.unreadablePrefs
  const nc = t.dialogs.noController
  // Not another game's profile but another version of this same one: on the controller, or changed on the PC.
  const reason = dialog?.kind === 'replace' ? dialog.reason : null
  const otherVersion = reason?.code === 'version_on_controller' || reason?.code === 'changed_on_pc'
  const replacementText =
    dialog?.kind !== 'replace'
      ? null
      : dialog.reason.code === 'changed_on_pc'
        ? t.dialogs.otherVersion.pc(name)
        : dialog.reason.code === 'version_on_controller'
          ? t.dialogs.otherVersion.controller(name)
          : t.dialogs.replace.text(dialog.reason.code === 'other_profile' ? dialog.reason.name : dialog.replaces, name)

  return (
    <>
      <AlertDialog open={dialog?.kind === 'replace'} onOpenChange={closeIf('replace')}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{otherVersion ? t.dialogs.otherVersion.title : t.dialogs.replace.title}</AlertDialogTitle>
            <AlertDialogDescription className="text-foreground">{replacementText}</AlertDialogDescription>
            <p className="text-sm text-muted-foreground">
              {otherVersion ? t.dialogs.otherVersion.note : t.dialogs.replace.note}
            </p>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button variant="secondary">
                {otherVersion ? t.dialogs.otherVersion.cancel : t.dialogs.replace.cancel}
              </Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button onClick={() => void confirm()}>
                {otherVersion ? t.dialogs.otherVersion.replace : t.dialogs.replace.replace}
              </Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={dialog?.kind === 'controllerPrefs'} onOpenChange={closeIf('controllerPrefs')}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{unreadable ? pi.title : p.title}</AlertDialogTitle>
            <AlertDialogDescription className="text-foreground">
              {unreadable ? pi.text : dialog?.kind === 'controllerPrefs' && p.text(prefsConflictsText(t, dialog.conflicts))}
            </AlertDialogDescription>
            <p className="text-sm text-muted-foreground">{unreadable ? pi.note : p.note}</p>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button variant="secondary">{unreadable ? pi.goBack : p.goBack}</Button>
            </AlertDialogCancel>
            {!unreadable && (
              <AlertDialogAction asChild>
                <Button variant="secondary" onClick={() => void keepControllerOnes()}>
                  {p.keepController}
                </Button>
              </AlertDialogAction>
            )}
            <AlertDialogAction asChild>
              <Button onClick={() => void confirm()}>{unreadable ? pi.replace : p.useHere}</Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={dialog?.kind === 'noController'} onOpenChange={closeIf('noController')}>
        <AlertDialogContent>
          {unsaved.profile ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{nc.title}</AlertDialogTitle>
                <AlertDialogDescription>{nc.text}</AlertDialogDescription>
                {unsaved.controller && <p className="text-sm text-muted-foreground">{nc.controllerValues}</p>}
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel asChild>
                  <Button variant="secondary">{nc.goBack}</Button>
                </AlertDialogCancel>
                <AlertDialogAction asChild>
                  <Button variant="secondary" onClick={() => void runExport('csv')}>
                    {nc.export}
                  </Button>
                </AlertDialogAction>
                <AlertDialogAction asChild>
                  <Button onClick={() => void saveOnPc()}>{nc.savePc}</Button>
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{nc.onlyControllerTitle}</AlertDialogTitle>
                <AlertDialogDescription>{nc.onlyControllerText}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel asChild>
                  <Button variant="secondary">{nc.ok}</Button>
                </AlertDialogCancel>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={dialog?.kind === 'change'} onOpenChange={closeIf('change')}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.dialogs.switchProfile.title}</AlertDialogTitle>
            <AlertDialogDescription>{t.dialogs.switchProfile.text(name, unsaved.profile, unsaved.controller)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button variant="secondary">{t.dialogs.switchProfile.goBack}</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button variant="danger" onClick={() => void discardAndContinue()}>
                {t.dialogs.switchProfile.discardAndContinue}
              </Button>
            </AlertDialogAction>
            <AlertDialogAction asChild>
              <Button onClick={() => void saveAndContinue()}>{t.dialogs.switchProfile.saveAndContinue}</Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Choosing a slot answers it (`saveToSlot` removes the question before the dialog says it is closing): then
          `cancelSlotRequest` does nothing. Only «Volver sin guardar» and Escape really cancel. */}
      <AlertDialog open={asksForSlot !== null} onOpenChange={(o) => !o && cancelAsksForSlot()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{pr.title}</AlertDialogTitle>
            <AlertDialogDescription className="text-foreground">{pr.text(name)}</AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="grid gap-2">
            {asksForSlot?.occupied.map(([n, file]) => {
              const slotName = profileName(file, games ?? [], standalone)
              return (
                <li key={n}>
                  <AlertDialogAction asChild>
                    <Button variant="secondary" className="h-auto min-h-9 w-full justify-start py-1.5 text-left whitespace-normal" onClick={() => void saveToSlot(n)}>
                      <SlotChip n={n} color={SLOT_COLOR} />
                      <span className="min-w-0 wrap-anywhere">{pr.replace(n, slotName)}</span>
                    </Button>
                  </AlertDialogAction>
                </li>
              )
            })}
          </ul>
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button variant="secondary">{pr.goBack}</Button>
            </AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
