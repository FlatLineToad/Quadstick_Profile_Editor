// A controller slot's chip: a circle with the slot's number in the colour of its LEDs, and a dash if the profile is in
// none. The number is black or white depending on the colour (whichever gives more contrast, always 4.5:1 or more). It is only for looking: the
// number is also stated by the selector or the text beside it, so screen readers do not read it twice.
import type { ComponentProps } from 'react'
import { cn } from 'cn'
import { textColor } from '@/logic/slots'
import { useTexts } from '@/i18n/state'

export function SlotChip({
  n,
  color,
  className,
  ...props
}: { n: number | null; color: string } & Omit<ComponentProps<'span'>, 'color' | 'children'>) {
  const t = useTexts()
  const none = n === null
  return (
    <span
      aria-hidden="true"
      data-slot-chip=""
      className={cn(
        'inline-flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums ring-1 ring-border ring-inset',
        none && 'bg-muted text-muted-foreground',
        className,
      )}
      style={none ? undefined : { backgroundColor: color, color: textColor(color) }}
      {...props}
    >
      {none ? t.slots.emptyChip : n}
    </span>
  )
}
