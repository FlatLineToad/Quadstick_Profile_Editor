// The pressure bars of the sensors with the scale label (sip on the left, puff on the
// right): they take the full width of the card. It is a query container named `live`: each
// `SensorBar` goes from two rows to one when there is room, and the scale label lines up with the
// bars (which start after the name and end before the reading).
import type { ReactNode } from 'react'
import { useTexts } from '@/i18n/state'

export function BarGroup({ children }: { children: ReactNode }) {
  const t = useTexts()
  return (
    <div className="@container/live grid content-start gap-y-2">
      <div
        aria-hidden="true"
        className="flex justify-between gap-3 text-xs text-muted-foreground @min-[27rem]/live:mr-[9.75rem] @min-[27rem]/live:ml-[6.25rem]"
      >
        <span className="whitespace-nowrap">{t.live.sipScale}</span>
        <span className="whitespace-nowrap">{t.live.puffScale}</span>
      </div>
      {children}
    </div>
  )
}
