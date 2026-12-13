// The top bar on «Mando» and «Juegos» with no open profile, where the changes bar does not show (nothing to save): which slot
// the controller is running now, with its yellow chip and the name of its profile. The side-tube gesture changes it
// (it arrives with the `controller` event), so it is a live region. With no controller, a controller on older firmware, or all
// slots empty (`activeSlot === null`), nothing is drawn.
import { SlotChip } from '@/components/SlotChip'
import { useAppState } from '@/state'
import { SLOT_COLOR } from '@/logic/slots'
import { useTexts } from '@/i18n/state'

export function ActiveSlotBar() {
  const t = useTexts()
  const n = useAppState((e) => e.activeSlot)
  const controller = useAppState((e) => (e.controller?.kind === 'connected' ? e.controller : null))
  if (n === null || !controller) return null
  return (
    <section aria-label={t.slots.bar.region} className="flex items-center gap-2.5 border-b bg-card px-6 py-2.5">
      <SlotChip n={n} color={SLOT_COLOR} />
      <p role="status" className="min-w-0 text-sm wrap-anywhere">
        <span className="font-semibold">{t.slots.bar.active(n)}</span>
        {controller.profile_name && (
          <>
            <span aria-hidden="true">{' · '}</span>
            <span className="text-muted-foreground">{controller.profile_name}</span>
          </>
        )}
      </p>
    </section>
  )
}
