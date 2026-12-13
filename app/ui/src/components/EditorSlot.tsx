// In the Editor header: which controller slot the open profile is in («Ranura 2», with its chip) or «Sin ranura».
// These are the app's slots (the controller's with unsaved changes), like the Games selector, which is where it is chosen: hence
// the button that leads to Games. With no controller, or one with older firmware (`slots === null`), nothing is shown.
import { ArrowRight } from 'lucide-react'
import { SlotChip } from '@/components/SlotChip'
import { Button } from '@/components/ui/button'
import { useAppState } from '@/state'
import { SLOT_COLOR, slotOf } from '@/logic/slots'
import { useTexts } from '@/i18n/state'

export function EditorSlot({ file }: { file: string }) {
  const t = useTexts()
  const slots = useAppState((e) => e.slots)
  const goTo = useAppState((e) => e.goTo)
  if (!slots) return null
  const n = slotOf(slots, file)
  return (
    <div data-region="editor-slot" className="flex items-center gap-1.5 text-xs">
      <SlotChip n={n} color={SLOT_COLOR} />
      <span className="font-semibold">{n === null ? t.slots.noSlot : t.slots.controller.slot(n)}</span>
      <Button variant="link" size="sm" className="h-6 px-1 text-xs" onClick={() => goTo('games')}>
        {t.slots.editor.choose}
        <ArrowRight aria-hidden="true" />
      </Button>
    </div>
  )
}
