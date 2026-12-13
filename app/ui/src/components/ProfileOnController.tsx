// Where the open profile stands with respect to the controller (below the editor's title).
//
// Opening a profile sends nothing to the controller, and the controller drawing lights up with what the CONTROLLER executes:
// if the controller holds another profile (or another version of this one, or none), what lights up is not what the
// labels say. This block explains it and offers «Probar este perfil en el mando», which sends it without saving it.
//
// - The live region (`status`, not an alert) is always on the page, empty if there is nothing to say: what
//   enters later is announced. With no controller it says nothing (the notice at the top already covers it).
// - All the text goes in a card (`section` without a name, so as not to add one more region) that breaks
//   long words: a game's name can be very long and is not cut off with an ellipsis.
// - «Guardado» is a discreet line with no button; the other cases, a card with the button.
import { CircleCheck, Info, LoaderCircle, Play } from 'lucide-react'
import { cn } from 'cn'
import type { OnController } from '@/api/generated/OnController'
import { Button } from '@/components/ui/button'
import { useAppState } from '@/state'
import { useTexts, type Texts } from '@/i18n/state'

type WithSomethingToSay = Exclude<OnController, { kind: 'no_controller' }>

export function ProfileOnController() {
  const where = useAppState((e) => e.view?.on_controller ?? null)
  return (
    <div role="status" data-region="profile-on-controller">
      {where && where.kind !== 'no_controller' && <Content where={where} />}
    </div>
  )
}

function textOf(where: WithSomethingToSay, t: Texts): string {
  switch (where.kind) {
    case 'trying':
      return t.onController.trying
    case 'saved':
      return t.onController.saved
    case 'other_version':
      return t.onController.otherVersion(where.name)
    case 'other':
      return t.onController.other(where.name)
    case 'no_profile':
      return t.onController.none
    case 'no_slot':
      return t.onController.noSlot
  }
}

function Content({ where }: { where: WithSomethingToSay }) {
  const t = useTexts()
  const tryOut = useAppState((e) => e.tryOnController)
  const trying = useAppState((e) => e.trying)
  const text = textOf(where, t)

  if (where.kind === 'saved') {
    return (
      <section data-status="saved" className="mt-1 flex items-center gap-1.5">
        <CircleCheck aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
        <p className="min-w-0 text-xs text-muted-foreground wrap-anywhere">{text}</p>
      </section>
    )
  }

  const wasTrying = where.kind === 'trying'
  return (
    <section
      data-status={where.kind}
      className={cn(
        'mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border px-4 py-2.5',
        wasTrying ? 'border-success-text/40 bg-success-surface text-success-text' : 'border-info-text/40 bg-info-surface text-info-text',
      )}
    >
      {wasTrying ? (
        <Play aria-hidden="true" className="size-4 shrink-0" />
      ) : (
        <Info aria-hidden="true" className="size-4 shrink-0" />
      )}
      <p className="min-w-0 flex-1 basis-72 text-sm wrap-anywhere">{text}</p>
      {!wasTrying && (
        <Button disabled={trying} onClick={() => void tryOut()}>
          {trying ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Play aria-hidden="true" />}
          {trying ? t.onController.tryInProgress : t.onController.try}
        </Button>
      )}
    </section>
  )
}
