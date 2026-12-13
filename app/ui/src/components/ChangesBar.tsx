// Always visible: which profile is open, whether it has unsaved changes, and «Guardar» / «Descartar»
// (active only if there are changes). With changes, a striped band in addition to the colour. Advanced settings belong to the profile:
// their changes count as profile changes, and the bar says whether it includes them.
//
// «Guardar» and «Descartar» also work when a number has been typed in a field and not applied: the click takes the
// focus off the field (applying it) and the store waits for that before saving or discarding.
//
// «Descartar» throws away changes that cannot be recovered, so it asks first (like «Restablecer»): it opens
// `DiscardDialog`, where the focused button is the safe one («Volver») and the text says what is lost. The
// actual discard is done by the store's `confirmDiscard`.
//
// Focus: the buttons are not disabled while working (`aria-busy`; a second press does nothing), because a
// button that is disabled with the focus on it loses it and the dialogs that `Guardar` opens would not know where to return it.
// Save and Discard exclude each other in the store; while one works the other carries `aria-disabled` (and the disabled
// look) but remains focusable.
// And when they finish and there is nothing left to save, the button is disabled: if it had the focus, it moves to the bar's status text
// («Todo guardado» or «Guardado en el PC», depending on what the controller holds), which is beside it and always in view (the bar sits in the header, outside what scrolls). Not to the screen
// title: with the page scrolled down it is outside the window and the focus cannot be seen.
import { useEffect, useRef } from 'react'
import { CircleCheck, Info, LoaderCircle, Save, Undo2 } from 'lucide-react'
import { cn } from 'cn'
import type { OnController } from '@/api/generated/OnController'
import { Button } from '@/components/ui/button'
import { DiscardDialog } from '@/components/DiscardDialog'
import { useAppState } from '@/state'
import { useTexts } from '@/i18n/state'

/**
 * What the bar says when nothing is pending. «Todo guardado» with the green mark is only for when what is
 * on the PC and what the controller holds are the same; otherwise it says which part is saved and what happens with the controller, without a
 * green mark: the top bar cannot present the controller as configured when it is not.
 */
function NothingPending({ where, withController, pcCopyStale }: { where: OnController | null; withController: boolean; pcCopyStale: boolean }) {
  const t = useTexts()
  const kind = !withController || where === null ? 'no_controller' : where.kind
  if (kind === 'saved' && !pcCopyStale) {
    return (
      <span data-controller-status="saved" className="inline-flex items-center gap-1.5 text-muted-foreground">
        <CircleCheck aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
        {t.changesBar.saved}
      </span>
    )
  }
  // What the controller has instead of this profile. With the profile on the controller but no copy of it on the PC, only that is said.
  const controller =
    kind === 'saved'
      ? null
      : kind === 'other' && where?.kind === 'other'
        ? t.changesBar.controller.other(where.name)
        : kind === 'other_version'
          ? t.changesBar.controller.otherVersion
          : kind === 'no_profile'
            ? t.changesBar.controller.none
            : kind === 'no_controller'
              ? t.changesBar.controller.noController
              : null
  return (
    <span data-controller-status={kind} className="inline-flex items-start gap-1.5 text-info-text">
      <Info aria-hidden="true" className="mt-px size-3.5 shrink-0" />
      <span className="min-w-0">
        <span className="font-semibold">{kind === 'saved' ? t.changesBar.pcCopy : t.changesBar.savedOnPc}</span>
        {controller !== null && (
          <>
            <span aria-hidden="true">{' · '}</span>
            <span>{controller}</span>
          </>
        )}
      </span>
    </span>
  )
}

export function ChangesBar() {
  const t = useTexts()
  const name = useAppState((e) => e.profileName)
  const hasChanges = useAppState((e) => e.hasChanges)
  const withAdvanced = useAppState((e) => e.advanced?.saved === false)
  const writtenNotApplied = useAppState((e) => e.unappliedFields)
  const saving = useAppState((e) => e.saving)
  const discarding = useAppState((e) => e.discarding)
  const withController = useAppState((e) => e.controller?.kind === 'connected')
  const whereOnController = useAppState((e) => e.view?.on_controller ?? null)
  const staleCopy = useAppState((e) => e.pcCopyStale)
  // Without the controller, «Save» offers to keep the profile on the PC; changes to the controller's values alone cannot go there.
  const onlyControllerValues = useAppState((e) => e.view?.controller_dirty === true && e.view.profile_dirty === false)
  const save = useAppState((e) => e.save)
  const requestDiscard = useAppState((e) => e.requestDiscard)
  const pending = hasChanges
  const active = hasChanges || writtenNotApplied
  /** «Guardar» was just pressed or «Descartar» just confirmed: if they are then disabled with the focus on them, the focus goes to the status text. */
  const pressed = useRef(false)
  const state = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (discarding) pressed.current = true
  }, [discarding])
  useEffect(() => {
    if (active || !pressed.current) return
    pressed.current = false
    const focus = document.activeElement
    if (!focus || focus === document.body || (focus instanceof HTMLButtonElement && focus.disabled)) {
      state.current?.focus({ preventScroll: true })
    }
  }, [active])

  return (
    <section
      aria-label={t.changesBar.region}
      className={cn(
        'flex items-center gap-4 border-b px-6 py-2.5 transition-colors',
        pending ? 'bg-pending-surface text-pending-text' : 'bg-card',
      )}
    >
      {pending && <div aria-hidden="true" className="pending-stripe w-1.5 self-stretch rounded-full" />}
      <div className="grid min-w-0 flex-1 gap-0.5">
        <p className="truncate font-display text-[0.9375rem] font-semibold">
          {name ?? t.changesBar.noProfile}
        </p>
        {/* `tabIndex={-1}`: it is not a Tab stop, but it can receive the focus after saving or discarding (see above). It
            is still the live region that announces the change. */}
        <p ref={state} role="status" tabIndex={-1} className="min-w-0 text-xs leading-snug">
          {name === null && !pending ? (
            <span className="text-muted-foreground">{t.changesBar.noProfileText}</span>
          ) : pending ? (
            <>
              <span className="font-semibold">{t.changesBar.pending}</span>
              {withAdvanced && <span>{` (${t.changesBar.includesAdvanced})`}</span>}
              <span aria-hidden="true">{' · '}</span>
              <span>
                {withController
                  ? t.changesBar.pendingWithController
                  : onlyControllerValues
                    ? t.changesBar.pendingControllerValuesWithoutController
                    : t.changesBar.pendingWithoutController}
              </span>
            </>
          ) : (
            <NothingPending where={whereOnController} withController={withController} pcCopyStale={staleCopy} />
          )}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button
          variant="secondary"
          disabled={!active}
          aria-busy={discarding || undefined}
          // While the other action works it does nothing (the store ignores it), and says so without losing the focus.
          aria-disabled={saving || undefined}
          // «Descartar» asks first. The focus moves to the bar's status only if confirmed: `pressed` is set when
          // `discarding` turns on (see the effect above), not on this click.
          onClick={() => void requestDiscard()}
        >
          {discarding ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Undo2 aria-hidden="true" />}
          {discarding ? t.changesBar.discarding : t.changesBar.discard}
        </Button>
        <Button
          disabled={!active}
          aria-busy={saving || undefined}
          aria-disabled={discarding || undefined}
          onClick={() => {
            pressed.current = true
            void save()
          }}
        >
          {saving ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Save aria-hidden="true" />}
          {saving ? t.changesBar.saving : t.changesBar.save}
        </Button>
      </div>
      <DiscardDialog />
    </section>
  )
}
