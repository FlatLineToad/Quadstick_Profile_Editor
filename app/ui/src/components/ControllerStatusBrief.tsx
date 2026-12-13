// How the controller is doing, in one line: icon and text (colour never goes alone).
import { CircleAlert, CircleCheck, Download, TriangleAlert, Unplug, type LucideIcon } from 'lucide-react'
import { cn } from 'cn'
import type { ControllerState } from '@/api/generated/ControllerState'
import { useAppState } from '@/state'
import { useTexts } from '@/i18n/state'

const APPEARANCE: Record<ControllerState['kind'], { Icon: LucideIcon; color: string }> = {
  // «Sin mando» is a final state (the app will find it by itself, but there is none now): a loose, still plug. The waiting circle
  // it used to have promised a load in progress that the adjacent text denied.
  searching: { Icon: Unplug, color: 'text-muted-foreground' },
  connected: { Icon: CircleCheck, color: 'text-primary' },
  bench_firmware: { Icon: TriangleAlert, color: 'text-pending-border' },
  incompatible: { Icon: TriangleAlert, color: 'text-pending-border' },
  original_quadstick: { Icon: TriangleAlert, color: 'text-pending-border' },
  // Waiting in BOOTSEL for its firmware: something to do, not an error.
  bootloader: { Icon: TriangleAlert, color: 'text-pending-border' },
  // The rescue mode of the loader A: its firmware has to be updated.
  rescue: { Icon: TriangleAlert, color: 'text-pending-border' },
  updating: { Icon: Download, color: 'text-primary' },
  error: { Icon: CircleAlert, color: 'text-destructive' },
}

export function ShortControllerStatus() {
  const t = useTexts()
  const controller = useAppState((e) => e.controller)
  if (!controller) return null
  const { Icon, color } = APPEARANCE[controller.kind]
  return (
    <p className="flex items-start gap-2 text-sm">
      <Icon aria-hidden="true" className={cn('mt-0.5 size-4 shrink-0', color)} />
      <span className="grid leading-tight">
        <span className="font-medium">{t.shortStatus[controller.kind]}</span>
        {controller.kind === 'connected' && (
          <span className="text-xs text-muted-foreground">{`${controller.board} · ${controller.fw}`}</span>
        )}
        {controller.kind === 'updating' && <span className="text-xs text-muted-foreground">{t.firmware.steps[controller.step]}</span>}
      </span>
    </p>
  )
}
