// The profile uses PlayStation names: the controller does not execute those rows until they are converted.
import { ArrowLeftRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAppState } from '@/state'
import { useTexts } from '@/i18n/state'

export function PlayStationNotice() {
  const t = useTexts()
  const convert = useAppState((e) => e.convertToXbox)
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-pending-border/60 bg-pending-surface px-4 py-3 text-pending-text">
      <div className="grid flex-1 gap-0.5">
        <p className="font-semibold">{t.editor.playstationTitle}</p>
        <p className="text-sm">{t.editor.playstationText}</p>
      </div>
      <Button onClick={() => void convert()}>
        <ArrowLeftRight aria-hidden="true" />
        {t.editor.convert}
      </Button>
    </div>
  )
}
