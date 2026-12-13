// The pieces of a mode's header, used by the import report and the Editor's tabs: its name («Mode 2 · Driving») and, when
// the controller doesn't simply run it, the warning that says what it does with it. The warning goes in the header line on
// purpose: in a folded mode of the report it has to show without unfolding it (a mode that isn't for USB is one the
// controller enters and can't leave).
import { TriangleAlert } from 'lucide-react'
import { cn } from 'cn'
import type { ModeState } from '@/api/generated/ModeState'
import { modeStateText } from '@/logic/labels'
import { useTexts } from '@/i18n/state'

/** «Mode 2 · Driving»: the number always, and the name if the mode has one. */
export function ModeName({ n, name }: { n: number; name: string | null }) {
  const t = useTexts()
  return (
    <>
      {t.editor.mode(n)}
      {name !== null && ` · ${name}`}
    </>
  )
}

/**
 * What the controller does with a mode it doesn't simply run, as a warning (nothing for a mode it runs). A `span` with
 * its own line, so it can go inside a `summary`. The space before it keeps it apart from the header in the summary's
 * accessible name, which trims each element's own text («0 of 3Its channel…» otherwise).
 */
export function ModeStateNotice({ state, className }: { state: ModeState; className?: string }) {
  const t = useTexts()
  const text = modeStateText(t, state)
  if (text === null) return null
  return (
    <>
      {' '}
      <span
        className={cn(
          'flex items-start gap-2 rounded-lg bg-pending-surface px-4 py-2.5 text-sm font-normal text-pending-text',
          className,
        )}
      >
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span>{text}</span>
      </span>
    </>
  )
}
