// The notice at the top when the controller is not ready: a different one for each state, in plain language.
// With the controller connected nothing is shown, but the live region (`status`) stays on the page, empty:
// so that what comes in is announced when the controller disconnects or changes state.
import { CircleAlert, Info, TriangleAlert } from 'lucide-react'
import { cn } from 'cn'
import type { ControllerState } from '@/api/generated/ControllerState'
import { useAppState } from '@/state'
import { capitalize } from '@/logic/text'
import { useTexts } from '@/i18n/state'
import { technicalCauseDetail, causeMessage } from '@/api/errors'
import { useProfilesNote } from '@/components/useProfilesNote'
import type { ErrorCause } from '@/api/generated/ErrorCause'

type NotReady = Exclude<ControllerState, { kind: 'connected' }>

/** A USB id as `16D0:092B`: four hex digits each, upper case. */
const hex4 = (n: number) => n.toString(16).toUpperCase().padStart(4, '0')
const usbId = (vid: number, pid: number) => `${hex4(vid)}:${hex4(pid)}`

export function ControllerNotice() {
  const controller = useAppState((e) => e.controller)
  return (
    <div role="status" data-region="controller">
      {controller && controller.kind !== 'connected' && <Content controller={controller} />}
    </div>
  )
}

/**
 * Why it could not connect, in the screen's words (from the cause the core sends, D-10), and what the controller or the
 * system said, untranslated, only under «Detalles técnicos».
 */
function ErrorDetail({ cause }: { cause: ErrorCause }) {
  const t = useTexts()
  const technical = technicalCauseDetail(cause)
  return (
    <>
      <p className="basis-full text-xs">{t.controllerNotice.details(capitalize(causeMessage(cause) ?? t.errors.unknown))}</p>
      {technical !== null && (
        <details className="basis-full text-xs">
          <summary className="w-fit">{t.technicalDetails}</summary>
          <p className="mt-1 font-mono">{technical}</p>
        </details>
      )}
    </>
  )
}

function Content({ controller }: { controller: NotReady }) {
  const t = useTexts()
  const ta = t.controllerNotice[controller.kind]
  // Waiting for its firmware (rescue mode, BOOTSEL): what can be said of its profiles, which a migration may have left behind.
  const profiles = useProfilesNote()
  const withProfiles = controller.kind === 'rescue' || controller.kind === 'bootloader'
  const tone =
    controller.kind === 'searching' || controller.kind === 'updating'
      ? { Icon: Info, classes: 'bg-info-surface text-info-text' }
      : controller.kind === 'error'
        ? { Icon: CircleAlert, classes: 'bg-error-surface text-error-text' }
        : { Icon: TriangleAlert, classes: 'bg-pending-surface text-pending-text' }

  return (
    <div className={cn('flex items-start gap-3 border-b px-6 py-2.5', tone.classes)}>
      <tone.Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
      {/* The title and the sentence on the same row when they fit (and the sentence drops by itself when they do not): the band uses one row less, and
          with two more bands below (PC copy, unsaved changes) the content does not start halfway down the window. The
          detail goes on its own row (`basis-full`). They remain two paragraphs: the screen reader does not merge them. */}
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <p className="font-semibold">{ta.title}</p>
        <p>{ta.text}</p>
        {withProfiles && profiles && <p>{profiles}</p>}
        {controller.kind === 'error' && <ErrorDetail cause={controller.cause} />}
        {controller.kind === 'incompatible' && (
          <details className="basis-full text-xs">
            <summary className="w-fit">{t.technicalDetails}</summary>
            <p className="mt-1 font-mono">{t.controllerNotice.protocolDetails(controller.proto)}</p>
          </details>
        )}
        {controller.kind === 'original_quadstick' && (
          <details className="basis-full text-xs">
            <summary className="w-fit">{t.technicalDetails}</summary>
            <p className="mt-1 font-mono">{t.controllerNotice.usbDetails(usbId(controller.vid, controller.pid))}</p>
          </details>
        )}
      </div>
    </div>
  )
}
